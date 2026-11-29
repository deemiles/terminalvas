import type { NotchItem } from '@shared/types'
import { useBoard } from './store'
import { terminalName, useRuntime } from './runtime'
import { refreshDigests, useDigests } from './digests'
import { claudeMood } from './components/ClaudeMascot'

const PUBLISH_DELAY_MS = 150
// The island shows each terminal's last prompt; hooks report new ones, this catches sessions from before.
const DIGEST_REFRESH_MS = 60_000

let published = ''
let timer = 0

/** Sends the notch island the board's Claude terminals, when they changed. */
function publish(): void {
  const { workspaces } = useBoard.getState()
  const terms = useRuntime.getState().terms
  const digests = useDigests.getState().bySession
  const colors = new Map(workspaces.flatMap((w) => w.groups).map((g) => [g.id, g.color]))
  const items: NotchItem[] = []
  // What wants you comes first: a question, then results not looked at yet, then Claudes at work, then the
  // rest; freshest first within each, by the last event or transcript write.
  const TIER: Record<string, number> = { waiting: 0, done: 1, working: 2 }
  const rank = new Map<string, { tier: number; last: number }>()
  for (const n of workspaces.flatMap((w) => w.nodes)) {
    if (n.kind !== 'terminal') continue
    const rt = terms[n.id]
    const mood = claudeMood(n, rt)
    if (!mood) continue
    const transcript = n.claudeSession ? digests[n.claudeSession]?.updatedAt : undefined
    const last = Math.max(rt?.agentSince ?? 0, n.unreadSince ?? 0, transcript ?? 0)
    rank.set(n.id, { tier: TIER[mood] ?? 3, last })
    items.push({
      id: n.id,
      name: terminalName(n, rt),
      mood,
      live: !!(rt?.claude || rt?.agent),
      ask: rt?.agent === 'waiting' ? rt.ask : undefined,
      prompt: rt?.prompt ?? (n.claudeSession ? digests[n.claudeSession]?.prompt : undefined),
      hat: n.groupId ? colors.get(n.groupId) : undefined
    })
  }
  items.sort((a, b) => {
    const [x, y] = [rank.get(a.id)!, rank.get(b.id)!]
    return x.tier - y.tier || y.last - x.last
  })
  const json = JSON.stringify(items)
  if (json === published) return
  published = json
  window.api.notch.publish(items)
}

function schedule(): void {
  clearTimeout(timer)
  timer = window.setTimeout(publish, PUBLISH_DELAY_MS)
}

useBoard.subscribe(schedule)
useRuntime.subscribe(schedule)
useDigests.subscribe(schedule)

function refreshAll(): void {
  const ids = useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .flatMap((n) => (n.kind === 'terminal' && n.claudeSession ? [n.claudeSession] : []))
  void refreshDigests(ids)
}
setTimeout(refreshAll, 2000)
setInterval(refreshAll, DIGEST_REFRESH_MS)
