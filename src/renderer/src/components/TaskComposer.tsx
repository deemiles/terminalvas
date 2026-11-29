import { backToText, chooseTaskFolder, closeComposer, planTask, toggleAgent, useComposer } from '../composer'
import { startTask } from '../crew'

const basename = (p: string): string => p.split('/').filter(Boolean).pop() ?? '/'

const MODEL_HINT = { haiku: 'fast, for reading', sonnet: 'for most work', opus: 'for the hard parts' }

/** Write a task, let Claude decide which agents it needs, look the plan over, start them. */
export function TaskComposer() {
  const s = useComposer()
  if (!s.open) return null
  const agents = s.plan?.agents ?? []
  const kept = agents.filter((a) => !s.dropped.includes(a.id)).length
  const nameOf = (id: string): string => agents.find((a) => a.id === id)?.name ?? id

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.phase === 'write') closeComposer()
      else backToText()
    } else if (e.key === 'Enter' && e.metaKey) {
      e.preventDefault()
      if (s.phase === 'write') void planTask()
      else if (s.phase === 'review' && kept > 0) void startTask()
    }
  }

  // Files dropped on the text: their paths go in where the caret is.
  const onDrop = (e: React.DragEvent<HTMLTextAreaElement>): void => {
    const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean)
    if (paths.length === 0) return
    e.preventDefault()
    const el = e.currentTarget
    const text = `${el.value.slice(0, el.selectionStart)}${paths.join(' ')} ${el.value.slice(el.selectionEnd)}`
    useComposer.setState({ text })
  }

  return (
    <div className="task-scrim" onPointerDown={(e) => e.target === e.currentTarget && s.phase !== 'planning' && closeComposer()}>
      <div className="task-panel" role="dialog" aria-label="New task" onKeyDown={onKeyDown}>
        <div className="task-head">
          <span className="task-heading">New task</span>
          <button className="task-folder" title={s.cwd ?? 'Choose the project folder'} disabled={s.phase !== 'write'} onClick={() => void chooseTaskFolder()}>
            {s.cwd ? basename(s.cwd) : 'Choose folder…'}
          </button>
          <button className="icon-btn task-close" title="Close (Esc)" onClick={() => closeComposer()}>
            ×
          </button>
        </div>

        {s.phase !== 'review' && (
          <>
            <textarea
              className="task-text"
              autoFocus
              rows={5}
              disabled={s.phase === 'planning'}
              placeholder="What needs doing? Claude looks at the project and decides which agents to start: often just one."
              value={s.text}
              onChange={(e) => useComposer.setState({ text: e.target.value })}
              onDragOver={(e) => e.preventDefault()}
              onDrop={onDrop}
            />
            {s.error && <div className="task-error">{s.error}</div>}
            <div className="task-foot">
              {s.phase === 'planning' ? (
                <>
                  <span className="task-planning">
                    <span className="task-spinner" />
                    Claude is reading the project and picking the team…
                  </span>
                  <button className="chip ghost" onClick={backToText}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <span className="task-hint">{s.cwd ? '⌘↩ to plan' : 'Pick the project folder first'}</span>
                  <button className="primary-btn" disabled={!s.text.trim() || !s.cwd} onClick={() => void planTask()}>
                    Plan
                  </button>
                </>
              )}
            </div>
          </>
        )}

        {s.phase === 'review' && s.plan && (
          <>
            <div className="task-plan-title">{s.plan.title}</div>
            {s.plan.why && <p className="task-why">{s.plan.why}</p>}
            <ol className="task-agents">
              {agents.map((a) => {
                const out = s.dropped.includes(a.id)
                const after = a.after.filter((id) => !s.dropped.includes(id))
                return (
                  <li key={a.id} className={`task-agent${out ? ' dropped' : ''}`} data-agent={a.id}>
                    <div className="task-agent-top">
                      <span className="task-agent-name">{a.name}</span>
                      <span className="task-tag" title={MODEL_HINT[a.model]}>
                        {a.model}
                      </span>
                      <span className="task-tag">{a.access === 'read' ? 'read-only' : 'edits files'}</span>
                      {after.length > 0 && <span className="task-after">after {after.map(nameOf).join(', ')}</span>}
                      <button className="icon-btn" title={out ? 'Put back' : 'Leave out'} onClick={() => toggleAgent(a.id)}>
                        {out ? '+' : '×'}
                      </button>
                    </div>
                    <div className="task-job" title={a.prompt}>
                      {a.job}
                    </div>
                  </li>
                )
              })}
            </ol>
            <div className="task-foot">
              <button className="chip ghost" onClick={backToText}>
                Back
              </button>
              <button className="primary-btn" autoFocus disabled={kept === 0} onClick={() => void startTask()}>
                {kept === 1 ? 'Start the agent' : `Start ${kept} agents`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
