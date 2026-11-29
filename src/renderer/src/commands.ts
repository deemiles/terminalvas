import type { BoardNode, CrewMember, Group, MenuCommand, PresetId, Rect, TerminalNode, Workspace } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { newId } from './ids'
import { activeWorkspace, GROUP_PAD, groupAt, useBoard } from './store'
import { forgetTerminal, freshNodes, terminals, useRuntime } from './runtime'
import { canvasRect, currentViewport, fitAll, revealNode, worldCenter, zoomBy } from './viewport'
import { useUpdate } from './update'
import { openTaskComposer } from './composer'

export const GRID = 8
export const snap = (v: number): number => Math.round(v / GRID) * GRID

export const SIZES = {
  terminal: { w: 720, h: 440 },
  note: { w: 280, h: 220 },
  web: { w: 960, h: 640 },
  group: { w: 800, h: 520 }
}

export const GROUP_COLORS = ['#7c8cff', '#5ccfe6', '#8fd18b', '#e8c56d', '#ef6b73', '#c792ea']

function isFullyVisible(n: Rect): boolean {
  const vp = currentViewport()
  const r = canvasRect()
  const left = n.x * vp.zoom + vp.x
  const top = n.y * vp.zoom + vp.y
  return left >= 0 && top >= 0 && left + n.w * vp.zoom <= r.width && top + n.h * vp.zoom <= r.height
}

interface CreateOptions {
  /** World point to center the node on; defaults to the middle of the view. */
  at?: { x: number; y: number }
  /** Joins this group whatever its frame covers; otherwise the node joins the group it lands in. */
  groupId?: string
  /** Terminals only: folder to open in, instead of the focused terminal's. */
  cwd?: string
  /** Terminals only: typed into the new shell instead of the preset's command. */
  command?: string
  /** Web nodes: the page to show. */
  url?: string
  /** Terminals only: a name to show until its program gives it one. */
  title?: string
  /** Terminals only: the task agent it runs. */
  crew?: CrewMember
}

export function createNode(
  kind: BoardNode['kind'],
  preset: PresetId = 'shell',
  { at, groupId, cwd, command, url, title, crew }: CreateOptions = {}
): BoardNode {
  const board = useBoard.getState()
  const ws = activeWorkspace(board)
  const { w, h } = SIZES[kind]
  const c = at ?? worldCenter()
  let x = snap(c.x - w / 2)
  let y = snap(c.y - h / 2)
  // Cascade instead of stacking exactly on top of an existing node.
  while (ws.nodes.some((n) => Math.abs(n.x - x) < 16 && Math.abs(n.y - y) < 16)) {
    x += 32
    y += 32
  }
  const z = Math.max(0, ...ws.nodes.map((n) => n.z)) + 1
  const id = newId(kind === 'terminal' ? 'term' : kind)
  const group = groupId ?? groupAt(ws, x + w / 2, y + h / 2)?.id

  let node: BoardNode
  if (kind === 'terminal') {
    // Open next to where you are working: in the group's folder if it has one, else the focused
    // terminal's folder, or a groupmate's when the focus is elsewhere — a group is usually one repo.
    const groupCwd = ws.groups.find((g) => g.id === group)?.cwd
    const mates = ws.nodes.filter((n) => n.kind === 'terminal' && group && n.groupId === group).map((n) => n.id)
    const source = mates.length === 0 || mates.includes(board.activeNodeId ?? '') ? board.activeNodeId : mates[0]
    const inherited = source ? useRuntime.getState().terms[source]?.cwd : undefined
    node = { id, kind, preset, x, y, w, h, z, cwd: cwd ?? groupCwd ?? inherited, groupId: group, title, crew }
    freshNodes.set(id, command ?? PRESETS[preset].command)
  } else if (kind === 'web') {
    node = { id, kind, url: url ?? 'http://localhost', x, y, w, h, z, groupId: group }
  } else {
    node = { id, kind, text: '', x, y, w, h, z, groupId: group }
  }
  board.addNode(node)
  if (group) board.fitGroup(group)
  board.focusNode(id)
  // A double-click puts the node under the cursor; keep the view still there.
  if ((!at || groupId) && !isFullyVisible(node)) revealNode(node)
  return node
}

/** Top-left of the next member's spot: right of the group's members, or its corner when empty. */
function groupSlot(ws: Workspace, g: Group, exceptId?: string): { x: number; y: number } {
  const members = ws.nodes.filter((n) => n.groupId === g.id && n.id !== exceptId)
  return {
    x: members.length ? Math.max(...members.map((n) => n.x + n.w)) + GROUP_PAD : g.x + GROUP_PAD,
    y: members.length ? Math.min(...members.map((n) => n.y)) : g.y + GROUP_PAD
  }
}

/** Appends a node to the right of a group's members; the frame grows to take it in. */
export function addToGroup(groupId: string, kind: BoardNode['kind'], preset: PresetId = 'shell'): void {
  const ws = activeWorkspace()
  const g = ws.groups.find((g) => g.id === groupId)
  if (!g) return
  const { w, h } = SIZES[kind]
  const slot = groupSlot(ws, g)
  createNode(kind, preset, { at: { x: slot.x + w / 2, y: slot.y + h / 2 }, groupId })
}

/** Shows a terminal's dev server in a page right of it, or brings up the one already showing it. */
export function openPreview(terminalId: string, url: string): void {
  const ws = activeWorkspace()
  const shown = ws.nodes.find((n) => n.kind === 'web' && n.url === url)
  if (shown) {
    useBoard.getState().focusNode(shown.id)
    if (!isFullyVisible(shown)) revealNode(shown)
    return
  }
  const source = ws.nodes.find((n) => n.id === terminalId)
  if (!source) return
  const { w, h } = SIZES.web
  const created = createNode('web', 'shell', {
    at: { x: source.x + source.w + GROUP_PAD + w / 2, y: source.y + h / 2 },
    groupId: source.groupId,
    url
  })
  if (!isFullyVisible(created)) revealNode(created)
}

/** Opens a terminal right of a node, in the same folder and group. */
export function createBeside(nodeId: string, preset: PresetId = 'shell'): void {
  const node = activeWorkspace().nodes.find((n) => n.id === nodeId)
  if (!node) return
  const { w, h } = SIZES.terminal
  const cwd = useRuntime.getState().terms[nodeId]?.cwd ?? (node.kind === 'terminal' ? node.cwd : undefined)
  const at = { x: node.x + node.w + GROUP_PAD + w / 2, y: node.y + h / 2 }
  const created = createNode('terminal', preset, { at, groupId: node.groupId, cwd })
  if (!isFullyVisible(created)) revealNode(created)
}

/** Moves a node into a group, next to its members. */
export function moveToGroup(nodeId: string, groupId: string): void {
  const ws = activeWorkspace()
  const g = ws.groups.find((g) => g.id === groupId)
  if (!g || !ws.nodes.some((n) => n.id === nodeId)) return
  const { x, y } = groupSlot(ws, g, nodeId)
  const board = useBoard.getState()
  board.updateNode(nodeId, { x: snap(x), y: snap(y), groupId })
  board.fitGroup(groupId)
  const moved = activeWorkspace().nodes.find((n) => n.id === nodeId)!
  if (!isFullyVisible(moved)) revealNode(moved)
}

/** Takes a node out of its group and sets it down right of the frame, so it no longer looks like a member. */
export function removeFromGroup(nodeId: string): void {
  const ws = activeWorkspace()
  const node = ws.nodes.find((n) => n.id === nodeId)
  const g = ws.groups.find((g) => g.id === node?.groupId)
  if (!node || !g) return
  useBoard.getState().updateNode(nodeId, { x: snap(g.x + g.w + GROUP_PAD), groupId: undefined })
  const moved = activeWorkspace().nodes.find((n) => n.id === nodeId)!
  if (!isFullyVisible(moved)) revealNode(moved)
}

/** Asks for the folder new terminals in a group open in, starting where its terminals already are. */
export async function pickGroupFolder(groupId: string): Promise<void> {
  const ws = useBoard.getState().workspaces.find((w) => w.groups.some((g) => g.id === groupId))
  const g = ws?.groups.find((g) => g.id === groupId)
  if (!ws || !g) return
  const terms = useRuntime.getState().terms
  const live = ws.nodes.filter((n) => n.groupId === groupId).map((n) => terms[n.id]?.cwd).find(Boolean)
  const dir = await window.api.pickFolder(`Folder new terminals in “${g.name}” open in`, g.cwd ?? live)
  if (dir) useBoard.getState().updateGroup(groupId, { cwd: dir })
}

/** The command that picks a terminal's agent conversation back up, if there is one. */
export function resumeCommand(node: TerminalNode): { label: string; command: string } | undefined {
  // By id when known: `claude --continue` takes the folder's latest conversation, the same one in every terminal there.
  if (node.claudeSession) return { label: PRESETS.claude.label, command: `claude --resume ${node.claudeSession}` }
  const preset = PRESETS[node.preset]
  return preset.resume ? { label: preset.label, command: preset.resume } : undefined
}

function makeGroup(r: Rect, memberIds: string[]): Group {
  const ws = activeWorkspace()
  const group: Group = {
    id: newId('grp'),
    name: `Group ${ws.groups.length + 1}`,
    color: GROUP_COLORS[ws.groups.length % GROUP_COLORS.length],
    x: snap(r.x),
    y: snap(r.y),
    w: snap(r.w),
    h: snap(r.h)
  }
  useBoard.getState().addGroup(group, memberIds)
  return group
}

/** Groups the nodes whose centers fall inside a world rect (drawn with Shift-drag). */
export function groupArea(r: Rect): void {
  const ids = activeWorkspace()
    .nodes.filter((n) => {
      const cx = n.x + n.w / 2
      const cy = n.y + n.h / 2
      return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h
    })
    .map((n) => n.id)
  makeGroup(r, ids)
}

/** Wraps the focused node in a new group, or drops an empty group in the middle of the view. */
export function newGroup(): void {
  const board = useBoard.getState()
  const node = activeWorkspace(board).nodes.find((n) => n.id === board.activeNodeId)
  if (node && !node.groupId) wrapInGroup(node.id)
  else addEmptyGroup()
}

/** Puts a node in a new group of its own. */
export function wrapInGroup(nodeId: string): void {
  const node = activeWorkspace().nodes.find((n) => n.id === nodeId)
  if (!node || node.groupId) return
  const p = GROUP_PAD
  makeGroup({ x: node.x - p, y: node.y - p, w: node.w + p * 2, h: node.h + p * 2 }, [node.id])
}

/** Drops an empty group centered on a world point, the middle of the view by default. */
export function addEmptyGroup(c = worldCenter()): void {
  const ws = activeWorkspace()
  const { w, h } = SIZES.group
  let x = snap(c.x - w / 2)
  let y = snap(c.y - h / 2)
  while (ws.groups.some((g) => Math.abs(g.x - x) < 16 && Math.abs(g.y - y) < 16)) {
    x += 32
    y += 32
  }
  const g = makeGroup({ x, y, w, h }, [])
  if (!isFullyVisible(g)) revealNode(g)
}

/** Opens a terminal in the installed app's source checkout that builds and installs the next version. */
function updateFromSource(): void {
  const dir = useUpdate.getState().sourceDir
  if (dir) createNode('terminal', 'shell', { cwd: dir, command: 'npm run app' })
}

export async function closeNode(id: string): Promise<void> {
  const node = activeWorkspace().nodes.find((n) => n.id === id)
  if (!node) return
  if (node.kind === 'terminal' && (await window.api.pty.hasChildren(id))) {
    const label = useRuntime.getState().terms[id]?.title || PRESETS[node.preset].label
    const ok = await window.api.confirm(`Close “${label}”?`, 'A process is still running in this terminal and will be stopped.')
    if (!ok) return
  }
  if (node.kind === 'terminal') {
    await window.api.pty.kill(id)
    forgetTerminal(id)
  }
  useBoard.getState().removeNode(id)
}

// What the shell would read specially in a path: escaped with a backslash, as Terminal.app does on a drop.
const SHELL_SPECIAL = /[\s'"$`!&*()[\]{};<>?|#~\\]/g

/** Types dropped files' paths into a terminal, as a paste: escaped, space-separated, ready for more. */
export function insertPaths(terminalId: string, files: File[]): void {
  const term = terminals.get(terminalId)
  const paths = files.map((f) => window.api.pathForFile(f)).filter(Boolean)
  if (!term || paths.length === 0) return
  useBoard.getState().focusNode(terminalId)
  term.paste(`${paths.map((p) => p.replace(SHELL_SPECIAL, (c) => `\\${c}`)).join(' ')} `)
  term.focus()
}

/** Reading order on the board: rows top to bottom, then left to right. */
export const readingOrder = (a: Rect, b: Rect): number => Math.round(a.y / 240) - Math.round(b.y / 240) || a.x - b.x

/** Brings a node or group into view wherever it is, switching workspace; a node also gets focus. */
export function goTo(id: string): void {
  const board = useBoard.getState()
  const ws = board.workspaces.find((w) => w.nodes.some((n) => n.id === id) || w.groups.some((g) => g.id === id))
  if (!ws) return
  if (ws.id !== board.activeWorkspaceId) board.switchWorkspace(ws.id)
  if (ws.nodes.some((n) => n.id === id)) board.focusNode(id)
  revealNode([...ws.nodes, ...ws.groups].find((r) => r.id === id)!)
}

function cycleFocus(dir: 1 | -1): void {
  const board = useBoard.getState()
  const nodes = [...activeWorkspace(board).nodes].sort(readingOrder)
  if (nodes.length === 0) return
  const idx = nodes.findIndex((n) => n.id === board.activeNodeId)
  const next = nodes[(idx + dir + nodes.length) % nodes.length]
  board.focusNode(next.id)
  if (!isFullyVisible(next)) revealNode(next)
}

export function runMenuCommand(cmd: MenuCommand): void {
  const board = useBoard.getState()
  if (cmd.startsWith('new-agent:')) {
    createNode('terminal', cmd.slice('new-agent:'.length) as PresetId)
    return
  }
  switch (cmd) {
    case 'new-terminal':
      createNode('terminal')
      return
    case 'new-note':
      createNode('note')
      return
    case 'new-workspace':
      return board.addWorkspace()
    case 'new-group':
      return newGroup()
    case 'new-task':
      return openTaskComposer()
    case 'update-from-source':
      return updateFromSource()
    case 'close-node':
      if (board.activeNodeId) void closeNode(board.activeNodeId)
      return
    case 'clear-terminal':
      if (board.activeNodeId) terminals.get(board.activeNodeId)?.clear()
      return
    case 'zoom-in':
      return zoomBy(1.25)
    case 'zoom-out':
      return zoomBy(0.8)
    case 'zoom-reset':
      return zoomBy(1 / currentViewport().zoom)
    case 'zoom-fit':
      return fitAll()
    case 'focus-next':
      return cycleFocus(1)
    case 'focus-prev':
      return cycleFocus(-1)
  }
}
