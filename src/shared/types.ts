import type { RemoteBoard, RemoteState, RendererAction } from './remote'

export type PresetId = 'shell' | 'claude' | 'codex' | 'gemini'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface NodeBase extends Rect {
  id: string
  z: number
  /** Group whose frame the node was dropped into; the group moves it along. */
  groupId?: string
}

export interface TerminalNode extends NodeBase {
  kind: 'terminal'
  preset: PresetId
  /** Working directory to (re)spawn the shell in; refreshed from the live process on save. */
  cwd?: string
  /** Last name a program gave the terminal (Claude Code's session topic); outlives the program and relaunches. */
  title?: string
  /** Claude Code session last seen running in the terminal; Resume continues exactly this one. */
  claudeSession?: string
  /** Claude was running in it when the board was saved, so a relaunch resumes it straight away. */
  resumeClaude?: boolean
  /** Date.now() when Claude finished a turn here that the user has not looked at yet. */
  unreadSince?: number
  /** One of the agents Claude picked for a task (see crew.ts). */
  crew?: CrewMember
}

export interface NoteNode extends NodeBase {
  kind: 'note'
  text: string
}

/** A live page from a local dev server, opened next to the terminal that serves it. */
export interface WebNode extends NodeBase {
  kind: 'web'
  url: string
}

export type BoardNode = TerminalNode | NoteNode | WebNode

/** A labelled frame on the canvas; dragging its header carries its member nodes. */
export interface Group extends Rect {
  id: string
  name: string
  color: string
  /** Folder that terminals created in the group start in. */
  cwd?: string
  /** The group holds the agents Claude picked for this task. */
  task?: { id: string; text: string }
}

/** An agent Claude planned for a task: its own Claude Code session in its own terminal. */
export interface CrewAgent {
  /** Short slug that other agents' `after` refers to. */
  id: string
  name: string
  /** One line on what it does, for the board. */
  job: string
  model: 'opus' | 'sonnet' | 'haiku'
  /** read: looks, researches or reviews, may not edit files; write: edits files without asking. */
  access: 'read' | 'write'
  /** Agents whose reports it needs: it starts once they are done. */
  after: string[]
  /** How it should work; added to its system prompt. */
  role: string
  /** Its first message. */
  prompt: string
}

/** What Claude decided a task needs; often a single agent. */
export interface CrewPlan {
  /** A few words naming the task, for its group. */
  title: string
  /** Why this team, or why one agent is enough. */
  why: string
  /** In an order where every agent comes after the ones it waits for. */
  agents: CrewAgent[]
}

export interface CrewMember {
  taskId: string
  agent: CrewAgent
  /** Date.now() when its Claude was started; unset while it waits for the agents before it. */
  startedAt?: number
  /** Date.now() when it reported its part finished. */
  doneAt?: number
  /** Its final message, passed on to the agents after it. */
  report?: string
}

export interface CrewLaunch {
  taskId: string
  /** The task in the user's words. */
  task: string
  team: CrewAgent[]
  agent: CrewAgent
  /** Final reports of the agents it waited for. */
  reports: Array<{ name: string; report: string }>
  /** Picks this conversation back up instead of starting with the first message. */
  resume?: string
}

export interface Viewport {
  x: number
  y: number
  zoom: number
}

export interface Workspace {
  id: string
  name: string
  viewport: Viewport
  nodes: BoardNode[]
  groups: Group[]
}

export interface BoardState {
  version: 1
  activeWorkspaceId: string
  workspaces: Workspace[]
}

export interface PtyAttachOptions {
  id: string
  cols: number
  rows: number
  cwd?: string
  /** Typed into the shell right after spawn (e.g. `claude`). Ignored when the session already exists. */
  command?: string
}

export interface PtyAttachResult {
  /** Output produced so far, so a re-mounted view can rebuild its screen. */
  replay: string
  /** Stream offset at which `replay` ends; live chunks with `end <= replayEnd` are already in it. */
  replayEnd: number
  exitCode: number | null
}

export interface PtyDataEvent {
  id: string
  data: string
  end: number
}

export interface PtyExitEvent {
  id: string
  exitCode: number
}

/** Claude Code hook events a terminal's agent reports (see claude-hooks.ts). */
export type AgentEventName = 'SessionStart' | 'UserPromptSubmit' | 'PostToolUse' | 'Notification' | 'Stop' | 'SessionEnd'

export interface AgentEvent {
  /** Node id of the terminal the agent runs in. */
  id: string
  event: AgentEventName
  sessionId?: string
  /** UserPromptSubmit: what was asked. */
  prompt?: string
  /** Notification: what Claude is waiting for. */
  message?: string
  notificationType?: string
  /** PostToolUse: the Bash command Claude ran ended a test run, which passed or failed. */
  tests?: 'pass' | 'fail'
}

/** What a Claude session is about, from its transcript. */
export interface ClaudeDigest {
  prompt?: string
  /** Latest text Claude wrote: the answer, or what it is doing mid-turn. */
  reply?: string
  /** When the transcript was last written (ms). */
  updatedAt?: number
}

export interface LimitWindow {
  /** 0–100. */
  usedPercentage: number
  /** Unix seconds when the window starts over. */
  resetsAt: number
}

/** Claude subscription limits, as Claude Code's status line last reported them. */
export interface ClaudeLimits {
  fiveHour?: LimitWindow
  sevenDay?: LimitWindow
  /** Date.now() of that report. */
  updatedAt: number
}

export interface NotifyRequest {
  kind: 'done' | 'waiting'
  title: string
  body: string
  /** Clicking the notification flies to this node. */
  nodeId: string
}

/** How a Claude terminal is doing, as its mascot shows it. */
export type AgentMood = 'working' | 'waiting' | 'done' | 'idle' | 'sleeping' | 'away'

/** One Claude terminal as the notch island lists it. */
export interface NotchItem {
  id: string
  name: string
  mood: AgentMood
  prompt?: string
  /** Its group's color. */
  hat?: string
  /** Claude is running in it, so keys typed there reach Claude rather than the shell. */
  live: boolean
  /** While it waits: what Claude asked, e.g. "Claude needs your permission to use Bash". */
  ask?: string
}

/** Answering Claude from the notch: its permission prompt, or a new prompt. */
export type NotchAnswer = { kind: 'allow' } | { kind: 'deny' } | { kind: 'reply'; text: string }

export type MenuCommand =
  | 'new-terminal'
  | 'new-note'
  | 'close-node'
  | 'clear-terminal'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'zoom-fit'
  | 'focus-next'
  | 'focus-prev'
  | 'new-workspace'
  | 'new-group'
  | 'update-from-source'
  | 'new-task'
  | `new-agent:${PresetId}`

export interface UpdateStatus {
  /** `npm run app` installed a newer build, or a newer release was downloaded; restarting switches to it. */
  ready: boolean
  /** Source checkout the installed app was built from, while it is still there to rebuild from. */
  sourceDir: string | null
  /** Version of the downloaded release that a restart installs. */
  version?: string
}

/** First run: whether to ask before connecting Claude Code, and whether `claude` is installed. */
export interface OnboardingState {
  /** The welcome hasn't been answered yet. */
  needed: boolean
  /** Terminalvas's hooks are in Claude Code's settings. */
  connected: boolean
  /** Where the login shell finds `claude`; null when it doesn't. */
  claudePath: string | null
}

export interface GitFile {
  path: string
  /** A added, M modified, D deleted, R renamed, U conflicted, ? new (untracked). */
  code: 'A' | 'M' | 'D' | 'R' | 'U' | '?'
}

export interface GitStatus {
  /** Null on a detached HEAD. */
  branch: string | null
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
  /** More files changed than listed. */
  truncated: boolean
}

export type GitAction = { kind: 'commit'; message: string } | { kind: 'push' } | { kind: 'pull' }

export interface GitActionResult {
  ok: boolean
  output: string
}

export interface TerminalvasApi {
  platform: NodeJS.Platform
  pty: {
    attach(opts: PtyAttachOptions): Promise<PtyAttachResult>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    kill(id: string): Promise<void>
    restart(opts: PtyAttachOptions): Promise<PtyAttachResult>
    hasChildren(id: string): Promise<boolean>
    cwds(ids: string[]): Promise<Record<string, string>>
    /** Ids of the Claude Code sessions running in these terminals, keyed by node id. */
    claudeSessions(ids: string[]): Promise<Record<string, string>>
    onData(cb: (e: PtyDataEvent) => void): () => void
    onExit(cb: (e: PtyExitEvent) => void): () => void
  }
  state: {
    load(): Promise<BoardState | null>
    save(state: BoardState): void
  }
  update: {
    status(): Promise<UpdateStatus>
    restart(): void
    onStatus(cb: (status: UpdateStatus) => void): () => void
  }
  /** Remote access from paired phones. */
  remote: {
    state(): Promise<RemoteState | null>
    enable(on: boolean): Promise<RemoteState | null>
    /** Shows a QR code a phone can pair with, for five minutes. */
    pair(): Promise<RemoteState | null>
    cancelPair(): void
    forget(deviceId: string): void
    onState(cb: (s: RemoteState) => void): () => void
    /** Board window: what phones see. */
    publishBoard(board: RemoteBoard): void
    /** Board window: a board change a phone asked for; answer with done(). */
    onDo(cb: (req: { id: number; action: RendererAction }) => void): () => void
    done(id: number, result: unknown, error?: string): void
  }
  onboarding: {
    get(): Promise<OnboardingState>
    /** Adds the hooks (connect) or leaves Claude Code's settings alone (skip); either way the welcome is answered. */
    answer(connect: boolean): Promise<OnboardingState>
    /** The menu asked to show the welcome again. */
    onShow(cb: () => void): () => void
  }
  git: {
    /** Null when the folder isn't in a git repository. */
    status(dir: string): Promise<GitStatus | null>
    run(dir: string, action: GitAction): Promise<GitActionResult>
  }
  claude: {
    onEvent(cb: (e: AgentEvent) => void): () => void
    /** Keyed by session id; sessions without a transcript are left out. */
    digests(sessionIds: string[]): Promise<Record<string, ClaudeDigest>>
    /** Null until a status line has reported them, ever. */
    limits(): Promise<ClaudeLimits | null>
    onLimits(cb: (l: ClaudeLimits) => void): () => void
  }
  /** Tasks Claude splits into agents of its choosing. */
  crew: {
    /** Claude reads the folder and decides which agents the task needs. */
    plan(taskId: string, task: string, cwd: string): Promise<{ plan: CrewPlan } | { error: string }>
    /** Stops a plan still being made. */
    cancel(taskId: string): void
    /** Writes an agent's role and first message to files; resolves to the command that starts it. */
    launch(req: CrewLaunch): Promise<string>
    /** Everything Claude wrote in its latest message in a session, as written. */
    lastReply(sessionId: string): Promise<string | null>
  }
  /** `caffeinate -d` while on: the Mac and its display stay awake. */
  awake: {
    /** Resolves to whether it is on now. */
    set(on: boolean): Promise<boolean>
    get(): Promise<boolean>
    onChange(cb: (on: boolean) => void): () => void
  }
  /** Says it aloud (macOS `say`, Milena). */
  speak(text: string): void
  /** Animates the Dock icon through these PNG data URLs; an empty list puts the app icon back. */
  dockFrames(frames: string[], frameMs: number): void
  /** Shown on the notch island when it is on, else as a macOS notification; a click flies to the node. */
  notify(req: NotifyRequest): void
  notch: {
    /** Board window: the Claude terminals the island lists. */
    publish(items: NotchItem[]): void
    /** Notch window */
    onItems(cb: (items: NotchItem[]) => void): () => void
    onToast(cb: (toast: NotifyRequest) => void): () => void
    /** Brings the board forward on this node. */
    pick(nodeId: string): void
    /** Catch the mouse (over the island) or let it through to whatever is underneath. */
    setInteractive(on: boolean): void
    /** Lets the island take the keyboard while a reply is typed in it. */
    setTyping(on: boolean): void
    answer(nodeId: string, answer: NotchAnswer): void
  }
  /** Number on the Dock icon; 0 clears it. */
  setBadge(count: number): void
  onGoTo(cb: (nodeId: string) => void): () => void
  confirm(message: string, detail?: string): Promise<boolean>
  /** Where a dropped file lives on disk ('' for one that isn't a file on disk). */
  pathForFile(file: File): string
  /** Opens the first of these paths that exists (relative ones from cwd) with its default app; resolves to it, or null. */
  openFile(candidates: string[], cwd?: string): Promise<string | null>
  /** Native folder picker; null when cancelled. */
  pickFolder(message: string, defaultPath?: string): Promise<string | null>
  openExternal(url: string): void
  onMenu(cb: (cmd: MenuCommand) => void): () => void
}
