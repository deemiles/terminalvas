import { memo, useState } from 'react'
import type { BoardNode } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { activeWorkspace, groupAt, useBoard } from '../store'
import { freshNodes, markSeen, sessionTitle, terminals, useRuntime } from '../runtime'
import { closeNode, insertPaths, openPreview, resumeCommand, snap } from '../commands'
import { resumeAgentCommand, startAgent, teamOf } from '../crew'
import { beginDrag } from '../drag'
import { currentViewport, revealNode } from '../viewport'
import { TerminalView } from './TerminalView'
import { NoteView } from './NoteView'
import { WebView } from './WebView'
import { claudeMood } from './ClaudeMascot'
import { hoverCardProps } from './HoverCard'

const MIN_SIZE = {
  terminal: { w: 320, h: 160 },
  note: { w: 160, h: 100 },
  web: { w: 320, h: 200 }
}

type Edge = 'e' | 's' | 'se'

const basename = (p?: string): string => (p ? p.split('/').filter(Boolean).pop() ?? '/' : '')

export const NodeFrame = memo(function NodeFrame({ node }: { node: BoardNode }) {
  const active = useBoard((s) => s.activeNodeId === node.id)
  const rt = useRuntime((s) => s.terms[node.id])
  const [restartToken, setRestartToken] = useState(0)
  const [reloadToken, setReloadToken] = useState(0)
  // Files dragged from Finder over a terminal: dropping types their paths into it.
  const [dropping, setDropping] = useState(false)
  const carriesFiles = (e: React.DragEvent): boolean => node.kind === 'terminal' && e.dataTransfer.types.includes('Files')
  const preset = node.kind === 'terminal' ? PRESETS[node.preset] : undefined
  const crew = node.kind === 'terminal' ? node.crew : undefined
  // A relaunched agent console comes back as a plain shell and offers to pick its conversation back up;
  // a task's agent still waiting for its turn has nothing to pick up.
  const [offerResume, setOfferResume] = useState(
    () => node.kind === 'terminal' && (!!preset?.command || !!node.claudeSession) && !freshNodes.has(node.id) && !(crew && !crew.startedAt)
  )
  const resume = node.kind === 'terminal' ? resumeCommand(node) : undefined
  const waitingFor =
    crew && !crew.startedAt
      ? teamOf(crew.taskId)
          .filter((n) => crew.agent.after.includes(n.crew!.agent.id) && !n.crew!.doneAt)
          .map((n) => n.crew!.agent.name)
      : []

  const focusContent = (): void => {
    terminals.get(node.id)?.focus()
  }

  const onHeaderPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const start = { x: node.x, y: node.y }
    const zoom = currentViewport().zoom
    const { updateNode, setDropTarget, dropNode } = useBoard.getState()
    beginDrag(
      e,
      (dx, dy) => {
        const x = snap(start.x + dx / zoom)
        const y = snap(start.y + dy / zoom)
        updateNode(node.id, { x, y })
        // Light up a group the node would join; its own group needs no hint.
        const target = groupAt(activeWorkspace(), x + node.w / 2, y + node.h / 2)?.id
        setDropTarget(target && target !== node.groupId ? target : null)
      },
      (moved) => {
        if (moved) dropNode(node.id)
        focusContent()
      }
    )
  }

  const onResizePointerDown = (edge: Edge) => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const start = { w: node.w, h: node.h }
    const min = MIN_SIZE[node.kind]
    const zoom = currentViewport().zoom
    const { updateNode, fitGroup } = useBoard.getState()
    beginDrag(
      e,
      (dx, dy) =>
        updateNode(node.id, {
          w: edge === 's' ? start.w : Math.max(min.w, snap(start.w + dx / zoom)),
          h: edge === 'e' ? start.h : Math.max(min.h, snap(start.h + dy / zoom))
        }),
      () => {
        if (node.groupId) fitGroup(node.groupId)
        focusContent()
      }
    )
  }

  const runInShell = (cmd: string): void => {
    window.api.pty.write(node.id, `${cmd}\r`)
    setOfferResume(false)
    focusContent()
  }

  // The live title while it names something; once the agent resets it or the app relaunches, the last name.
  const remembered = node.kind === 'terminal' ? node.title : undefined
  const title =
    node.kind === 'web'
      ? node.url.replace(/^https?:\/\//, '')
      : (rt?.title && sessionTitle(rt.title) ? rt.title : remembered) || rt?.title || preset?.label || 'Note'
  const status = node.kind === 'terminal' ? (rt?.status ?? 'idle') : undefined
  const mood = node.kind === 'terminal' ? claudeMood(node, rt) : undefined
  const unreadSince = node.kind === 'terminal' ? node.unreadSince : undefined
  // A plain shell has no mascot to react to its tests; the window does it.
  const testsShown = !mood && !!rt?.tests

  return (
    <div
      className={`node node-${node.kind}${active ? ' active' : ''}${unreadSince ? ' unread' : ''}${testsShown ? ` tests-${rt!.tests}` : ''}${dropping ? ' drop-files' : ''}`}
      data-node-id={node.id}
      data-kind={node.kind}
      style={{ left: node.x, top: node.y, width: node.w, height: node.h, zIndex: node.z }}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        if (!dropping) setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return
        e.preventDefault()
        setDropping(false)
        insertPaths(node.id, [...e.dataTransfer.files])
      }}
      onPointerDownCapture={() => {
        if (!active) useBoard.getState().focusNode(node.id)
        // A click is a look, even while the window was not in front.
        markSeen(node.id)
      }}
    >
      <div
        className="node-header"
        onPointerDown={onHeaderPointerDown}
        onDoubleClick={() => revealNode(node)}
        {...(mood ? hoverCardProps(node.id) : {})}
      >
        {status && !mood && (
          <span
            className={`status-dot status-${status}`}
            style={{ '--preset': preset?.color } as React.CSSProperties}
            title={status}
          />
        )}
        {crew && (
          <span className={`crew-chip${crew.doneAt ? ' done' : ''}`} title={`${crew.agent.job} · ${crew.agent.model}`}>
            {crew.doneAt ? '✓ ' : ''}
            {crew.agent.name}
          </span>
        )}
        <span className="node-title" title={title}>
          {title}
        </span>
        {rt?.cwd && <span className="node-sub">{basename(rt.cwd)}</span>}
        {unreadSince && (
          <span className="unread-pill" title={`Claude finished at ${new Date(unreadSince).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}>
            New result
          </span>
        )}
        <div className="node-actions">
          {rt?.localUrl && (
            <button
              className="chip ghost preview-chip"
              title={`Show ${rt.localUrl} next to this terminal`}
              onClick={() => openPreview(node.id, rt.localUrl!)}
            >
              ▶ Preview :{new URL(rt.localUrl).port}
            </button>
          )}
          {node.kind === 'web' && (
            <>
              <button className="icon-btn" title="Reload" onClick={() => setReloadToken((t) => t + 1)}>
                ↻
              </button>
              <button className="icon-btn" title="Open in the browser" onClick={() => window.api.openExternal(node.url)}>
                ↗
              </button>
            </>
          )}
          {offerResume && (
            <>
              {resume && (
                <button
                  className="chip"
                  onClick={() =>
                    crew && node.kind === 'terminal' && node.claudeSession
                      ? void resumeAgentCommand(node).then(runInShell)
                      : runInShell(resume.command)
                  }
                >
                  Resume {crew ? crew.agent.name : resume.label}
                </button>
              )}
              {preset?.command && !crew && (
                <button className="chip ghost" onClick={() => runInShell(preset.command!)}>
                  New session
                </button>
              )}
            </>
          )}
          <button className="icon-btn" title="Close" onClick={() => void closeNode(node.id)}>
            ×
          </button>
        </div>
      </div>
      <div className="node-content">
        {node.kind === 'terminal' ? (
          <TerminalView node={node} active={active} restartToken={restartToken} />
        ) : node.kind === 'web' ? (
          <WebView node={node} active={active} reload={reloadToken} />
        ) : (
          <NoteView node={node} active={active} />
        )}
        {crew && !crew.startedAt && (
          <div className="crew-wait">
            <span>{waitingFor.length ? `Starts when ${waitingFor.join(', ')} ${waitingFor.length > 1 ? 'are' : 'is'} done` : 'Starting…'}</span>
            <button className="chip ghost" onClick={() => void startAgent(node.id)}>
              Start now
            </button>
          </div>
        )}
        {status === 'exited' && (
          <div className="exit-banner">
            <span>Process exited{rt?.exitCode ? ` with code ${rt.exitCode}` : ''}</span>
            <button className="chip" onClick={() => setRestartToken((t) => t + 1)}>
              Restart
            </button>
          </div>
        )}
      </div>
      {testsShown && rt!.tests === 'pass' && (
        <span className="node-confetti">
          {['#8fd18b', '#e8c56d', '#6fa6ff', '#ef6b73', '#c792ea', '#5ccfe6', '#8fd18b', '#e8c56d'].map((c, i) => (
            <i key={i} style={{ background: c, '--i': i } as React.CSSProperties} />
          ))}
        </span>
      )}
      <div className="resize-handle e" onPointerDown={onResizePointerDown('e')} />
      <div className="resize-handle s" onPointerDown={onResizePointerDown('s')} />
      <div className="resize-handle se" onPointerDown={onResizePointerDown('se')} />
    </div>
  )
})
