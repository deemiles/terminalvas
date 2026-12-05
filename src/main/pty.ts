import { execFile, execFileSync } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as pty from 'node-pty'
import type { PtyAttachOptions, PtyAttachResult, PtyDataEvent, PtyExitEvent } from '@shared/types'
import { CLAUDE_DIR } from './claude-logs'

// How much raw output each session keeps for re-attaching views.
const REPLAY_LIMIT = 2_000_000
// Coalesce chunks so a chatty process doesn't flood IPC with tiny messages.
const FLUSH_MS = 4
// Output kept on quit and shown again above the new shell of a restored terminal.
const HISTORY_LIMIT = 512 * 1024
// Whatever mode the old program left on must not leak into the new shell: leave the alternate screen,
// end a synchronized update, soft-reset, and turn off mouse reporting, focus events and bracketed paste.
const HISTORY_RESET =
  '\x1b[?2026l\x1b[?1049l\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?1004l\x1b[?2004l\x1b[?25h\x1b[0m'

interface Session {
  proc: pty.IPty
  replay: string
  /** Total characters emitted since spawn — the stream offset. */
  end: number
  pending: string
  flushTimer: NodeJS.Timeout | null
  exitCode: number | null
}

export interface PtySink {
  data(e: PtyDataEvent): void
  exit(e: PtyExitEvent): void
}

export interface PtyOptions {
  /** Extra variables for one terminal's shell, e.g. where its Claude hooks report. */
  envFor(id: string): Record<string, string>
  /** Where each terminal's output is kept between runs. */
  historyDir: string
}

// Identity of whatever launched us (another terminal, an agent session). A fresh terminal must not
// inherit it: e.g. Claude Code would think it is a child session and disable transcripts. Anything the
// user sets in their dotfiles comes back because the shell starts as a login shell.
const HOST_ENV = /^(ELECTRON_|TERMINALVAS_|NODE_ENV$|NODE_OPTIONS$|CLAUDECODE$|CLAUDE_CODE_|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|CMUX_|GHOSTTY_|ITERM_|KITTY_|WEZTERM_|ALACRITTY_|VSCODE_|WT_|TERM_SESSION_ID$|TERM_PROGRAM_VERSION$|LC_TERMINAL)/

export function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || HOST_ENV.test(k)) continue
    env[k] = v
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'terminalvas'
  // Apps launched from Finder get no locale, which breaks UTF-8 in zsh.
  if (!env.LANG) env.LANG = 'en_US.UTF-8'
  return env
}

const CLAUDE_SESSIONS = join(CLAUDE_DIR, 'sessions')

function readClaudeSession(pid: number): { sessionId: string; startedAt: number } | null {
  try {
    const s = JSON.parse(readFileSync(join(CLAUDE_SESSIONS, `${pid}.json`), 'utf8'))
    return typeof s.sessionId === 'string' && typeof s.startedAt === 'number' ? s : null
  } catch {
    return null
  }
}

/** Walks each shell's process tree (from `ps -o pid=,ppid=,etime=`) for a Claude Code session. */
function findClaude(shells: Map<number, string>, ps: string): Record<string, string> {
  const now = Date.now()
  const children = new Map<number, number[]>()
  const started = new Map<number, number>()
  for (const line of ps.split('\n')) {
    const [pid, ppid, etime] = line.trim().split(/\s+/)
    if (!etime) continue
    const kids = children.get(Number(ppid)) ?? []
    kids.push(Number(pid))
    children.set(Number(ppid), kids)
    started.set(Number(pid), now - etimeMs(etime))
  }
  const result: Record<string, string> = {}
  for (const [shellPid, id] of shells) {
    // Breadth-first: the claude the user sees wins over any claude it runs itself.
    const queue = [...(children.get(shellPid) ?? [])]
    for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
      const session = readClaudeSession(pid)
      // A file left by an earlier process that had the same pid predates this one.
      if (session && session.startedAt >= started.get(pid)! - 2000) {
        result[id] = session.sessionId
        break
      }
      queue.push(...(children.get(pid) ?? []))
    }
  }
  return result
}

/** ps elapsed time, `[[dd-]hh:]mm:ss`, in milliseconds. */
function etimeMs(etime: string): number {
  const [days, clock] = etime.includes('-') ? etime.split('-') : ['0', etime]
  return (Number(days) * 86400 + clock.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)) * 1000
}

export class PtyManager {
  private sessions = new Map<string, Session>()

  constructor(
    private sink: PtySink,
    private opts: PtyOptions
  ) {}

  attach(opts: PtyAttachOptions): PtyAttachResult {
    let s = this.sessions.get(opts.id)
    if (!s) {
      s = this.spawn(opts)
    } else if (s.exitCode === null) {
      s.proc.resize(opts.cols, opts.rows)
    }
    this.flush(opts.id, s)
    return { replay: s.replay, replayEnd: s.end, exitCode: s.exitCode }
  }

  /** Output so far and size of a running or finished session, without spawning one; for remote viewers. */
  peek(id: string): { replay: string; end: number; cols: number; rows: number; exited: boolean } | null {
    const s = this.sessions.get(id)
    if (!s) return null
    this.flush(id, s)
    return { replay: s.replay, end: s.end, cols: s.proc.cols, rows: s.proc.rows, exited: s.exitCode !== null }
  }

  restart(opts: PtyAttachOptions): PtyAttachResult {
    this.kill(opts.id)
    return this.attach(opts)
  }

  write(id: string, data: string): void {
    const s = this.sessions.get(id)
    if (s && s.exitCode === null) s.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const s = this.sessions.get(id)
    if (!s || s.exitCode !== null || cols < 2 || rows < 1) return
    try {
      s.proc.resize(cols, rows)
    } catch {
      // The process may have exited between the check and the ioctl.
    }
  }

  kill(id: string): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    if (s.flushTimer) clearTimeout(s.flushTimer)
    if (s.exitCode === null) {
      try {
        s.proc.kill()
      } catch {
        // Already gone.
      }
    }
  }

  /** Writes each terminal's latest output to disk, for the next run to show. */
  saveHistory(): void {
    mkdirSync(this.opts.historyDir, { recursive: true })
    for (const [id, s] of this.sessions) {
      const out = s.replay + s.pending
      if (!out) continue
      let tail = out.slice(-HISTORY_LIMIT)
      // Begin on a line boundary rather than in the middle of an escape sequence.
      if (tail.length < out.length) tail = tail.slice(tail.indexOf('\n') + 1)
      writeFileSync(this.historyFile(id), tail)
    }
  }

  /** A closed node's output is not kept. */
  forgetHistory(id: string): void {
    rmSync(this.historyFile(id), { force: true })
  }

  private historyFile(id: string): string {
    return join(this.opts.historyDir, `${id.replace(/[^\w-]/g, '_')}.log`)
  }

  /** Last run's output with a dim marker under it, or nothing for a new terminal. */
  private history(id: string): string {
    try {
      const file = this.historyFile(id)
      const saved = readFileSync(file, 'utf8')
      const when = statSync(file).mtime.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      return `${saved}${HISTORY_RESET}\r\n\x1b[2m── restored · ${when} ──\x1b[0m\r\n`
    } catch {
      return ''
    }
  }

  liveIds(): string[] {
    return [...this.sessions].filter(([, s]) => s.exitCode === null).map(([id]) => id)
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id)
  }

  /** Kills every shell; resolves when all have exited, or after `timeoutMs`. */
  killAllAndWait(timeoutMs: number): Promise<void> {
    const exits = [...this.sessions.values()]
      .filter((s) => s.exitCode === null)
      .map((s) => new Promise<void>((resolve) => s.proc.onExit(() => resolve())))
    this.killAll()
    return Promise.race([Promise.all(exits).then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))])
  }

  /** True when something (an agent, vim, a build…) is running inside the shell. */
  hasChildren(id: string): Promise<boolean> {
    const s = this.sessions.get(id)
    if (!s || s.exitCode !== null) return Promise.resolve(false)
    return new Promise((resolve) => {
      execFile('pgrep', ['-P', String(s.proc.pid)], (err, stdout) => resolve(!err && stdout.trim().length > 0))
    })
  }

  /** Current working directories of the shells, keyed by session id (macOS/Linux via lsof). */
  async cwds(ids: string[]): Promise<Record<string, string>> {
    const pids = this.pidsFor(ids)
    if (pids.size === 0) return {}
    const out = await new Promise<string>((resolve) => {
      execFile('lsof', ['-a', '-d', 'cwd', '-p', [...pids.keys()].join(','), '-Fpn'], (_err, stdout) => resolve(stdout ?? ''))
    })
    return this.parseLsof(out, pids)
  }

  cwdsSync(ids: string[]): Record<string, string> {
    const pids = this.pidsFor(ids)
    if (pids.size === 0) return {}
    try {
      const out = execFileSync('lsof', ['-a', '-d', 'cwd', '-p', [...pids.keys()].join(','), '-Fpn'], { encoding: 'utf8', timeout: 2000 })
      return this.parseLsof(out, pids)
    } catch (e) {
      // lsof exits non-zero if any pid vanished but still prints the rest.
      const out = (e as { stdout?: string }).stdout ?? ''
      return this.parseLsof(out, pids)
    }
  }

  /**
   * Claude Code sessions running inside the shells, keyed by session id. Claude keeps
   * ~/.claude/sessions/<pid>.json current (a new id after /clear or /resume).
   */
  async claudeSessions(ids: string[]): Promise<Record<string, string>> {
    const pids = this.pidsFor(ids)
    if (pids.size === 0) return {}
    const out = await new Promise<string>((resolve) => {
      execFile('ps', ['-axo', 'pid=,ppid=,etime='], (_err, stdout) => resolve(stdout ?? ''))
    })
    return findClaude(pids, out)
  }

  /** The same, for the quit path, which cannot wait. */
  claudeSessionsSync(ids: string[]): Record<string, string> {
    const pids = this.pidsFor(ids)
    if (pids.size === 0) return {}
    try {
      return findClaude(pids, execFileSync('ps', ['-axo', 'pid=,ppid=,etime='], { encoding: 'utf8', timeout: 2000 }))
    } catch {
      return {}
    }
  }

  private pidsFor(ids: string[]): Map<number, string> {
    const pids = new Map<number, string>()
    for (const id of ids) {
      const s = this.sessions.get(id)
      if (s && s.exitCode === null) pids.set(s.proc.pid, id)
    }
    return pids
  }

  private parseLsof(out: string, pids: Map<number, string>): Record<string, string> {
    const result: Record<string, string> = {}
    let current: string | undefined
    for (const line of out.split('\n')) {
      if (line.startsWith('p')) current = pids.get(Number(line.slice(1)))
      else if (line.startsWith('n') && current) result[current] = line.slice(1)
    }
    return result
  }

  private spawn(opts: PtyAttachOptions): Session {
    // Apps started from the Dock may not get SHELL in their environment.
    const shell = process.env.SHELL || userInfo().shell || '/bin/zsh'
    const cwd = opts.cwd && existsSync(opts.cwd) ? opts.cwd : homedir()
    const proc = pty.spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols: Math.max(opts.cols, 2),
      rows: Math.max(opts.rows, 1),
      cwd,
      env: { ...childEnv(), ...this.opts.envFor(opts.id) }
    })
    const history = this.history(opts.id)
    const s: Session = { proc, replay: history, end: history.length, pending: '', flushTimer: null, exitCode: null }
    this.sessions.set(opts.id, s)

    proc.onData((data) => {
      if (this.sessions.get(opts.id) !== s) return
      s.pending += data
      if (!s.flushTimer) s.flushTimer = setTimeout(() => this.flush(opts.id, s), FLUSH_MS)
    })
    proc.onExit(({ exitCode }) => {
      if (this.sessions.get(opts.id) !== s) return
      this.flush(opts.id, s)
      s.exitCode = exitCode
      this.sink.exit({ id: opts.id, exitCode })
    })

    // The tty buffers input until the shell reads it, so this is safe before the prompt appears.
    if (opts.command) proc.write(`${opts.command}\r`)
    return s
  }

  private flush(id: string, s: Session): void {
    if (s.flushTimer) {
      clearTimeout(s.flushTimer)
      s.flushTimer = null
    }
    if (!s.pending) return
    const data = s.pending
    s.pending = ''
    s.end += data.length
    s.replay += data
    if (s.replay.length > REPLAY_LIMIT) s.replay = s.replay.slice(-Math.floor(REPLAY_LIMIT * 0.75))
    this.sink.data({ id, data, end: s.end })
  }
}
