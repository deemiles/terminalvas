// End-to-end check of the board against the built app: npm run e2e
import { _electron as electron } from 'playwright'
import { execSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ARTIFACTS = join(ROOT, 'e2e', '.artifacts')
mkdirSync(ARTIFACTS, { recursive: true })
const userData = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-'))
// Claude Code's per-process session files land here instead of ~/.claude
const claudeDir = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-claude-'))
mkdirSync(join(claudeDir, 'sessions'))

// A Claude transcript for the island and hover card to read
const SID = 'e2e-hook-session'
const transcript = join(claudeDir, 'projects', '-tmp-e2e', `${SID}.jsonl`)
mkdirSync(dirname(transcript), { recursive: true })
const said = (text) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
writeFileSync(
  transcript,
  [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'make it work' } }),
    said('Looking at it.'),
    said('Fixed the login bug.'),
    JSON.stringify({ type: 'last-prompt', lastPrompt: 'make it work', sessionId: SID })
  ].join('\n') + '\n'
)
// A stand-in for Claude Code in tasks: as the planner it answers with plan.json, as an agent it prints its arguments.
const fakeDir = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-fake-claude-'))
const fakeClaudeBin = join(fakeDir, 'claude')
writeFileSync(
  fakeClaudeBin,
  [
    '#!/bin/sh',
    'dir=$(dirname "$0")',
    'case " $* " in',
    '  *" -p "*) cat > "$dir/planner.stdin"; printf "%s\\n" "$*" > "$dir/planner.args"; cat "$dir/plan.json" ;;',
    '  *) for a in "$@"; do printf "ARG[%s]\\n" "$a"; done ;;',
    'esac',
    ''
  ].join('\n'),
  { mode: 0o755 }
)
// What a double-click on a file's path would open, instead of opening it.
const openedLog = join(fakeDir, 'opened.log')
const agentSpec = (id, name, model, access, after, prompt) => ({ id, name, job: `${name} job`, model, access, after, role: `${name} role`, prompt })
writeFileSync(
  join(fakeDir, 'plan.json'),
  JSON.stringify({
    type: 'result',
    is_error: false,
    structured_output: {
      title: 'Drop files',
      why: 'Scout first, then build, then review.',
      // Out of order, and waiting for an agent that isn't there: the app sorts it out.
      agents: [
        agentSpec('reviewer', 'Reviewer', 'sonnet', 'read', ['builder', 'ghost'], 'Review the change'),
        agentSpec('scout', 'Разведчик', 'haiku', 'read', [], 'Найди, где ловить drop'),
        agentSpec('builder', 'Builder', 'opus', 'write', ['scout'], 'Build it from the report')
      ]
    }
  })
)
// The user's own status line, which the limits tap must keep printing
writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo ORIGINAL_STATUS' } }))
let failures = 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (name, ok, extra = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`)
}

// E2E_APP=/Applications/Terminalvas.app runs the same checks against the installed app. With E2E_FRESH=1 it
// gets a data folder of its own, so it runs the code in its bundle, as on a Mac it was just copied to.
const target = process.env.E2E_APP
  ? {
      executablePath: join(process.env.E2E_APP, 'Contents/MacOS/Terminalvas'),
      args: process.env.E2E_FRESH ? [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'terminalvas-e2e-fresh-'))}`] : []
    }
  : { args: [ROOT] }

async function launch() {
  const app = await electron.launch({
    ...target,
    env: { ...process.env, TERMINALVAS_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeDir, TERMINALVAS_CLAUDE: fakeClaudeBin, TERMINALVAS_OPENED: openedLog }
  })
  // Two windows: the board, and the notch island.
  const find = (name) => app.windows().find((p) => p.url().includes(`/${name}.html`))
  await app.firstWindow()
  for (let i = 0; i < 100 && !(find('index') && find('notch')); i++) await sleep(100)
  const page = find('index')
  const notchPage = find('notch')
  for (const p of [page, notchPage]) {
    p.on('pageerror', (e) => console.log('[pageerror]', e.message))
    p.on('console', (m) => m.type() === 'error' && console.log('[console.error]', m.text()))
    p.on('crash', () => console.log('[crash]', p.url()))
  }
  page.on('close', () => !quitting && console.log('[board page closed]'))
  app.process().stderr.on('data', (d) => /error|exception/i.test(String(d)) && console.log('[main stderr]', String(d).trim().slice(0, 500)))
  await page.waitForSelector('.topbar')
  // The board's BrowserWindow, not the island's; evaluate ships only the callback, so the lookup is inline.
  const menu = (cmd) =>
    app.evaluate(
      ({ BrowserWindow }, c) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('notch.html')).webContents.send('menu', c),
      cmd
    )
  return { app, page, notchPage, menu }
}

// ---------- run 1 ----------
// Set before each deliberate quit, so an unexpected close of the board stands out in the log.
let quitting = false

/**
 * The app's own quit path (save the board and history, stop the shells, exit) without the "processes
 * still running" dialog that app.quit() would raise first.
 */
async function quit() {
  quitting = true
  const exited = new Promise((resolve) => app.process().once('exit', resolve))
  await app.evaluate(({ app }) => {
    app.emit('will-quit', { preventDefault() {} })
  })
  await Promise.race([exited, sleep(10_000)])
}
let { app, page, notchPage, menu } = await launch()
await menu('new-terminal')
await sleep(300)
await menu('new-terminal')
await sleep(300)
await menu('new-agent:claude')
await sleep(300)
await menu('new-note')
await page.keyboard.type('TODO: wire claude hooks')
await sleep(200)

// A terminal's text, with lines the terminal wrapped joined back into one.
const bufferOf = (id) =>
  page.evaluate((id) => {
    const b = window.__tv.terminals.get(id).buffer.active
    let out = ''
    for (let i = 0; i < b.length; i++) {
      const wrapsOn = b.getLine(i + 1)?.isWrapped
      out += b.getLine(i).translateToString(!wrapsOn) + (wrapsOn ? '' : '\n')
    }
    return out
  }, id)
const nodes = () => page.evaluate(() => window.__tv.useBoard.getState().workspaces.find((w) => w.id === window.__tv.useBoard.getState().activeWorkspaceId).nodes)
let ns = await nodes()
check('4 nodes created', ns.length === 4, ns.map((n) => n.kind + ':' + (n.preset ?? '')).join(','))

// The notch island: its own always-on-top window, hanging from the top edge of the notched display
const notchPlace = await app.evaluate(({ BrowserWindow, screen }) => {
  const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('notch.html'))
  const d = screen.getAllDisplays().find((d) => d.internal) ?? screen.getPrimaryDisplay()
  return { b: w.getBounds(), d: d.bounds, onTop: w.isAlwaysOnTop(), visible: w.isVisible(), focusable: w.isFocusable() }
})
check(
  'notch island hangs from the top edge, centered, never taking focus',
  notchPlace.b.y === notchPlace.d.y &&
    Math.abs(notchPlace.b.x + notchPlace.b.width / 2 - (notchPlace.d.x + notchPlace.d.width / 2)) <= 1 &&
    notchPlace.onTop &&
    notchPlace.visible &&
    !notchPlace.focusable,
  JSON.stringify(notchPlace)
)

// Spread nodes in a grid and fit
await page.evaluate(() => {
  const s = window.__tv.useBoard.getState()
  const ws = s.workspaces.find((w) => w.id === s.activeWorkspaceId)
  ws.nodes.forEach((n, i) => s.updateNode(n.id, { x: (i % 2) * 780, y: Math.floor(i / 2) * 500 }))
})
await menu('zoom-fit')
await sleep(400)

// Focus terminal 1 and print a marker
const t1 = ns[0].id
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), t1)
await sleep(200)
await page.keyboard.type('clear; echo SELECTME_123 tail')
await page.keyboard.press('Enter')
await sleep(1200)

// Set an awkward zoom and drag-select the marker with the real mouse
await page.evaluate(() => window.__tv.useBoard.getState().setViewport({ x: 40, y: 30, zoom: 0.7 }))
await sleep(300)
const geo = await page.evaluate((id) => {
  const t = window.__tv.terminals.get(id)
  const b = t.buffer.active
  let row = -1
  let col = -1
  for (let i = 0; i < t.rows; i++) {
    const s = b.getLine(b.viewportY + i).translateToString(true)
    const c = s.indexOf('SELECTME_123')
    if (c >= 0 && !s.includes('echo')) {
      row = i
      col = c
      break
    }
  }
  const r = document.querySelector(`[data-node-id="${id}"] .xterm-screen`).getBoundingClientRect()
  return { row, col, left: r.left, top: r.top, cw: r.width / t.cols, ch: r.height / t.rows }
}, t1)
const px = (c) => geo.left + (c + 0.5) * geo.cw
const py = geo.top + (geo.row + 0.5) * geo.ch
await page.mouse.move(px(geo.col) - geo.cw * 0.4, py)
await page.mouse.down()
await page.mouse.move(px(geo.col + 6), py, { steps: 5 })
await page.mouse.move(px(geo.col + 11) + geo.cw * 0.4, py, { steps: 5 })
await page.mouse.up()
let sel = await page.evaluate((id) => window.__tv.terminals.get(id).getSelection(), t1)
check('drag-select under zoom 0.7', sel === 'SELECTME_123', JSON.stringify(sel))

await page.mouse.dblclick(px(geo.col + 3), py)
sel = await page.evaluate((id) => window.__tv.terminals.get(id).getSelection(), t1)
check('double-click word under zoom 0.7', sel === 'SELECTME_123', JSON.stringify(sel))
await page.screenshot({ path: join(ARTIFACTS, '03-zoom-select.png') })

// Drag node 2 by its header: 140x70 screen px at zoom 0.7 => 200x100 world
const n2 = (await nodes())[1]
const hdr = await page.locator(`[data-node-id="${n2.id}"] .node-header`).boundingBox()
await page.mouse.move(hdr.x + 120, hdr.y + 10)
await page.mouse.down()
await page.mouse.move(hdr.x + 190, hdr.y + 45, { steps: 4 })
await page.mouse.move(hdr.x + 260, hdr.y + 80, { steps: 4 })
await page.mouse.up()
const n2b = (await nodes()).find((n) => n.id === n2.id)
check('node drag maps screen->world', Math.abs(n2b.x - n2.x - 200) <= 8 && Math.abs(n2b.y - n2.y - 100) <= 8, `${n2b.x - n2.x},${n2b.y - n2.y}`)

// Wheel over an inactive terminal pans the board
const vp0 = await page.evaluate(() => window.__tv.useBoard.getState().workspaces[0].viewport)
// n2 is active now (dragging focuses it), so t1 is an inactive terminal.
const box2 = await page.locator(`[data-node-id="${t1}"] .term-body`).boundingBox()
await page.mouse.move(box2.x + 50, box2.y + 50)
await page.mouse.wheel(0, 120)
await sleep(100)
const vp1 = await page.evaluate(() => window.__tv.useBoard.getState().workspaces[0].viewport)
check('wheel over inactive terminal pans', Math.abs(vp0.y - vp1.y - 120) < 1, `${vp0.y}->${vp1.y}`)

await menu('zoom-fit')
await sleep(2500)
await page.screenshot({ path: join(ARTIFACTS, '04-board.png') })

// Workspaces: new one, add terminal, switch back — first workspace terminals keep their screen
await menu('new-workspace')
await sleep(200)
await menu('new-terminal')
await sleep(800)
await page.screenshot({ path: join(ARTIFACTS, '05-ws2.png') })

// Groups, on workspace 2: wrap, add, move, draw, join by drop, ungroup
const ws = () =>
  page.evaluate(() => {
    const s = window.__tv.useBoard.getState()
    const w = s.workspaces.find((w) => w.id === s.activeWorkspaceId)
    return { nodes: w.nodes, groups: w.groups }
  })
const inside = (g, n) => n.x >= g.x && n.y >= g.y && n.x + n.w <= g.x + g.w && n.y + n.h <= g.y + g.h
let w2 = await ws()
const lead = w2.nodes[0]
await page.evaluate((id) => {
  const s = window.__tv.useBoard.getState()
  s.updateNode(id, { x: 0, y: 0 })
  s.setViewport({ x: 40, y: 60, zoom: 0.5 })
}, lead.id)
await menu('new-group')
await sleep(200)
w2 = await ws()
let g1 = w2.groups[0]
check('⌘G wraps the focused terminal', w2.groups.length === 1 && w2.nodes[0].groupId === g1.id && inside(g1, w2.nodes[0]), JSON.stringify(g1))

const g1Header = page.locator(`[data-group-id="${g1.id}"] .group-header`)
await g1Header.hover()
await g1Header.locator('button[title="Add to group"]').click()
await g1Header.locator('.dropdown button', { hasText: 'Terminal' }).click()
await sleep(600)
w2 = await ws()
g1 = w2.groups[0]
let members = w2.nodes.filter((n) => n.groupId === g1.id)
check('+ on a group adds a terminal inside it', members.length === 2 && members.every((n) => inside(g1, n)), JSON.stringify(g1))

// Rename: the name sits inside the draggable header, and a double-click must still reach it
await g1Header.locator('.group-name').dblclick()
await g1Header.locator('input').fill('Backend')
await g1Header.locator('input').press('Enter')
await sleep(100)
w2 = await ws()
check('double-click on the name renames a group', w2.groups[0].name === 'Backend', w2.groups[0].name)

// Folder: terminals added to the group start in it (the native picker is stubbed)
await app.evaluate(({ dialog }) => {
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/private/tmp'] })
})
await g1Header.hover()
await g1Header.locator('button[title="Set folder for new terminals"]').click()
await sleep(200)
const beforeIds = new Set((await ws()).nodes.map((n) => n.id))
await g1Header.hover()
await g1Header.locator('button[title="Add to group"]').click()
await g1Header.locator('.dropdown button', { hasText: 'Terminal' }).click()
await sleep(1200)
w2 = await ws()
const added = w2.nodes.find((n) => !beforeIds.has(n.id))
const liveCwd = added && (await page.evaluate((id) => window.api.pty.cwds([id]), added.id))[added.id]
check(
  'new terminals in a group open in its folder',
  w2.groups[0].cwd === '/private/tmp' && added?.cwd === '/private/tmp' && liveCwd === '/private/tmp',
  JSON.stringify({ group: w2.groups[0].cwd, node: added?.cwd, live: liveCwd })
)
await page.screenshot({ path: join(ARTIFACTS, '08-group-folder.png') })
await menu('close-node')
await sleep(300)

// 100x50 screen px at zoom 0.5 => 200x100 world, for the frame and every member
const hb = await g1Header.boundingBox()
await page.mouse.move(hb.x + 200, hb.y + hb.height / 2)
await page.mouse.down()
await page.mouse.move(hb.x + 250, hb.y + hb.height / 2 + 25, { steps: 4 })
await page.mouse.move(hb.x + 300, hb.y + hb.height / 2 + 50, { steps: 4 })
await page.mouse.up()
w2 = await ws()
const g1b = w2.groups[0]
const moved = w2.nodes.filter((n) => n.groupId === g1.id)
const near = (a, b) => Math.abs(a - b) <= 8 // grid snap
const gdx = g1b.x - g1.x
const gdy = g1b.y - g1.y
check(
  'dragging a group moves its members',
  near(gdx, 200) && near(gdy, 100) && moved.length === 2 && moved.every((n) => {
    const was = members.find((m) => m.id === n.id)
    return n.x - was.x === gdx && n.y - was.y === gdy
  }),
  `${gdx},${gdy}`
)

// Shift-drag over empty canvas: world (0,900)-(800,1400)
const cb = await page.locator('.canvas[data-active="true"]').boundingBox()
await page.keyboard.down('Shift')
await page.mouse.move(cb.x + 40, cb.y + 510)
await page.mouse.down()
await page.mouse.move(cb.x + 240, cb.y + 640, { steps: 4 })
await page.mouse.move(cb.x + 440, cb.y + 760, { steps: 4 })
await page.screenshot({ path: join(ARTIFACTS, '07-marquee.png') })
await page.mouse.up()
await page.keyboard.up('Shift')
w2 = await ws()
const g2 = w2.groups[1]
check(
  'shift-drag draws an empty group',
  w2.groups.length === 2 && near(g2.x, 0) && near(g2.y, 900) && near(g2.w, 800) && near(g2.h, 500) && !w2.nodes.some((n) => n.groupId === g2.id),
  JSON.stringify(g2)
)

// Drop the added terminal into the new group: its center lands at world (400, 1150)
const mate = moved.find((n) => n.id !== lead.id)
const nh = await page.locator(`[data-node-id="${mate.id}"] .node-header`).boundingBox()
const ddx = (400 - (mate.x + mate.w / 2)) * 0.5
const ddy = (1150 - (mate.y + mate.h / 2)) * 0.5
await page.mouse.move(nh.x + 100, nh.y + 10)
await page.mouse.down()
await page.mouse.move(nh.x + 100 + ddx / 2, nh.y + 10 + ddy / 2, { steps: 5 })
await page.mouse.move(nh.x + 100 + ddx, nh.y + 10 + ddy, { steps: 5 })
const lit = await page.locator(`[data-group-id="${g2.id}"].drop-target`).count()
check('dragging a node over a group highlights it', lit === 1)
await page.screenshot({ path: join(ARTIFACTS, '08-drop-target.png') })
await page.mouse.up()
w2 = await ws()
const mateNow = w2.nodes.find((n) => n.id === mate.id)
const g2b = w2.groups.find((g) => g.id === g2.id)
check(
  'dropping a node into a group moves it there',
  mateNow.groupId === g2.id && inside(g2b, mateNow) && w2.nodes.filter((n) => n.groupId === g1.id).length === 1,
  JSON.stringify({ groupId: mateNow.groupId, g2b })
)
await page.screenshot({ path: join(ARTIFACTS, '09-groups.png') })

const g2Header = page.locator(`[data-group-id="${g2.id}"] .group-header`)
await g2Header.hover()
await g2Header.locator('button[title^="Ungroup"]').click()
w2 = await ws()
check('ungroup keeps the nodes', w2.groups.length === 1 && w2.nodes.length === 2 && !w2.nodes.find((n) => n.id === mate.id).groupId)
await page.locator('.ws-tab').first().click()
await sleep(400)
const stillThere = await page.evaluate((id) => {
  const t = window.__tv.terminals.get(id)
  const b = t.buffer.active
  let out = ''
  for (let i = 0; i < b.length; i++) out += b.getLine(i).translateToString(true) + '\n'
  return out.includes('SELECTME_123')
}, t1)
check('workspace switch keeps terminal content', stillThere)

// An agent names the terminal, then clears the title on exit the way Claude Code does
const t1Title = () => page.locator(`[data-node-id="${t1}"] .node-title`).textContent()
await page.evaluate((id) => window.api.pty.write(id, "printf '\\033]0;\u2733 Fix login bug\\007'\r"), t1)
await sleep(700)
check('header shows the agent title live', (await t1Title()) === '\u2733 Fix login bug', await t1Title())
await page.evaluate((id) => window.api.pty.write(id, "printf '\\033]0;\\007'\r"), t1)
await sleep(700)
check('header keeps the name after the agent resets the title', (await t1Title()) === 'Fix login bug', await t1Title())

// Claude Code hooks: installed into Claude's settings, and each one reaches the app from inside a terminal
const settings = JSON.parse(readFileSync(join(claudeDir, 'settings.json'), 'utf8'))
const hookEvents = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd']
check(
  'hooks installed in Claude settings',
  hookEvents.every((e) => settings.hooks?.[e]?.some((g) => g.hooks.some((h) => h.command.includes('TERMINALVAS_HOOK_URL'))))
)
// Run exactly the installed command, fed the JSON Claude would pipe in.
const hookDir = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-hooks-'))
for (const e of hookEvents) writeFileSync(join(hookDir, `${e}.sh`), settings.hooks[e].at(-1).hooks[0].command)
const hook = async (event, input) => {
  writeFileSync(join(hookDir, `${event}.json`), JSON.stringify({ session_id: SID, ...input }))
  await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t1, `sh '${join(hookDir, event)}.sh' < '${join(hookDir, event)}.json'\r`])
  await sleep(700)
}
const t1Mood = () => page.locator(`[data-mascot="${t1}"] .mascot`).getAttribute('class', { timeout: 1000 }).catch(() => 'none')
await hook('SessionStart', { transcript_path: transcript })
check('SessionStart: claude is in, free', (await t1Mood()).includes('mascot-idle'), await t1Mood())
check('hooks tell which session the terminal runs', (await nodes()).find((n) => n.id === t1).claudeSession === SID)
await hook('UserPromptSubmit', { prompt: 'make it work' })
check('UserPromptSubmit: working', (await t1Mood()).includes('mascot-working'), await t1Mood())
await hook('Notification', { message: 'Claude needs your permission to use Bash' })
check('Notification: needs you', (await t1Mood()).includes('mascot-waiting'), await t1Mood())
check('Dock badge counts who needs you', (await app.evaluate(({ app }) => app.getBadgeCount())) === 1)
await hook('PostToolUse', {})
check('PostToolUse: back to work', (await t1Mood()).includes('mascot-working'), await t1Mood())
// A long turn ends with a cheer; finished while you look elsewhere, the result stays marked until seen
const unreadOf = async (id) => (await nodes()).find((n) => n.id === id).unreadSince
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[1].id)
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { workStart: Date.now() - 20_000 }), t1)
await hook('Stop', {})
check('Stop after a long turn: celebrates', (await t1Mood()).includes('mascot-celebrate'), await t1Mood())
check('Dock badge clears once answered', (await app.evaluate(({ app }) => app.getBadgeCount())) === 0)
check(
  'a result finished out of sight is marked unseen',
  !!(await unreadOf(t1)) && (await page.locator(`[data-node-id="${t1}"].unread .unread-pill`).count()) === 1
)
check('the island button counts it', (await page.locator('.island-btn .done-badge').innerText()) === '1')
const news = await notchPage.locator('.notch-news').innerText().catch(() => '')
check('the notch pops open with the news', news.includes('Finished') && news.includes('Fix login bug'), JSON.stringify(news))
await notchPage.screenshot({ path: join(ARTIFACTS, '17-notch-news.png'), clip: { x: 0, y: 0, width: 560, height: 130 } })
await sleep(4200)
check('…and it stays news until looked at', /mascot-done(?!.*celebrate)/.test(await t1Mood()), await t1Mood())
await page.screenshot({ path: join(ARTIFACTS, '15-unread.png') })
await page.locator(`[data-node-id="${t1}"] .node-header`).click()
await sleep(200)
check('looking at it clears the mark', !(await unreadOf(t1)) && (await page.locator(`[data-node-id="${t1}"].unread`).count()) === 0)
check('…then it is free', (await t1Mood()).includes('mascot-idle'), await t1Mood())
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { dozing: true }), t1)
await sleep(100)
check('a free Claude left alone dozes off', (await t1Mood()).includes('mascot-sleeping'), await t1Mood())
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { dozing: false }), t1)

// Hovering the notch lists every Claude terminal; a row takes the board there (once earlier news is gone)
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[1].id)
for (let i = 0; i < 30 && (await notchPage.locator('.notch').getAttribute('data-view')) !== 'closed'; i++) await sleep(200)
const nb = await notchPage.locator('.notch-body').boundingBox()
await notchPage.mouse.move(nb.x + nb.width / 2, nb.y + 8, { steps: 3 })
await sleep(600)
check('hovering opens the notch with the Claude terminals', (await notchPage.locator(`.notch-row[data-node-id="${t1}"]`).count()) === 1)
// Freshest chat first: both asleep, the claude node active just now, t1 an hour ago
const claudeNodeId = ns.find((n) => n.preset === 'claude').id
await page.evaluate(([a, b]) => {
  const { patch } = window.__tv.useRuntime.getState()
  patch(a, { agentSince: Date.now() - 3_600_000 })
  patch(b, { agent: 'idle', agentSince: Date.now() })
}, [t1, claudeNodeId])
await sleep(500)
check('the notch lists chats freshest first', (await notchPage.locator('.notch-row').first().getAttribute('data-node-id')) === claudeNodeId)
// A result not looked at yet goes above fresher chats and keeps its mark, even with Claude live there offering Reply
const t1Agent = await page.evaluate((id) => window.__tv.useRuntime.getState().terms[id]?.agent ?? null, t1)
await page.evaluate((id) => {
  window.__tv.useBoard.getState().updateNode(id, { unreadSince: Date.now() - 7_200_000 })
  window.__tv.useRuntime.getState().patch(id, { agent: 'idle' })
}, t1)
await sleep(500)
const unreadRow = notchPage.locator(`.notch-item.unread .notch-row[data-node-id="${t1}"]`)
check(
  'an unseen result is listed first in the notch, marked New result next to Reply',
  (await notchPage.locator('.notch-row').first().getAttribute('data-node-id')) === t1 &&
    (await unreadRow.locator('.notch-row-mood.tone-done').textContent()) === 'New result' &&
    (await unreadRow.locator('.notch-reply-start').count()) === 1
)
await notchPage.screenshot({ path: join(ARTIFACTS, '18-notch-unread.png'), clip: { x: 0, y: 0, width: 560, height: 260 } })
await page.evaluate(([id, agent]) => {
  window.__tv.useBoard.getState().updateNode(id, { unreadSince: undefined })
  window.__tv.useRuntime.getState().patch(id, { agent: agent ?? undefined })
}, [t1, t1Agent])
await sleep(300)
await page.evaluate((b) => window.__tv.useRuntime.getState().patch(b, { agent: undefined }), claudeNodeId)
await sleep(300)
await notchPage.screenshot({ path: join(ARTIFACTS, '18-notch-open.png'), clip: { x: 0, y: 0, width: 560, height: 260 } })
await notchPage.locator(`.notch-row[data-node-id="${t1}"]`).click()
await sleep(400)
check('a notch row flies the board to its terminal', (await page.evaluate(() => window.__tv.useBoard.getState().activeNodeId)) === t1)
await notchPage.mouse.move(5, 450)
await sleep(500)
check('…and the notch folds back', (await notchPage.locator('.notch').getAttribute('data-view')) === 'closed')

// Answering Claude from the notch. A shell `read` stands in for Claude's prompt in t1; hook events go
// straight to t1's hook URL so nothing else is typed into it meanwhile.
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t1, `printf %s "$TERMINALVAS_HOOK_URL" > '${join(hookDir, 't1.url')}'\r`])
await sleep(500)
const t1Hook = readFileSync(join(hookDir, 't1.url'), 'utf8')
const post = (event, input) =>
  fetch(`${t1Hook}&event=${event}`, { method: 'POST', body: JSON.stringify({ session_id: SID, ...input }) }).then(() => sleep(600))
const typeInto = (id, text) => page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [id, `${text}\r`])
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[1].id)

await typeInto(t1, 'read -r ans; echo "GOT:[$ans]"')
await post('Notification', { message: 'Claude needs your permission to use Bash' })
check('a permission request offers Allow and Deny in the notch', (await notchPage.locator('.notch-news .notch-allow').count()) === 1)
await notchPage.screenshot({ path: join(ARTIFACTS, '19-notch-permission.png'), clip: { x: 0, y: 0, width: 560, height: 150 } })
await notchPage.locator('.notch-news .notch-allow').click()
await sleep(500)
check('Allow presses Enter in that terminal', (await bufferOf(t1)).includes('GOT:[]'))

await typeInto(t1, 'read -k 1 key; printf "KEY:%d\\n" "\'$key"')
await post('Notification', { message: 'Claude needs your permission to use Edit' })
await notchPage.locator('.notch-news .notch-deny').click()
await sleep(500)
check('Deny presses Esc there', (await bufferOf(t1)).includes('KEY:27'))

await typeInto(t1, 'read -r ans; echo "GOT:[$ans]"')
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { workStart: Date.now() - 20_000 }), t1)
await post('Stop', {})
await notchPage.locator('.notch-news .notch-reply-start').click()
await sleep(300)
await notchPage.keyboard.type('hello from notch')
await notchPage.screenshot({ path: join(ARTIFACTS, '20-notch-reply.png'), clip: { x: 0, y: 0, width: 560, height: 150 } })
await notchPage.keyboard.press('Enter')
await sleep(500)
check('a reply typed in the notch goes to that terminal', (await bufferOf(t1)).includes('GOT:[hello from notch]'))
// Back to a plain sleeping Claude for the checks below: result seen, cheering over, all of it in view.
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { celebrating: false }), t1)
await page.locator(`[data-node-id="${t1}"] .node-header`).click()
await page.mouse.move(5, 300)
await menu('zoom-fit')
await sleep(500)
await hook('Notification', { message: 'Claude is waiting for your input', notification_type: 'idle_prompt' })
check('idle nudge is not a request', (await t1Mood()).includes('mascot-idle'), await t1Mood())
await page.locator(`[data-mascot="${t1}"] .mascot`).click()
await sleep(200)
check('poking the mascot makes it talk', (await page.locator(`[data-mascot="${t1}"] .mascot-say`).count()) === 1)

// What the session is about, under the header
const t1Header = page.locator(`[data-node-id="${t1}"] .node-header`)
const hb1 = await t1Header.boundingBox()
let card = ''
for (let i = 0; i < 3 && !card; i++) {
  await page.mouse.move(5, 300)
  await page.mouse.move(hb1.x + hb1.width / 2, hb1.y + hb1.height / 2, { steps: 4 })
  await sleep(900)
  card = await page.locator('.hover-card').innerText().catch(() => '')
}
check('hover card shows prompt and reply', card.includes('make it work') && card.includes('Fixed the login bug.'), JSON.stringify(card))
await page.screenshot({ path: join(ARTIFACTS, '13-hover-card.png') })
await page.mouse.move(5, 300)

// Subscription limits: the status line runs through the tap, still prints the user's own line, and the
// top bar shows what Claude reported
const tap = settings.statusLine.command
check('status line goes through the limits tap', tap.includes('terminalvas-statusline.sh'), tap)
const resetsIn = (h) => Math.floor(Date.now() / 1000) + h * 3600 + 120
writeFileSync(
  join(hookDir, 'status.json'),
  JSON.stringify({ session_id: SID, rate_limits: { five_hour: { used_percentage: 42.4, resets_at: resetsIn(2) }, seven_day: { used_percentage: 91, resets_at: resetsIn(80) } } })
)
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t1, `${tap} < '${join(hookDir, 'status.json')}'\r`])
await sleep(800)
check("the user's status line still prints", (await bufferOf(t1)).includes('ORIGINAL_STATUS'))
const limitsText = await page.locator('.limits-btn').innerText()
check('top bar shows the 5-hour and weekly limits', /5h\s*42%/.test(limitsText) && /Week\s*91%/.test(limitsText), JSON.stringify(limitsText))
check('a nearly used-up limit turns red', (await page.locator('.limits-item[data-window="sevenDay"] .limit-meter.danger').count()) === 1)
await page.locator('.limits-btn').click()
await sleep(300)
const limitsPanel = await page.locator('.limits-panel').innerText()
check('limits panel says when each window resets', limitsPanel.includes('Resets in 2h') && limitsPanel.includes('Resets in 3d'), JSON.stringify(limitsPanel))
await page.screenshot({ path: join(ARTIFACTS, '14-limits.png') })
await page.keyboard.press('Escape')

// The coffee cup: `caffeinate -d` runs exactly while it is on
const caffeinated = () => {
  try {
    execSync(`pgrep -f "caffeinate -d -w ${app.process().pid}"`)
    return true
  } catch {
    return false
  }
}
await page.locator('.coffee-btn').click()
await sleep(400)
check('the coffee cup keeps the Mac awake', caffeinated() && (await page.locator('.coffee-btn.on').count()) === 1)
check("…and the notch island's cup shows it too", (await notchPage.locator('.notch-coffee').count()) === 1)
// Off from the island's cup (its button calls the same API): the board's cup goes out with it.
await notchPage.evaluate(() => window.api.awake.set(false))
await sleep(400)
check("turning it off in the island turns off the board's cup", !caffeinated() && (await page.locator('.coffee-btn.on').count()) === 0)
await notchPage.evaluate(() => window.api.awake.set(true))
await sleep(400)
check("…and on again lights the board's cup", caffeinated() && (await page.locator('.coffee-btn.on').count()) === 1)
await page.screenshot({ path: join(ARTIFACTS, '16-coffee.png'), clip: { x: 840, y: 0, width: 600, height: 40 } })
await page.locator('.coffee-btn').click()
await sleep(400)
check('…and lets it sleep again', !caffeinated() && (await page.locator('.coffee-btn.on').count()) === 0)
await hook('SessionEnd', {})

// A process in a plain terminal registers a Claude session the way Claude Code does (sessions/<pid>.json),
// works (prints) for a while, then goes quiet
const t2 = ns[1].id
const mood = (id) => page.locator(`[data-mascot="${id}"] .mascot`).getAttribute('class', { timeout: 1000 }).catch(() => 'none')
check('no mascot on a terminal claude never ran in', (await mood(t2)) === 'none')
const fakeClaude = `sh -c 'sleep 1; echo "{\\"sessionId\\":\\"e2e-session\\",\\"startedAt\\":$(date +%s)000}" > "$CLAUDE_CONFIG_DIR/sessions/$$.json"; i=0; while [ $i -lt 25 ]; do echo working; sleep 0.3; i=$((i+1)); done; exec sleep 300'\r`
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t2, fakeClaude])
await sleep(5000)
const t2Session = await page.evaluate((id) => window.__tv.useBoard.getState().workspaces[0].nodes.find((n) => n.id === id).claudeSession, t2)
check('claude session running in a terminal is tracked', t2Session === 'e2e-session', t2Session)
check('mascot works while claude prints', (await mood(t2)).includes('mascot-working'), await mood(t2))
const t2Box = await page.locator(`[data-node-id="${t2}"]`).boundingBox()
const mascotClip = { x: t2Box.x - 10, y: t2Box.y - 50, width: 320, height: 90 }
await page.screenshot({ path: join(ARTIFACTS, '10-mascot-working.png'), clip: mascotClip })
await sleep(7000)
check('mascot is free once claude is quiet', (await mood(t2)).includes('mascot-idle'), await mood(t2))
await page.screenshot({ path: join(ARTIFACTS, '10-mascot-idle.png'), clip: mascotClip })
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { status: 'attention' }), t2)
await sleep(300)
check('mascot calls when claude needs you', (await mood(t2)).includes('mascot-waiting'), await mood(t2))
await page.screenshot({ path: join(ARTIFACTS, '10-mascot-waiting.png'), clip: mascotClip })
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { status: 'idle' }), t2)

// ---------- living mascots ----------
const actor = (id) => page.locator(`[data-mascot="${id}"]`)
await post('SessionStart', {})
await sleep(300)
check('a free Claude stands still on its window', (await actor(t1).evaluate((el) => getComputedStyle(el.querySelector('.mascot')).animationName)) === 'none')

const mb = await actor(t1).boundingBox()
await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2)
await page.mouse.down()
await page.mouse.move(mb.x + 140, mb.y - 70, { steps: 3 })
await page.mouse.move(mb.x + 300, mb.y - 160, { steps: 3 })
await page.mouse.up()
await sleep(200)
check('a mascot can be picked up and thrown', (await actor(t1).getAttribute('data-away')) === '1')
await page.screenshot({ path: join(ARTIFACTS, '23-thrown.png') })
let grumble = ''
for (let i = 0; i < 50 && (await actor(t1).getAttribute('data-away')); i++) {
  grumble ||= await actor(t1).locator('.mascot-say').innerText({ timeout: 100 }).catch(() => '')
  await sleep(150)
}
check(
  '…lands, grumbles and goes home',
  !!grumble && (await actor(t1).getAttribute('data-away')) === null && (await actor(t1).evaluate((el) => el.style.transform)) === '',
  JSON.stringify(grumble)
)

// Tests: Claude's own run (from the hook) cheers its mascot; a plain shell's failure shakes its window
await post('PostToolUse', { tool_name: 'Bash', tool_response: { stdout: ' Test Files  1 passed (1)\n      Tests  3 passed (3)' } })
check('green tests: the mascot cheers', (await t1Mood()).includes('mascot-celebrate') && (await actor(t1).locator('.mascot-say').innerText()).includes('Тесты зелёные'))
const plain = (await page.evaluate(() => window.__tv.useBoard.getState().workspaces[1].nodes)).find((n) => n.kind === 'terminal' && !n.groupId)
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [plain.id, 'echo "Tests:       1 failed, 2 passed, 3 total"\r'])
await sleep(600)
check('red tests in a plain shell: its window shakes', (await page.locator(`[data-node-id="${plain.id}"].tests-fail`).count()) === 1)
await post('PostToolUse', { tool_name: 'Bash', tool_response: { stdout: 'nothing to see' } })

// Voice, and the Dock icon's frames
await page.locator('.island-btn').click()
await sleep(200)
const voiceOff = await page.locator('.island-voice').getAttribute('class')
await page.locator('.island-voice').click()
check('the voice can be turned on in the island', voiceOff.includes('off') && !(await page.locator('.island-voice').getAttribute('class')).includes('off'))
await page.locator('.island-voice').click()
await page.keyboard.press('Escape')
const frames = await page.evaluate(() => window.__tv.dockFrames('waiting'))
check('the Dock icon gets animation frames', frames.length === 2 && frames.every((f) => f.startsWith('data:image/png')))
for (const mood of ['working', 'waiting', 'done', 'sleeping']) {
  const [f] = await page.evaluate((m) => window.__tv.dockFrames(m), mood)
  writeFileSync(join(ARTIFACTS, `24-dock-${mood}.png`), Buffer.from(f.split(',')[1], 'base64'))
}

// Terminals island: every terminal on every workspace, groups as an accordion, a click flies to the terminal
await page.locator('.island-btn').click()
await sleep(300)
const board = await page.evaluate(() => {
  const s = window.__tv.useBoard.getState()
  return { workspaces: s.workspaces.map((w) => ({ id: w.id, terminals: w.nodes.filter((n) => n.kind === 'terminal') })) }
})
const allTerminals = board.workspaces.flatMap((w) => w.terminals)
check('island lists every terminal', (await page.locator('.island-row').count()) === allTerminals.length, `${await page.locator('.island-row').count()}/${allTerminals.length}`)
check('island shows claude status', (await page.locator(`.island-row[data-node-id="${t2}"] .mascot-idle`).count()) === 1)
const backend = page.locator('.island-group', { hasText: 'Backend' })
const backendMember = board.workspaces[1].terminals.find((n) => n.groupId)
check('a group is a section holding its terminals', (await backend.locator(`.island-row[data-node-id="${backendMember.id}"]`).count()) === 1)
await page.screenshot({ path: join(ARTIFACTS, '11-island.png') })
await backend.locator('.island-fold').click()
check('a group folds like an accordion', await backend.evaluate((el) => el.classList.contains('folded')))
await backend.locator('.island-fold').click()
await sleep(250)
await backend.locator(`.island-row[data-node-id="${backendMember.id}"]`).click()
await sleep(400)
const flown = await page.evaluate(() => {
  const s = window.__tv.useBoard.getState()
  return { ws: s.activeWorkspaceId, node: s.activeNodeId, open: !!document.querySelector('.island') }
})
check(
  'clicking a terminal flies to it on its workspace',
  flown.ws === board.workspaces[1].id && flown.node === backendMember.id && !flown.open,
  JSON.stringify(flown)
)
await page.locator('.ws-tab').first().click()
await sleep(300)

// Context menus: board, node and group each get their own quick actions
const menuItem = (label) => page.locator('.context-menu button', { hasText: label })
// The menu closes when the window loses focus, which another app can cause mid-run: reopen and try again.
async function menuPick(target, label) {
  for (let i = 0; ; i++) {
    await target.click({ button: 'right' })
    try {
      await menuItem(label).click({ timeout: 2000 })
      return
    } catch (e) {
      if (i === 2) throw e
    }
  }
}
const mainNodes = () => page.evaluate(() => window.__tv.useBoard.getState().workspaces[0].nodes)
const mainGroups = () => page.evaluate(() => window.__tv.useBoard.getState().workspaces[0].groups)
await page.evaluate(() => window.__tv.useBoard.getState().setViewport({ x: 100, y: 100, zoom: 0.5 }))
await sleep(200)
const canvasBox = await page.locator('.canvas[data-active="true"]').boundingBox()
const beforeMenu = new Set((await mainNodes()).map((n) => n.id))
await page.mouse.click(canvasBox.x + 100 + 1700 * 0.5, canvasBox.y + 100 + 100 * 0.5, { button: 'right' })
await sleep(150)
await page.screenshot({ path: join(ARTIFACTS, '12-menu-board.png') })
await menuItem('New Terminal').click()
await sleep(500)
const fresh = (await mainNodes()).find((n) => !beforeMenu.has(n.id))
check(
  'board menu creates a terminal where it was clicked',
  !!fresh && Math.abs(fresh.x + fresh.w / 2 - 1700) <= 16 && Math.abs(fresh.y + fresh.h / 2 - 100) <= 16,
  JSON.stringify(fresh && { x: fresh.x, y: fresh.y })
)
check('menu closes after a pick', (await page.locator('.context-menu').count()) === 0)

await page.locator(`[data-node-id="${fresh.id}"] .node-header`).click({ button: 'right' })
await sleep(150)
await page.screenshot({ path: join(ARTIFACTS, '12-menu-terminal.png') })
await menuPick(page.locator(`[data-node-id="${fresh.id}"] .node-header`), 'New Group with It')
await sleep(300)
const wrapped = (await mainNodes()).find((n) => n.id === fresh.id).groupId
check('terminal menu wraps it in a group', !!wrapped && (await mainGroups()).some((g) => g.id === wrapped))
await page.evaluate((id) => window.__tv.useBoard.getState().updateNode(id, { claudeSession: 'e2e-hat' }), fresh.id)
await sleep(100)
check("a member's mascot wears its group's color", (await page.locator(`[data-mascot="${fresh.id}"] .mascot-hat`).count()) === 1)

const groupLabel = page.locator(`[data-group-id="${wrapped}"] .group-name`)
await groupLabel.click({ button: 'right' })
await sleep(150)
await page.screenshot({ path: join(ARTIFACTS, '12-menu-group.png') })
await menuPick(groupLabel, 'New Note')
await sleep(300)
const note = (await mainNodes()).find((n) => n.kind === 'note' && n.groupId === wrapped)
check('group menu adds a node to the group', !!note)
await menuPick(groupLabel, 'Rename')
await page.locator(`[data-group-id="${wrapped}"] .group-header input`).fill('Ops')
await page.keyboard.press('Enter')
await sleep(200)
check('group menu renames the group', (await mainGroups()).find((g) => g.id === wrapped)?.name === 'Ops')

await menuPick(page.locator(`[data-node-id="${fresh.id}"] .node-header`), 'Remove from Group')
await sleep(300)
check('terminal menu takes it out of its group', !(await mainNodes()).find((n) => n.id === fresh.id).groupId)

await page.mouse.click(canvasBox.x + 100 + 1700 * 0.5, canvasBox.y + 100 + 900 * 0.5, { button: 'right' })
await sleep(100)
await page.keyboard.press('Escape')
await sleep(100)
check('Escape closes the menu', (await page.locator('.context-menu').count()) === 0)

// Tidy up through the menus so the restore checks below see the board as before
await menu('zoom-fit')
await sleep(400)
await menuPick(page.locator(`[data-group-id="${wrapped}"] .group-name`), 'Ungroup')
for (const id of [fresh.id, note.id]) {
  await menuPick(page.locator(`[data-node-id="${id}"] .node-header`), 'Close')
  await sleep(300)
}
check('menus close nodes and ungroup', (await mainNodes()).length === beforeMenu.size && (await mainGroups()).length === 0)

// A dev server's address in a terminal's output offers a live preview of the site next to it
const site = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-site-'))
writeFileSync(join(site, 'index.html'), '<title>e2e</title><h1>PREVIEW_OK</h1>')
const port = 20000 + Math.floor(Math.random() * 20000)
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t1, `(cd '${site}' && python3 -m http.server ${port} --bind 127.0.0.1) &\r`])
await sleep(2500)
const previewChip = page.locator(`[data-node-id="${t1}"] .preview-chip`)
check('a dev server address offers a preview', (await previewChip.count()) === 1 && (await previewChip.innerText()).includes(`:${port}`))
await previewChip.click()
await sleep(1500)
const web = (await mainNodes()).find((n) => n.kind === 'web')
const t1Node = (await mainNodes()).find((n) => n.id === t1)
check('the preview opens next to the terminal', web?.url === `http://127.0.0.1:${port}` && web.x >= t1Node.x + t1Node.w, JSON.stringify(web))
const pageFrame = page.frames().find((f) => f.url().startsWith(`http://127.0.0.1:${port}`))
check('…showing the live page', !!pageFrame && (await pageFrame.content()).includes('PREVIEW_OK'))
await menu('zoom-fit')
await sleep(400)
await page.screenshot({ path: join(ARTIFACTS, '21-preview.png') })
await page.locator(`[data-node-id="${web.id}"] .node-header button[title="Close"]`).click()
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [t1, 'kill %1\r'])
await sleep(300)

// Files dropped from Finder onto a terminal: their paths are typed in, shell-escaped
const dropDir = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-drop-'))
const dropped = [join(dropDir, 'shot (1).png'), join(dropDir, 'notes.txt')]
for (const f of dropped) writeFileSync(f, 'x')
await page.evaluate(() => {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: 'e2e-files' })
  input.style.display = 'none'
  document.body.append(input)
})
await page.setInputFiles('#e2e-files', dropped)
const dragFiles = (type) =>
  page.evaluate(
    ([id, type]) => {
      const dt = new DataTransfer()
      for (const f of document.getElementById('e2e-files').files) dt.items.add(f)
      const target = document.querySelector(`[data-node-id="${id}"] .node-content`)
      target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }))
    },
    [t1, type]
  )
await dragFiles('dragover')
await sleep(150)
check('a terminal lights up while files are dragged over it', (await page.locator(`[data-node-id="${t1}"].drop-files`).count()) === 1)
await dragFiles('drop')
await sleep(300)
const expected = `${dropped[0].replace(/[ ()]/g, (c) => `\\${c}`)} ${dropped[1]}`
check('dropped files are typed in as escaped paths', (await bufferOf(t1)).includes(expected), expected)
check('…and the terminal takes the focus', (await page.evaluate(() => window.__tv.useBoard.getState().activeNodeId)) === t1)
await page.evaluate((id) => window.api.pty.write(id, '\x15'), t1)
await page.evaluate(() => document.getElementById('e2e-files').remove())

// Double-clicking a file's path in the output opens the file; so does a path broken onto the next line
const openDir = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-open-'))
const planPdf = join(openDir, 'fixihouse-dev-plan-2026-11-16.pdf')
writeFileSync(planPdf, '%PDF-1.4\n')
const opened = () => {
  try {
    return readFileSync(openedLog, 'utf8').trim().split('\n')
  } catch {
    return []
  }
}
await page.evaluate((id) => {
  const s = window.__tv.useBoard.getState()
  const n = s.workspaces[0].nodes.find((n) => n.id === id)
  s.setViewport({ x: 40 - n.x, y: 40 - n.y, zoom: 1 })
  s.focusNode(id)
}, t1)
const cut = 24
await page.evaluate(
  ([id, cmd]) => window.api.pty.write(id, cmd),
  [t1, `printf 'Готово: %s.\\n\\n  План лежит тут:\\n  %s\\n  %s\\nНет такого: /nope/missing-file.pdf\\n' '${planPdf}' '${planPdf.slice(0, cut)}' '${planPdf.slice(cut)}'\r`]
)
await sleep(600)
/** Double-clicks the text in t1's output at this many characters into the line that starts with `prefix`. */
async function dblclickAt(prefix, offset) {
  const spot = await page.evaluate(
    ([id, prefix, offset]) => {
      const term = window.__tv.terminals.get(id)
      const buf = term.buffer.active
      for (let y = buf.length - 1; y >= 0; y--) {
        if (!buf.getLine(y).translateToString(true).startsWith(prefix)) continue
        const box = document.querySelector(`[data-node-id="${id}"] .xterm-screen`).getBoundingClientRect()
        const w = box.width / term.cols
        const h = box.height / term.rows
        return { x: box.x + (offset + 0.5) * w, y: box.y + (y - buf.viewportY + 0.5) * h }
      }
      return null
    },
    [t1, prefix, offset]
  )
  if (spot) await page.mouse.dblclick(spot.x, spot.y)
  await sleep(500)
  return !!spot
}
const found = await dblclickAt('Готово: ', 'Готово: '.length + 12)
check("double-clicking a file's path opens it (a full stop after it is not part of it)", found && opened().at(-1) === `open ${planPdf}`, JSON.stringify(opened()))
check('…and drops the word selection', (await page.evaluate((id) => window.__tv.terminals.get(id).getSelection(), t1)) === '')
await dblclickAt(`  ${planPdf.slice(0, cut)}`, 2 + 6)
check('a path broken onto the next line opens whole', opened().length === 2 && opened().at(-1) === `open ${planPdf}`, JSON.stringify(opened()))
await dblclickAt('Нет такого: ', 'Нет такого: '.length + 3)
check("a path to nothing opens nothing (the word just gets selected)", opened().length === 2 && (await page.evaluate((id) => window.__tv.terminals.get(id).getSelection(), t1)) !== '')
await page.evaluate((id) => window.__tv.terminals.get(id).clearSelection(), t1)

// cd somewhere so restore can prove cwd persistence
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), t1)
await sleep(100)
await page.keyboard.type('cd /tmp')
await page.keyboard.press('Enter')
await sleep(4000)
// A result left unseen is still unseen after a relaunch
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[1].id)
await hook('Stop', {})

// The quit path (cwds, history) without the "processes still running" dialog
await quit()
await sleep(500)

const saved = JSON.parse(readFileSync(join(userData, 'board.json'), 'utf8'))
const t1saved = saved.workspaces[0].nodes.find((n) => n.id === t1)
check('board.json saved with 2 workspaces', saved.workspaces.length === 2)
check('cwd persisted from live shell', t1saved.cwd === '/private/tmp', t1saved.cwd)
check('terminal name persisted', t1saved.title === 'Fix login bug', t1saved.title)
const t2saved = saved.workspaces[0].nodes.find((n) => n.id === t2)
check('claude session persisted', t2saved.claudeSession === 'e2e-session', t2saved.claudeSession)
check('a terminal with claude running at quit is marked to resume', t2saved.resumeClaude === true)
check('one without is not', !saved.workspaces[0].nodes.find((n) => n.id === t1).resumeClaude)

// ---------- run 2: restore ----------
quitting = false
;({ app, page, notchPage, menu } = await launch())
await sleep(2500)
const restored = await page.evaluate(() => window.__tv.useBoard.getState().workspaces.map((w) => w.nodes.length))
check('restored node counts', JSON.stringify(restored) === '[4,2]', JSON.stringify(restored))
check('an unseen result is still marked after relaunch', (await page.locator(`[data-node-id="${t1}"].unread`).count()) === 1)
const restoredGroups = await page.evaluate(() => {
  const w = window.__tv.useBoard.getState().workspaces[1]
  return { groups: w.groups.map((g) => g.id), members: w.nodes.filter((n) => n.groupId).map((n) => n.id) }
})
check('groups restored with their members', restoredGroups.groups.length === 1 && restoredGroups.members.length === 1, JSON.stringify(restoredGroups))
const claudeNode = ns.find((n) => n.preset === 'claude').id
// The claude node's own (unauthenticated) claude may or may not have counted as running at quit
const claudeNodeResumed = saved.workspaces[0].nodes.find((n) => n.id === claudeNode).resumeClaude
const resumeChip = await page.locator(`[data-node-id="${claudeNode}"] .chip`, { hasText: 'Resume Claude Code' }).count()
check('claude node resumes or offers to', claudeNodeResumed ? resumeChip === 0 : resumeChip === 1)
check('terminal that ran claude resumes by itself', (await bufferOf(t2)).includes('claude --resume e2e-session'))
check('…so it offers no Resume button', (await page.locator(`[data-node-id="${t2}"] .chip`, { hasText: 'Resume' }).count()) === 0)
check('restored terminal shows its last name', (await t1Title()) === 'Fix login bug', await t1Title())
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), t1)
await page.keyboard.type('pwd')
await page.keyboard.press('Enter')
await sleep(700)
const pwd = await page.evaluate((id) => {
  const t = window.__tv.terminals.get(id)
  const b = t.buffer.active
  let out = ''
  for (let i = 0; i < b.length; i++) out += b.getLine(i).translateToString(true) + '\n'
  return out
}, t1)
check('restored shell opens in saved cwd', pwd.includes('/private/tmp'), '')
check('last run\'s output is back above the new shell', pwd.includes('SELECTME_123') && pwd.includes('── restored ·'))
const ws2Node = await page.evaluate(() => window.__tv.useBoard.getState().workspaces[1].nodes[0].id)
await app.evaluate(
  ({ BrowserWindow }, id) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('notch.html')).webContents.send('go-to', id),
  ws2Node
)
await sleep(400)
const afterGoTo = await page.evaluate(() => {
  const s = window.__tv.useBoard.getState()
  return { ws: s.activeWorkspaceId === s.workspaces[1].id, node: s.activeNodeId }
})
check('clicking a notification flies to its terminal', afterGoTo.ws && afterGoTo.node === ws2Node, JSON.stringify(afterGoTo))
await page.screenshot({ path: join(ARTIFACTS, '06-restored.png') })

// ---------- tasks: Claude decides which agents a task needs ----------
const taskCwd = mkdtempSync(join(tmpdir(), 'terminalvas-e2e-task-'))
const TASK = 'Хочу перетаскивать файлы в терминал'
await page.evaluate((cwd) => window.__tv.openTaskComposer({ cwd }), taskCwd)
await sleep(200)
check('the task box opens on its folder', (await page.locator('.task-panel .task-folder').textContent()) === basename(taskCwd))
await page.locator('.task-text').fill(TASK)
await page.locator('.task-panel .primary-btn').click()
for (let i = 0; i < 50 && (await page.locator('.task-agent').count()) === 0; i++) await sleep(100)
await page.screenshot({ path: join(ARTIFACTS, '23-task-plan.png') })
const planned = await page.locator('.task-agent-name').allTextContents()
check('Claude plans the task: its agents, in the order they run', JSON.stringify(planned) === '["Разведчик","Builder","Reviewer"]', JSON.stringify(planned))
const plannerArgs = readFileSync(join(fakeDir, 'planner.args'), 'utf8')
check(
  '…planning read-only from the task, with a schema for the answer',
  readFileSync(join(fakeDir, 'planner.stdin'), 'utf8') === TASK && plannerArgs.includes('--json-schema') && plannerArgs.includes('--tools Read,Grep,Glob')
)
check('…an agent waits only for agents that exist', (await page.locator('[data-agent="reviewer"] .task-after').textContent()) === 'after Builder')
await page.locator('[data-agent="reviewer"] .icon-btn').click()
check('an agent can be left out', (await page.locator('.task-panel .primary-btn').textContent()) === 'Start 2 agents')
await page.locator('.task-panel .primary-btn').click()
await sleep(1500)
check('starting closes the task box', (await page.locator('.task-panel').count()) === 0)
const crewState = await page.evaluate(() => {
  const ws = window.__tv.useBoard.getState().workspaces.find((w) => w.groups.some((g) => g.task))
  const group = ws.groups.find((g) => g.task)
  const team = ws.nodes.filter((n) => n.crew?.taskId === group.task.id)
  return { group, team }
})
const [scout, builder] = crewState.team
check(
  'the agents go on the board as a group named for the task',
  crewState.group.name === 'Drop files' && crewState.group.cwd === taskCwd && crewState.team.length === 2 && scout.groupId === crewState.group.id,
  JSON.stringify({ name: crewState.group.name, n: crewState.team.length })
)
check('…left to right in the order they run', builder.x > scout.x && builder.y === scout.y)
const scoutOut = await bufferOf(scout.id)
check(
  'an agent that waits for nobody starts with its model, access and first message',
  ['ARG[haiku]', 'ARG[--disallowed-tools]', 'ARG[Разведчик]', 'ARG[Найди, где ловить drop]'].every((a) => scoutOut.includes(a)),
  scoutOut.split('\n').filter((l) => l.startsWith('ARG[')).join(' ')
)
const role = readFileSync(join(userData, 'tasks', scout.crew.taskId, 'scout.role.md'), 'utf8')
check("…and a role that knows the task, the team and how to say it's done", role.includes(TASK) && role.includes('Builder') && role.includes('[[done]]'))
check('an agent that waits says for whom', (await page.locator(`[data-node-id="${builder.id}"] .crew-wait`).textContent()).includes('Starts when Разведчик is done'))
check('…and has not started', !(await bufferOf(builder.id)).includes('ARG['))
check("the task's group counts agents done", (await page.locator(`[data-group-id="${crewState.group.id}"] .group-meta`).textContent()).startsWith('0 of 2 done'))

// The scout finishes: its last message ends with the done line, and the builder starts with its report.
const scoutSid = 'e2e-scout-session'
const scoutTranscript = join(claudeDir, 'projects', '-tmp-e2e', `${scoutSid}.jsonl`)
const scoutSaid = (id, text) => JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } })
writeFileSync(
  scoutTranscript,
  [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'Найди, где ловить drop' } }),
    scoutSaid('msg_1', 'Ищу.'),
    scoutSaid('msg_2', 'Ловить drop в NodeFrame.tsx, путь брать через webUtils.'),
    scoutSaid('msg_2', '[[done]]')
  ].join('\n') + '\n'
)
await page.evaluate(([id, cmd]) => window.api.pty.write(id, cmd), [scout.id, `printf %s "$TERMINALVAS_HOOK_URL" > '${join(hookDir, 'scout.url')}'\r`])
await sleep(500)
const scoutHook = readFileSync(join(hookDir, 'scout.url'), 'utf8')
await fetch(`${scoutHook}&event=Stop`, { method: 'POST', body: JSON.stringify({ session_id: scoutSid, transcript_path: scoutTranscript }) })
await sleep(1500)
const builderOut = await bufferOf(builder.id)
check(
  "a finished agent's report starts the one waiting for it",
  ['ARG[opus]', 'ARG[acceptEdits]', 'Build it from the report', 'Ловить drop в NodeFrame.tsx, путь брать через webUtils.'].every((a) => builderOut.includes(a)) &&
    !builderOut.includes('[[done]]'),
  builderOut.split('\n').filter((l) => l.startsWith('ARG[')).join(' ').slice(0, 300)
)
check('…its header shows it done', (await page.locator(`[data-node-id="${scout.id}"] .crew-chip.done`).count()) === 1)
check('…and the wait is over', (await page.locator(`[data-node-id="${builder.id}"] .crew-wait`).count()) === 0)
check('the group counts it', (await page.locator(`[data-group-id="${crewState.group.id}"] .group-meta`).textContent()).startsWith('1 of 2 done'))
await menuPick(page.locator(`[data-node-id="${builder.id}"] .node-header`), 'Mark Done')
await sleep(300)
check('an agent can be marked done by hand, and the task is done', (await page.locator(`[data-group-id="${crewState.group.id}"] .group-meta`).textContent()) === 'done ✓')
await page.screenshot({ path: join(ARTIFACTS, '24-task-board.png') })
// Resumed claudes are still running, which would stop a normal quit at its confirmation dialog.
await quit()
process.exit(failures ? 1 : 0)
