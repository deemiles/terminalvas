import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { BoardNode, ClaudeDigest, TerminalNode } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { useBoard } from '../store'
import { terminalName, useRuntime, type TermRuntime, type TermStatus } from '../runtime'
import { goTo, readingOrder } from '../commands'
import { refreshDigests, useDigests } from '../digests'
import { useSound, useVoice } from '../sound'
import { ClaudeMascot, claudeMood, MOOD_LABELS } from './ClaudeMascot'

const STATUS_LABELS: Record<TermStatus, string> = {
  busy: 'Busy',
  idle: 'Idle',
  attention: 'Bell',
  exited: 'Exited'
}

// Groups folded in the island; kept while the app runs so it reopens the way it was left.
const folded = new Set<string>()

const basename = (p?: string): string => (p ? p.split('/').filter(Boolean).pop() ?? '/' : '')

const terminalsOf = (nodes: BoardNode[]): TerminalNode[] =>
  nodes.filter((n): n is TerminalNode => n.kind === 'terminal').sort(readingOrder)

const StackIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
    <rect x="1.75" y="4.75" width="9.5" height="9.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M4.75 2.25h7a2 2 0 0 1 2 2v7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
)

const SoundIcon = ({ on }: { on: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
    <path d="M2.5 6h2.5l3.5-3v10L5 10H2.5z" fill="currentColor" />
    {on ? (
      <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.75 3.75a6 6 0 0 1 0 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    ) : (
      <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    )}
  </svg>
)

const VoiceIcon = ({ on }: { on: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
    <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    {on ? (
      <path d="M5.5 7h1M7.5 5.75v2.5M9.5 6.25v1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    ) : (
      <path d="M2 14L14 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    )}
  </svg>
)

// While the island is open, what each session is about is re-read this often.
const DIGEST_REFRESH_MS = 5000

const LocateIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden>
    <circle cx="8" cy="8" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
)

/** Top-bar button that drops down every terminal on every workspace, grouped, with live status. */
export function TerminalsIsland() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const ids = useBoard(useShallow((s) => s.workspaces.flatMap((w) => terminalsOf(w.nodes).map((n) => n.id))))
  const busy = useRuntime((s) => ids.filter((id) => s.terms[id]?.status === 'busy').length)
  const needsYou = useRuntime((s) => ids.filter((id) => s.terms[id]?.status === 'attention').length)
  const unread = useBoard((s) => s.workspaces.reduce((count, w) => count + terminalsOf(w.nodes).filter((n) => n.unreadSince).length, 0))

  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    // Escape still reaches the terminal (it interrupts Claude); it only closes the island on the way.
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

  return (
    <div className="island-anchor" ref={ref}>
      <button className={`island-btn${open ? ' open' : ''}`} title="Terminals" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <StackIcon />
        <span>{ids.length}</span>
        {busy > 0 && <span className="island-busy" title={`${busy} busy`} />}
        {needsYou > 0 && <span className="ws-badge">{needsYou}</span>}
        {unread > 0 && (
          <span className="ws-badge done-badge" title={`${unread} finished, not looked at yet`}>
            {unread}
          </span>
        )}
      </button>
      {open && (
        <IslandPanel
          onPick={(id) => {
            setOpen(false)
            goTo(id)
          }}
        />
      )}
    </div>
  )
}

function IslandPanel({ onPick }: { onPick(id: string): void }) {
  const workspaces = useBoard((s) => s.workspaces)
  const activeWorkspaceId = useBoard((s) => s.activeWorkspaceId)
  const activeNodeId = useBoard((s) => s.activeNodeId)
  const terms = useRuntime((s) => s.terms)
  const digests = useDigests((s) => s.bySession)
  const sound = useSound()
  const voice = useVoice()
  const [, refold] = useState(0)
  const sessionIds = workspaces.flatMap((w) => terminalsOf(w.nodes).flatMap((n) => (n.claudeSession ? [n.claudeSession] : [])))
  const sessionKey = sessionIds.join(',')

  useEffect(() => {
    const ids = sessionKey ? sessionKey.split(',') : []
    void refreshDigests(ids)
    const timer = setInterval(() => void refreshDigests(ids), DIGEST_REFRESH_MS)
    return () => clearInterval(timer)
  }, [sessionKey])

  const toggle = (groupId: string): void => {
    if (!folded.delete(groupId)) folded.add(groupId)
    refold((n) => n + 1)
  }

  const sections = workspaces.map((ws) => ({ ws, terminals: terminalsOf(ws.nodes) })).filter((s) => s.terminals.length > 0)
  const all = sections.flatMap((s) => s.terminals)
  const busy = all.filter((n) => terms[n.id]?.status === 'busy').length
  const needsYou = all.filter((n) => terms[n.id]?.status === 'attention').length
  const unread = all.filter((n) => n.unreadSince).length
  const summary = [`${all.length} total`, busy > 0 && `${busy} busy`, needsYou > 0 && `${needsYou} need you`, unread > 0 && `${unread} new`]
    .filter(Boolean)
    .join(' · ')

  const row = (n: TerminalNode) => (
    <IslandRow
      key={n.id}
      node={n}
      rt={terms[n.id]}
      digest={n.claudeSession ? digests[n.claudeSession] : undefined}
      active={n.id === activeNodeId}
      onPick={onPick}
    />
  )

  return (
    <div className="island">
      <div className="island-head">
        <span className="island-title">Terminals</span>
        <span className="island-summary">{summary}</span>
        <button
          className={`icon-btn island-sound${sound.on ? '' : ' off'}`}
          title={sound.on ? 'Sounds on: a chime when Claude finishes or needs you' : 'Sounds off'}
          onClick={sound.toggle}
        >
          <SoundIcon on={sound.on} />
        </button>
        <button
          className={`icon-btn island-voice${voice.on ? '' : ' off'}`}
          title={voice.on ? 'Speaking: Milena says when Claude finishes or needs you' : 'Say it aloud when Claude finishes or needs you'}
          onClick={() => {
            // Turning it on says so, which also shows the voice works.
            if (!voice.on) window.api.speak('Голос включён')
            voice.toggle()
          }}
        >
          <VoiceIcon on={voice.on} />
        </button>
      </div>
      <div className="island-body">
        {all.length === 0 && <div className="island-empty">No terminals yet</div>}
        {sections.map(({ ws, terminals }) => (
          <section key={ws.id}>
            {workspaces.length > 1 && (
              <div className="island-ws">
                {ws.name}
                {ws.id === activeWorkspaceId && <span className="island-here">current</span>}
              </div>
            )}
            {[...ws.groups].sort(readingOrder).map((g) => {
              const members = terminals.filter((n) => n.groupId === g.id)
              if (members.length === 0) return null
              const isFolded = folded.has(g.id)
              return (
                <div key={g.id} className={`island-group${isFolded ? ' folded' : ''}`} data-group-id={g.id}>
                  <div className="island-group-head">
                    <button className="island-fold" aria-expanded={!isFolded} onClick={() => toggle(g.id)}>
                      <svg className="island-chevron" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
                        <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                      <span className="swatch" style={{ background: g.color }} />
                      <span className="island-group-name">{g.name}</span>
                      {isFolded && (
                        <span className="island-dots">
                          {members.map((n) => (
                            <span key={n.id} className={`status-dot status-${terms[n.id]?.status ?? 'idle'}`} />
                          ))}
                        </span>
                      )}
                      <span className="island-count">{members.length}</span>
                    </button>
                    <button className="icon-btn" title="Show group" onClick={() => onPick(g.id)}>
                      <LocateIcon />
                    </button>
                  </div>
                  <div className="island-group-body">
                    <div>{members.map(row)}</div>
                  </div>
                </div>
              )
            })}
            {terminals.filter((n) => !n.groupId).map(row)}
          </section>
        ))}
      </div>
    </div>
  )
}

interface RowProps {
  node: TerminalNode
  rt: TermRuntime | undefined
  digest: ClaudeDigest | undefined
  active: boolean
  onPick(id: string): void
}

function IslandRow({ node, rt, digest, active, onPick }: RowProps) {
  const mood = claudeMood(node, rt)
  const status = rt?.status ?? 'idle'
  return (
    <button
      className={`island-row${active ? ' active' : ''}${node.unreadSince ? ' unread' : ''}`}
      data-node-id={node.id}
      onClick={() => onPick(node.id)}
    >
      <span className="island-icon">
        {mood ? (
          <ClaudeMascot mood={mood} inline />
        ) : (
          <span
            className={`status-dot status-${status}`}
            style={{ '--preset': PRESETS[node.preset].color } as React.CSSProperties}
          />
        )}
      </span>
      <span className="island-text">
        <span className="island-name">{terminalName(node, rt)}</span>
        <span className="island-sub">{basename(rt?.cwd ?? node.cwd) || PRESETS[node.preset].label}</span>
        {digest?.prompt && <span className="island-prompt">› {digest.prompt}</span>}
        {digest?.reply && <span className="island-reply">{digest.reply}</span>}
      </span>
      <span className={`island-status tone-${mood ?? status}`}>{mood ? MOOD_LABELS[mood] : STATUS_LABELS[status]}</span>
    </button>
  )
}
