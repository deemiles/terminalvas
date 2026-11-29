// Автозапись демо-ролика Terminalvas: npm run build && node video/record.mjs
// Чистый профиль (временные userData и CLAUDE_CONFIG_DIR), «Claude» разыгрывается через те же хуки,
// что шлёт настоящий Claude Code (как в e2e/board.e2e.mjs). Код в src/ не трогаем.
// Результат: video/out/frames/board/*.jpg + frames/notch/*.png (15 fps, снимаются из главного процесса
// через capturePage — Playwright recordVideo в Electron не работает), timeline.json, shots/*.png
import { _electron as electron } from 'playwright'
import { copyFileSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'video', 'out')
const SHOTS = join(OUT, 'shots')
rmSync(OUT, { recursive: true, force: true })
mkdirSync(SHOTS, { recursive: true })
const tmp = (p) => mkdtempSync(join(tmpdir(), `terminalvas-video-${p}-`))
const userData = tmp('data')
const claudeDir = tmp('claude')
const fakeDir = tmp('fake')
const workDir = tmp('work')
const FPS = 15
const W = 1600
const H = 900
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- декорации: поддельный claude для Tasks, «агентские» логи, сайт для превью ----------
mkdirSync(join(claudeDir, 'sessions'))
writeFileSync(join(claudeDir, 'settings.json'), '{}')
writeFileSync(
  join(fakeDir, 'claude'),
  [
    '#!/bin/sh',
    'dir=$(dirname "$0")',
    'case " $* " in',
    '  *" -p "*) cat > /dev/null; sleep 2; cat "$dir/plan.json" ;;',
    '  *) name=""; prev=""; for a in "$@"; do [ "$prev" = "-n" ] && name="$a"; prev="$a"; done',
    '     printf "\\033c"; printf "\\033[38;5;173m✳ %s\\033[0m  started\\n" "$name"; for l in "reading the repo" "planning the change" "working…"; do sleep 1.2; echo "  · $l"; done; exec sleep 600 ;;',
    'esac',
    ''
  ].join('\n'),
  { mode: 0o755 }
)
const agent = (id, name, model, access, after, prompt) => ({ id, name, job: prompt, model, access, after, role: `${name} role`, prompt })
writeFileSync(
  join(fakeDir, 'plan.json'),
  JSON.stringify({
    type: 'result',
    is_error: false,
    structured_output: {
      title: 'Dark mode',
      why: 'Scout the styles, build the theme, review the diff.',
      agents: [
        agent('scout', 'Scout', 'haiku', 'read', [], 'Find every hard-coded color'),
        agent('builder', 'Builder', 'opus', 'write', ['scout'], 'Add a dark theme from the report'),
        agent('reviewer', 'Reviewer', 'sonnet', 'read', ['builder'], 'Review the diff')
      ]
    }
  })
)
const site = tmp('site')
writeFileSync(
  join(site, 'index.html'),
  '<title>shop</title><body style="margin:0;font:600 44px system-ui;display:grid;place-items:center;height:100vh;background:#f6f4ef;color:#222">Checkout<small style="font:400 18px system-ui;color:#777;display:block">live from localhost</small></body>'
)
// Что «печатает» агент: цветной лог, который тянется несколько секунд
const agentScript = (file, title, lines) => {
  const body = lines.map((l) => `sleep ${l.d ?? 1.1}; printf '%s\\n' '${l.t}'`).join('\n')
  writeFileSync(join(workDir, file), `printf '\\033]0;✳ ${title}\\007'\nprintf '\\033[38;5;173m✳ ${title}\\033[0m\\n'\n${body}\nexec sleep 900\n`)
}
agentScript('a1.sh', 'Fix login bug', [{ t: '● Read(src/auth/login.ts)' }, { t: '● Edit(src/auth/login.ts)' }, { t: '  + validate the token before the redirect' }, { t: '● Bash(npm test)' }])
agentScript('a2.sh', 'Migrate payments', [{ t: '● Read(src/payments/client.ts)' }, { t: '● Grep("legacyCharge")' }, { t: '● Edit(src/payments/client.ts)' }, { t: '● Bash(npm run migrate)' }])
agentScript('a3.sh', 'Write API docs', [{ t: '● Read(src/api/routes.ts)' }, { t: '● Write(docs/api.md)' }, { t: '  + 14 endpoints documented' }])
agentScript('a4.sh', 'Speed up the build', [{ t: '● Read(vite.config.ts)' }, { t: '● Bash(npm run build)' }, { t: '  built in 2.1s' }])

// ---------- запуск ----------
const app = await electron.launch({
  args: [ROOT],
  env: { ...process.env, TERMINALVAS_USER_DATA: userData, CLAUDE_CONFIG_DIR: claudeDir, TERMINALVAS_CLAUDE: join(fakeDir, 'claude') }
})
const find = (n) => app.windows().find((p) => p.url().includes(`/${n}.html`))
await app.firstWindow()
for (let i = 0; i < 100 && !(find('index') && find('notch')); i++) await sleep(100)
const page = find('index')
const notchPage = find('notch')
const timeline = []
const mark = (name, extra = {}) => {
  timeline.push({ name, t: +((Date.now() - t0) / 1000).toFixed(2), ...extra })
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${name}`)
}
await page.waitForSelector('.topbar')
await app.evaluate(({ BrowserWindow }, [w, h]) => {
  const win = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('notch.html'))
  win.setContentSize(w, h)
  win.center()
}, [W, H])
await sleep(500)
const menu = (cmd) =>
  app.evaluate(
    ({ BrowserWindow }, c) => BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('notch.html')).webContents.send('menu', c),
    cmd
  )
const nodes = () => page.evaluate(() => window.__tv.useBoard.getState().workspaces[0].nodes)
const write = (id, text) => page.evaluate(([i, t]) => window.api.pty.write(i, t), [id, text])
// page.screenshot зависает, пока идёт capturePage, поэтому «скриншот» — копия свежего кадра
const lastFrame = (kind, ext) => {
  const f = readdirSync(join(OUT, 'frames', kind)).sort().at(-2)
  return join(OUT, 'frames', kind, f)
}
// capturePage не видит содержимое <webview>, поэтому сцену превью снимаем Playwright'ом как неподвижный кадр:
// пауза съёмки, скриншот, N одинаковых кадров, съёмка дальше без разрыва во времени.
const holdStill = async (ms, name, fromN) => {
  await app.evaluate(() => { globalThis.__grab.paused = true })
  await sleep(300)
  const jpg = await page.screenshot({ type: 'jpeg', quality: 90 })
  writeFileSync(join(SHOTS, `${name}.jpg`), jpg)
  const nNow = await app.evaluate(() => globalThis.__grab.n)
  const n0 = fromN ?? nNow
  const frames = Math.round((ms / 1000) * FPS) + (nNow - n0)
  const notch = readFileSync(lastFrame('notch', 'png'))
  for (let i = n0; i < n0 + frames; i++) {
    const f = String(i).padStart(5, '0')
    writeFileSync(join(OUT, 'frames', 'board', `${f}.jpg`), jpg)
    writeFileSync(join(OUT, 'frames', 'notch', `${f}.png`), notch)
  }
  await app.evaluate((_, [n, fps]) => { const st = globalThis.__grab; st.n = n; st.start = Date.now() - (n / fps) * 1000; st.paused = false }, [n0 + frames, FPS])
}
const shot = (n) => copyFileSync(lastFrame('board', 'jpg'), join(SHOTS, `${n}.jpg`))

// Титры рисуем поверх доски внутри самой страницы — они попадают прямо в запись
await page.evaluate(() => {
  const css = document.createElement('style')
  css.textContent = `
  #cap{position:fixed;left:50%;bottom:56px;transform:translate(-50%,12px);z-index:99999;pointer-events:none;opacity:0;transition:opacity .5s,transform .5s;text-align:center;font-family:-apple-system,system-ui,sans-serif}
  #cap.on{opacity:1;transform:translate(-50%,0)}
  #cap b{display:block;font-size:44px;font-weight:650;letter-spacing:-.02em;color:#f2f2f5;text-shadow:0 2px 24px #000,0 0 6px #000}
  #cap span{display:block;margin-top:8px;font-size:22px;color:#b9bac6;text-shadow:0 2px 16px #000}
  #cap.big{bottom:50%;transform:translate(-50%,50%)}#cap.big.on{transform:translate(-50%,50%)}
  #cap.big b{font-size:72px}#veil{position:fixed;inset:0;z-index:99998;pointer-events:none;background:rgba(10,10,14,.0);transition:background .6s}
  #veil.on{background:rgba(10,10,14,.72)}`
  document.head.append(css)
  document.body.insertAdjacentHTML('beforeend', '<div id="veil"></div><div id="cap"></div>')
})
const caption = async (title, sub = '', { big = false, veil = false } = {}) => {
  await page.evaluate(
    ([t, s, b, v]) => {
      const c = document.getElementById('cap')
      c.className = b ? 'big' : ''
      c.innerHTML = t ? `<b>${t}</b>${s ? `<span>${s}</span>` : ''}` : ''
      document.getElementById('veil').className = v ? 'on' : ''
      requestAnimationFrame(() => t && c.classList.add('on'))
    },
    [title, sub, big, veil]
  )
}
const hideCaption = () => page.evaluate(() => document.getElementById('cap').classList.remove('on'))


// ---------- съёмка кадров: главный процесс снимает оба окна с постоянным FPS ----------
mkdirSync(join(OUT, 'frames', 'board'), { recursive: true })
mkdirSync(join(OUT, 'frames', 'notch'), { recursive: true })
await app.evaluate(({ BrowserWindow }, [dir, fps]) => {
  const fs = (typeof require !== 'undefined' ? require : process.mainModule.require)('node:fs')
  const wins = BrowserWindow.getAllWindows()
  const board = wins.find((w) => !w.webContents.getURL().includes('notch.html'))
  const notch = wins.find((w) => w.webContents.getURL().includes('notch.html'))
  const st = (globalThis.__grab = { on: true, n: 0, start: Date.now() })
  const save = (kind, idx, buf, ext) => fs.writeFileSync(`${dir}/frames/${kind}/${String(idx).padStart(5, '0')}.${ext}`, buf)
  ;(async () => {
    while (st.on) {
      if (st.paused) {
        await new Promise((r) => setTimeout(r, 20))
        continue
      }
      const idx = Math.floor(((Date.now() - st.start) / 1000) * fps)
      const [b, n] = await Promise.all([board.webContents.capturePage(), notch.webContents.capturePage()])
      const bb = b.toJPEG(88)
      const nb = n.toPNG()
      const last = Math.floor(((Date.now() - st.start) / 1000) * fps)
      for (let i = st.n; i <= Math.max(last, idx); i++) {
        save('board', i, bb, 'jpg')
        save('notch', i, nb, 'png')
      }
      st.n = Math.max(last, idx) + 1
      await new Promise((r) => setTimeout(r, 5))
    }
  })()
}, [OUT, FPS])
const t0 = Date.now()

// ---------- сцена 0: подготовка за кадром (хук-URL каждого терминала) ----------
const NAMES = ['a1', 'a2', 'a3', 'a4']
for (let i = 0; i < 4; i++) {
  await menu('new-terminal')
  await sleep(350)
}
const ns = await nodes()
const POS = [
  [0, 0],
  [780, 0],
  [0, 520],
  [780, 520]
]
await page.evaluate((p) => {
  const s = window.__tv.useBoard.getState()
  s.workspaces[0].nodes.forEach((n, i) => s.updateNode(n.id, { x: p[i][0], y: p[i][1] }))
}, POS)
const hooks = {}
for (const [i, n] of ns.entries()) {
  const f = join(workDir, `${NAMES[i]}.url`)
  await write(n.id, `cd '${workDir}'; printf %s "$TERMINALVAS_HOOK_URL" > '${f}'; clear\r`)
}
await sleep(1500)
for (const [i, n] of ns.entries()) hooks[n.id] = readFileSync(join(workDir, `${NAMES[i]}.url`), 'utf8')
const SID = (i) => `video-session-${i}`
const post = (id, event, input = {}, i = ns.findIndex((n) => n.id === id)) =>
  fetch(`${hooks[id]}&event=${event}`, { method: 'POST', body: JSON.stringify({ session_id: SID(i), ...input }) })
await menu('zoom-fit')
await sleep(600)
await page.mouse.move(W - 20, H - 20)
mark('ready')

// ---------- сцена 1: хук — несколько агентов на одном холсте ----------
await caption('Terminalvas', 'An infinite canvas of real terminals for coding agents', { big: true, veil: true })
await sleep(1800)
await caption('', '', { veil: false })
await sleep(500)
mark('scene1-start')
await caption('Four agents. One canvas.', 'Claude Code, Codex, Gemini CLI — or a plain shell')
for (const [i, n] of ns.entries()) {
  await post(n.id, 'SessionStart')
  await sleep(250)
  await write(n.id, `sh ${NAMES[i]}.sh\r`)
  await post(n.id, 'UserPromptSubmit', { prompt: 'go' })
  await sleep(500)
}
await sleep(2600)
await shot('01-agents-working')

// ---------- сцена 2: статус «с одного взгляда» ----------
mark('scene2-start')
await caption('Who works. Who needs you. Who’s done.', 'Every status at a glance')
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[3].id)
await page.evaluate((id) => window.__tv.useRuntime.getState().patch(id, { workStart: Date.now() - 20_000 }), ns[2].id)
await post(ns[2].id, 'Stop') // доделал, пока вы смотрите в другое место → «New result»
await sleep(1600)
await post(ns[1].id, 'Notification', { message: 'Claude needs your permission to use Bash' })
await sleep(1500)
await shot('02-status-glance')

// ---------- сцена 3: ответ прямо из выемки ----------
mark('scene3-start')
await caption('Answer from the notch.', 'Allow, Deny or Reply — without leaving what you’re doing')
await write(ns[1].id, 'read -r ans; echo "▸ allowed — continuing"\r')
await sleep(1800)
copyFileSync(lastFrame('notch', 'png'), join(SHOTS, '03-notch-permission.png'))
await notchPage.locator('.notch-news .notch-allow').click({ timeout: 8000 }).catch((e) => console.log('notch Allow недоступен:', e.message.split('\n')[0]))
mark('allow-clicked')
await sleep(2400)
await shot('03-after-allow')

// ---------- сцена 4: зелёные тесты ----------
mark('scene4-start')
await caption('Green tests? It cheers.', 'Red ones — it looks sad')
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), ns[0].id)
await post(ns[0].id, 'PostToolUse', { tool_name: 'Bash', tool_response: { stdout: ' Test Files  4 passed (4)\n      Tests  23 passed (23)' } })
await sleep(500)
await shot('04-green-tests')
await sleep(3000)

// ---------- сцена 5: локальный превью ----------
mark('scene5-start')
await caption('Dev server? Preview it right there.', 'The live page opens next to the terminal')
await menu('new-terminal')
await sleep(600)
const target = (await nodes()).find((n) => !ns.some((o) => o.id === n.id)).id
await page.evaluate((id) => window.__tv.useBoard.getState().updateNode(id, { x: 1560, y: 260 }), target)
await page.evaluate((id) => window.__tv.useBoard.getState().focusNode(id), target)
const port = 20000 + Math.floor(Math.random() * 20000)
writeFileSync(join(workDir, 'serve.sh'), `(cd '${site}' && python3 -m http.server ${port} --bind 127.0.0.1 >/dev/null 2>&1 &)\necho '  ➜  Local:   http://127.0.0.1:${port}/'\n`)
await write(target, `cd '${workDir}'; clear; sh serve.sh\r`)
await sleep(2600)
const chip = page.locator(`[data-node-id="${target}"] .preview-chip`)
const fromN = await app.evaluate(() => globalThis.__grab.n)
if (await chip.count()) {
  await chip.click()
  await page.mouse.move(W - 20, H - 20)
  await sleep(2400)
  await menu('zoom-fit')
  await sleep(500)
} else console.log('preview-chip не появился')
await page.mouse.move(W - 20, H - 20)
await holdStill(1800, '07-preview', fromN)

// ---------- сцена 6: Tasks — Claude планирует команду ----------
mark('scene6-start')
await caption('Describe a task.', 'Claude plans the team: who, which model, in what order')
await menu('new-workspace')
await sleep(700)
await page.evaluate((cwd) => window.__tv.openTaskComposer({ cwd }), workDir)
await sleep(600)
await page.locator('.task-text').pressSequentially('Add a dark mode to the shop', { delay: 55 })
await sleep(500)
await page.locator('.task-panel .primary-btn').click()
for (let i = 0; i < 80 && (await page.locator('.task-agent').count()) === 0; i++) await sleep(100)
await sleep(1800)
await shot('05-task-plan')
await page.locator('.task-panel .primary-btn').click()
await sleep(800)
await menu('zoom-fit')
await caption('A group of agents, left to right.', 'Each one starts when the one before it reports done')
await sleep(3200)
await shot('06-task-board')

// ---------- финал ----------
mark('outro-start')
await caption('Terminalvas', 'One canvas for all your agents', { big: true, veil: true })
await sleep(2600)
mark('end')
writeFileSync(join(OUT, 'timeline.json'), JSON.stringify(timeline, null, 2))

await app.evaluate(() => { globalThis.__grab.on = false })
await sleep(400)
// Нормальный выход приложения без диалога «процессы ещё работают»
const exited = new Promise((r) => app.process().once('exit', r))
await app.evaluate(({ app }) => app.emit('will-quit', { preventDefault() {} }))
await Promise.race([exited, sleep(10_000)])
await sleep(1000)
console.log('готово → video/out/')
process.exit(0)
