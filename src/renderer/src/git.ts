import { create } from 'zustand'
import type { GitStatus } from '@shared/types'

// Git status of the folders group headers show, kept fresh while any header shows them: polled every few
// seconds, and right after Claude touches files or finishes a turn.

const POLL_MS = 5000

interface GitState {
  /** undefined: not looked at yet; null: not a git repository. */
  byDir: Record<string, GitStatus | null>
}

export const useGit = create<GitState>()(() => ({ byDir: {} }))

const watchers = new Map<string, number>()
const inFlight = new Set<string>()

export async function refreshGit(dir: string): Promise<void> {
  if (inFlight.has(dir)) return
  inFlight.add(dir)
  try {
    const status = await window.api.git.status(dir)
    useGit.setState((s) => ({ byDir: { ...s.byDir, [dir]: status } }))
  } finally {
    inFlight.delete(dir)
  }
}

const refreshAll = (): void => {
  if (document.hidden) return
  for (const dir of watchers.keys()) void refreshGit(dir)
}

/** Keeps the folder's status fresh until the returned function is called. */
export function watchGit(dir: string): () => void {
  watchers.set(dir, (watchers.get(dir) ?? 0) + 1)
  void refreshGit(dir)
  return () => {
    const n = (watchers.get(dir) ?? 1) - 1
    if (n > 0) watchers.set(dir, n)
    else watchers.delete(dir)
  }
}

setInterval(refreshAll, POLL_MS)
document.addEventListener('visibilitychange', refreshAll)
window.api.claude.onEvent((e) => {
  if (e.event === 'PostToolUse' || e.event === 'Stop') refreshAll()
})
