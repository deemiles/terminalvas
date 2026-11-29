import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent, AgentEventName } from '@shared/types'
import { testOutcome } from '@shared/tests'
import { CLAUDE_DIR } from './claude-logs'

const EVENTS: AgentEventName[] = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd']

// Set only in terminals Terminalvas spawned, so the hook does nothing in any other terminal.
const URL_VAR = 'TERMINALVAS_HOOK_URL'

// Output goes to /dev/null: Claude adds what SessionStart and UserPromptSubmit hooks print to its context.
const hookCommand = (event: AgentEventName): string =>
  `[ -n "$${URL_VAR}" ] && curl -s -m 2 --data-binary @- "$${URL_VAR}&event=${event}" >/dev/null 2>&1; exit 0`

interface HookEntry {
  type?: string
  command?: string
}
interface HookGroup {
  matcher?: string
  hooks?: HookEntry[]
}

const isOurs = (h: HookEntry): boolean => typeof h.command === 'string' && h.command.includes(URL_VAR)

// Subscription limits only reach the status line, so the user's status line command runs through this script.
const TAP_SCRIPT = join(CLAUDE_DIR, 'terminalvas-statusline.sh')
const TAP_COMMAND = `sh "${TAP_SCRIPT}"`

function tapScript(previous: string): string {
  return [
    '#!/bin/sh',
    "# Added by Terminalvas. In its terminals this also hands Claude Code's status line input (subscription",
    '# limits) to the app; the status line configured before runs exactly as it did.',
    `# previous: ${JSON.stringify(previous)}`,
    'input=$(cat)',
    `[ -n "$${URL_VAR}" ] && { printf '%s' "$input" | curl -s -m 1 --data-binary @- "$${URL_VAR}&event=StatusLine" >/dev/null 2>&1 & }`,
    `printf '%s' "$input" | ${previous}`,
    ''
  ].join('\n')
}

/** The status line command from before the tap: noted in the script, or else in the settings backup. */
function tappedCommand(backup: string): string | null {
  try {
    const noted = readFileSync(TAP_SCRIPT, 'utf8').match(/^# previous: (.*)$/m)
    if (noted) return JSON.parse(noted[1])
  } catch {
    // Script gone; try the backup.
  }
  try {
    const old = JSON.parse(readFileSync(backup, 'utf8')).statusLine?.command
    if (typeof old === 'string' && old !== TAP_COMMAND) return old
  } catch {
    // No backup either.
  }
  return null
}

/**
 * Routes the user's own status line through the tap script; true when settings need writing. Without a
 * status line of their own there is nothing to wrap, and adding one would change what Claude shows.
 */
function tapStatusLine(settings: Record<string, unknown>, backup: string): boolean {
  const line = settings.statusLine as { type?: string; command?: string } | undefined
  if (line?.type !== 'command' || typeof line.command !== 'string' || !line.command.trim()) return false
  const previous = line.command === TAP_COMMAND ? tappedCommand(backup) : line.command
  if (previous === null) return false
  const script = tapScript(previous)
  if (!existsSync(TAP_SCRIPT) || readFileSync(TAP_SCRIPT, 'utf8') !== script) writeFileSync(TAP_SCRIPT, script)
  if (line.command === TAP_COMMAND) return false
  settings.statusLine = { ...line, command: TAP_COMMAND }
  return true
}

/**
 * Adds Terminalvas's hooks and status line tap to Claude Code's user settings, once. Everything else in the
 * file is left as it is; older versions of our own entries are replaced. A file that isn't valid JSON is
 * never touched.
 */
export function installClaudeHooks(): void {
  const file = join(CLAUDE_DIR, 'settings.json')
  let settings: Record<string, unknown> = {}
  if (existsSync(file)) {
    try {
      settings = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return
    }
  }
  const backup = `${file}.terminalvas-backup`
  const hooks = (settings.hooks ?? {}) as Record<string, HookGroup[]>
  let changed = tapStatusLine(settings, backup)
  for (const event of EVENTS) {
    const command = hookCommand(event)
    const groups = Array.isArray(hooks[event]) ? hooks[event] : []
    const ours = groups.flatMap((g) => g.hooks ?? []).filter(isOurs)
    if (ours.length === 1 && ours[0].command === command) continue
    const kept = groups
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0)
    kept.push({ ...(event === 'PostToolUse' ? { matcher: '*' } : {}), hooks: [{ type: 'command', command, timeout: 5 } as HookEntry] })
    hooks[event] = kept
    changed = true
  }
  if (!changed) return
  settings.hooks = hooks
  mkdirSync(CLAUDE_DIR, { recursive: true })
  if (existsSync(file) && !existsSync(backup)) copyFileSync(file, backup)
  writeFileSync(`${file}.tmp`, `${JSON.stringify(settings, null, 2)}\n`)
  renameSync(`${file}.tmp`, file)
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** A Bash call that ran tests: their outcome, from what the command printed. */
function bashTests(input: Record<string, unknown>): AgentEvent['tests'] {
  if (input.tool_name !== 'Bash') return undefined
  const res = input.tool_response
  const text = typeof res === 'string' ? res : res && typeof res === 'object' ? Object.values(res).filter((v) => typeof v === 'string').join('\n') : ''
  return text ? testOutcome(text) : undefined
}

interface HookHandlers {
  event(e: AgentEvent, transcriptPath?: string): void
  /** Claude Code's status line input, passed on by the tap script. */
  statusLine(input: Record<string, unknown>): void
}

/** Local endpoint the hooks post to. Each terminal gets a URL naming its node, plus a per-run token. */
export class HookServer {
  private token = randomBytes(16).toString('hex')
  private port = 0

  constructor(private on: HookHandlers) {}

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const id = url.searchParams.get('node')
      const event = url.searchParams.get('event') as AgentEventName | 'StatusLine' | null
      const known = event === 'StatusLine' || EVENTS.includes(event as AgentEventName)
      if (req.method !== 'POST' || url.searchParams.get('t') !== this.token || !id || !event || !known) {
        res.writeHead(404).end()
        return
      }
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (chunk: string) => {
        if (body.length < 1_000_000) body += chunk
      })
      req.on('end', () => {
        res.writeHead(204).end()
        let input: Record<string, unknown> = {}
        try {
          input = JSON.parse(body)
        } catch {
          // Still worth knowing the event happened.
        }
        if (event === 'StatusLine') {
          this.on.statusLine(input)
          return
        }
        this.on.event(
          {
            id,
            event,
            sessionId: str(input.session_id),
            prompt: str(input.prompt),
            message: str(input.message),
            notificationType: str(input.notification_type),
            tests: event === 'PostToolUse' ? bashTests(input) : undefined
          },
          str(input.transcript_path)
        )
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
  }

  /** Environment that points a terminal's hooks back here. */
  envFor(nodeId: string): Record<string, string> {
    return { [URL_VAR]: `http://127.0.0.1:${this.port}/hook?t=${this.token}&node=${encodeURIComponent(nodeId)}` }
  }
}

function readSettings(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** Whether Claude Code's user settings carry any of Terminalvas's hooks. */
export function claudeHooksInstalled(): boolean {
  const settings = readSettings(join(CLAUDE_DIR, 'settings.json'))
  const hooks = (settings?.hooks ?? {}) as Record<string, HookGroup[]>
  return Object.values(hooks).some((groups) => Array.isArray(groups) && groups.some((g) => (g.hooks ?? []).some(isOurs)))
}

/** Takes Terminalvas's hooks and status line tap back out, leaving the rest of the file as it is. */
export function uninstallClaudeHooks(): void {
  const file = join(CLAUDE_DIR, 'settings.json')
  const settings = readSettings(file)
  if (!settings || !existsSync(file)) return
  let changed = false
  const hooks = (settings.hooks ?? {}) as Record<string, HookGroup[]>
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    const kept = groups
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0)
    if (kept.length === groups.length && kept.every((g, i) => g.hooks.length === (groups[i].hooks ?? []).length)) continue
    changed = true
    if (kept.length > 0) hooks[event] = kept
    else delete hooks[event]
  }
  if (Object.keys(hooks).length > 0) settings.hooks = hooks
  else delete settings.hooks
  const line = settings.statusLine as { command?: string } | undefined
  if (line?.command === TAP_COMMAND) {
    const previous = tappedCommand(`${file}.terminalvas-backup`)
    if (previous) settings.statusLine = { ...line, command: previous }
    else delete settings.statusLine
    changed = true
  }
  if (!changed) return
  writeFileSync(`${file}.tmp`, `${JSON.stringify(settings, null, 2)}\n`)
  renameSync(`${file}.tmp`, file)
}
