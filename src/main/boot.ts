import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Entry point of the installed app. The .app bundle stays the same between updates, so macOS keeps
// the folder permissions granted to it: `npm run app` installs each new build of the app's code into
// userData/builds/<id> and points `current` at it. A build that never got as far as loading the board
// (index.ts then writes `good`) is skipped on the next launch in favour of the last one that did.

const dir = join(app.getPath('userData'), 'builds')
const bundled = join(__dirname, 'index.js')

const read = (name: string): string | null => {
  try {
    return readFileSync(join(dir, name), 'utf8').trim() || null
  } catch {
    return null
  }
}

const entryOf = (id: string | null): string | null => {
  const file = id && join(dir, id, 'out/main/index.js')
  return file && existsSync(file) ? file : null
}

function pickEntry(): string {
  const current = read('current')
  const good = read('good')
  if (!current || current === good) return entryOf(current) ?? bundled
  const entry = entryOf(current)
  if (!entry || read('tried') === current) return entryOf(good) ?? bundled
  writeFileSync(join(dir, 'tried'), current)
  return entry
}

// Tests run the app on a scratch board, possibly next to the real one.
if (!process.env.TERMINALVAS_USER_DATA && !app.requestSingleInstanceLock()) app.exit(0)
else require(pickEntry())
