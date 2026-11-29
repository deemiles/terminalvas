import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { BoardNode, Group } from '@shared/types'
import { GROUP_PAD, useBoard } from '../store'
import { useRuntime } from '../runtime'
import { addToGroup, GROUP_COLORS, pickGroupFolder, snap } from '../commands'
import { beginDrag } from '../drag'
import { currentViewport, revealNode } from '../viewport'
import { NewMenu } from './NewMenu'
import { GitChip } from './GitChip'

const MIN_SIZE = { w: 240, h: 160 }

type Edge = 'e' | 's' | 'se'

const FolderIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
    <path
      d="M1.75 4a1 1 0 0 1 1-1h3.4l1.6 1.6h5.5a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
)

const basename = (path: string): string => path.split('/').filter(Boolean).pop() ?? '/'

const membersOf = (groupId: string): BoardNode[] =>
  useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .filter((n) => n.groupId === groupId)

/** `zoom` keeps the header at a constant on-screen size, so groups stay readable zoomed out. */
export const GroupFrame = memo(function GroupFrame({ group, zoom }: { group: Group; zoom: number }) {
  const editing = useBoard((s) => s.editingGroupId === group.id)
  const dropTarget = useBoard((s) => s.dropTargetId === group.id)
  const memberIds = useBoard(
    useShallow((s) => s.workspaces.flatMap((w) => w.nodes.filter((n) => n.groupId === group.id).map((n) => n.id)))
  )
  const busy = useRuntime((s) => memberIds.filter((id) => s.terms[id]?.status === 'busy').length)
  const needsYou = useRuntime((s) => memberIds.filter((id) => s.terms[id]?.status === 'attention').length)
  // A task's group counts its agents that are done.
  const progress = useBoard((s) => {
    if (!group.task) return ''
    const team = s.workspaces.flatMap((w) => w.nodes).filter((n) => n.kind === 'terminal' && n.crew?.taskId === group.task!.id)
    const done = team.filter((n) => n.kind === 'terminal' && n.crew?.doneAt).length
    if (team.length === 0) return ''
    return done === team.length ? 'done ✓' : `${done} of ${team.length} done`
  })
  const { updateGroup, moveGroup, ungroup, setEditingGroup } = useBoard.getState()

  const onHeaderPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return
    e.preventDefault()
    const start = { x: group.x, y: group.y }
    const zoom = currentViewport().zoom
    beginDrag(e, (dx, dy) => moveGroup(group.id, snap(start.x + dx / zoom), snap(start.y + dy / zoom)))
  }

  const onResizePointerDown = (edge: Edge) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const start = { w: group.w, h: group.h }
    // The frame may not shrink past its members.
    const members = membersOf(group.id)
    const minW = Math.max(MIN_SIZE.w, ...members.map((n) => n.x + n.w + GROUP_PAD - group.x))
    const minH = Math.max(MIN_SIZE.h, ...members.map((n) => n.y + n.h + GROUP_PAD - group.y))
    const zoom = currentViewport().zoom
    beginDrag(e, (dx, dy) =>
      updateGroup(group.id, {
        w: edge === 's' ? start.w : Math.max(minW, snap(start.w + dx / zoom)),
        h: edge === 'e' ? start.h : Math.max(minH, snap(start.h + dy / zoom))
      })
    )
  }

  const pickFolder = (): void => void pickGroupFolder(group.id)
  const setEditing = (on: boolean): void => setEditingGroup(on ? group.id : null)

  const nextColor = (): void => {
    const i = GROUP_COLORS.indexOf(group.color)
    updateGroup(group.id, { color: GROUP_COLORS[(i + 1) % GROUP_COLORS.length] })
  }

  const count = memberIds.length

  return (
    <div
      className={`group${dropTarget ? ' drop-target' : ''}`}
      data-group-id={group.id}
      style={{ left: group.x, top: group.y, width: group.w, height: group.h, '--group': group.color } as React.CSSProperties}
    >
      <div
        className="group-header"
        style={{ width: group.w * zoom, transform: `scale(${1 / zoom})` }}
        onPointerDown={onHeaderPointerDown}
        onDoubleClick={() => revealNode(group)}
      >
        <button className="group-color" title="Change color" onClick={nextColor} />
        {editing ? (
          <input
            autoFocus
            defaultValue={group.name}
            onBlur={(e) => {
              updateGroup(group.id, { name: e.target.value.trim() || group.name })
              setEditing(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <span
            className="group-name"
            title="Double-click to rename"
            onDoubleClick={(e) => {
              e.stopPropagation()
              setEditing(true)
            }}
          >
            {group.name}
          </span>
        )}
        {group.cwd && (
          <span className="group-folder">
            <button title={`New terminals open in ${group.cwd}`} onClick={pickFolder}>
              <FolderIcon />
              {basename(group.cwd)}
            </button>
            <button className="group-folder-clear" title="Stop opening terminals here" onClick={() => updateGroup(group.id, { cwd: undefined })}>
              ×
            </button>
          </span>
        )}
        {group.cwd && <GitChip dir={group.cwd} />}
        <span className={`group-meta${progress === 'done ✓' ? ' task-done' : ''}`} title={group.task?.text}>
          {progress || (count === 0 ? 'empty' : `${count} node${count > 1 ? 's' : ''}`)}
          {busy > 0 && ` · ${busy} working`}
        </span>
        {needsYou > 0 && <span className="ws-badge">{needsYou}</span>}
        <div className="group-actions">
          {!group.cwd && (
            <button className="icon-btn" title="Set folder for new terminals" onClick={pickFolder}>
              <FolderIcon />
            </button>
          )}
          <NewMenu
            label="+"
            buttonClassName="icon-btn"
            title="Add to group"
            onPick={(kind, preset) => addToGroup(group.id, kind, preset)}
          />
          <button className="icon-btn" title="Ungroup (keeps its nodes)" onClick={() => ungroup(group.id)}>
            ×
          </button>
        </div>
      </div>
      <div className="resize-handle e" onPointerDown={onResizePointerDown('e')} />
      <div className="resize-handle s" onPointerDown={onResizePointerDown('s')} />
      <div className="resize-handle se" onPointerDown={onResizePointerDown('se')} />
    </div>
  )
})
