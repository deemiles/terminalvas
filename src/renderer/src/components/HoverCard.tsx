import { useEffect } from 'react'
import { create } from 'zustand'
import type { TerminalNode } from '@shared/types'
import { useBoard } from '../store'
import { terminalName, useRuntime } from '../runtime'
import { formatDuration, refreshDigests, useDigests } from '../digests'
import { ClaudeMascot, claudeMood, MOOD_LABELS } from './ClaudeMascot'

const SHOW_DELAY_MS = 450

interface HoverState {
  nodeId: string | null
  rect: DOMRect | null
}

const useHoverCard = create<HoverState>()(() => ({ nodeId: null, rect: null }))

let timer = 0

/** Header hover handlers: the card shows after a short rest, and goes as soon as the pointer leaves. */
export function hoverCardProps(nodeId: string): Pick<React.HTMLAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave'> {
  return {
    onPointerEnter: (e) => {
      const el = e.currentTarget
      clearTimeout(timer)
      timer = window.setTimeout(() => useHoverCard.setState({ nodeId, rect: el.getBoundingClientRect() }), SHOW_DELAY_MS)
    },
    onPointerLeave: hideHoverCard
  }
}

export function hideHoverCard(): void {
  clearTimeout(timer)
  if (useHoverCard.getState().nodeId) useHoverCard.setState({ nodeId: null, rect: null })
}

const basename = (p?: string): string => (p ? p.split('/').filter(Boolean).pop() ?? '/' : '')

/** What a Claude terminal is busy with, shown under its header. */
export function HoverCard() {
  const { nodeId, rect } = useHoverCard()
  const node = useBoard((s) =>
    nodeId ? s.workspaces.flatMap((w) => w.nodes).find((n): n is TerminalNode => n.id === nodeId && n.kind === 'terminal') : undefined
  )
  const rt = useRuntime((s) => (nodeId ? s.terms[nodeId] : undefined))
  const digest = useDigests((s) => (node?.claudeSession ? s.bySession[node.claudeSession] : undefined))

  useEffect(() => {
    if (node?.claudeSession) void refreshDigests([node.claudeSession])
  }, [node?.claudeSession])

  useEffect(() => {
    if (!nodeId) return
    window.addEventListener('pointerdown', hideHoverCard, true)
    window.addEventListener('wheel', hideHoverCard, true)
    return () => {
      window.removeEventListener('pointerdown', hideHoverCard, true)
      window.removeEventListener('wheel', hideHoverCard, true)
    }
  }, [nodeId])

  const mood = node && claudeMood(node, rt)
  if (!node || !rect || !mood) return null

  // Below the header, or above it when the window's bottom is too close.
  const below = rect.bottom + 300 < window.innerHeight
  const place = below ? { top: rect.bottom + 8 } : { bottom: window.innerHeight - rect.top + 8 }
  const facts = [
    basename(rt?.cwd ?? node.cwd),
    rt?.agent === 'working' && rt.workStart && `working ${formatDuration(Date.now() - rt.workStart)}`
  ].filter(Boolean)

  return (
    <div className="hover-card" style={{ left: Math.min(rect.left, window.innerWidth - 400), ...place }}>
      <div className="hover-card-head">
        <ClaudeMascot mood={mood} inline />
        <span className="hover-card-name">{terminalName(node, rt)}</span>
        <span className={`island-status tone-${mood}`}>{MOOD_LABELS[mood]}</span>
      </div>
      {facts.length > 0 && <div className="hover-card-facts">{facts.join(' · ')}</div>}
      {digest?.prompt && (
        <div className="hover-card-prompt">
          <span>You</span>
          {digest.prompt}
        </div>
      )}
      {digest?.reply && (
        <div className="hover-card-reply">
          <span>Claude</span>
          {digest.reply}
        </div>
      )}
      {!digest?.prompt && !digest?.reply && <div className="hover-card-facts">No conversation yet</div>}
    </div>
  )
}
