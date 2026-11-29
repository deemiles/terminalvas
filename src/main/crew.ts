import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CrewAgent, CrewLaunch, CrewPlan } from '@shared/types'
import { DONE_MARK } from '@shared/crew'
import { childEnv } from './pty'

// The planner only reads the project to size the task up; it never changes it.
const PLANNER_MODEL = 'sonnet'
const PLANNER_TOOLS = 'Read,Grep,Glob'
const PLAN_TIMEOUT_MS = 4 * 60_000
const MAX_AGENTS = 4
const MODELS: CrewAgent['model'][] = ['opus', 'sonnet', 'haiku']

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '2-4 words naming the task, in the language of the task' },
    why: { type: 'string', description: 'One sentence: why this team, or why one agent is enough' },
    agents: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_AGENTS,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Short lowercase latin slug, e.g. builder' },
          name: { type: 'string', description: '1-2 word display name, in the language of the task' },
          job: { type: 'string', description: 'One line on what it does, in the language of the task' },
          model: { type: 'string', enum: MODELS },
          access: { type: 'string', enum: ['read', 'write'] },
          after: { type: 'array', items: { type: 'string' }, description: 'Ids of the agents whose results it needs' },
          role: { type: 'string', description: 'How it should work: focus, limits, project conventions' },
          prompt: { type: 'string', description: 'Its first message, self-contained, in the language of the task' }
        },
        required: ['id', 'name', 'job', 'model', 'access', 'after', 'role', 'prompt']
      }
    }
  },
  required: ['title', 'why', 'agents']
}

const PLANNER_PROMPT = `You plan work for Terminalvas, a board of terminals. The user gives you a task for the project in the current folder; decide which Claude Code agents should do it. Each agent you list becomes its own interactive Claude Code session in its own terminal in this folder, and the user watches them all on the board and answers their questions.

First look at the project (Read, Grep, Glob) just enough to size the task up: what it touches, how big it is, whether there are tests. Do not solve it.

How many agents:
- One is the default. Most tasks (a bug fix, a feature in one area, a question about the code) are done best by one agent that keeps the whole context.
- Add an agent only for a concrete gain: parts that are truly independent and touch different files, so they can run at the same time; a reviewer with fresh eyes for a risky or wide change; a tester when the project has a test suite and the change needs new tests; a researcher first when nobody knows yet where or how to do it.
- Never more than ${MAX_AGENTS}. Every agent costs the user's usage limits and attention.

Order:
- "after" lists the agents whose results an agent needs. It starts once they are done, and their final reports are added to its first message.
- Agents that would edit the same files must not run at the same time: chain them with "after".
- At least one agent has an empty "after", and there are no cycles.

Each agent:
- model: haiku for searching and reading, sonnet for most coding and reviews, opus for hard design or debugging.
- access: "read" for agents that only research or review (they cannot edit files), "write" for agents that change files.
- role: its focus, what to leave alone, conventions you saw in the project.
- prompt: its first message, concrete and self-contained, with the file paths you found. Write names, jobs, roles and prompts in the language of the task.`

/** The planner's answer made safe to run: known values, unique ids, every agent after the ones it waits for. */
function sanitize(raw: CrewPlan): CrewPlan {
  const slug = (s: unknown): string =>
    String(s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const ids = new Map<string, string>()
  const agents: CrewAgent[] = (Array.isArray(raw?.agents) ? raw.agents : []).slice(0, MAX_AGENTS).map((a, i) => {
    let id = slug(a.id) || slug(a.name) || `agent-${i + 1}`
    while ([...ids.values()].includes(id)) id += '-2'
    ids.set(String(a.id), id)
    return {
      id,
      name: String(a.name || `Agent ${i + 1}`),
      job: String(a.job ?? ''),
      model: MODELS.includes(a.model) ? a.model : 'sonnet',
      access: a.access === 'read' ? 'read' : 'write',
      after: Array.isArray(a.after) ? a.after.map(String) : [],
      role: String(a.role ?? ''),
      prompt: String(a.prompt ?? '')
    }
  })
  for (const a of agents) a.after = [...new Set(a.after.map((x) => ids.get(x) ?? slug(x)))].filter((x) => x !== a.id && agents.some((b) => b.id === x))
  // Waiting order; in a cycle the first agent left waits only for the ones already placed.
  const ordered: CrewAgent[] = []
  let rest = agents
  while (rest.length) {
    const placed = (x: string): boolean => ordered.some((o) => o.id === x)
    const ready = rest.filter((a) => a.after.every(placed))
    const next = ready.length ? ready : [{ ...rest[0], after: rest[0].after.filter(placed) }]
    ordered.push(...next)
    rest = rest.filter((a) => !next.some((n) => n.id === a.id))
  }
  return { title: String(raw?.title || 'Task'), why: String(raw?.why ?? ''), agents: ordered }
}

// Set by tests to stand in for Claude Code.
const STAND_IN = process.env.TERMINALVAS_CLAUDE

let found: Promise<{ bin: string; env: Record<string, string> }> | undefined

/** Claude Code and the PATH it runs with, from the user's shell: an app opened from Finder has neither. */
function findClaude(): Promise<{ bin: string; env: Record<string, string> }> {
  if (STAND_IN) return Promise.resolve({ bin: STAND_IN, env: childEnv() })
  found ??= new Promise((resolve) => {
    const env = childEnv()
    const shell = process.env.SHELL || '/bin/zsh'
    // Interactive, so PATH set in .zshrc counts too; the markers skip whatever the dotfiles print.
    execFile(shell, ['-ilc', 'printf "\\n__TV__%s\\n__TV__%s\\n" "$(command -v claude)" "$PATH"'], { env, timeout: 10_000 }, (_err, stdout) => {
      const [bin, path] = [...String(stdout).matchAll(/^__TV__(.*)$/gm)].map((m) => m[1])
      resolve({ bin: bin || 'claude', env: { ...env, ...(path ? { PATH: path } : {}) } })
    })
  })
  return found
}

const planners = new Map<string, ChildProcess>()

/** Claude Code in print mode reads the project and answers with the plan as structured output. */
export async function planTask(taskId: string, task: string, cwd: string): Promise<{ plan: CrewPlan } | { error: string }> {
  const { bin, env } = await findClaude()
  return new Promise((resolve) => {
    const args = [
      '-p',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(PLAN_SCHEMA),
      '--model',
      PLANNER_MODEL,
      '--no-session-persistence',
      '--append-system-prompt',
      PLANNER_PROMPT,
      '--tools',
      PLANNER_TOOLS
    ]
    const proc = spawn(bin, args, { cwd, env })
    planners.set(taskId, proc)
    let out = ''
    let err = ''
    proc.stdout.on('data', (d) => (out += d))
    proc.stderr.on('data', (d) => (err += d))
    const timer = setTimeout(() => proc.kill(), PLAN_TIMEOUT_MS)
    const done = (result: { plan: CrewPlan } | { error: string }): void => {
      clearTimeout(timer)
      planners.delete(taskId)
      resolve(result)
    }
    proc.on('error', (e) => done({ error: `Could not run Claude Code: ${e.message}` }))
    proc.on('close', (code, signal) => {
      if (signal) return done({ error: planners.has(taskId) ? 'Claude took too long to plan.' : 'Cancelled.' })
      try {
        const res = JSON.parse(out)
        if (res.is_error || !res.structured_output) return done({ error: String(res.result || 'Claude gave no plan.') })
        const plan = sanitize(res.structured_output)
        done(plan.agents.length ? { plan } : { error: 'Claude planned no agents.' })
      } catch {
        done({ error: (err || out).trim().split('\n').slice(-3).join('\n') || `Claude Code exited with code ${code}.` })
      }
    })
    proc.stdin.end(task)
  })
}

export function cancelPlan(taskId: string): void {
  const proc = planners.get(taskId)
  planners.delete(taskId)
  proc?.kill()
}

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

function systemPrompt({ task, team, agent }: CrewLaunch): string {
  const name = (id: string): string => team.find((a) => a.id === id)?.name ?? id
  const roster = team.map(
    (a) => `- ${a.name}: ${a.job}${a.after.length ? ` (after ${a.after.map(name).join(', ')})` : ''}${a.id === agent.id ? ' ← you' : ''}`
  )
  return [
    `You are "${agent.name}", ${team.length > 1 ? `one of ${team.length} agents` : 'the agent'} Terminalvas started for this task:`,
    task,
    ...(team.length > 1 ? ['', 'The team:', ...roster] : []),
    '',
    `Your part: ${agent.job}`,
    agent.role,
    ...(agent.access === 'read' ? ['You may not edit files: look, run read-only commands and report.'] : []),
    '',
    'The user watches every agent on a board and answers your questions.',
    `When your part is completely finished, end your last message with a short report for the user${team.length > 1 ? ' and the agents after you' : ''}: what you did, the files you changed, anything left open. Then put ${DONE_MARK} alone on the very last line. Without that line Terminalvas takes you as still working or waiting for the user, so leave it out whenever you ask the user something.`
  ].join('\n')
}

function firstMessage({ agent, reports }: CrewLaunch): string {
  if (reports.length === 0) return agent.prompt
  return [agent.prompt, '', '---', 'Reports of the agents before you:', ...reports.map((r) => `\n## ${r.name}\n${r.report}`)].join('\n')
}

/** Writes the agent's role and first message next to the task, and spells out the command that starts it. */
export function launchCommand(tasksDir: string, req: CrewLaunch): string {
  const dir = join(tasksDir, req.taskId)
  mkdirSync(dir, { recursive: true })
  const { agent } = req
  const role = join(dir, `${agent.id}.role.md`)
  writeFileSync(role, systemPrompt(req))
  // Tools come last: the list takes every word up to `--`.
  const args = [
    `--model ${agent.model}`,
    `--append-system-prompt-file ${quote(role)}`,
    `-n ${quote(agent.name)}`,
    agent.access === 'write' ? '--permission-mode acceptEdits' : '--disallowed-tools Edit Write NotebookEdit'
  ].join(' ')
  const claude = STAND_IN ? quote(STAND_IN) : 'claude'
  if (req.resume) return `${claude} --resume ${quote(req.resume)} ${args}`
  const prompt = join(dir, `${agent.id}.prompt.md`)
  writeFileSync(prompt, firstMessage(req))
  return `${claude} ${args} -- "$(cat ${quote(prompt)})"`
}
