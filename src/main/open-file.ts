import { appendFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, isAbsolute, join, resolve } from 'node:path'
import { shell } from 'electron'

// Programs and installers are shown in Finder: a double-click on a name in some output must not run anything.
const RUNNABLE = /\.(app|command|tool|terminal|scpt|scptd|applescript|workflow|action|pkg|mpkg|jar)$/i
// Set by tests: what would open is noted there instead.
const OPENED_LOG = process.env.TERMINALVAS_OPENED

/** Opens the first of these paths that exists with its default app; resolves to that path, or null. */
export async function openFirstFile(candidates: string[], cwd?: string): Promise<string | null> {
  for (const c of candidates) {
    const path = c.startsWith('~/') ? join(homedir(), c.slice(2)) : isAbsolute(c) ? c : cwd ? resolve(cwd, c) : null
    const st = path ? statSync(path, { throwIfNoEntry: false }) : undefined
    if (!path || !st) continue
    const reveal = RUNNABLE.test(path) || (st.isFile() && (st.mode & 0o111) !== 0 && !extname(path))
    if (OPENED_LOG) appendFileSync(OPENED_LOG, `${reveal ? 'reveal' : 'open'} ${path}\n`)
    else if (reveal) shell.showItemInFolder(path)
    else await shell.openPath(path)
    return path
  }
  return null
}
