// Packages Terminalvas for someone else's Mac: npm run share → dist/Terminalvas-<version>-<arch>.dmg
//
// The disk image holds the app (signed with the Developer ID and notarized by Apple, so Gatekeeper opens
// it without warnings), a link to Applications to drag it onto, and a short note.
// Notarization needs a notarytool keychain profile, made once:
//   xcrun notarytool store-credentials terminalvas --apple-id <apple id> --team-id 7UXYZ6MY8P
// `npm run share -- --no-notarize` skips it (the image is then signed but not notarized). On a Mac that never ran `npm run app` there are
// no installed builds, so boot.ts runs the code in the bundle; a newer image simply replaces the app.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'Terminalvas'
const OUT = join(ROOT, 'dist', 'share')
const BUILT_APP = join(OUT, process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`)
const bin = (name) => join(ROOT, 'node_modules/.bin', name)
const IDENTITY = 'Developer ID Application: Dmytro Trubitsyn (7UXYZ6MY8P)'
const NOTARY_PROFILE = process.env.TERMINALVAS_NOTARY_PROFILE ?? 'terminalvas'
const notarize = !process.argv.includes('--no-notarize')
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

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
2. Запустите. Приложение подписано и заверено Apple, при первом запуске macOS только спросит,
   точно ли открыть скачанное приложение.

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
run(bin('electron-vite'), ['build'], { TERMINALVAS_BUILD_ID: id, TERMINALVAS_RELEASE: '1' })

console.log(`\n▸ Packaging ${NAME}.app`)
rmSync(OUT, { recursive: true, force: true })
// electron-builder signs every binary inside (node-pty's pty.node and spawn-helper too) with the hardened
// runtime, which notarization requires. Its own notarize step stays off: the disk image is notarized below.
run(bin('electron-builder'), [
  '--mac', 'dir', `--${process.arch}`, '--publish', 'never',
  `-c.directories.output=${OUT}`,
  `-c.mac.identity=${IDENTITY.replace('Developer ID Application: ', '')}`,
  '-c.mac.hardenedRuntime=true',
  '-c.mac.entitlements=build/entitlements.mac.plist',
  '-c.mac.entitlementsInherit=build/entitlements.mac.plist',
  '-c.mac.notarize=false',
])
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', BUILT_APP])

console.log('\n▸ Making the disk image')
const stage = join(OUT, 'image')
mkdirSync(stage, { recursive: true })
run('/usr/bin/ditto', [BUILT_APP, join(stage, `${NAME}.app`)])
symlinkSync('/Applications', join(stage, 'Applications'))
writeFileSync(join(stage, 'Как открыть.txt'), NOTE)
const dmg = join(ROOT, 'dist', `${NAME}-${version}-${process.arch}.dmg`)
run('/usr/bin/hdiutil', ['create', '-volname', NAME, '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg])
rmSync(stage, { recursive: true, force: true })
run('/usr/bin/codesign', ['--sign', IDENTITY, '--timestamp', dmg])

if (notarize) {
  console.log('\n▸ Notarizing (usually a few minutes)')
  run('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', NOTARY_PROFILE, '--wait'])
  run('/usr/bin/xcrun', ['stapler', 'staple', dmg])
  run('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '-v', dmg])
} else {
  console.log('\n! Skipped notarization (--no-notarize)')
}

console.log(`\n✓ ${dmg}`)
