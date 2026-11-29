// Builds Terminalvas and installs it as a macOS app: npm run app [-- --no-open] [-- --repackage]
//
// The .app is a shell (Electron plus src/main/boot.ts), repackaged only when the shell itself
// changes. Every run installs the app's code as a new build in ~/Library/Application Support/
// Terminalvas/builds; a running Terminalvas notices it and offers "Restart to update". Leaving the
// bundle untouched keeps the folder permissions macOS granted it. A repackaged bundle can't replace
// a running app, so it waits in builds/shell and the app swaps itself on its way out (builds.ts).
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, chmodSync, constants, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'Terminalvas'
const BUILDS = join(homedir(), 'Library/Application Support', NAME, 'builds')
const STAGED_APP = join(BUILDS, 'shell', `${NAME}.app`)
const BUILT_APP = join(ROOT, 'dist', process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${NAME}.app`)

const args = process.argv.slice(2)
const bin = (name) => join(ROOT, 'node_modules/.bin', name)

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

function run(cmd, argv, env = {}) {
  const r = spawnSync(cmd, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })
  if (r.status !== 0) fail(`${[cmd, ...argv].join(' ')} failed`)
}

// -a: BSD pgrep skips its own ancestors otherwise, and the app is one when this runs inside it.
const isRunning = () => spawnSync('/usr/bin/pgrep', ['-a', '-x', NAME]).status === 0

function newBuildId() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Where the app is installed, or where it should go. */
function appLocation() {
  const [system, user] = ['/Applications', join(homedir(), 'Applications')].map((d) => join(d, `${NAME}.app`))
  if (existsSync(system)) return system
  if (existsSync(user)) return user
  try {
    accessSync('/Applications', constants.W_OK)
    return system
  } catch {
    mkdirSync(dirname(user), { recursive: true })
    return user
  }
}

/** Everything that ends up in the bundle itself rather than in a build. */
function shellFingerprint() {
  const hash = createHash('sha256')
  const files = ['electron-builder.yml', 'build/icon.png', 'src/main/boot.ts', 'node_modules/electron/package.json', 'node_modules/electron-builder/package.json']
  for (const f of files) hash.update(readFileSync(join(ROOT, f)))
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  hash.update(`${pkg.productName}@${pkg.version}`)
  return hash.digest('hex').slice(0, 12)
}

function installedShell(app) {
  try {
    return JSON.parse(readFileSync(join(app, 'Contents/Resources/app/package.json'), 'utf8')).terminalvasShell ?? null
  } catch {
    return null
  }
}

function replaceApp(target) {
  rmSync(target, { recursive: true, force: true })
  try {
    renameSync(BUILT_APP, target)
  } catch {
    run('/usr/bin/ditto', [BUILT_APP, target])
  }
}

/** Copies the built code where boot.ts looks for it, then points `current` at it. */
function installBuild(id) {
  const tmp = join(BUILDS, `.${id}.partial`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  cpSync(join(ROOT, 'out'), join(tmp, 'out'), { recursive: true })
  const pty = join(ROOT, 'node_modules/node-pty')
  const prebuild = `prebuilds/darwin-${process.arch}`
  for (const part of ['package.json', 'lib', prebuild]) {
    cpSync(join(pty, part), join(tmp, 'node_modules/node-pty', part), {
      recursive: true,
      filter: (f) => !/\.(map|test\.js)$/.test(f)
    })
  }
  chmodSync(join(tmp, 'node_modules/node-pty', prebuild, 'spawn-helper'), 0o755)
  renameSync(tmp, join(BUILDS, id))
  // Renamed into place so the running app, which watches this folder, never reads half a pointer.
  writeFileSync(join(BUILDS, '.current'), id)
  renameSync(join(BUILDS, '.current'), join(BUILDS, 'current'))
}

const open = (app) => spawnSync('/usr/bin/open', [app])

if (process.platform !== 'darwin') fail('Packaging is only set up for macOS.')

const id = newBuildId()
console.log('\n▸ Type-checking')
run(bin('tsc'), ['--noEmit', '-p', 'tsconfig.json'])
console.log(`\n▸ Building ${id}`)
run(bin('electron-vite'), ['build'], { TERMINALVAS_BUILD_ID: id })

const target = appLocation()
const running = isRunning()
// Left behind only if the app didn't get to quit normally; the bundle is rebuilt below if needed.
if (!running) rmSync(dirname(STAGED_APP), { recursive: true, force: true })
const shell = shellFingerprint()
const repackage = args.includes('--repackage') || ![target, STAGED_APP].some((app) => installedShell(app) === shell)

if (repackage) {
  console.log(`\n▸ Packaging ${NAME}.app`)
  rmSync(join(ROOT, 'dist'), { recursive: true, force: true })
  run(bin('electron-builder'), ['--mac', 'dir', `--${process.arch}`, '--publish', 'never', `-c.extraMetadata.terminalvasShell=${shell}`])
  run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', BUILT_APP])
}

if (repackage && running) {
  rmSync(dirname(STAGED_APP), { recursive: true, force: true })
  mkdirSync(dirname(STAGED_APP), { recursive: true })
  renameSync(BUILT_APP, STAGED_APP)
} else if (repackage) {
  replaceApp(target)
}
installBuild(id)
if (running) {
  const what = repackage ? `Build ${id} and a new ${NAME}.app are` : `Build ${id} is`
  console.log(`\n✓ ${what} ready. Click “Restart to update” in ${NAME} to switch.`)
} else {
  console.log(`\n✓ Installed ${NAME} ${id} → ${target}`)
  if (!args.includes('--no-open')) open(target)
}
