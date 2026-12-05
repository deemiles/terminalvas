import type { AgentMood, ClaudeLimits, CrewPlan, GitAction, GitActionResult, GitStatus, NotchAnswer, PresetId } from './types'

// What a paired phone sees and can do (remote/PROTOCOL.md). Everything travels as JSON inside the
// encrypted channel: requests { id, m, p } answered by { id, r } or { id, e }, and events { ev, d }.

export interface RemoteTerminal {
  id: string
  /** The Claude Code session it runs (or ran): its chat. */
  session?: string
  name: string
  preset: PresetId
  groupId?: string
  cwd?: string
  /** busy / idle / attention / exited, from the output. */
  status: 'busy' | 'idle' | 'attention' | 'exited'
  /** How its Claude is doing; unset for a terminal with no Claude. */
  mood?: AgentMood
  /** Claude is running in it right now. */
  live: boolean
  /** While Claude waits: what it asked. */
  ask?: string
  prompt?: string
  /** Claude finished a turn here that nobody has looked at yet. */
  unread: boolean
}

export interface ChatTool {
  name: string
  /** doc, pencil, terminal, search, globe, agent, list, tool */
  icon: string
  /** One line: "Edited src/app.ts", "npm test". */
  title: string
  /** Opened: the command, the change, the plan. */
  detail?: string
  output?: string
  status: 'running' | 'ok' | 'error'
}

/** One entry in a Claude session as the phone shows it. */
export interface ChatItem {
  id: string
  /** user: what was asked; assistant: what Claude wrote; tool: a tool it used; note: interrupted, a slash command. */
  kind: 'user' | 'assistant' | 'tool' | 'note'
  text?: string
  tool?: ChatTool
  at?: number
}

export interface RemoteGroup {
  id: string
  name: string
  color: string
  cwd?: string
}

export interface RemoteWorkspace {
  id: string
  name: string
  groups: RemoteGroup[]
  terminals: RemoteTerminal[]
}

export interface RemoteBoard {
  activeWorkspaceId: string
  workspaces: RemoteWorkspace[]
}

/** Answer to term.open: the screen so far, then `out` events from `end` on. */
export interface RemoteTermOpen {
  replay: string
  end: number
  cols: number
  rows: number
  exited: boolean
}

export interface RemoteCreate {
  preset: PresetId
  workspaceId?: string
  groupId?: string
  cwd?: string
  /** Typed into the new shell instead of the preset's command. */
  command?: string
}

/** Every method a phone can call, with its params and result. */
export interface RemoteMethods {
  'board.get': { p: Record<string, never>; r: RemoteBoard }
  'chat.open': { p: { id: string }; r: { session: string | null; items: ChatItem[] } }
  'chat.close': { p: { id: string }; r: null }
  'chat.send': { p: { id: string; text: string }; r: null }
  'term.open': { p: { id: string }; r: RemoteTermOpen }
  'term.close': { p: { id: string }; r: null }
  'term.input': { p: { id: string; data: string }; r: null }
  'term.create': { p: RemoteCreate; r: { id: string } }
  'term.kill': { p: { id: string }; r: null }
  'term.resume': { p: { id: string }; r: null }
  'claude.answer': { p: { id: string; answer: NotchAnswer }; r: null }
  'awake.get': { p: Record<string, never>; r: boolean }
  'awake.set': { p: { on: boolean }; r: boolean }
  'limits.get': { p: Record<string, never>; r: ClaudeLimits | null }
  'git.status': { p: { dir: string }; r: GitStatus | null }
  'git.run': { p: { dir: string; action: GitAction }; r: GitActionResult }
  'fs.dirs': { p: { path?: string }; r: { path: string; dirs: string[] } }
  'task.plan': { p: { text: string; cwd: string }; r: { taskId: string; plan: CrewPlan } }
  'task.start': { p: { taskId: string; text: string; cwd: string; plan: CrewPlan; dropped: string[] }; r: { groupId: string } }
}

export type RemoteMethod = keyof RemoteMethods

/** Events the Mac pushes. */
export interface RemoteEvents {
  board: RemoteBoard
  out: { id: string; data: string; end: number }
  /** New or updated items of an open chat. */
  chat: { id: string; items: ChatItem[] }
  exit: { id: string; code: number }
  awake: boolean
  limits: ClaudeLimits
}

/** The renderer runs the board-changing methods; main asks it with these. */
export type RendererAction =
  | { kind: 'create'; req: RemoteCreate }
  | { kind: 'kill'; id: string }
  | { kind: 'resume'; id: string }
  | { kind: 'task'; taskId: string; text: string; cwd: string; plan: CrewPlan; dropped: string[] }

/** Shown on the Mac: remote access settings and who is connected. */
export interface RemoteState {
  enabled: boolean
  /** Name the phone shows for this Mac. */
  name: string
  port: number | null
  devices: Array<{ id: string; name: string; pairedAt: number; lastSeen?: number; connected: boolean }>
  /** While pairing: the link the QR code holds, and until when it works. */
  pairing?: { url: string; expires: number }
  error?: string
}
