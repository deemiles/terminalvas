import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BUILD_ID = /^\d{8}-\d{6}$/

// Waits for the app to exit, moves the new bundle into place (putting the old one back if that
// fails) and optionally opens it. Args: pid, installed bundle, staged bundle, reopen (1/0).
const SWAP_SCRIPT = `
echo "$(date): waiting for $1 to swap in $3"
while kill -0 "$1" 2>/dev/null; do sleep 0.2; done
rm -rf "$2.old" && mv "$2" "$2.old" || { echo "could not move $2 aside"; exit 1; }
if mv "$3" "$2"; then rm -rf "$2.old"; echo swapped; else mv "$2.old" "$2"; echo "could not move the new bundle in"; fi
[ "$4" = 1 ] && /usr/bin/open "$2"
`

/** The builds `npm run app` installs next to the app's data, as seen by the running one (see boot.ts). */
export class Builds {
  constructor(
    private dir: string,
    private running: string
  ) {}

  private read(name: string): string | null {
    try {
      return readFileSync(join(this.dir, name), 'utf8').trim() || null
    } catch {
      return null
    }
  }

  /** A repackaged Terminalvas.app that `npm run app` left to replace the running one. */
  stagedApp(): string | null {
    const app = join(this.dir, 'shell', 'Terminalvas.app')
    return existsSync(app) ? app : null
  }

  /** Whether a restart would bring something new: a newer build (one that hasn't failed to start) or bundle. */
  updateReady(): boolean {
    if (this.stagedApp()) return true
    const current = this.read('current')
    if (!current || current === this.running) return false
    if (!existsSync(join(this.dir, current, 'out/main/index.js'))) return false
    return !(this.read('tried') === current && this.read('good') !== current)
  }

  /** Hands the staged bundle to a process that outlives the app and swaps it in once the app has exited. */
  swapAfterExit(installed: string, reopen: boolean): void {
    const staged = this.stagedApp()
    if (!staged || !installed.endsWith('.app')) return
    const args = ['-c', SWAP_SCRIPT, 'swap', String(process.pid), installed, staged, reopen ? '1' : '0']
    // What happened goes to swap.log: the swap runs after the app is gone, with nobody to tell.
    const log = openSync(join(this.dir, 'swap.log'), 'a')
    spawn('/bin/sh', args, { detached: true, stdio: ['ignore', log, log] }).unref()
  }

  /** The running build got the board on screen, so boot.ts may keep launching it. */
  markGood(): void {
    if (this.read('good') === this.running) return
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, 'good'), this.running)
  }

  /** Deletes old builds, keeping the running, current and last good ones. */
  prune(): void {
    const keep = new Set([this.running, this.read('current'), this.read('good')])
    let names: string[] = []
    try {
      names = readdirSync(this.dir)
    } catch {
      return
    }
    for (const name of names) {
      if (BUILD_ID.test(name) && !keep.has(name)) rmSync(join(this.dir, name), { recursive: true, force: true })
    }
  }

  watch(onChange: () => void): void {
    mkdirSync(this.dir, { recursive: true })
    let timer: NodeJS.Timeout | undefined
    watch(this.dir, () => {
      clearTimeout(timer)
      timer = setTimeout(onChange, 200)
    })
  }
}
