import { execFile } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { app, net } from 'electron'

// Updates for an app installed from a release disk image: the newest notarized image on GitHub is
// downloaded, its app checked to be signed by us, and left in builds/shell, where builds.ts swaps it in
// on the next quit (the same way a repackaged bundle from `npm run app` goes in).

const REPO = 'deemiles/terminalvas'
const TEAM_ID = '7UXYZ6MY8P'
const CHECK_EVERY_MS = 60 * 60_000
// Coming back to the app checks too, at most this often.
const FOCUS_CHECK_MS = 10 * 60_000
// Only an app signed with our Developer ID may replace the installed one.
const REQUIREMENT = `=anchor apple generic and certificate leaf[subject.OU] = "${TEAM_ID}"`

export type ReleaseCheck =
  | { kind: 'latest'; version: string }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string }

interface Release {
  tag_name: string
  draft: boolean
  prerelease: boolean
  assets: Array<{ name: string; browser_download_url: string }>
}

/** 1 when a is newer than b, by numeric dotted parts. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.-]/).map((p) => parseInt(p, 10) || 0)
  const pb = b.replace(/^v/, '').split(/[.-]/).map((p) => parseInt(p, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return Math.sign(d)
  }
  return 0
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5 * 60_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} ${args[0]}: ${stderr.trim() || err.message}`))
      else resolve(stdout)
    })
  })
}

export class ReleaseUpdater {
  private busy: Promise<ReleaseCheck> | null = null
  private timer: NodeJS.Timeout | undefined
  private lastCheck = 0
  /** Version waiting in builds/shell, once one is downloaded. */
  staged: string | null = null

  constructor(
    /** builds/shell: where a bundle that replaces the running one waits. */
    private shellDir: string,
    private onStaged: (version: string) => void
  ) {}

  private get asset(): string {
    return `Terminalvas-${process.arch}.dmg`
  }

  start(): void {
    const tick = (): void => void this.check().catch(() => undefined)
    setTimeout(tick, 15_000)
    this.timer = setInterval(tick, CHECK_EVERY_MS)
  }

  stop(): void {
    clearInterval(this.timer)
  }

  /** The app came to the front: a release that came out while it sat in the background shows up now. */
  focused(): void {
    if (Date.now() - this.lastCheck > FOCUS_CHECK_MS) void this.check().catch(() => undefined)
  }

  /** Looks for a newer release and downloads it; concurrent calls share one check. */
  check(): Promise<ReleaseCheck> {
    this.lastCheck = Date.now()
    this.busy ??= this.doCheck()
      .catch((err: Error): ReleaseCheck => ({ kind: 'error', message: err.message }))
      .finally(() => (this.busy = null))
    return this.busy
  }

  private async doCheck(): Promise<ReleaseCheck> {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Terminalvas-Updater' }
    })
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    const release = (await res.json()) as Release
    const version = release.tag_name.replace(/^v/, '')
    if (release.draft || release.prerelease || compareVersions(version, app.getVersion()) <= 0) {
      return { kind: 'latest', version: app.getVersion() }
    }
    if (this.staged === version) return { kind: 'downloaded', version }
    const asset = release.assets.find((a) => a.name === this.asset)
    if (!asset) throw new Error(`Release ${version} has no ${this.asset}`)
    await this.install(asset.browser_download_url)
    this.staged = version
    this.onStaged(version)
    return { kind: 'downloaded', version }
  }

  /** Downloads the image, copies its app next to builds/shell, verifies it, then moves it into place. */
  private async install(url: string): Promise<void> {
    const work = mkdtempSync(join(tmpdir(), 'terminalvas-update-'))
    const dmg = join(work, this.asset)
    const mount = join(work, 'mnt')
    const partial = join(this.shellDir, 'Terminalvas.app.partial')
    const target = join(this.shellDir, 'Terminalvas.app')
    let mounted = false
    try {
      const res = await net.fetch(url, { headers: { 'User-Agent': 'Terminalvas-Updater' } })
      if (!res.ok || !res.body) throw new Error(`Download failed: ${res.status}`)
      await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dmg))

      mkdirSync(mount)
      await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount])
      mounted = true
      const source = join(mount, 'Terminalvas.app')
      if (!existsSync(source)) throw new Error('The disk image has no Terminalvas.app')

      mkdirSync(this.shellDir, { recursive: true })
      rmSync(partial, { recursive: true, force: true })
      await run('/usr/bin/ditto', [source, partial])
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', `-R${REQUIREMENT}`, partial])

      rmSync(target, { recursive: true, force: true })
      renameSync(partial, target)
    } finally {
      if (mounted) await run('/usr/bin/hdiutil', ['detach', mount, '-quiet', '-force']).catch(() => undefined)
      rmSync(partial, { recursive: true, force: true })
      rmSync(work, { recursive: true, force: true })
    }
  }
}
