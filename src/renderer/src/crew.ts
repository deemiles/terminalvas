import type { CrewLaunch, CrewMember, CrewPlan, Group, Rect, TerminalNode } from '@shared/types'
import { finalReport } from '@shared/crew'
import { newId } from './ids'
import { activeWorkspace, GROUP_PAD, useBoard } from './store'
import { freshNodes, terminals } from './runtime'
import { createNode, GROUP_COLORS, SIZES, snap } from './commands'
import { revealNode, worldCenter } from './viewport'
import { closeComposer, useComposer } from './composer'

// The Stop hook can reach us before the transcript has the message that ended the turn.
const REPLY_RETRY_MS = 1000

const allTerminals = (): TerminalNode[] =>
  useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .filter((n): n is TerminalNode => n.kind === 'terminal')

const findTerminal = (id: string): TerminalNode | undefined => allTerminals().find((n) => n.id === id)

/** A task's agents, in the order Claude planned them. */
export const teamOf = (taskId: string): TerminalNode[] => allTerminals().filter((n) => n.crew?.taskId === taskId)

const taskText = (taskId: string): string =>
  useBoard
    .getState()
    .workspaces.flatMap((w) => w.groups)
    .find((g) => g.task?.id === taskId)?.task?.text ?? ''

function setCrew(id: string, patch: Partial<CrewMember>): void {
  const node = findTerminal(id)
  if (node?.crew) useBoard.getState().updateNode(id, { crew: { ...node.crew, ...patch } })
}

function launchRequest(node: TerminalNode, resume?: string): CrewLaunch {
  const crew = node.crew!
  const team = teamOf(crew.taskId).map((n) => n.crew!)
  return {
    taskId: crew.taskId,
    task: taskText(crew.taskId),
    team: team.map((m) => m.agent),
    agent: crew.agent,
    reports: team
      .filter((m) => crew.agent.after.includes(m.agent.id) && m.report !== undefined)
      .map((m) => ({ name: m.agent.name, report: m.report! })),
    resume
  }
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The frame moved right until it covers nothing on the board. */
function freeSpot(r: Rect): Rect {
  const ws = activeWorkspace()
  const taken: Rect[] = [...ws.nodes, ...ws.groups]
  let spot = { ...r, x: snap(r.x), y: snap(r.y) }
  for (let i = 0; i < 50; i++) {
    const hit = taken.filter((t) => overlaps(spot, t))
    if (hit.length === 0) break
    spot = { ...spot, x: snap(Math.max(...hit.map((t) => t.x + t.w)) + GROUP_PAD * 2) }
  }
  return spot
}

export interface TaskStart {
  plan?: CrewPlan
  text: string
  cwd?: string
  at?: { x: number; y: number }
  taskId?: string
  dropped: string[]
}

/**
 * Puts the planned agents on the board as a group and starts the ones that wait for nobody; resolves to the
 * group. The task box's plan by default, or one planned elsewhere (from a phone).
 */
export async function startTask(input?: TaskStart): Promise<string | undefined> {
  const { plan, text, cwd, at, taskId, dropped } = input ?? useComposer.getState()
  if (!plan || !taskId || !cwd) return
  const agents = plan.agents
    .filter((a) => !dropped.includes(a.id))
    .map((a) => ({ ...a, after: a.after.filter((id) => !dropped.includes(id)) }))
  if (agents.length === 0) return
  if (!input) closeComposer(true)
  const task = text.trim()

  // Left to right in the order they run: an agent's column is one past the last agent it waits for.
  const column = new Map<string, number>()
  for (const a of agents) column.set(a.id, Math.max(0, ...a.after.map((id) => column.get(id)! + 1)))
  const cols = Math.max(...column.values()) + 1
  const stack = (col: number): string[] => agents.filter((a) => column.get(a.id) === col).map((a) => a.id)
  const rows = Math.max(...Array.from({ length: cols }, (_, c) => stack(c).length))
  const { w, h } = SIZES.terminal
  const width = cols * w + (cols + 1) * GROUP_PAD
  const height = rows * h + (rows + 1) * GROUP_PAD
  const c = at ?? worldCenter()
  const frame = freeSpot({ x: c.x - width / 2, y: c.y - height / 2, w: width, h: height })

  const ws = activeWorkspace()
  const group: Group = {
    id: newId('grp'),
    name: plan.title,
    color: GROUP_COLORS[ws.groups.length % GROUP_COLORS.length],
    ...frame,
    cwd,
    task: { id: taskId, text: task }
  }
  useBoard.getState().addGroup(group, [])
  const commands = await Promise.all(
    agents.map((agent) => (agent.after.length ? '' : window.api.crew.launch({ taskId, task, team: agents, agent, reports: [] })))
  )
  const now = Date.now()
  const ids = agents.map((agent, i) => {
    const col = column.get(agent.id)!
    const x = frame.x + GROUP_PAD + col * (w + GROUP_PAD)
    const y = frame.y + GROUP_PAD + stack(col).indexOf(agent.id) * (h + GROUP_PAD)
    const crew: CrewMember = { taskId, agent, ...(agent.after.length ? {} : { startedAt: now }) }
    return createNode('terminal', 'claude', { at: { x: x + w / 2, y: y + h / 2 }, groupId: group.id, cwd, command: commands[i], title: agent.job, crew }).id
  })
  useBoard.getState().focusNode(ids[0])
  revealNode(activeWorkspace().groups.find((g) => g.id === group.id) ?? group)
  return group.id
}

/** Starts an agent's Claude with its role, model and first message, the reports it waited for included. */
export async function startAgent(id: string): Promise<void> {
  const node = findTerminal(id)
  if (!node?.crew || node.crew.startedAt) return
  setCrew(id, { startedAt: Date.now() })
  const command = await window.api.crew.launch(launchRequest(node))
  // A terminal not drawn yet types it when its shell starts; in a running one, Ctrl-U first clears whatever was typed.
  if (terminals.has(id)) window.api.pty.write(id, `\x15${command}\r`)
  else freshNodes.set(id, command)
}

/** Records an agent's part as done and starts whoever was waiting for it. */
function finish(id: string, report: string): void {
  const node = findTerminal(id)
  if (!node?.crew || node.crew.doneAt) return
  setCrew(id, { doneAt: Date.now(), report })
  startReady(node.crew.taskId)
}

/** Starts the agents of a task whose turn has come. One whose terminal was closed counts as done. */
function startReady(taskId: string): void {
  const team = teamOf(taskId)
  const done = (agentId: string): boolean => {
    const m = team.find((n) => n.crew!.agent.id === agentId)
    return !m || !!m.crew!.doneAt
  }
  for (const n of team) if (!n.crew!.startedAt && n.crew!.agent.after.every(done)) void startAgent(n.id)
}

/** A turn ended in an agent's terminal: if its message ends with the done line, its part is finished. */
export async function crewStopped(id: string, sessionId?: string): Promise<void> {
  const crew = findTerminal(id)?.crew
  if (!crew || crew.doneAt || !sessionId) return
  const read = async (): Promise<string | null> => finalReport((await window.api.crew.lastReply(sessionId)) ?? '')
  let report = await read()
  if (report === null) {
    await new Promise((r) => setTimeout(r, REPLY_RETRY_MS))
    report = await read()
  }
  if (report !== null) finish(id, report)
}

/** Passes the agent's latest message on as its report, without waiting for the done line. */
export async function handOff(id: string): Promise<void> {
  const session = findTerminal(id)?.claudeSession
  const reply = (session && (await window.api.crew.lastReply(session))) || ''
  finish(id, finalReport(reply) ?? reply)
}

/** After a relaunch: agents whose turn came while the app was closed. */
export function startWaiting(): void {
  for (const taskId of new Set(allTerminals().flatMap((n) => (n.crew ? [n.crew.taskId] : [])))) startReady(taskId)
}

/** Picks an agent's conversation back up with its role, model and access. */
export function resumeAgentCommand(node: TerminalNode): Promise<string> {
  return window.api.crew.launch(launchRequest(node, node.claudeSession))
}
