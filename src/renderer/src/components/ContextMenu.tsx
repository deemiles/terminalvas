import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'

export type MenuEntry =
  | { label: string; onPick(): void; hint?: string; swatch?: string; danger?: boolean }
  | { heading: string; swatch?: string }
  | { colors: string[]; current: string; onPick(color: string): void }
  | 'sep'

interface ContextMenuStore {
  menu: { x: number; y: number; entries: MenuEntry[] } | null
  open(x: number, y: number, entries: MenuEntry[]): void
  close(): void
}

export const useContextMenu = create<ContextMenuStore>()((set) => ({
  menu: null,
  open: (x, y, entries) => set({ menu: entries.length ? { x, y, entries } : null }),
  close: () => set({ menu: null })
}))

// Swatches drawn by class like in the + New menu; anything else is a color.
const SWATCH_CLASSES = new Set(['note', 'frame', 'task'])

function Swatch({ swatch }: { swatch?: string }) {
  if (!swatch) return <span className="swatch blank" />
  return SWATCH_CLASSES.has(swatch) ? <span className={`swatch ${swatch}`} /> : <span className="swatch" style={{ background: swatch }} />
}

/** The right-click menu of the board, a node or a group; one at a time, opened through useContextMenu. */
export function ContextMenu() {
  const menu = useContextMenu((s) => s.menu)
  const close = useContextMenu((s) => s.close)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })

  // Opens up / left of the cursor when there is no room below / right of it.
  useLayoutEffect(() => {
    if (!menu) return
    const { width, height } = ref.current!.getBoundingClientRect()
    setPos({
      left: menu.x + width > window.innerWidth - 8 ? Math.max(8, menu.x - width) : menu.x,
      top: menu.y + height > window.innerHeight - 8 ? Math.max(8, menu.y - height) : menu.y
    })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onPointer = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    // Capture phase, so Escape closes the menu instead of reaching the focused terminal.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('wheel', close, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('wheel', close, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [menu, close])

  if (!menu) return null
  const indent = menu.entries.some((e) => typeof e === 'object' && 'label' in e && e.swatch)
  const run = (fn: () => void) => () => {
    close()
    fn()
  }

  return (
    <div className="dropdown context-menu" ref={ref} style={pos} onContextMenu={(e) => e.preventDefault()}>
      {menu.entries.map((e, i) => {
        if (e === 'sep') return <div key={i} className="sep" />
        if ('heading' in e) {
          return (
            <div key={i} className="menu-heading">
              {e.swatch && <Swatch swatch={e.swatch} />}
              {e.heading}
            </div>
          )
        }
        if ('colors' in e) {
          return (
            <div key={i} className="menu-colors">
              {e.colors.map((c) => (
                <button
                  key={c}
                  className={c === e.current ? 'current' : undefined}
                  style={{ background: c }}
                  title="Color"
                  onClick={run(() => e.onPick(c))}
                />
              ))}
            </div>
          )
        }
        return (
          <button key={i} className={e.danger ? 'danger' : undefined} onClick={run(e.onPick)}>
            {(indent || e.swatch) && <Swatch swatch={e.swatch} />}
            <span className="menu-label">{e.label}</span>
            {e.hint && <span className="menu-hint">{e.hint}</span>}
          </button>
        )
      })}
    </div>
  )
}
