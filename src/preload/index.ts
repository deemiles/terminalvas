import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type {
  AgentEvent,
  ClaudeLimits,
  MenuCommand,
  NotchItem,
  NotifyRequest,
  PtyDataEvent,
  PtyExitEvent,
  TerminalvasApi,
  UpdateStatus
} from '@shared/types'
import type { RemoteState, RendererAction } from '@shared/remote'

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: TerminalvasApi = {
  platform: process.platform,
  pty: {
    attach: (opts) => ipcRenderer.invoke('pty:attach', opts),
    restart: (opts) => ipcRenderer.invoke('pty:restart', opts),
    write: (id, data) => ipcRenderer.send('pty:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
    kill: (id) => ipcRenderer.invoke('pty:kill', id),
    hasChildren: (id) => ipcRenderer.invoke('pty:has-children', id),
    cwds: (ids) => ipcRenderer.invoke('pty:cwds', ids),
    claudeSessions: (ids) => ipcRenderer.invoke('pty:claude-sessions', ids),
    onData: (cb) => subscribe<PtyDataEvent>('pty:data', cb),
    onExit: (cb) => subscribe<PtyExitEvent>('pty:exit', cb)
  },
  state: {
    load: () => ipcRenderer.invoke('state:load'),
    save: (state) => ipcRenderer.send('state:save', state)
  },
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    restart: () => ipcRenderer.send('update:restart'),
    onStatus: (cb) => subscribe<UpdateStatus>('update:status', cb)
  },
  remote: {
    state: () => ipcRenderer.invoke('remote:state'),
    enable: (on) => ipcRenderer.invoke('remote:enable', on),
    pair: () => ipcRenderer.invoke('remote:pair'),
    cancelPair: () => ipcRenderer.send('remote:cancel-pair'),
    forget: (deviceId) => ipcRenderer.send('remote:forget', deviceId),
    onState: (cb) => subscribe<RemoteState>('remote:state', cb),
    publishBoard: (board) => ipcRenderer.send('remote:board', board),
    onDo: (cb) => subscribe<{ id: number; action: RendererAction }>('remote:do', cb),
    done: (id, result, error) => ipcRenderer.send('remote:done', id, result, error)
  },
  onboarding: {
    get: () => ipcRenderer.invoke('onboarding:get'),
    answer: (connect) => ipcRenderer.invoke('onboarding:answer', connect),
    onShow: (cb) => subscribe<void>('onboarding:show', cb)
  },
  git: {
    status: (dir) => ipcRenderer.invoke('git:status', dir),
    run: (dir, action) => ipcRenderer.invoke('git:run', dir, action)
  },
  claude: {
    onEvent: (cb) => subscribe<AgentEvent>('claude:event', cb),
    digests: (sessionIds) => ipcRenderer.invoke('claude:digests', sessionIds),
    limits: () => ipcRenderer.invoke('claude:limits'),
    onLimits: (cb) => subscribe<ClaudeLimits>('claude:limits', cb)
  },
  crew: {
    plan: (taskId, task, cwd) => ipcRenderer.invoke('crew:plan', taskId, task, cwd),
    cancel: (taskId) => ipcRenderer.send('crew:cancel', taskId),
    launch: (req) => ipcRenderer.invoke('crew:launch', req),
    lastReply: (sessionId) => ipcRenderer.invoke('crew:last-reply', sessionId)
  },
  awake: {
    set: (on) => ipcRenderer.invoke('awake:set', on),
    get: () => ipcRenderer.invoke('awake:get'),
    onChange: (cb) => subscribe<boolean>('awake', cb)
  },
  notify: (req) => ipcRenderer.send('app:notify', req),
  speak: (text) => ipcRenderer.send('app:speak', text),
  dockFrames: (frames, frameMs) => ipcRenderer.send('app:dock-frames', frames, frameMs),
  notch: {
    publish: (items) => ipcRenderer.send('notch:publish', items),
    onItems: (cb) => subscribe<NotchItem[]>('notch:items', cb),
    onToast: (cb) => subscribe<NotifyRequest>('notch:toast', cb),
    pick: (nodeId) => ipcRenderer.send('notch:pick', nodeId),
    setInteractive: (on) => ipcRenderer.send('notch:interactive', on),
    setTyping: (on) => ipcRenderer.send('notch:typing', on),
    answer: (nodeId, answer) => ipcRenderer.send('notch:answer', nodeId, answer)
  },
  setBadge: (count) => ipcRenderer.send('app:badge', count),
  onGoTo: (cb) => subscribe<string>('go-to', cb),
  confirm: (message, detail) => ipcRenderer.invoke('dialog:confirm', message, detail),
  pathForFile: (file) => webUtils.getPathForFile(file),
  openFile: (candidates, cwd) => ipcRenderer.invoke('file:open', candidates, cwd),
  pickFolder: (message, defaultPath) => ipcRenderer.invoke('dialog:pick-folder', message, defaultPath),
  openExternal: (url) => ipcRenderer.send('shell:open-external', url),
  onMenu: (cb) => subscribe<MenuCommand>('menu', cb)
}

contextBridge.exposeInMainWorld('api', api)
