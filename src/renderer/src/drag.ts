import type React from 'react'

/**
 * Pointer drag reporting deltas in screen pixels. Uses screenX/Y, which the zoom mouse fix leaves
 * untouched, so drags that start over a terminal still move 1:1 with the cursor.
 */
export function beginDrag(
  e: React.PointerEvent,
  onMove: (dx: number, dy: number) => void,
  onEnd?: (moved: boolean) => void
): void {
  const el = e.currentTarget as HTMLElement
  const pointerId = e.pointerId
  const sx = e.screenX
  const sy = e.screenY
  let moved = false
  const move = (ev: PointerEvent): void => {
    if (ev.pointerId !== pointerId) return
    const dx = ev.screenX - sx
    const dy = ev.screenY - sy
    if (!moved) {
      if (Math.hypot(dx, dy) < 2) return
      moved = true
      // Captured only once it is a drag, so a click or double-click still lands on the element under
      // the pointer (e.g. a group's name inside its draggable header).
      el.setPointerCapture(pointerId)
    }
    onMove(dx, dy)
  }
  const end = (ev: PointerEvent): void => {
    if (ev.pointerId !== pointerId) return
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    onEnd?.(moved)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
}
