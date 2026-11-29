import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BoardState } from '@shared/types'

const WRITE_DELAY_MS = 800

/** What only the running processes know, merged into each save. */
export interface LiveFacts {
  /** Working directory of each shell. */
  cwds: Record<string, string>
  /** Claude Code session running in a terminal right now. */
  claude: Record<string, string>
}

/** Persists the board as versioned JSON; keeps the latest state in memory so quit can flush it synchronously. */
export class BoardStore {
  private latest: BoardState | null = null
  private timer: NodeJS.Timeout | null = null

  constructor(
    private file: string,
    private resolveLive: (ids: string[]) => Promise<LiveFacts>
  ) {}

  load(): BoardState | null {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as BoardState
      return parsed.version === 1 && Array.isArray(parsed.workspaces) ? parsed : null
    } catch {
      return null
    }
  }

  save(state: BoardState): void {
    this.latest = state
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      const snapshot = this.latest
      if (!snapshot) return
      void this.resolveLive(terminalIds(snapshot)).then((live) => this.write(withLive(snapshot, live)))
    }, WRITE_DELAY_MS)
  }

  flushSync(live: (ids: string[]) => LiveFacts): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.latest) this.write(withLive(this.latest, live(terminalIds(this.latest))))
  }

  private write(state: BoardState): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2))
    renameSync(tmp, this.file)
  }
}

function terminalIds(state: BoardState): string[] {
  return state.workspaces.flatMap((w) => w.nodes.filter((n) => n.kind === 'terminal').map((n) => n.id))
}

function withLive(state: BoardState, { cwds, claude }: LiveFacts): BoardState {
  return {
    ...state,
    workspaces: state.workspaces.map((w) => ({
      ...w,
      nodes: w.nodes.map((n) =>
        n.kind === 'terminal'
          ? {
              ...n,
              cwd: cwds[n.id] ?? n.cwd,
              claudeSession: claude[n.id] ?? n.claudeSession,
              resumeClaude: claude[n.id] ? true : undefined
            }
          : n
      )
    }))
  }
}
