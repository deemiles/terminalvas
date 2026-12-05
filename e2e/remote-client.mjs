// Reference client for remote access (remote/PROTOCOL.md): what the iPhone app does, in Node.
import WebSocket from 'ws'
import { Cipher, generateKeyPair, phoneHandshake } from '../src/main/remote/crypto.ts'

/** Reads the pairing link a QR code holds. */
export function parsePairingUrl(url) {
  const d = new URL(url).searchParams.get('d')
  return JSON.parse(Buffer.from(d, 'base64url').toString('utf8'))
}

export class RemoteClient {
  constructor({ host, port, macKey, phoneKeys = generateKeyPair() }) {
    Object.assign(this, { host, port, macKey: Buffer.from(macKey, 'base64'), phoneKeys })
    this.nextId = 1
    this.pending = new Map()
    this.events = []
    this.listeners = new Set()
  }

  /** Connects and runs the handshake; `first` is the first sealed message: { t: 'auth' } or { t: 'pair', token, name }. */
  connect(first) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${this.host}:${this.port}/v1`)
      this.ws = ws
      const eph = generateKeyPair()
      ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: 1, e: eph.publicRaw.toString('base64'), s: this.phoneKeys.publicRaw.toString('base64') })))
      ws.on('close', (code, reason) => {
        this.closed = { code, reason: reason.toString() }
        reject(new Error(`closed ${code} ${reason}`))
        for (const p of this.pending.values()) p.reject(new Error('closed'))
      })
      ws.on('error', reject)
      ws.on('message', (data, isBinary) => {
        if (!this.recv) {
          const hello = JSON.parse(data.toString())
          const keys = phoneHandshake(this.phoneKeys, eph, this.macKey, Buffer.from(hello.e, 'base64'))
          this.send = new Cipher(keys.toMac)
          this.recv = new Cipher(keys.toPhone)
          this.seal(first)
          return
        }
        if (!isBinary) return reject(new Error('Unsealed frame after handshake'))
        const msg = JSON.parse(this.recv.open(data).toString())
        if (msg.t === 'welcome') return resolve(msg)
        if (msg.t === 'denied') return reject(new Error(`denied: ${msg.reason}`))
        if (msg.ev) {
          this.events.push(msg)
          for (const l of this.listeners) l(msg)
          return
        }
        const p = this.pending.get(msg.id)
        if (!p) return
        this.pending.delete(msg.id)
        if ('e' in msg) p.reject(new Error(msg.e))
        else p.resolve(msg.r)
      })
    })
  }

  seal(msg) {
    this.ws.send(this.send.seal(Buffer.from(JSON.stringify(msg))))
  }

  call(m, p = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.seal({ id, m, p })
    })
  }

  /** Resolves with the first event (already received or future) that matches. */
  waitFor(match, timeoutMs = 10_000) {
    const hit = this.events.find(match)
    if (hit) return Promise.resolve(hit)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(l)
        reject(new Error('Timed out waiting for an event'))
      }, timeoutMs)
      const l = (ev) => {
        if (!match(ev)) return
        clearTimeout(timer)
        this.listeners.delete(l)
        resolve(ev)
      }
      this.listeners.add(l)
    })
  }

  close() {
    this.ws?.close()
  }
}
