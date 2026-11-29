import type { BoardNode, PresetId } from '@shared/types'
import { PRESET_ORDER, PRESETS } from '@shared/presets'
import { activeWorkspace, useBoard } from './store'
import { terminals } from './runtime'
import {
  addEmptyGroup,
  addToGroup,
  closeNode,
  createBeside,
  createNode,
  GROUP_COLORS,
  moveToGroup,
  pickGroupFolder,
  readingOrder,
  removeFromGroup,
  runMenuCommand,
  wrapInGroup
} from './commands'
import { revealNode } from './viewport'
import type { MenuEntry } from './components/ContextMenu'
import { openTaskComposer } from './composer'
import { handOff, startAgent } from './crew'
import { useRuntime } from './runtime'

type Point = { x: number; y: number }
type Create = (kind: BoardNode['kind'], preset?: PresetId) => void

const SHORTCUTS: Record<PresetId, string> = { shell: '⌘T', claude: '⌘⇧C', codex: '⌘⇧X', gemini: '⌘⇧G' }

// "Move to" lists at most this many groups, nearest first in reading order.
const MAX_MOVE_TARGETS = 8

function newEntries(create: Create, shortcuts = false): MenuEntry[] {
  return [
    ...PRESET_ORDER.map((p) => ({
      label: `New ${PRESETS[p].label}`,
      swatch: PRESETS[p].color,
      hint: shortcuts ? SHORTCUTS[p] : undefined,
      onPick: () => create('terminal', p)
    })),
    { label: 'New Note', swatch: 'note', hint: shortcuts ? '⌘⇧N' : undefined, onPick: () => create('note') }
  ]
}

/** Empty board: create things right where it was clicked. */
export function canvasMenu(at: Point): MenuEntry[] {
  return [
    ...newEntries((kind, preset) => createNode(kind, preset, { at }), true),
    { label: 'New Group', swatch: 'frame', onPick: () => addEmptyGroup(at) },
    { label: 'New Task…', swatch: 'task', hint: '⌘⇧A', onPick: () => openTaskComposer({ at }) },
    'sep',
    { label: 'Fit All', hint: '⌘1', onPick: () => runMenuCommand('zoom-fit') },
    { label: 'Actual Size', hint: '⌘0', onPick: () => runMenuCommand('zoom-reset') }
  ]
}

/** Where a group's terminals work: its folder, else where its first terminal is. */
function groupFolder(groupId: string): string | undefined {
  const ws = activeWorkspace()
  const terms = useRuntime.getState().terms
  return ws.groups.find((g) => g.id === groupId)?.cwd ?? ws.nodes.filter((n) => n.groupId === groupId).map((n) => terms[n.id]?.cwd).find(Boolean)
}

/** A group's label or frame; `at` is set inside the frame, where new nodes then go. */
export function groupMenu(groupId: string, at?: Point): MenuEntry[] {
  const g = activeWorkspace().groups.find((g) => g.id === groupId)
  if (!g) return []
  const { updateGroup, ungroup, setEditingGroup } = useBoard.getState()
  return [
    { heading: g.name, swatch: g.color },
    ...newEntries((kind, preset) => (at ? createNode(kind, preset, { at, groupId }) : addToGroup(groupId, kind, preset))),
    { label: 'New Task in Its Folder…', swatch: 'task', onPick: () => openTaskComposer({ cwd: groupFolder(groupId) }) },
    'sep',
    { label: 'Rename', onPick: () => setEditingGroup(groupId) },
    { label: g.cwd ? 'Change Folder…' : 'Set Folder…', onPick: () => void pickGroupFolder(groupId) },
    ...(g.cwd ? [{ label: 'Clear Folder', onPick: () => updateGroup(groupId, { cwd: undefined }) }] : []),
    { colors: GROUP_COLORS, current: g.color, onPick: (color) => updateGroup(groupId, { color }) },
    'sep',
    { label: 'Zoom to Group', onPick: () => revealNode(g) },
    { label: 'Ungroup', onPick: () => ungroup(groupId) }
  ]
}

/** A terminal or note: its content, a sibling in the same folder, its group, closing it. */
export function nodeMenu(nodeId: string): MenuEntry[] {
  const ws = activeWorkspace()
  const node = ws.nodes.find((n) => n.id === nodeId)
  if (!node) return []
  const entries: MenuEntry[] = []

  if (node.kind === 'terminal') {
    const term = terminals.get(nodeId)
    // On macOS xterm has already selected the word under a right-click.
    const selection = term?.getSelection()
    if (selection) entries.push({ label: 'Copy', hint: '⌘C', onPick: () => void navigator.clipboard.writeText(selection) })
    entries.push(
      { label: 'Paste', hint: '⌘V', onPick: () => void navigator.clipboard.readText().then((text) => term?.paste(text)) },
      { label: 'Clear', hint: '⌘K', onPick: () => term?.clear() },
      'sep',
      { label: 'New Terminal in This Folder', swatch: PRESETS.shell.color, onPick: () => createBeside(nodeId, 'shell') },
      { label: 'New Claude Code in This Folder', swatch: PRESETS.claude.color, onPick: () => createBeside(nodeId, 'claude') },
      { label: 'New Task in This Folder…', swatch: 'task', onPick: () => openTaskComposer({ cwd: useRuntime.getState().terms[nodeId]?.cwd ?? node.cwd }) },
      'sep'
    )
    // A task's agent: start it before its turn, or pass its work on without waiting for it to say it's done.
    if (node.crew && !node.crew.startedAt) entries.push({ label: 'Start Now', onPick: () => void startAgent(nodeId) }, 'sep')
    if (node.crew?.startedAt && !node.crew.doneAt) {
      const waiting = activeWorkspace().nodes.some((n) => n.kind === 'terminal' && n.crew?.taskId === node.crew!.taskId && !n.crew.startedAt)
      entries.push({ label: waiting ? 'Done: Hand Off' : 'Mark Done', onPick: () => void handOff(nodeId) }, 'sep')
    }
  }

  if (node.groupId) entries.push({ label: 'Remove from Group', onPick: () => removeFromGroup(nodeId) })
  else entries.push({ label: 'New Group with It', swatch: 'frame', onPick: () => wrapInGroup(nodeId) })
  for (const g of ws.groups.filter((g) => g.id !== node.groupId).sort(readingOrder).slice(0, MAX_MOVE_TARGETS)) {
    entries.push({ label: `Move to ${g.name}`, swatch: g.color, onPick: () => moveToGroup(nodeId, g.id) })
  }

  entries.push(
    'sep',
    { label: 'Zoom to Fit', onPick: () => revealNode(node) },
    { label: `Close ${{ terminal: 'Terminal', note: 'Note', web: 'Preview' }[node.kind]}`, hint: '⌘W', danger: true, onPick: () => void closeNode(nodeId) }
  )
  return entries
}
