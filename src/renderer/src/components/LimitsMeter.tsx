import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { ClaudeLimits, LimitWindow } from '@shared/types'

const useLimits = create<{ limits: ClaudeLimits | null }>()(() => ({ limits: null }))

void window.api.claude.limits().then((limits) => useLimits.setState({ limits }))
window.api.claude.onLimits((limits) => useLimits.setState({ limits }))

// Countdowns move on their own between reports.
const TICK_MS = 30_000

const WINDOWS = [
  { key: 'fiveHour', short: '5h', label: '5-hour window' },
  { key: 'sevenDay', short: 'Week', label: 'Weekly' }
] as const

/** A window past its reset has started over, whatever the last report said. */
const usedNow = (w: LimitWindow): number => (Date.now() / 1000 >= w.resetsAt ? 0 : w.usedPercentage)

const severity = (pct: number): string => (pct >= 90 ? 'danger' : pct >= 70 ? 'warning' : 'ok')

function inTime(seconds: number): string {
  const m = Math.max(0, Math.round(seconds / 60))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`
}

function resetText(w: LimitWindow): string {
  const left = w.resetsAt - Date.now() / 1000
  if (left <= 0) return 'Started over: a new window opens with your next message'
  const at = new Date(w.resetsAt * 1000)
  const clock = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const when = left < 86_400 ? clock : `${at.toLocaleDateString('en-US', { weekday: 'short' })} ${clock}`
  return `Resets in ${inTime(left)} · ${when}`
}

function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${inTime((Date.now() - t) / 1000)} ago`
}

function Meter({ pct, wide = false }: { pct: number; wide?: boolean }) {
  return (
    <span className={`limit-meter ${severity(pct)}${wide ? ' wide' : ''}`}>
      <i style={{ width: `${Math.min(100, pct)}%` }} />
    </span>
  )
}

/** Top-bar view of the Claude subscription limits: the 5-hour window and the week, with their resets. */
export function LimitsMeter() {
  const limits = useLimits((s) => s.limits)
  const [open, setOpen] = useState(false)
  const [, tick] = useState(0)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const shown = WINDOWS.flatMap((w) => (limits?.[w.key] ? [{ ...w, window: limits[w.key]! }] : []))

  return (
    <div className="island-anchor" ref={ref}>
      <button
        className={`limits-btn${open ? ' open' : ''}`}
        title="Claude subscription limits"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {shown.length === 0 ? (
          <span className="limits-none">Limits —</span>
        ) : (
          shown.map(({ key, short, window }) => (
            <span key={key} className="limits-item" data-window={key}>
              <span className="limits-short">{short}</span>
              <Meter pct={usedNow(window)} />
              <span className="limits-pct">{Math.round(usedNow(window))}%</span>
            </span>
          ))
        )}
      </button>
      {open && (
        <div className="island limits-panel">
          <div className="island-head">
            <span className="island-title">Claude limits</span>
            {limits && <span className="island-summary">updated {ago(limits.updatedAt)}</span>}
          </div>
          <div className="limits-body">
            {shown.length === 0 ? (
              <div className="limits-note">
                Limits come from Claude Code&apos;s status line. Start Claude in a terminal here and they show up after its
                first reply.
              </div>
            ) : (
              shown.map(({ key, label, window }) => (
                <div key={key} className="limits-window">
                  <div className="limits-window-head">
                    <span>{label}</span>
                    <span className="limits-big">{Math.round(usedNow(window))}%</span>
                  </div>
                  <Meter pct={usedNow(window)} wide />
                  <div className="limits-note">{resetText(window)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
