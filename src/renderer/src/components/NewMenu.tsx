import { useEffect, useRef, useState } from 'react'
import type { BoardNode, PresetId } from '@shared/types'
import { PRESET_ORDER, PRESETS } from '@shared/presets'

interface Props {
  label: string
  buttonClassName: string
  title?: string
  onPick(kind: BoardNode['kind'], preset?: PresetId): void
  /** Entries under Note, e.g. Group in the top bar. */
  extra?: Array<{ label: string; swatch: string; onPick(): void }>
}

export function NewMenu({ label, buttonClassName, title, onPick, extra = [] }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [open])

  const pick = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }

  return (
    <div className="new-menu" ref={ref}>
      <button className={buttonClassName} title={title} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && (
        <div className="dropdown">
          {PRESET_ORDER.map((p) => (
            <button key={p} onClick={pick(() => onPick('terminal', p))}>
              <span className="swatch" style={{ background: PRESETS[p].color }} />
              {PRESETS[p].label}
            </button>
          ))}
          <div className="sep" />
          <button onClick={pick(() => onPick('note'))}>
            <span className="swatch note" />
            Note
          </button>
          {extra.map((x) => (
            <button key={x.label} onClick={pick(x.onPick)}>
              <span className={`swatch ${x.swatch}`} />
              {x.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
