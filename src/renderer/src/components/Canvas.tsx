import { useEffect, useRef, useState } from 'react'
import type { Rect, Workspace } from '@shared/types'
import { groupAt, useBoard } from '../store'
import { createNode, groupArea } from '../commands'
import { canvasMenu, groupMenu, nodeMenu } from '../context-menus'
import { beginDrag } from '../drag'
import { currentViewport, screenToWorld, stopAnimation, zoomAround } from '../viewport'
import { GroupFrame } from './GroupFrame'
import { useContextMenu } from './ContextMenu'
import { NodeFrame } from './NodeFrame'
import { MascotLayer } from './MascotLayer'

const GRID = 24
// Below this zoom terminals are for watching, not typing: the wheel always pans.
const MIN_INTERACTIVE_ZOOM = 0.5

// Smallest Shift-drag, in screen px, that makes a group rather than counting as a click.
const MIN_MARQUEE = 24

export function Canvas({ ws, active }: { ws: Workspace; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [marquee, setMarquee] = useState<(Rect & { count: number }) | null>(null)
  const { x, y, zoom } = ws.viewport

  useEffect(() => {
    const el = ref.current!
    // Capture phase so we decide before xterm or a textarea scrolls.
    const onWheel = (e: WheelEvent): void => {
      const vp = currentViewport()
      const target = e.target as HTMLElement
      // Popovers on the board scroll themselves.
      if (target.closest('.git-panel')) return
      const nodeEl = target.closest<HTMLElement>('[data-node-id]')
      const pinch = e.ctrlKey || e.metaKey
      const ownsWheel =
        !pinch &&
        vp.zoom >= MIN_INTERACTIVE_ZOOM &&
        nodeEl?.dataset.nodeId === useBoard.getState().activeNodeId &&
        !!target.closest('.node-content')
      if (ownsWheel) return

      e.preventDefault()
      e.stopPropagation()
      stopAnimation()
      const unit = e.deltaMode === 1 ? 16 : 1
      if (pinch) {
        const r = el.getBoundingClientRect()
        const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.002))
        useBoard.getState().setViewport(zoomAround(vp, e.clientX - r.left, e.clientY - r.top, vp.zoom * factor))
      } else {
        useBoard.getState().setViewport({ ...vp, x: vp.x - e.deltaX * unit, y: vp.y - e.deltaY * unit })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => el.removeEventListener('wheel', onWheel, { capture: true })
  }, [])

  const el = (): HTMLDivElement => ref.current!

  const startPan = (e: React.PointerEvent): void => {
    stopAnimation()
    const start = currentViewport()
    el().classList.add('panning')
    beginDrag(
      e,
      (dx, dy) => useBoard.getState().setViewport({ ...start, x: start.x + dx, y: start.y + dy }),
      () => el().classList.remove('panning')
    )
  }

  const onPointerDownCapture = (e: React.PointerEvent): void => {
    // Middle button pans from anywhere, even over a terminal.
    if (e.button === 1) {
      e.preventDefault()
      e.stopPropagation()
      startPan(e)
    }
  }

  // Shift-drag on empty canvas draws a group around whatever it covers.
  const startMarquee = (e: React.PointerEvent): void => {
    const r = el().getBoundingClientRect()
    const sx = e.clientX - r.left
    const sy = e.clientY - r.top
    let rect: Rect | null = null
    beginDrag(
      e,
      (dx, dy) => {
        rect = { x: Math.min(sx, sx + dx), y: Math.min(sy, sy + dy), w: Math.abs(dx), h: Math.abs(dy) }
        const vp = currentViewport()
        const tl = screenToWorld(rect.x, rect.y, vp)
        const br = screenToWorld(rect.x + rect.w, rect.y + rect.h, vp)
        const count = ws.nodes.filter((n) => {
          const cx = n.x + n.w / 2
          const cy = n.y + n.h / 2
          return cx >= tl.x && cx <= br.x && cy >= tl.y && cy <= br.y
        }).length
        setMarquee({ ...rect, count })
      },
      () => {
        setMarquee(null)
        if (!rect || rect.w < MIN_MARQUEE || rect.h < MIN_MARQUEE) return
        const vp = currentViewport()
        const tl = screenToWorld(rect.x, rect.y, vp)
        groupArea({ x: tl.x, y: tl.y, w: rect.w / vp.zoom, h: rect.h / vp.zoom })
      }
    )
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    useBoard.getState().focusNode(null)
    ;(document.activeElement as HTMLElement | null)?.blur()
    if (e.shiftKey) startMarquee(e)
    else startPan(e)
  }

  // One handler for the whole board: whatever was right-clicked picks the menu.
  const onContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    const r = el().getBoundingClientRect()
    const at = screenToWorld(e.clientX - r.left, e.clientY - r.top)
    const target = e.target as HTMLElement
    const nodeId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId
    // Group frames let clicks through to the board, so a click inside one is found by position.
    const inFrame = groupAt(ws, at.x, at.y)?.id
    const groupId = target.closest<HTMLElement>('[data-group-id]')?.dataset.groupId ?? inFrame
    const entries = nodeId
      ? nodeMenu(nodeId)
      : groupId
        ? groupMenu(groupId, groupId === inFrame ? at : undefined)
        : canvasMenu(at)
    useContextMenu.getState().open(e.clientX, e.clientY, entries)
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    if (e.target !== e.currentTarget) return
    const r = el().getBoundingClientRect()
    createNode('terminal', 'shell', { at: screenToWorld(e.clientX - r.left, e.clientY - r.top) })
  }

  let grid = GRID * zoom
  while (grid < 12) grid *= 2

  return (
    <div
      ref={ref}
      className="canvas"
      data-active={active}
      style={{
        display: active ? undefined : 'none',
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${x}px ${y}px`
      }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <div className="world" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
        {ws.groups.map((g) => (
          <GroupFrame key={g.id} group={g} zoom={zoom} />
        ))}
        {ws.nodes.map((n) => (
          <NodeFrame key={n.id} node={n} />
        ))}
        <MascotLayer ws={ws} />
      </div>
      {marquee && (
        <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}>
          <span>{marquee.count ? `Group ${marquee.count} node${marquee.count > 1 ? 's' : ''}` : 'New group'}</span>
        </div>
      )}
      {ws.nodes.length === 0 && ws.groups.length === 0 && (
        <div className="empty-hint">
          <div className="empty-title">Empty board</div>
          <div>
            Double-click anywhere or press <kbd>⌘T</kbd> for a terminal, <kbd>⌘⇧C</kbd> for Claude Code
          </div>
          <div>
            <kbd>⇧</kbd>-drag to draw a group, <kbd>⌘G</kbd> to group the focused terminal
          </div>
        </div>
      )}
    </div>
  )
}
