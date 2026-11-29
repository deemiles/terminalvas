import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell } from 'electron'
import type { BoardState, CrewLaunch, MenuCommand, NotchAnswer, NotchItem, NotifyRequest, PtyAttachOptions, UpdateStatus } from '@shared/types'
import { PtyManager } from './pty'
import { HookServer, installClaudeHooks } from './claude-hooks'
import { claudeDigests, claudeLastReply, rememberTranscript } from './claude-logs'
import { cancelPlan, launchCommand, planTask } from './crew'
import { openFirstFile } from './open-file'
import { LimitsStore } from './claude-limits'
import { BoardStore } from './board-store'
import { Builds } from './builds'
import { buildMenu } from './menu'
import { NotchWindow } from './notch'

// Resolved before the overrides below: installed builds live with the app's own data (see boot.ts).
const builds = app.isPackaged ? new Builds(join(app.getPath('userData'), 'builds'), __BUILD_ID__) : null

// Lets tests and parallel dev instances keep their own board.
if (process.env.TERMINALVAS_USER_DATA) app.setPath('userData', process.env.TERMINALVAS_USER_DATA)
// A source checkout run with `npm run dev` never fights the installed app over board.json.
else if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'Terminalvas Dev'))

let win: BrowserWindow | null = null
let allowClose = false
let relaunch = false

const send = (channel: string, payload: unknown): void => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

const limits = new LimitsStore(join(app.getPath('userData'), 'claude-limits.json'))

const hooks = new HookServer({
  event: (e, transcriptPath) => {
    if (e.sessionId && transcriptPath) rememberTranscript(e.sessionId, transcriptPath)
    send('claude:event', e)
  },
  statusLine: (input) => {
    const next = limits.take(input)
    if (next) everywhere('claude:limits', next)
  }
})

const ptys = new PtyManager(
  {
    data: (e) => send('pty:data', e),
    exit: (e) => send('pty:exit', e)
  },
  { envFor: (id) => hooks.envFor(id), historyDir: join(app.getPath('userData'), 'history') }
)

let caffeinate: ChildProcess | null = null

/**
 * Starts or stops `caffeinate -d`; `-w` ties it to this process, so a crash can't leave the Mac awake. The
 * board and the notch island both have a cup, and each hears of every change, whichever cup made it.
 */
function setAwake(on: boolean): boolean {
  if (on && !caffeinate) {
    const proc = spawn('caffeinate', ['-d', '-w', String(process.pid)], { stdio: 'ignore' })
    const gone = (): void => {
      if (caffeinate !== proc) return
      caffeinate = null
      everywhere('awake', false)
    }
    proc.on('exit', gone)
    proc.on('error', gone)
    caffeinate = proc
    everywhere('awake', true)
  } else if (!on && caffeinate) {
    const proc = caffeinate
    caffeinate = null
    proc.kill()
    everywhere('awake', false)
  }
  return !!caffeinate
}

// Held until closed: a notification that gets garbage-collected stops answering clicks.
const notifications = new Set<Notification>()

/** Brings the board to the front, on this node. */
function bringForward(nodeId: string): void {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
  send('go-to', nodeId)
}

/** The notch island pops open with it when it's on; otherwise it's a macOS notification. */
function notify(req: NotifyRequest): void {
  if (notch.open) {
    notch.send('notch:toast', req)
    return
  }
  if (!Notification.isSupported()) return
  const n = new Notification({ title: req.title, body: req.body, silent: true })
  notifications.add(n)
  n.on('close', () => notifications.delete(n))
  n.on('click', () => {
    notifications.delete(n)
    bringForward(req.nodeId)
  })
  n.show()
  if (!win?.isFocused()) app.dock?.bounce('informational')
}

// ---------- voice and Dock ----------

let speech: ChildProcess | null = null

/** Milena reads it out; a newer line cuts off one still being spoken. */
function speak(text: string): void {
  if (process.platform !== 'darwin') return
  speech?.kill()
  speech = spawn('say', ['-v', 'Milena', text], { stdio: 'ignore' })
  speech.on('error', () => undefined)
}

let dockTimer: NodeJS.Timeout | undefined

/** Cycles the Dock icon through the frames the board drew; none puts the app's own icon back. */
function animateDock(frames: string[], frameMs: number): void {
  clearInterval(dockTimer)
  if (!app.dock) return
  const images = frames.map((f) => nativeImage.createFromDataURL(f))
  if (images.length === 0) {
    app.dock.setIcon(nativeImage.createFromPath(join(process.resourcesPath, 'icon.icns')))
    return
  }
  let i = 0
  app.dock.setIcon(images[0])
  if (images.length > 1) {
    dockTimer = setInterval(() => app.dock?.setIcon(images[(i = (i + 1) % images.length)]), frameMs)
  }
}

// ---------- notch island ----------

const prefsFile = join(app.getPath('userData'), 'prefs.json')
const prefs: { notch: boolean } = { notch: true }
try {
  Object.assign(prefs, JSON.parse(readFileSync(prefsFile, 'utf8')))
} catch {
  // Defaults.
}

// What the board last published, for a notch window that opens (or reopens) later.
let notchItems: NotchItem[] = []
const notch = new NotchWindow(join(__dirname, '../preload/index.js'), () => [
  ['notch:items', notchItems],
  ['claude:limits', limits.get()],
  ['awake', !!caffeinate]
])

function setNotch(on: boolean): void {
  prefs.notch = on
  writeFileSync(prefsFile, JSON.stringify(prefs))
  if (on) notch.show()
  else notch.hide()
  refreshMenu()
}

/** To the board and the notch island alike. */
function everywhere(channel: string, payload: unknown): void {
  send(channel, payload)
  notch.send(channel, payload)
}

const board = new BoardStore(join(app.getPath('userData'), 'board.json'), async (ids) => {
  const [cwds, claude] = await Promise.all([ptys.cwds(ids), ptys.claudeSessions(ids)])
  return { cwds, claude }
})

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 640,
    minHeight: 420,
    show: false,
    title: 'Terminalvas',
    backgroundColor: '#0b0c0f',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => win?.show())

  // Links must never navigate the board away; open them in the default browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })

  win.on('close', (e) => {
    if (allowClose) return
    e.preventDefault()
    void confirmQuit().then((ok) => {
      if (!ok) return
      allowClose = true
      app.quit()
    })
  })
  win.on('closed', () => {
    win = null
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

let updateReady = false

function updateStatus(): UpdateStatus {
  const canRebuild = !!builds && existsSync(join(__SOURCE_DIR__, 'package.json'))
  return { ready: updateReady, sourceDir: canRebuild ? __SOURCE_DIR__ : null }
}

function refreshMenu(): void {
  const update = builds ? { ...updateStatus(), restart: () => void restartToUpdate() } : undefined
  const notchMenu = { on: prefs.notch, toggle: () => setNotch(!prefs.notch) }
  Menu.setApplicationMenu(buildMenu((cmd: MenuCommand) => send('menu', cmd), update, notchMenu))
}

async function restartToUpdate(): Promise<void> {
  if (!(await confirmQuit())) return
  allowClose = true
  relaunch = true
  app.quit()
}

async function confirmQuit(): Promise<boolean> {
  const busy = (await Promise.all(ptys.liveIds().map((id) => ptys.hasChildren(id)))).filter(Boolean).length
  if (busy === 0 || !win) return true
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Quit', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: `${busy} terminal${busy > 1 ? 's are' : ' is'} still running a process`,
    detail: 'Quitting will stop them. The board layout is kept and shells reopen in the same folders.'
  })
  return response === 0
}

ipcMain.handle('pty:attach', (_e, opts: PtyAttachOptions) => ptys.attach(opts))
ipcMain.handle('pty:restart', (_e, opts: PtyAttachOptions) => ptys.restart(opts))
ipcMain.handle('pty:kill', (_e, id: string) => {
  ptys.kill(id)
  ptys.forgetHistory(id)
})
ipcMain.handle('pty:has-children', (_e, id: string) => ptys.hasChildren(id))
ipcMain.handle('pty:cwds', (_e, ids: string[]) => ptys.cwds(ids))
ipcMain.handle('pty:claude-sessions', (_e, ids: string[]) => ptys.claudeSessions(ids))
ipcMain.handle('claude:digests', (_e, sessionIds: string[]) => claudeDigests(sessionIds))
ipcMain.handle('claude:limits', () => limits.get())
ipcMain.handle('crew:plan', (_e, taskId: string, task: string, cwd: string) => planTask(taskId, task, cwd))
ipcMain.on('crew:cancel', (_e, taskId: string) => cancelPlan(taskId))
ipcMain.handle('crew:launch', (_e, req: CrewLaunch) => launchCommand(join(app.getPath('userData'), 'tasks'), req))
ipcMain.handle('crew:last-reply', (_e, sessionId: string) => claudeLastReply(sessionId))
ipcMain.handle('awake:set', (_e, on: boolean) => setAwake(on))
ipcMain.handle('awake:get', () => !!caffeinate)
ipcMain.on('app:notify', (_e, req: NotifyRequest) => notify(req))
ipcMain.on('app:speak', (_e, text: string) => speak(text))
ipcMain.on('app:dock-frames', (_e, frames: string[], frameMs: number) => animateDock(frames, frameMs))
ipcMain.on('notch:publish', (_e, items: NotchItem[]) => {
  notchItems = items
  notch.send('notch:items', items)
})
ipcMain.on('notch:pick', (_e, nodeId: string) => bringForward(nodeId))
ipcMain.on('notch:interactive', (_e, on: boolean) => notch.setInteractive(on))
ipcMain.on('notch:typing', (_e, on: boolean) => notch.setTyping(on))
// Keys for Claude's prompt in that terminal: Enter takes the permission dialog's default (Yes), Esc says no.
ipcMain.on('notch:answer', (_e, nodeId: string, answer: NotchAnswer) => {
  const keys = answer.kind === 'allow' ? '\r' : answer.kind === 'deny' ? '\x1b' : `${answer.text.replace(/[\r\n]+/g, ' ')}\r`
  ptys.write(nodeId, keys)
})
ipcMain.on('app:badge', (_e, count: number) => app.setBadgeCount(Math.max(0, count)))
ipcMain.on('pty:write', (_e, id: string, data: string) => ptys.write(id, data))
ipcMain.on('pty:resize', (_e, id: string, cols: number, rows: number) => ptys.resize(id, cols, rows))

ipcMain.handle('state:load', () => {
  builds?.markGood()
  return board.load()
})
ipcMain.on('state:save', (_e, state: BoardState) => board.save(state))

ipcMain.handle('dialog:confirm', async (_e, message: string, detail?: string) => {
  if (!win) return false
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['OK', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message,
    detail
  })
  return response === 0
})
ipcMain.handle('dialog:pick-folder', async (_e, message: string, defaultPath?: string) => {
  if (!win) return null
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: message,
    message,
    defaultPath,
    buttonLabel: 'Choose',
    properties: ['openDirectory', 'createDirectory']
  })
  return canceled ? null : (filePaths[0] ?? null)
})
ipcMain.handle('file:open', (_e, candidates: string[], cwd?: string) => openFirstFile(candidates, cwd))
ipcMain.on('shell:open-external', (_e, url: string) => {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
})
ipcMain.handle('update:status', () => updateStatus())
ipcMain.on('update:restart', () => void restartToUpdate())

app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(async () => {
  app.setAboutPanelOptions({ version: __BUILD_ID__ })
  try {
    installClaudeHooks()
  } catch (err) {
    console.error('Could not add Claude Code hooks:', err)
  }
  // Terminals get the hook URL when they spawn, so the server has to be up first.
  await hooks.start()
  if (builds) {
    builds.prune()
    updateReady = builds.updateReady()
    builds.watch(() => {
      const next = builds.updateReady()
      if (next === updateReady) return
      updateReady = next
      refreshMenu()
      send('update:status', updateStatus())
    })
  }
  refreshMenu()
  createWindow()
  if (prefs.notch) notch.show()
  for (const change of ['display-added', 'display-removed', 'display-metrics-changed'] as const) {
    screen.on(change as 'display-added', () => notch.reposition())
  }
  app.on('activate', () => {
    if (!win) createWindow()
  })
})

app.on('window-all-closed', () => app.quit())

// Shells are stopped and waited for before the app goes: a shell's exit reaching node-pty mid-teardown
// aborts the whole process.
const SHELL_EXIT_WAIT_MS = 1500
let shellsStopped = false

app.on('will-quit', (e) => {
  if (!shellsStopped) {
    e.preventDefault()
    board.flushSync((ids) => ({ cwds: ptys.cwdsSync(ids), claude: ptys.claudeSessionsSync(ids) }))
    ptys.saveHistory()
    setAwake(false)
    void ptys.killAllAndWait(SHELL_EXIT_WAIT_MS).then(() => {
      shellsStopped = true
      app.quit()
    })
    return
  }
  // A repackaged bundle goes in on any quit; it relaunches the app itself, since app.relaunch()
  // would start the old one.
  if (builds?.stagedApp()) builds.swapAfterExit(resolve(app.getPath('exe'), '../../..'), relaunch)
  else if (relaunch) app.relaunch()
})
