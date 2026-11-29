import { join } from 'node:path'
import { BrowserWindow, screen } from 'electron'

// Room for the island at its largest; whatever it doesn't cover lets clicks through.
const WIDTH = 560
const HEIGHT = 460
// A notched MacBook's menu bar is about 37pt tall; without a notch it is 24.
const NOTCH_BAR_MIN = 32

interface Placement {
  bounds: Electron.Rectangle
  /** What the page needs to know about the display, as its query string. */
  query: { bar: string; notch: string }
}

/** Top center of the display with the notch (the built-in one), else of the main display. */
function placement(): Placement {
  const display = screen.getAllDisplays().find((d) => d.internal) ?? screen.getPrimaryDisplay()
  const bar = display.workArea.y - display.bounds.y
  return {
    bounds: {
      x: Math.round(display.bounds.x + display.bounds.width / 2 - WIDTH / 2),
      y: display.bounds.y,
      width: WIDTH,
      height: HEIGHT
    },
    query: { bar: String(Math.max(bar, 24)), notch: bar >= NOTCH_BAR_MIN ? '1' : '0' }
  }
}

/**
 * The island at the top of the screen, around the camera notch: a borderless, transparent panel above
 * the menu bar on every Space. It never takes focus; the page asks for the mouse only while it is over
 * the island itself.
 */
export class NotchWindow {
  private win: BrowserWindow | null = null
  private placed: Placement | null = null

  constructor(
    private preload: string,
    /** Messages a freshly loaded island needs to catch up on. */
    private catchUp: () => Array<[string, unknown]>
  ) {}

  get open(): boolean {
    return !!this.win && !this.win.isDestroyed()
  }

  show(): void {
    if (this.open) return
    const placed = placement()
    const win = new BrowserWindow({
      ...placed.bounds,
      type: 'panel',
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: { preload: this.preload, sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false }
    })
    // Over the menu bar, like the notch it hangs from; on every Space and over full-screen apps.
    win.setAlwaysOnTop(true, 'status')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    win.setIgnoreMouseEvents(true, { forward: true })
    // macOS keeps windows out of the menu bar on creation; put it back on the top edge.
    win.setBounds(placed.bounds)
    win.once('ready-to-show', () => win.showInactive())
    win.webContents.on('did-finish-load', () => {
      for (const [channel, payload] of this.catchUp()) win.webContents.send(channel, payload)
    })
    win.on('closed', () => {
      if (this.win === win) this.win = null
    })

    this.win = win
    this.placed = placed
    this.load(placed)
  }

  private load({ query }: Placement): void {
    if (process.env.ELECTRON_RENDERER_URL) void this.win!.loadURL(`${process.env.ELECTRON_RENDERER_URL}/notch.html?${new URLSearchParams(query)}`)
    else void this.win!.loadFile(join(__dirname, '../renderer/notch.html'), { query })
  }

  hide(): void {
    this.win?.destroy()
    this.win = null
  }

  /** Follows display changes: moves with the top edge, and reloads if the menu bar or notch changed. */
  reposition(): void {
    if (!this.open) return
    const next = placement()
    const prev = this.placed!
    this.placed = next
    if (JSON.stringify(next.bounds) !== JSON.stringify(prev.bounds)) this.win!.setBounds(next.bounds)
    if (JSON.stringify(next.query) !== JSON.stringify(prev.query)) this.load(next)
  }

  send(channel: string, payload: unknown): void {
    if (this.open) this.win!.webContents.send(channel, payload)
  }

  setInteractive(on: boolean): void {
    if (this.open) this.win!.setIgnoreMouseEvents(!on, { forward: true })
  }

  /** Takes the keyboard for a reply (as a panel, without bringing the app forward), then gives it back. */
  setTyping(on: boolean): void {
    if (!this.open) return
    this.win!.setFocusable(on)
    if (on) this.win!.focus()
    else this.win!.blur()
  }
}
