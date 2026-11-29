// Packages Terminalvas for someone else's Mac: npm run share → dist/Terminalvas-<build>-<arch>.dmg
//
// The disk image holds the app (signed ad hoc, the app's code inside it), a link to Applications to drag
// it onto, and a note on opening an app macOS can't verify. On a Mac that never ran `npm run app` there are
// no installed builds, so boot.ts runs the code in the bundle; a newer image simply replaces the app.
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'Terminalvas'
const OUT = join(ROOT, 'dist', 'share')
const BUILT_APP = join(OUT, process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`)
const bin = (name) => join(ROOT, 'node_modules/.bin', name)

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function run(cmd, argv, env = {}) {
  const r = spawnSync(cmd, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })
  if (r.status !== 0) fail(`${[cmd, ...argv].join(' ')} failed`)
}

function newBuildId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

const NOTE = `Terminalvas — бесконечная доска терминалов для Claude Code.

Установка
1. Перетащите Terminalvas в папку Applications.
2. Первый запуск. Приложение не из App Store и не заверено Apple, поэтому macOS его сначала не откроет.
   Откройте «Системные настройки» → «Конфиденциальность и безопасность», внизу у Terminalvas
   нажмите «Всё равно открыть». Или выполните в Терминале одну команду и запускайте как обычно:

   xattr -dr com.apple.quarantine /Applications/Terminalvas.app

3. Для статусов, маскотов, лимитов и задач нужен Claude Code (команда claude в терминале).
   Без него это просто доска терминалов.

Что приложение меняет на вашем Mac
При первом запуске Terminalvas добавляет свои хуки в ~/.claude/settings.json (прежний файл
сохраняется рядом как settings.json.terminalvas-backup). Хуки срабатывают только в терминалах
Terminalvas, в остальных ничего не делают. Своя статус-строка Claude, если она у вас есть, работает
как раньше: Terminalvas только берёт из неё лимиты 5ч и недели.

Обновление
Замените приложение в Applications новым из нового образа. Доска, группы и терминалы сохранятся.

Сборка для ${process.arch === 'arm64' ? 'Mac на Apple Silicon (M1 и новее)' : 'Mac на Intel'}.
`

if (process.platform !== 'darwin') fail('Packaging is only set up for macOS.')

const id = newBuildId()
console.log('\n▸ Type-checking')
run(bin('tsc'), ['--noEmit', '-p', 'tsconfig.json'])
console.log(`\n▸ Building ${id}`)
run(bin('electron-vite'), ['build'], { TERMINALVAS_BUILD_ID: id })

console.log(`\n▸ Packaging ${NAME}.app`)
rmSync(OUT, { recursive: true, force: true })
run(bin('electron-builder'), ['--mac', 'dir', `--${process.arch}`, '--publish', 'never', `-c.directories.output=${OUT}`])
run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', BUILT_APP])

console.log('\n▸ Making the disk image')
const stage = join(OUT, 'image')
mkdirSync(stage, { recursive: true })
run('/usr/bin/ditto', [BUILT_APP, join(stage, `${NAME}.app`)])
symlinkSync('/Applications', join(stage, 'Applications'))
writeFileSync(join(stage, 'Как открыть.txt'), NOTE)
const dmg = join(ROOT, 'dist', `${NAME}-${id}-${process.arch}.dmg`)
run('/usr/bin/hdiutil', ['create', '-volname', NAME, '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg])
rmSync(stage, { recursive: true, force: true })

console.log(`\n✓ ${dmg}`)
