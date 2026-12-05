import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import type { RemoteState } from '@shared/remote'

const PhoneIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
    <rect x="4" y="1.5" width="8" height="13" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M7 12.3h2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
)

const ago = (t?: number): string => {
  if (!t) return 'never'
  const m = Math.round((Date.now() - t) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : new Date(t).toLocaleDateString()
}

/** Top bar: remote access from paired phones; a dot while a phone is connected. */
export function RemoteButton() {
  const [state, setState] = useState<RemoteState | null>(null)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void window.api.remote.state().then(setState)
    return window.api.remote.onState(setState)
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [open])

  if (!state) return null
  const connected = state.devices.filter((d) => d.connected).length

  return (
    <div className="remote-wrap" ref={ref}>
      <button
        className={`remote-btn${state.enabled ? ' on' : ''}`}
        title={connected ? `${connected} phone${connected > 1 ? 's' : ''} connected` : 'Remote access from your phone'}
        onClick={() => setOpen((o) => !o)}
      >
        <PhoneIcon />
        {connected > 0 && <span className="remote-dot" />}
      </button>
      {open && <RemotePanel state={state} onState={setState} />}
    </div>
  )
}

function RemotePanel({ state, onState }: { state: RemoteState; onState: (s: RemoteState) => void }) {
  const [qr, setQr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pairing = state.pairing && state.pairing.expires > Date.now() ? state.pairing : undefined

  useEffect(() => {
    if (!pairing) {
      setQr(null)
      return
    }
    void QRCode.toDataURL(pairing.url, { margin: 1, width: 220, errorCorrectionLevel: 'M', color: { dark: '#0b0c0f', light: '#ffffff' } }).then(setQr)
  }, [pairing?.url])

  const act = async (fn: () => Promise<RemoteState | null>): Promise<void> => {
    setBusy(true)
    const next = await fn()
    if (next) onState(next)
    setBusy(false)
  }

  return (
    <div className="remote-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="remote-head">
        <span className="remote-title">Remote access</span>
        <label className="remote-switch">
          <input type="checkbox" checked={state.enabled} disabled={busy} onChange={(e) => void act(() => window.api.remote.enable(e.target.checked))} />
          <span />
        </label>
      </div>
      <p className="remote-note">
        Control every terminal from your iPhone while this Mac is awake: type, start new ones, answer Claude. Only phones you pair here can connect,
        and everything is end-to-end encrypted.
      </p>

      {pairing ? (
        <div className="remote-pair">
          {qr && <img src={qr} width={220} height={220} alt="Pairing QR code" />}
          <div className="remote-pair-text">
            Scan with the iPhone camera, then open in Terminalvas. The code works once, for five minutes.
          </div>
          <button className="chip ghost" onClick={() => window.api.remote.cancelPair()}>
            Cancel
          </button>
        </div>
      ) : (
        <button className="primary-btn remote-pair-btn" disabled={busy} onClick={() => void act(() => window.api.remote.pair())}>
          Pair an iPhone
        </button>
      )}

      {state.devices.length > 0 && (
        <ul className="remote-devices">
          {state.devices.map((d) => (
            <li key={d.id}>
              <span className={`remote-device-dot${d.connected ? ' on' : ''}`} />
              <span className="remote-device-name">{d.name}</span>
              <span className="remote-device-seen">{d.connected ? 'connected' : ago(d.lastSeen)}</span>
              <button
                className="icon-btn"
                title="Unpair: this phone can no longer connect"
                onClick={async () => {
                  if (await window.api.confirm(`Unpair “${d.name}”?`, 'It will no longer be able to connect to this Mac.')) window.api.remote.forget(d.id)
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.enabled && state.port && <div className="remote-foot">{state.name} · port {state.port}</div>}
      {state.error && <div className="task-error">{state.error}</div>}
    </div>
  )
}
