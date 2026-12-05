// Remote access end to end: pair a phone (the reference client) with the built app and drive the board.
// npm run e2e:remote
import { _electron as electron } from 'playwright'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateKeyPair } from '../src/main/remote/crypto.ts'
import { parsePairingUrl, RemoteClient } from './remote-client.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(join(tmpdir(), 'terminalvas-remote-e2e-'))
let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : detail}`)
  if (!ok) failures++
}
const rejects = async (p) => {
  try {
    await p
    return null
  } catch (err) {
    return err.message
  }
}

const app = await electron.launch({ args: [ROOT], env: { ...process.env, TERMINALVAS_USER_DATA: userData } })
app.process().stderr.on('data', (d) => process.env.E2E_VERBOSE && process.stderr.write(`[app] ${d}`))
try {
  await app.firstWindow()
  await new Promise((r) => setTimeout(r, 1500))
  const page = app.windows().find((w) => w.url().includes('index.html'))
  await page.waitForFunction(() => !!window.__tv)

  const off = await page.evaluate(() => window.api.remote.state())
  check('remote access is off until turned on', off && !off.enabled && off.port === null, JSON.stringify(off))

  const state = await page.evaluate(() => window.api.remote.pair())
  check('pairing turns it on and shows a link', state.enabled && state.port > 0 && state.pairing?.url.startsWith('terminalvas://pair?d='), JSON.stringify(state))
  const qr = parsePairingUrl(state.pairing.url)
  check('the link has the Mac key, a token, addresses and the port', qr.v === 1 && qr.k && qr.t && Array.isArray(qr.h) && qr.p === state.port, JSON.stringify(qr))

  const target = { host: '127.0.0.1', port: qr.p, macKey: qr.k }
  const phoneKeys = generateKeyPair()

  const stranger = new RemoteClient({ ...target })
  const strangerErr = await rejects(stranger.connect({ t: 'auth' }))
  check('an unpaired phone is turned away', strangerErr?.includes('denied'), strangerErr)

  const wrongToken = new RemoteClient({ ...target })
  check('a wrong token is turned away', (await rejects(wrongToken.connect({ t: 'pair', token: Buffer.alloc(16).toString('base64'), name: 'Mallory' })))?.includes('denied'))

  const fakeMac = new RemoteClient({ ...target, macKey: generateKeyPair().publicRaw.toString('base64') })
  check('a phone with the wrong Mac key cannot talk to it', !!(await rejects(fakeMac.connect({ t: 'pair', token: qr.t, name: 'x' }))))

  const phone = new RemoteClient({ ...target, phoneKeys })
  const welcome = await phone.connect({ t: 'pair', token: qr.t, name: 'Test iPhone' })
  check('pairing with the QR token works', welcome.device?.name === 'Test iPhone' && welcome.mac?.id === qr.id, JSON.stringify(welcome))

  const after = await page.evaluate(() => window.api.remote.state())
  check('the Mac lists the phone as connected', after.devices.length === 1 && after.devices[0].connected && !after.pairing, JSON.stringify(after))

  const reuse = new RemoteClient({ ...target })
  check('the token works only once', (await rejects(reuse.connect({ t: 'pair', token: qr.t, name: 'again' })))?.includes('denied'))

  const board = await phone.call('board.get')
  check('the phone gets the board', Array.isArray(board.workspaces) && board.workspaces.length >= 1, JSON.stringify(board).slice(0, 200))

  const { id } = await phone.call('term.create', { preset: 'shell', cwd: '/tmp' })
  check('the phone opens a terminal', typeof id === 'string' && id.startsWith('term'), id)
  const seen = await phone.waitFor((e) => e.ev === 'board' && e.d.workspaces.some((w) => w.terminals.some((t) => t.id === id)))
  check('…and sees it appear on the board', !!seen)
  const onMac = await page.evaluate((id) => window.__tv.useBoard.getState().workspaces.some((w) => w.nodes.some((n) => n.id === id)), id)
  check('…which is on the Mac board too', onMac)

  // The view on the Mac spawns the shell; wait until it has.
  let opened = null
  for (let i = 0; i < 50 && !opened; i++) {
    opened = await phone.call('term.open', { id }).catch(() => null)
    if (!opened) await new Promise((r) => setTimeout(r, 100))
  }
  check('the phone opens its output', opened && typeof opened.replay === 'string' && opened.cols > 0, JSON.stringify(opened)?.slice(0, 120))

  await phone.call('term.input', { id, data: 'echo REMOTE_$((40+2))\r' })
  const out = await phone.waitFor((e) => e.ev === 'out' && e.d.id === id && e.d.data.includes('REMOTE_42'))
  check('typing from the phone runs in the shell and its output streams back', !!out)

  const cwd = await phone.waitFor((e) => e.ev === 'board' && e.d.workspaces.some((w) => w.terminals.some((t) => t.id === id && t.cwd?.endsWith('/tmp'))), 15_000).catch(() => null)
  check('the board tells the phone the terminal\'s folder', !!cwd)

  phone.events = []
  check('the Mac can be kept awake from the phone', (await phone.call('awake.set', { on: true })) === true && (await phone.call('awake.get')) === true)
  await phone.waitFor((e) => e.ev === 'awake' && e.d === true)
  check('…and let sleep again', (await phone.call('awake.set', { on: false })) === false)

  const dirs = await phone.call('fs.dirs', {})
  check('the phone can browse folders', typeof dirs.path === 'string' && Array.isArray(dirs.dirs), JSON.stringify(dirs).slice(0, 120))

  const git = await phone.call('git.status', { dir: ROOT })
  check('the phone sees git status', git && typeof git.branch === 'string', JSON.stringify(git)?.slice(0, 120))

  check('an unknown method is an error, not a crash', (await rejects(phone.call('rm.everything')))?.includes('Unknown method'))

  phone.events = []
  await phone.call('term.kill', { id })
  const gone = await phone.waitFor((e) => e.ev === 'board' && !e.d.workspaces.some((w) => w.terminals.some((t) => t.id === id)))
  check('closing from the phone removes the terminal, without a dialog on the Mac', !!gone)

  phone.close()
  await new Promise((r) => setTimeout(r, 300))
  const again = new RemoteClient({ ...target, phoneKeys })
  const back = await again.connect({ t: 'auth' })
  check('a paired phone reconnects with its key alone', back.device?.name === 'Test iPhone')

  // A forged frame ends the connection.
  const forged = Buffer.from(again.send.seal(Buffer.from('{"id":99,"m":"board.get","p":{}}')))
  forged[3] ^= 0xff
  again.ws.send(forged)
  await new Promise((r) => setTimeout(r, 300))
  check('a tampered frame closes the connection', again.closed?.code === 4002, JSON.stringify(again.closed))

  const deviceId = (await page.evaluate(() => window.api.remote.state())).devices[0].id
  const last = new RemoteClient({ ...target, phoneKeys })
  await last.connect({ t: 'auth' })
  await page.evaluate((d) => window.api.remote.forget(d), deviceId)
  await new Promise((r) => setTimeout(r, 300))
  check('unpairing on the Mac drops the phone at once', last.closed?.code === 4003, JSON.stringify(last.closed))
  const afterForget = new RemoteClient({ ...target, phoneKeys })
  check('…and it cannot come back', (await rejects(afterForget.connect({ t: 'auth' })))?.includes('denied'))

  const offAgain = await page.evaluate(() => window.api.remote.enable(false))
  check('turning remote access off stops the server', !offAgain.enabled && offAgain.port === null)
} finally {
  await app.close()
}

console.log(failures ? `\n${failures} failed` : '\nAll remote checks passed')
process.exit(failures ? 1 : 0)
