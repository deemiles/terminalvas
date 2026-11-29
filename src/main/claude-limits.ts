import { readFileSync, writeFileSync } from 'node:fs'
import type { ClaudeLimits, LimitWindow } from '@shared/types'

// Unchanged numbers are still passed on this often, so "updated … ago" stays honest.
const REFRESH_MS = 30_000

function limitWindow(v: unknown): LimitWindow | undefined {
  const w = v as { used_percentage?: unknown; resets_at?: unknown } | undefined
  return typeof w?.used_percentage === 'number' && typeof w.resets_at === 'number'
    ? { usedPercentage: w.used_percentage, resetsAt: w.resets_at }
    : undefined
}

/** Subscription limits from Claude Code's status line input, kept on disk so a relaunch shows the last ones. */
export class LimitsStore {
  private current: ClaudeLimits | null = null

  constructor(private file: string) {
    try {
      this.current = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      // Nothing reported yet.
    }
  }

  get(): ClaudeLimits | null {
    return this.current
  }

  /** Reads a status line input; returns the limits when they are worth passing on. */
  take(input: Record<string, unknown>): ClaudeLimits | null {
    // Absent until the session's first API response, and for accounts without subscription limits.
    const reported = input.rate_limits as Record<string, unknown> | undefined
    const fiveHour = limitWindow(reported?.five_hour)
    const sevenDay = limitWindow(reported?.seven_day)
    if (!fiveHour && !sevenDay) return null
    const prev = this.current
    const same = JSON.stringify([fiveHour, sevenDay]) === JSON.stringify([prev?.fiveHour, prev?.sevenDay])
    if (same && prev && Date.now() - prev.updatedAt < REFRESH_MS) return null
    this.current = { fiveHour, sevenDay, updatedAt: Date.now() }
    writeFileSync(this.file, JSON.stringify(this.current))
    return this.current
  }
}
