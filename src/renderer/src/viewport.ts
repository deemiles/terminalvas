import type { Rect, Viewport } from '@shared/types'
import { activeWorkspace, MAX_ZOOM, MIN_ZOOM, useBoard } from './store'

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

export function canvasRect(): DOMRect {
  const el = document.querySelector<HTMLElement>('.canvas[data-active="true"]')
  return el?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight)
}

export const currentViewport = (): Viewport => activeWorkspace().viewport

export function screenToWorld(sx: number, sy: number, vp = currentViewport()): { x: number; y: number } {
  return { x: (sx - vp.x) / vp.zoom, y: (sy - vp.y) / vp.zoom }
}

/** Zoom keeping the canvas-space point (cx, cy) fixed under the cursor. */
export function zoomAround(vp: Viewport, cx: number, cy: number, nextZoom: number): Viewport {
  const zoom = clampZoom(nextZoom)
  const k = zoom / vp.zoom
  return { zoom, x: cx - (cx - vp.x) * k, y: cy - (cy - vp.y) * k }
}

export function zoomBy(factor: number): void {
  const r = canvasRect()
  animateTo(zoomAround(currentViewport(), r.width / 2, r.height / 2, currentViewport().zoom * factor))
}

export function worldCenter(): { x: number; y: number } {
  const r = canvasRect()
  return screenToWorld(r.width / 2, r.height / 2)
}

const PAD = 64

export function fitRect(b: Rect, maxZoom = 1): Viewport {
  const r = canvasRect()
  const zoom = clampZoom(Math.min(maxZoom, (r.width - PAD * 2) / b.w, (r.height - PAD * 2) / b.h))
  return { zoom, x: r.width / 2 - (b.x + b.w / 2) * zoom, y: r.height / 2 - (b.y + b.h / 2) * zoom }
}

export function boundsOf(nodes: Rect[]): Rect | null {
  if (nodes.length === 0) return null
  const x = Math.min(...nodes.map((n) => n.x))
  const y = Math.min(...nodes.map((n) => n.y))
  const w = Math.max(...nodes.map((n) => n.x + n.w)) - x
  const h = Math.max(...nodes.map((n) => n.y + n.h)) - y
  return { x, y, w, h }
}

export function fitAll(): void {
  const ws = activeWorkspace()
  const b = boundsOf([...ws.nodes, ...ws.groups])
  animateTo(b ? fitRect(b) : { x: 0, y: 0, zoom: 1 })
}

/** Bring a node (or group) into view at full size, or as large as fits. */
export function revealNode(node: Rect): void {
  animateTo(fitRect(node, 1))
}

let anim = 0

export function animateTo(target: Viewport, ms = 220): void {
  cancelAnimationFrame(anim)
  const from = currentViewport()
  const start = performance.now()
  const step = (now: number): void => {
    // The frame's timestamp can predate `start` when this runs from an input handler.
    const t = Math.min(1, Math.max(0, (now - start) / ms))
    const e = 1 - Math.pow(1 - t, 3)
    useBoard.getState().setViewport({
      x: from.x + (target.x - from.x) * e,
      y: from.y + (target.y - from.y) * e,
      zoom: from.zoom + (target.zoom - from.zoom) * e
    })
    if (t < 1) anim = requestAnimationFrame(step)
  }
  anim = requestAnimationFrame(step)
}

export function stopAnimation(): void {
  cancelAnimationFrame(anim)
}
