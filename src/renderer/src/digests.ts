import { create } from 'zustand'
import type { ClaudeDigest } from '@shared/types'

/** What each Claude session is about (latest prompt, reply, cost), by session id. */
export const useDigests = create<{ bySession: Record<string, ClaudeDigest> }>()(() => ({ bySession: {} }))

export async function refreshDigests(sessionIds: string[]): Promise<void> {
  const ids = [...new Set(sessionIds)]
  if (ids.length === 0) return
  const fresh = await window.api.claude.digests(ids)
  useDigests.setState((s) => ({ bySession: { ...s.bySession, ...fresh } }))
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}
