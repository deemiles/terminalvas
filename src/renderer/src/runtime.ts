import { create } from 'zustand'
import type { Terminal } from '@xterm/xterm'
import type { TerminalNode } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { testOutcome, type TestOutcome } from '@shared/tests'
import { useBoard } from './store'
import { say } from './mascot-talk'

/** busy = producing output, idle = quiet, attention = rang the bell (agent waits for you). */
export type TermStatus = 'busy' | 'idle' | 'attention' | 'exited'

/** What Claude Code reports through its hooks; exact, unlike output-based status. */
export type AgentState = 'working' | 'waiting' | 'idle'

export interface TermRuntime {
  status: TermStatus
  title?: string
  cwd?: string
  /** A Claude Code process was seen running in the terminal (polled). */
  claude?: boolean
  /** Set by Claude Code hooks while a session is open. */
  agent?: AgentState
  /** Date.now() of the last agent state change. */
  agentSince?: number
  /** Date.now() when the current turn began. */
  workStart?: number
  /** The latest prompt, as the hook passed it. */
  prompt?: string
  /** While waiting: what Claude asked for. */
  ask?: string
  /** The latest local dev server address the terminal printed. */
  localUrl?: string
  /** A long task just finished; the mascot cheers for a moment. */
  celebrating?: boolean
  /** Quiet for a few minutes: a free Claude nods off. */
  dozing?: boolean
  /** Asleep for a long while. */
  deep?: boolean
  /** A test run just ended here; cleared after a moment. */
  tests?: TestOutcome
  exitCode?: number
}

interface RuntimeStore {
  terms: Record<string, TermRuntime>
  patch(id: string, p: Partial<TermRuntime>): void
  drop(id: string): void
}

export const useRuntime = create<RuntimeStore>()((set) => ({
  terms: {},
  patch: (id, p) =>
    set((s) => {
      const prev = s.terms[id] ?? { status: 'idle' }
      if (Object.entries(p).every(([k, v]) => prev[k as keyof TermRuntime] === v)) return s
      return { terms: { ...s.terms, [id]: { ...prev, ...p } } }
    }),
  drop: (id) =>
    set((s) => {
      const { [id]: _, ...rest } = s.terms
      return { terms: rest }
    })
}))

/** Live xterm instances, for menu commands that act on the focused terminal. */
export const terminals = new Map<string, Terminal>()

/** Shells to start with a command: nodes created this run, and restored ones that resume Claude. */
export const freshNodes = new Map<string, string | undefined>()

const BUSY_QUIET_MS = 1500
// Quiet this long and a free mascot dozes off; this long and it sleeps deeply.
const DOZE_MS = 3 * 60_000
const DEEP_SLEEP_MS = 10 * 60_000
// Output right after a keystroke is just the echo, not the process working.
const ECHO_WINDOW_MS = 200

const lastOutput = new Map<string, number>()
const lastInput = new Map<string, number>()

export function markInput(id: string): void {
  lastInput.set(id, performance.now())
}

/** Anything happening in the terminal wakes its mascot. */
export function wake(id: string): void {
  const t = useRuntime.getState().terms[id]
  if (t?.dozing || t?.deep) useRuntime.getState().patch(id, { dozing: false, deep: false })
}

export function markOutput(id: string): void {
  const now = performance.now()
  if (now - (lastInput.get(id) ?? 0) < ECHO_WINDOW_MS) return
  lastOutput.set(id, now)
  wake(id)
  const cur = useRuntime.getState().terms[id]?.status
  if (cur !== 'busy' && cur !== 'attention' && cur !== 'exited') useRuntime.getState().patch(id, { status: 'busy' })
}

// Agents announce themselves before they know what the session is about ("✳ Claude Code").
const STARTUP_TITLES = new Set(Object.values(PRESETS).map((p) => p.label))

/**
 * The part of a terminal title worth keeping as the node's name: "⠂ Fix login bug" → "Fix login bug".
 * Resets (Claude Code clears the title on exit), shell-style paths and startup titles are not names.
 */
export function sessionTitle(raw: string): string | undefined {
  if (/^\s*(~|\/|[\w.-]+@[\w.-]+:)/.test(raw)) return undefined
  const title = raw.replace(/^[^\p{L}\p{N}]+/u, '').trim()
  return title && !STARTUP_TITLES.has(title) ? title : undefined
}

/** A terminal's name in lists: what its program calls it now, else the last name it had. */
export function terminalName(node: TerminalNode, rt: TermRuntime | undefined): string {
  return (rt?.title && sessionTitle(rt.title)) || node.title || PRESETS[node.preset].label
}

/** Stores what a terminal should keep across relaunches; unchanged values don't touch the board (and its saves). */
export function remember(id: string, patch: Partial<Pick<TerminalNode, 'title' | 'claudeSession' | 'unreadSince'>>): void {
  const { workspaces, updateNode } = useBoard.getState()
  const node = workspaces.flatMap((w) => w.nodes).find((n) => n.id === id)
  if (node?.kind === 'terminal' && Object.entries(patch).some(([k, v]) => node[k as keyof TerminalNode] !== v)) {
    updateNode(id, patch)
  }
}

export function markTitle(id: string, title: string): void {
  useRuntime.getState().patch(id, { title })
  const name = sessionTitle(title)
  if (name) remember(id, { title: name })
}

// Dev servers announce where they listen ("Local: http://localhost:5173/"), often with the port in bold,
// so color codes come out first; a URL split across chunks is caught with the tail of the last one.
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}(?:\/[^\s'"<>)\]]*)?/g
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g
const URL_TAIL = 160
const urlTails = new Map<string, string>()

export function scanForLocalUrl(id: string, data: string): void {
  const text = (urlTails.get(id) ?? '') + data.replace(ESCAPES, '')
  urlTails.set(id, text.slice(-URL_TAIL))
  const found = text.match(LOCAL_URL)
  if (!found) return
  // 0.0.0.0 and [::1] are where it listens; localhost is where a page reaches it.
  const url = found[found.length - 1].replace(/0\.0\.0\.0|\[::1\]/, 'localhost').replace(/\/$/, '')
  useRuntime.getState().patch(id, { localUrl: url })
}

const TEST_REACTION_MS = 6000
// A summary can be printed more than once (a re-run, a redraw); one reaction per run is plenty.
const TEST_REACTION_GAP_MS = 8000
const lastTestReaction = new Map<string, number>()
const testTails = new Map<string, string>()

/** Confetti or a sad face for a finished test run, and the mascot says so. */
export function reactToTests(id: string, outcome: TestOutcome): void {
  const now = Date.now()
  if (now - (lastTestReaction.get(id) ?? 0) < TEST_REACTION_GAP_MS) return
  lastTestReaction.set(id, now)
  useRuntime.getState().patch(id, { tests: outcome })
  setTimeout(() => useRuntime.getState().patch(id, { tests: undefined }), TEST_REACTION_MS)
  say(id, outcome === 'pass' ? 'Тесты зелёные! 🎉' : 'Тесты упали… 😢')
}

/**
 * Test summaries a plain shell prints. Not while Claude runs there: its screen redraws would repeat old
 * output, and its own test runs arrive through the PostToolUse hook instead.
 */
export function scanForTests(id: string, data: string): void {
  const rt = useRuntime.getState().terms[id]
  if (rt?.claude || rt?.agent) return
  const text = (testTails.get(id) ?? '') + data.replace(ESCAPES, '')
  testTails.set(id, text.slice(-URL_TAIL))
  const outcome = testOutcome(text)
  if (!outcome) return
  testTails.set(id, '')
  reactToTests(id, outcome)
}

export function markBell(id: string): void {
  if (useBoard.getState().activeNodeId !== id) useRuntime.getState().patch(id, { status: 'attention' })
}

export function forgetTerminal(id: string): void {
  urlTails.delete(id)
  testTails.delete(id)
  lastOutput.delete(id)
  lastInput.delete(id)
  useRuntime.getState().drop(id)
}

setInterval(() => {
  const now = performance.now()
  const { terms, patch } = useRuntime.getState()
  for (const [id, t] of Object.entries(terms)) {
    if (t.status === 'busy' && now - (lastOutput.get(id) ?? 0) > BUSY_QUIET_MS) patch(id, { status: 'idle' })
    // Falling asleep takes quiet; waking up takes activity (see wake), so a nap isn't undone by a clock tick.
    const quietFor = (ms: number): boolean => now - (lastOutput.get(id) ?? 0) > ms && Date.now() - (t.agentSince ?? 0) > ms
    const resting = t.agent !== 'working' && t.agent !== 'waiting'
    if (resting && !t.dozing && quietFor(DOZE_MS)) patch(id, { dozing: true })
    if (resting && !t.deep && quietFor(DEEP_SLEEP_MS)) patch(id, { deep: true })
  }
}, 500)

/** The user is looking at this terminal: its finished result counts as seen. */
export function markSeen(id: string): void {
  remember(id, { unreadSince: undefined })
}

// Focusing a node acknowledges its bell, and its result if the window is in front.
useBoard.subscribe((s, prev) => {
  if (s.activeNodeId && s.activeNodeId !== prev.activeNodeId) {
    const t = useRuntime.getState().terms[s.activeNodeId]
    if (t?.status === 'attention') useRuntime.getState().patch(s.activeNodeId, { status: 'idle' })
    if (document.hasFocus()) markSeen(s.activeNodeId)
  }
})

// Coming back to the window shows whatever terminal is in focus.
window.addEventListener('focus', () => {
  const id = useBoard.getState().activeNodeId
  if (id) markSeen(id)
})

setInterval(async () => {
  const ids = useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes.filter((n) => n.kind === 'terminal').map((n) => n.id))
  if (ids.length === 0) return
  const [cwds, sessions] = await Promise.all([window.api.pty.cwds(ids), window.api.pty.claudeSessions(ids)])
  for (const [id, cwd] of Object.entries(cwds)) useRuntime.getState().patch(id, { cwd })
  for (const id of ids) {
    const live = id in sessions
    // A process that was seen and is gone took its session with it, even if no SessionEnd hook came.
    const gone = useRuntime.getState().terms[id]?.claude && !live
    useRuntime.getState().patch(id, gone ? { claude: false, agent: undefined } : { claude: live })
  }
  for (const [id, claudeSession] of Object.entries(sessions)) remember(id, { claudeSession })
}, 3000)
