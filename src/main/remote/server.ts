import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { safeStorage } from 'electron'
import { WebSocketServer, type WebSocket } from 'ws'
import type { ChatItem, RemoteBoard, RemoteEvents, RemoteMethod, RemoteMethods, RemoteState, RemoteTermOpen } from '@shared/remote'
import { Cipher, exportPrivate, generateKeyPair, importPrivate, macHandshake, PROTOCOL, type KeyPair } from './crypto'

// Phones paired with this Mac reach it here (remote/PROTOCOL.md). The server listens on the local network;
// nothing past the handshake happens for a phone that isn't paired, and pairing needs the one-time token from
// the QR code on the Mac's screen.

const DEFAULT_PORT = 47823
const PAIRING_MS = 5 * 60_000
const HANDSHAKE_MS = 10_000
const PING_MS = 25_000
const MAX_FRAME = 1024 * 1024
// How much of a terminal's output a phone gets when it opens one.
const REPLAY_BYTES = 256 * 1024

interface Device {
  id: string
  name: string
  /** Base64 raw X25519 public key. */
  key: string
  pairedAt: number
  lastSeen?: number
}

interface Stored {
  enabled: boolean
  port: number
  macId: string
  /** The Mac's X25519 private key: base64, encrypted with the login keychain when `sealed`. */
  key: string
  sealed: boolean
  devices: Device[]
}

/** What the server needs from the rest of the app. */
export interface RemoteHost {
  term(id: string): RemoteTermOpen | null
  write(id: string, data: string): void
  /** Board-changing methods run in the board window. */
  board(): RemoteBoard | null
  call<M extends RemoteMethod>(method: M, params: RemoteMethods[M]['p']): Promise<RemoteMethods[M]['r']>
  stateChanged(state: RemoteState): void
  /** A Claude session's chat so far, then its changes until stop(); null without a transcript. */
  chat(sessionId: string, changed: (items: ChatItem[]) => void): Promise<{ items: ChatItem[]; stop(): void } | null>
  /** Sends a message to the Claude running in the terminal, as if typed and sent there. */
  say(id: string, text: string): void
}

interface Conn {
  ws: WebSocket
  device?: Device
  send?: Cipher
  recv?: Cipher
  /** Base64 static key the phone said hello with; authenticated by the handshake. */
  phoneKey?: string
  /** Terminals whose output it follows. */
  watching: Set<string>
  /** Open chats: terminal id → its session's follower. */
  chats: Map<string, { session: string; stop(): void }>
}

/** Rejects a request with a message the phone shows. */
export class RemoteError extends Error {}

function computerName(): string {
  try {
    return execFileSync('/usr/sbin/scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim() || hostname()
  } catch {
    return hostname()
  }
}

/** IPv4 addresses on the local network, for the QR code. */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address)
}

const isKey = (s: unknown): s is string => typeof s === 'string' && Buffer.from(s, 'base64').length === 32

export class RemoteServer {
  private stored: Stored
  private keys!: KeyPair
  private http: Server | null = null
  private wss: WebSocketServer | null = null
  private bonjour: ChildProcess | null = null
  private conns = new Set<Conn>()
  private pairing: { token: Buffer; expires: number; url: string } | null = null
  private pingTimer: NodeJS.Timeout | undefined
  private error: string | undefined
  readonly name = computerName()

  constructor(
    private file: string,
    private host: RemoteHost
  ) {
    this.stored = this.load()
    this.keys = this.loadKey()
  }

  private load(): Stored {
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8')) as Stored
      if (typeof s.macId === 'string' && typeof s.key === 'string') return { ...s, devices: Array.isArray(s.devices) ? s.devices : [] }
    } catch {
      // First run.
    }
    const kp = generateKeyPair()
    const stored: Stored = { enabled: false, port: DEFAULT_PORT, macId: randomUUID(), key: '', sealed: false, devices: [] }
    this.keys = kp
    this.sealKey(stored, kp)
    this.write(stored)
    return stored
  }

  private sealKey(stored: Stored, kp: KeyPair): void {
    const raw = exportPrivate(kp)
    stored.sealed = safeStorage.isEncryptionAvailable()
    stored.key = stored.sealed ? safeStorage.encryptString(raw.toString('base64')).toString('base64') : raw.toString('base64')
  }

  private loadKey(): KeyPair {
    if (this.keys) return this.keys
    const b64 = this.stored.sealed ? safeStorage.decryptString(Buffer.from(this.stored.key, 'base64')) : this.stored.key
    return importPrivate(Buffer.from(b64, 'base64'))
  }

  private write(stored = this.stored): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(stored, null, 2), { mode: 0o600 })
    renameSync(`${this.file}.tmp`, this.file)
  }

  state(): RemoteState {
    const connected = new Set([...this.conns].flatMap((c) => (c.device ? [c.device.id] : [])))
    return {
      enabled: this.stored.enabled,
      name: this.name,
      port: this.http ? (this.http.address() as AddressInfo).port : null,
      devices: this.stored.devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeen: d.lastSeen, connected: connected.has(d.id) })),
      pairing: this.pairing && this.pairing.expires > Date.now() ? { url: this.pairing.url, expires: this.pairing.expires } : undefined,
      error: this.error
    }
  }

  private changed(): void {
    this.host.stateChanged(this.state())
  }

  async setEnabled(on: boolean): Promise<void> {
    this.stored.enabled = on
    this.write()
    if (on) await this.start()
    else this.stop()
    this.changed()
  }

  async start(): Promise<void> {
    if (this.http || !this.stored.enabled) return
    this.error = undefined
    const http = createServer((_req, res) => res.writeHead(404).end())
    try {
      await this.listen(http, this.stored.port)
    } catch {
      // Taken by something else (another Terminalvas, say): any free port; the QR code and Bonjour say which.
      try {
        await this.listen(http, 0)
      } catch (err) {
        this.error = `Remote access could not start: ${err instanceof Error ? err.message : err}`
        return
      }
    }
    // Only once listening: attached earlier, ws re-emits the listen error on itself, where nobody catches it.
    const wss = new WebSocketServer({ server: http, path: '/v1', maxPayload: MAX_FRAME })
    wss.on('connection', (ws) => this.accept(ws))
    wss.on('error', (err) => console.warn('remote:', err.message))
    http.on('error', (err) => console.warn('remote:', err.message))
    this.http = http
    this.wss = wss
    this.advertise()
    this.pingTimer = setInterval(() => {
      for (const c of this.conns) c.ws.ping()
    }, PING_MS)
  }

  private listen(http: Server, port: number): Promise<void> {
    return new Promise((ok, fail) => {
      http.once('error', fail)
      http.listen(port, '0.0.0.0', () => {
        http.off('error', fail)
        ok()
      })
    })
  }

  stop(): void {
    clearInterval(this.pingTimer)
    for (const c of this.conns) c.ws.terminate()
    this.conns.clear()
    this.wss?.close()
    this.http?.close()
    this.wss = null
    this.http = null
    this.bonjour?.kill()
    this.bonjour = null
    this.pairing = null
  }

  /** Lets phones on the network find the Mac without typing an address (Bonjour, `_terminalvas._tcp`). */
  private advertise(): void {
    const port = (this.http!.address() as AddressInfo).port
    const proc = spawn('/usr/bin/dns-sd', ['-R', this.name, '_terminalvas._tcp', 'local', String(port), `id=${this.stored.macId}`], { stdio: 'ignore' })
    proc.on('error', () => undefined)
    this.bonjour = proc
  }

  /** Opens a five-minute window in which a phone that scans the QR code can pair. */
  async startPairing(): Promise<void> {
    if (!this.stored.enabled) await this.setEnabled(true)
    if (!this.http) {
      this.changed()
      return
    }
    const token = randomBytes(16)
    const port = (this.http!.address() as AddressInfo).port
    const payload = { v: 1, id: this.stored.macId, n: this.name, k: this.keys.publicRaw.toString('base64'), t: token.toString('base64'), h: lanAddresses(), p: port }
    const url = `terminalvas://pair?d=${Buffer.from(JSON.stringify(payload)).toString('base64url')}`
    this.pairing = { token, expires: Date.now() + PAIRING_MS, url }
    setTimeout(() => this.changed(), PAIRING_MS + 100)
    this.changed()
  }

  cancelPairing(): void {
    this.pairing = null
    this.changed()
  }

  forget(deviceId: string): void {
    this.stored.devices = this.stored.devices.filter((d) => d.id !== deviceId)
    this.write()
    for (const c of this.conns) if (c.device?.id === deviceId) c.ws.close(4003, 'Unpaired')
    this.changed()
  }

  // ---------- connections ----------

  private accept(ws: WebSocket): void {
    const conn: Conn = { ws, watching: new Set(), chats: new Map() }
    this.conns.add(conn)
    const timer = setTimeout(() => {
      if (!conn.device) ws.close(4001, 'Handshake timeout')
    }, HANDSHAKE_MS)
    ws.on('message', (data, isBinary) => {
      try {
        this.receive(conn, Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer), isBinary)
      } catch (err) {
        console.warn('remote: protocol error:', err instanceof Error ? err.message : err)
        ws.close(4002, 'Protocol error')
      }
    })
    ws.on('close', () => {
      clearTimeout(timer)
      for (const c of conn.chats.values()) c.stop()
      conn.chats.clear()
      this.conns.delete(conn)
      if (conn.device) this.changed()
    })
    ws.on('error', () => undefined)
  }

  private receive(conn: Conn, data: Buffer, isBinary: boolean): void {
    if (!conn.recv) {
      // The phone's hello, in the clear: its ephemeral and static public keys.
      if (isBinary) throw new Error('Expected hello')
      const hello = JSON.parse(data.toString('utf8'))
      if (hello.t !== 'hello' || hello.v !== 1 || !isKey(hello.e) || !isKey(hello.s)) throw new Error('Bad hello')
      const phoneStatic = Buffer.from(hello.s, 'base64')
      const { keys, ephemeral } = macHandshake(this.keys, Buffer.from(hello.e, 'base64'), phoneStatic)
      conn.recv = new Cipher(keys.toMac)
      conn.send = new Cipher(keys.toPhone)
      conn.phoneKey = phoneStatic.toString('base64')
      conn.ws.send(JSON.stringify({ t: 'hello', v: 1, e: ephemeral.toString('base64') }))
      return
    }
    if (!isBinary) throw new Error('Expected a sealed frame')
    const msg = JSON.parse(conn.recv.open(data).toString('utf8'))
    if (!conn.device) {
      this.authenticate(conn, msg)
      return
    }
    if (typeof msg.id === 'number' && typeof msg.m === 'string') void this.request(conn, msg.id, msg.m, msg.p ?? {})
  }

  /** First sealed message: `auth` from a paired phone, or `pair` with the QR code's token. */
  private authenticate(conn: Conn, msg: { t?: string; token?: string; name?: string }): void {
    const key = conn.phoneKey!
    let device = this.stored.devices.find((d) => d.key === key)
    if (msg.t === 'pair') {
      const p = this.pairing
      const token = typeof msg.token === 'string' ? Buffer.from(msg.token, 'base64') : Buffer.alloc(0)
      if (!p || p.expires < Date.now() || token.length !== p.token.length || !timingSafeEqual(token, p.token)) {
        this.seal(conn, { t: 'denied', reason: 'This pairing code has expired. Show a new one on the Mac.' })
        conn.ws.close(4003, 'Bad pairing token')
        return
      }
      this.pairing = null
      if (!device) {
        device = { id: randomUUID(), name: String(msg.name || 'iPhone').slice(0, 60), key, pairedAt: Date.now() }
        this.stored.devices.push(device)
      }
    } else if (msg.t !== 'auth' || !device) {
      this.seal(conn, { t: 'denied', reason: 'This phone is no longer paired with the Mac.' })
      conn.ws.close(4003, 'Not paired')
      return
    }
    device.lastSeen = Date.now()
    this.write()
    conn.device = device
    this.seal(conn, { t: 'welcome', mac: { id: this.stored.macId, name: this.name, protocol: PROTOCOL }, device: { id: device.id, name: device.name } })
    this.changed()
  }

  private seal(conn: Conn, msg: unknown): void {
    if (!conn.send || conn.ws.readyState !== conn.ws.OPEN) return
    conn.ws.send(conn.send.seal(Buffer.from(JSON.stringify(msg))))
  }

  private async request(conn: Conn, id: number, method: string, params: Record<string, unknown>): Promise<void> {
    try {
      this.seal(conn, { id, r: await this.handle(conn, method as RemoteMethod, params) })
    } catch (err) {
      this.seal(conn, { id, e: err instanceof RemoteError ? err.message : 'Something went wrong on the Mac' })
      if (!(err instanceof RemoteError)) console.error(`remote ${method}:`, err)
    }
  }

  private async handle(conn: Conn, method: RemoteMethod, p: Record<string, unknown>): Promise<unknown> {
    const str = (k: string): string => {
      if (typeof p[k] !== 'string') throw new RemoteError(`Missing ${k}`)
      return p[k] as string
    }
    switch (method) {
      case 'board.get':
        return this.host.board() ?? { activeWorkspaceId: '', workspaces: [] }
      case 'term.open': {
        const id = str('id')
        const open = this.host.term(id)
        if (!open) throw new RemoteError('That terminal is gone')
        conn.watching.add(id)
        // From a line start, so the phone's screen doesn't begin mid escape sequence.
        if (open.replay.length > REPLAY_BYTES) {
          const tail = open.replay.slice(-REPLAY_BYTES)
          const nl = tail.indexOf('\n')
          open.replay = nl >= 0 ? tail.slice(nl + 1) : tail
        }
        return open
      }
      case 'term.close':
        conn.watching.delete(str('id'))
        return null
      case 'chat.open': {
        const id = str('id')
        conn.chats.get(id)?.stop()
        conn.chats.delete(id)
        const session = this.host.board()?.workspaces.flatMap((w) => w.terminals).find((t) => t.id === id)?.session
        if (!session) return { session: null, items: [] }
        const chat = await this.host.chat(session, (items) => this.seal(conn, { ev: 'chat', d: { id, items } }))
        if (!chat) return { session, items: [] }
        conn.chats.set(id, { session, stop: chat.stop })
        return { session, items: chat.items }
      }
      case 'chat.close': {
        const id = str('id')
        conn.chats.get(id)?.stop()
        conn.chats.delete(id)
        return null
      }
      case 'chat.send': {
        const text = str('text').trim()
        if (text) this.host.say(str('id'), text)
        return null
      }
      case 'term.input':
        this.host.write(str('id'), str('data'))
        return null
      case 'fs.dirs':
        return listDirs(typeof p.path === 'string' ? p.path : undefined)
      default:
        return this.host.call(method, p as never)
    }
  }

  // ---------- events ----------

  private broadcast<E extends keyof RemoteEvents>(ev: E, d: RemoteEvents[E], to?: (c: Conn) => boolean): void {
    for (const c of this.conns) if (c.device && (!to || to(c))) this.seal(c, { ev, d })
  }

  ptyData(id: string, data: string, end: number): void {
    this.broadcast('out', { id, data, end }, (c) => c.watching.has(id))
  }

  ptyExit(id: string, code: number): void {
    this.broadcast('exit', { id, code }, (c) => c.watching.has(id))
  }

  boardChanged(board: RemoteBoard): void {
    this.broadcast('board', board)
  }

  awakeChanged(on: boolean): void {
    this.broadcast('awake', on)
  }

  limitsChanged(limits: RemoteEvents['limits']): void {
    this.broadcast('limits', limits)
  }

  get connectedCount(): number {
    return [...this.conns].filter((c) => c.device).length
  }
}

/** Folders in a folder, for choosing where a new terminal opens; hidden ones are left out. */
function listDirs(path?: string): { path: string; dirs: string[] } {
  const dir = path && isAbsolute(path) ? resolve(path) : homedir()
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new RemoteError('No such folder')
  const dirs = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && safeIsDir(join(dir, e.name)))))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
  return { path: dir, dirs }
}

function safeIsDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
