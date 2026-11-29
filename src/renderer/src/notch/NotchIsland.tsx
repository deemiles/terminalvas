import { useEffect, useRef, useState } from 'react'
import type { AgentMood, ClaudeLimits, LimitWindow, NotchAnswer, NotchItem, NotifyRequest } from '@shared/types'
import { ClaudeMascot, MOOD_LABELS } from '../components/ClaudeMascot'

const params = new URLSearchParams(location.search)
// The menu bar's height on this display: the island's top row lines up with it.
const BAR = Number(params.get('bar')) || 24
// A MacBook's camera notch is about this wide; the black shape covers it and grows ears on both sides.
const NOTCH_W = params.get('notch') === '1' ? 200 : 0
const EAR_W = 76

// Hover intent: passing over the menu bar on the way elsewhere shouldn't fling it open.
const OPEN_DELAY_MS = 180
const CLOSE_DELAY_MS = 320
const TOAST_MS: Record<NotifyRequest['kind'], number> = { done: 5000, waiting: 9000 }

const MOOD_TONE: Record<AgentMood, string> = { working: 'busy', waiting: 'attention', done: 'done', idle: 'faint', sleeping: 'faint', away: 'faint' }

/** Claude's permission dialog, which Allow and Deny can answer; other waits need the terminal itself. */
const asksPermission = (item?: NotchItem): boolean => !!item?.live && item.mood === 'waiting' && /permission/i.test(item.ask ?? '')

/** Idle at its prompt, so a reply lands as the next prompt (in a plain shell it would run as a command). */
const canReply = (item?: NotchItem): boolean => !!item?.live && (item.mood === 'done' || item.mood === 'idle' || item.mood === 'sleeping')

/** The mood the island leads with: whatever most wants you. */
function leadMood(items: NotchItem[]): AgentMood {
  for (const mood of ['waiting', 'done', 'working'] as const) if (items.some((i) => i.mood === mood)) return mood
  return items.length ? 'sleeping' : 'away'
}

const usedNow = (w: LimitWindow): number => (Date.now() / 1000 >= w.resetsAt ? 0 : w.usedPercentage)

function ReplyBox({ onSend, onCancel }: { onSend(text: string): void; onCancel(): void }) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLInputElement>(null)

  // The island only takes the keyboard while this box is open.
  useEffect(() => {
    window.api.notch.setTyping(true)
    ref.current?.focus()
    return () => window.api.notch.setTyping(false)
  }, [])

  return (
    <input
      ref={ref}
      className="notch-reply"
      placeholder="Reply to Claude…"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && text.trim()) onSend(text.trim())
        if (e.key === 'Escape') onCancel()
      }}
    />
  )
}

export function NotchIsland() {
  const [items, setItems] = useState<NotchItem[]>([])
  const [limits, setLimits] = useState<ClaudeLimits | null>(null)
  const [awake, setAwake] = useState(false)
  const [toast, setToast] = useState<NotifyRequest | null>(null)
  const [open, setOpen] = useState(false)
  // The terminal a reply is being typed for; the island stays put meanwhile.
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const typing = useRef(false)
  typing.current = replyTo !== null
  const leave = useRef<() => void>(() => {})

  useEffect(() => {
    const offs = [
      window.api.notch.onItems(setItems),
      window.api.claude.onLimits(setLimits),
      window.api.awake.onChange(setAwake),
      window.api.notch.onToast(setToast)
    ]
    return () => offs.forEach((off) => off())
  }, [])

  // News stays while the pointer is on it or a reply is being typed; it times out once left alone.
  useEffect(() => {
    if (!toast || replyTo || open) return
    const timer = setTimeout(() => setToast(null), TOAST_MS[toast.kind])
    return () => clearTimeout(timer)
  }, [toast, replyTo, open])

  // The window lets the mouse through, except over the island: watch the forwarded moves and catch it there.
  useEffect(() => {
    let inside = false
    let timer = 0
    const set = (now: boolean): void => {
      if (now === inside || (!now && typing.current)) return
      inside = now
      window.api.notch.setInteractive(now)
      clearTimeout(timer)
      timer = window.setTimeout(() => setOpen(now), now ? OPEN_DELAY_MS : CLOSE_DELAY_MS)
    }
    leave.current = () => set(false)
    const onMove = (e: MouseEvent): void => {
      const r = ref.current?.getBoundingClientRect()
      set(!!r && e.clientX >= r.left - 4 && e.clientX <= r.right + 4 && e.clientY >= 0 && e.clientY <= r.bottom + 4)
    }
    const onLeave = (): void => set(false)
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
    }
  }, [])

  const done = (): void => {
    setReplyTo(null)
    setToast(null)
    // Typing kept it open; now it may fold if the pointer has gone.
    setTimeout(() => leave.current(), 0)
  }

  const pick = (nodeId: string): void => {
    done()
    setOpen(false)
    window.api.notch.pick(nodeId)
  }

  const answer = (nodeId: string, a: NotchAnswer): void => {
    window.api.notch.answer(nodeId, a)
    done()
  }

  const actions = (item: NotchItem | undefined, withOpen: boolean) => {
    if (!item) return null
    if (replyTo === item.id) {
      return <ReplyBox onSend={(text) => answer(item.id, { kind: 'reply', text })} onCancel={done} />
    }
    const stop = (fn: () => void) => (e: React.MouseEvent) => {
      e.stopPropagation()
      fn()
    }
    return (
      <span className="notch-actions">
        {asksPermission(item) && (
          <>
            <button className="notch-allow" onClick={stop(() => answer(item.id, { kind: 'allow' }))}>
              Allow
            </button>
            <button className="notch-deny" onClick={stop(() => answer(item.id, { kind: 'deny' }))}>
              Deny
            </button>
          </>
        )}
        {canReply(item) && (
          <button className="notch-reply-start" onClick={stop(() => setReplyTo(item.id))}>
            Reply…
          </button>
        )}
        {withOpen && (
          <button className="notch-open-btn" onClick={stop(() => pick(item.id))}>
            Open
          </button>
        )}
      </span>
    )
  }

  const count = (mood: AgentMood): number => items.filter((i) => i.mood === mood).length
  // Hovering news keeps the news (its buttons must not slide away from under the pointer); else the list.
  const view = toast ? 'toast' : open || replyTo ? 'open' : 'closed'
  const width = view === 'open' ? NOTCH_W + 2 * EAR_W + 120 : view === 'toast' ? NOTCH_W + 2 * EAR_W + 60 : NOTCH_W + 2 * EAR_W
  const toastItem = toast ? items.find((i) => i.id === toast.nodeId) : undefined

  return (
    <div className={`notch notch-${view}`} data-view={view} style={{ '--w': `${width}px`, '--bar': `${BAR}px` } as React.CSSProperties}>
      <i className="notch-curve left" />
      <i className="notch-curve right" />
      <div className="notch-body" ref={ref}>
        <div className="notch-top">
          <span className="notch-ear left">
            <ClaudeMascot mood={toast && view === 'toast' ? (toast.kind === 'done' ? 'done' : 'waiting') : leadMood(items)} inline />
          </span>
          <span className="notch-gap" style={{ width: NOTCH_W }} />
          <span className="notch-ear right">
            {count('waiting') > 0 && <b className="tone-attention">!{count('waiting')}</b>}
            {count('done') > 0 && <b className="tone-done">✓{count('done')}</b>}
            {count('working') > 0 && <b className="tone-busy">●{count('working')}</b>}
            {awake && <span className="notch-coffee" title="Keeping the Mac awake">☕</span>}
          </span>
        </div>

        {view === 'toast' && toast && (
          <div className="notch-news" data-node-id={toast.nodeId}>
            <button className="notch-news-text" onClick={() => pick(toast.nodeId)}>
              <span className={`notch-news-title tone-${toast.kind === 'done' ? 'done' : 'attention'}`}>
                {toast.kind === 'done' ? 'Finished' : 'Needs you'} · {toast.title}
              </span>
              <span className="notch-news-body">{toast.body}</span>
            </button>
            {actions(toastItem, true)}
          </div>
        )}

        {view === 'open' && (
          <div className="notch-panel">
            {items.length === 0 ? (
              <div className="notch-empty">No Claude on the board yet</div>
            ) : (
              <div className="notch-list">
                {items.map((item) => (
                  <div key={item.id} className={`notch-item${item.mood === 'done' ? ' unread' : ''}`}>
                    <div className="notch-row" data-node-id={item.id} onClick={() => pick(item.id)}>
                      <ClaudeMascot mood={item.mood} hat={item.hat} inline />
                      <span className="notch-row-text">
                        <span className="notch-row-name">{item.name}</span>
                        {(item.ask || item.prompt) && <span className="notch-row-prompt">{item.mood === 'waiting' && item.ask ? item.ask : item.prompt}</span>}
                      </span>
                      {/* A new result keeps its mark next to Reply: it's what you came to the list for. */}
                      {item.mood !== 'done' && (asksPermission(item) || canReply(item) || replyTo === item.id) ? null : (
                        <span className={`notch-row-mood tone-${MOOD_TONE[item.mood]}`}>{MOOD_LABELS[item.mood]}</span>
                      )}
                      {replyTo !== item.id && actions(item, false)}
                    </div>
                    {replyTo === item.id && actions(item, false)}
                  </div>
                ))}
              </div>
            )}
            <div className="notch-footer">
              {[
                ['5h', limits?.fiveHour],
                ['Week', limits?.sevenDay]
              ].map(([label, w]) =>
                w ? (
                  <span key={label as string} className="notch-limit">
                    {label as string}
                    <span className={`notch-meter${usedNow(w as LimitWindow) >= 90 ? ' danger' : usedNow(w as LimitWindow) >= 70 ? ' warning' : ''}`}>
                      <i style={{ width: `${Math.min(100, usedNow(w as LimitWindow))}%` }} />
                    </span>
                    <b>{Math.round(usedNow(w as LimitWindow))}%</b>
                  </span>
                ) : null
              )}
              <button className={`notch-awake${awake ? ' on' : ''}`} onClick={() => void window.api.awake.set(!awake).then(setAwake)}>
                ☕ {awake ? 'Awake' : 'Keep awake'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
