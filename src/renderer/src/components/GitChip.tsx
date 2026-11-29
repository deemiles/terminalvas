import { useEffect, useRef, useState } from 'react'
import type { GitAction } from '@shared/types'
import { refreshGit, useGit, watchGit } from '../git'

const BranchIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden>
    <circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="11.5" cy="5.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-2.2 3-5.4 3.9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
)

const CODE_LABEL: Record<string, string> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', U: 'conflict', '?': 'new' }

/** The group folder's git state on its header: branch, changes, ahead/behind; a click opens commit, push and pull. */
export function GitChip({ dir }: { dir: string }) {
  const status = useGit((s) => s.byDir[dir])
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => watchGit(dir), [dir])

  // A click anywhere else closes the panel.
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [open])

  if (!status) return null
  const changed = status.files.length
  return (
    <span className="git-chip-wrap" ref={ref}>
      <button
        className={`git-chip${changed ? ' dirty' : ''}`}
        title={`${status.branch ?? 'detached HEAD'}${status.upstream ? ` → ${status.upstream}` : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <BranchIcon />
        <span className="git-branch">{status.branch ?? 'detached'}</span>
        {changed > 0 && <span className="git-count">{status.truncated ? `${changed}+` : changed}</span>}
        {status.ahead > 0 && <span className="git-ab">↑{status.ahead}</span>}
        {status.behind > 0 && <span className="git-ab">↓{status.behind}</span>}
      </button>
      {open && <GitPanel dir={dir} />}
    </span>
  )
}

function GitPanel({ dir }: { dir: string }) {
  const status = useGit((s) => s.byDir[dir])
  const [message, setMessage] = useState('')
  const [running, setRunning] = useState<GitAction['kind'] | null>(null)
  const [result, setResult] = useState<{ ok: boolean; output: string } | null>(null)
  if (!status) return null

  const run = async (action: GitAction): Promise<void> => {
    setRunning(action.kind)
    setResult(null)
    const r = await window.api.git.run(dir, action)
    setRunning(null)
    setResult(r.output ? r : null)
    if (r.ok && action.kind === 'commit') setMessage('')
    await refreshGit(dir)
  }

  const changed = status.files.length
  const canCommit = changed > 0 && message.trim().length > 0 && !running

  return (
    <div className="git-panel" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="git-panel-head">
        <BranchIcon />
        <span className="git-panel-branch">{status.branch ?? 'detached HEAD'}</span>
        {status.upstream ? (
          <span className="git-panel-up">
            {status.ahead === 0 && status.behind === 0 ? `up to date with ${status.upstream}` : `↑${status.ahead} ↓${status.behind} · ${status.upstream}`}
          </span>
        ) : (
          <span className="git-panel-up">not pushed yet</span>
        )}
      </div>

      {changed === 0 ? (
        <div className="git-clean">No changes</div>
      ) : (
        <ul className="git-files">
          {status.files.map((f) => (
            <li key={f.path} title={`${CODE_LABEL[f.code]}: ${f.path}`}>
              <span className={`git-code c-${f.code === '?' ? 'new' : f.code}`}>{f.code === '?' ? 'N' : f.code}</span>
              <span className="git-path">{f.path}</span>
            </li>
          ))}
          {status.truncated && <li className="git-more">…and more</li>}
        </ul>
      )}

      {changed > 0 && (
        <div className="git-commit">
          <input
            placeholder="Commit message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' && canCommit) void run({ kind: 'commit', message })
            }}
          />
          <button className="primary-btn" disabled={!canCommit} onClick={() => void run({ kind: 'commit', message })}>
            {running === 'commit' ? 'Committing…' : `Commit ${changed}`}
          </button>
        </div>
      )}

      <div className="git-actions">
        <button className="chip ghost" disabled={!!running || !status.upstream} title={status.upstream ? `git pull --ff-only` : 'No upstream branch'} onClick={() => void run({ kind: 'pull' })}>
          {running === 'pull' ? 'Pulling…' : `Pull${status.behind ? ` ${status.behind}` : ''}`}
        </button>
        <button
          className="chip ghost"
          disabled={!!running || (!!status.upstream && status.ahead === 0) || !status.branch}
          title={status.upstream ? 'git push' : 'git push -u origin HEAD'}
          onClick={() => void run({ kind: 'push' })}
        >
          {running === 'push' ? 'Pushing…' : status.upstream ? `Push${status.ahead ? ` ${status.ahead}` : ''}` : 'Publish branch'}
        </button>
      </div>

      {result && <pre className={`git-output${result.ok ? '' : ' error'}`}>{result.output}</pre>}
    </div>
  )
}
