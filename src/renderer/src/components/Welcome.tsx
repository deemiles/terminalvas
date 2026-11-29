import { useEffect, useState } from 'react'
import type { OnboardingState } from '@shared/types'

const CLAUDE_DOCS = 'https://docs.claude.com/en/docs/claude-code/setup'

/**
 * First run: what Terminalvas is, and asking before it adds its hooks to Claude Code's settings. Shown again
 * from Terminalvas → Welcome…
 */
export function Welcome() {
  const [state, setState] = useState<OnboardingState | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.api.onboarding.get().then((s) => {
      setState(s)
      if (s.needed) setOpen(true)
    })
    return window.api.onboarding.onShow(() => {
      setOpen(true)
      void window.api.onboarding.get().then(setState)
    })
  }, [])

  if (!open) return null

  const answer = async (connect: boolean): Promise<void> => {
    setBusy(true)
    setState(await window.api.onboarding.answer(connect))
    setBusy(false)
    setOpen(false)
  }
  const recheck = (): void => void window.api.onboarding.get().then(setState)

  return (
    <div className="task-scrim">
      <div className="task-panel welcome" role="dialog" aria-label="Welcome to Terminalvas">
        <div className="welcome-title">Welcome to Terminalvas</div>
        <p className="welcome-lede">
          An infinite canvas of real terminals. Double-click anywhere for a shell, or press <kbd>⌘⇧C</kbd> for Claude Code.
        </p>

        <div className="welcome-card">
          <div className="welcome-card-head">
            <span className="welcome-step">Claude Code</span>
            {state === null ? (
              <span className="welcome-check">Looking for claude…</span>
            ) : state.claudePath ? (
              <span className="welcome-check ok" title={state.claudePath}>
                ✓ Installed
              </span>
            ) : (
              <span className="welcome-check missing">Not found</span>
            )}
          </div>
          {state && !state.claudePath && (
            <p className="welcome-note">
              Statuses, the notch island, limits and tasks need Claude Code.{' '}
              <a href={CLAUDE_DOCS} onClick={(e) => (e.preventDefault(), window.api.openExternal(CLAUDE_DOCS))}>
                Install it
              </a>
              , then{' '}
              <button className="welcome-link" onClick={recheck}>
                check again
              </button>
              . Without it, Terminalvas is still a board of terminals.
            </p>
          )}
          <p className="welcome-note">
            To know when Claude works, needs you or is done, Terminalvas adds a few hooks to <code>~/.claude/settings.json</code>:
          </p>
          <ul className="welcome-list">
            <li>They only do anything inside Terminalvas terminals. Claude Code everywhere else behaves as before.</li>
            <li>The original file is kept next to it as <code>settings.json.terminalvas-backup</code>.</li>
            <li>A status line of your own keeps working; Terminalvas only reads the 5-hour and weekly limits from it.</li>
          </ul>
        </div>

        <div className="task-foot">
          <span className="task-hint">Change it any time: Terminalvas → Claude Code Integration</span>
          <button className="chip ghost" disabled={busy} onClick={() => void answer(false)}>
            {state?.connected ? 'Disconnect' : 'Not now'}
          </button>
          <button className="primary-btn" autoFocus disabled={busy} onClick={() => void answer(true)}>
            {state?.connected ? 'Keep connected' : 'Connect Claude Code'}
          </button>
        </div>
      </div>
    </div>
  )
}
