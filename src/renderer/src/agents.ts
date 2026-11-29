import type { AgentEvent, TerminalNode } from '@shared/types'
import { useBoard } from './store'
import { markSeen, reactToTests, remember, terminalName, useRuntime, wake } from './runtime'
import { goTo } from './commands'
import { chime, useVoice } from './sound'
import { formatDuration, refreshDigests, useDigests } from './digests'
import { crewStopped } from './crew'

// A turn at least this long is worth a notification when it ends, and a cheer from the mascot.
const LONG_TURN_MS = 15_000
const CELEBRATE_MS = 4_000

// Claude also nudges after a minute of idling at the prompt; that is not a request.
const isIdleNudge = (e: AgentEvent): boolean =>
  e.notificationType === 'idle_prompt' || /waiting for your input/i.test(e.message ?? '')

/** The user has this terminal in front of them. */
const watching = (id: string): boolean => document.hasFocus() && useBoard.getState().activeNodeId === id

const findTerminal = (id: string): TerminalNode | undefined =>
  useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .find((n): n is TerminalNode => n.id === id && n.kind === 'terminal')

/** Sound and a macOS notification for a terminal you are not looking at. */
async function alert(id: string, kind: 'done' | 'waiting', detail: string): Promise<void> {
  const node = findTerminal(id)
  if (!node) return
  const name = terminalName(node, useRuntime.getState().terms[id])
  if (watching(id)) return
  chime(kind)
  if (useVoice.getState().on) window.api.speak(kind === 'done' ? `${name} готов` : `${name}: нужно твоё решение`)
  let body = detail
  if (kind === 'done' && node.claudeSession) {
    await refreshDigests([node.claudeSession])
    const reply = useDigests.getState().bySession[node.claudeSession]?.reply
    if (reply) body += ` · ${reply.slice(0, 140)}`
  }
  window.api.notify({ kind, title: name, body, nodeId: id })
}

function celebrate(id: string): void {
  useRuntime.getState().patch(id, { celebrating: true })
  setTimeout(() => useRuntime.getState().patch(id, { celebrating: false }), CELEBRATE_MS)
}

export function handleAgentEvent(e: AgentEvent): void {
  const { patch } = useRuntime.getState()
  const prev = useRuntime.getState().terms[e.id]
  const now = Date.now()
  if (e.sessionId) remember(e.id, { claudeSession: e.sessionId })
  wake(e.id)
  // Moving on means whatever it asked for was answered.
  const answered = prev?.status === 'attention' ? { status: 'idle' as const } : {}

  switch (e.event) {
    case 'SessionStart':
      patch(e.id, { agent: 'idle', agentSince: now, workStart: undefined, ask: undefined })
      break
    case 'UserPromptSubmit':
      // Typing the next prompt means the last result was read.
      markSeen(e.id)
      patch(e.id, { ...answered, agent: 'working', agentSince: now, workStart: now, ask: undefined, prompt: e.prompt?.trim() || prev?.prompt })
      break
    case 'PostToolUse':
      if (e.tests) reactToTests(e.id, e.tests)
      if (prev?.agent !== 'working') patch(e.id, { ...answered, agent: 'working', agentSince: now, workStart: prev?.workStart ?? now, ask: undefined })
      break
    case 'Notification':
      if (isIdleNudge(e)) break
      patch(e.id, { agent: 'waiting', agentSince: now, ask: e.message, ...(watching(e.id) ? {} : { status: 'attention' as const }) })
      void alert(e.id, 'waiting', e.message || 'Claude needs you')
      break
    case 'Stop': {
      const took = prev?.workStart ? now - prev.workStart : 0
      patch(e.id, { ...answered, agent: 'idle', agentSince: now, workStart: undefined, ask: undefined })
      if (!watching(e.id)) remember(e.id, { unreadSince: now })
      if (took >= LONG_TURN_MS) {
        celebrate(e.id)
        void alert(e.id, 'done', `Done in ${formatDuration(took)}`)
      }
      void crewStopped(e.id, e.sessionId ?? findTerminal(e.id)?.claudeSession)
      break
    }
    case 'SessionEnd':
      patch(e.id, { agent: undefined, workStart: undefined, ask: undefined })
      break
  }
  if (e.sessionId && (e.event === 'UserPromptSubmit' || e.event === 'Stop')) void refreshDigests([e.sessionId])
}

window.api.claude.onEvent(handleAgentEvent)
window.api.onGoTo(goTo)

// Dock badge: how many terminals are waiting for you.
let badge = -1
useRuntime.subscribe((s) => {
  const count = Object.values(s.terms).filter((t) => t.agent === 'waiting' || t.status === 'attention').length
  if (count === badge) return
  badge = count
  window.api.setBadge(count)
})
