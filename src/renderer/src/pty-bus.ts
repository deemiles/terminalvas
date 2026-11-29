import type { PtyDataEvent } from '@shared/types'

// One IPC subscription for all terminals, fanned out by session id.
const dataListeners = new Map<string, (e: PtyDataEvent) => void>()
const exitListeners = new Map<string, (code: number) => void>()

window.api.pty.onData((e) => dataListeners.get(e.id)?.(e))
window.api.pty.onExit((e) => exitListeners.get(e.id)?.(e.exitCode))

export function onPtyData(id: string, cb: (e: PtyDataEvent) => void): () => void {
  dataListeners.set(id, cb)
  return () => {
    if (dataListeners.get(id) === cb) dataListeners.delete(id)
  }
}

export function onPtyExit(id: string, cb: (code: number) => void): () => void {
  exitListeners.set(id, cb)
  return () => {
    if (exitListeners.get(id) === cb) exitListeners.delete(id)
  }
}
