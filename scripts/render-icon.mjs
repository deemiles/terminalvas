// Renders build/icon.svg to the 1024px build/icon.png electron-builder needs:
//   npx electron scripts/render-icon.mjs
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const BUILD = join(dirname(fileURLToPath(import.meta.url)), '..', 'build')
const SIZE = 1024

app.dock?.hide()

// Not a top-level await: Electron emits 'ready' only after the entry module has finished loading.
void app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true }
  })
  win.setBackgroundColor('#00000000')
  const svg = readFileSync(join(BUILD, 'icon.svg'), 'utf8')
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`
  // Offscreen windows hand over frames through 'paint'; keep the newest until the page has settled.
  let frame = null
  win.webContents.on('paint', (_e, _dirty, image) => {
    frame = image
  })
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString('base64')}`)
  win.webContents.invalidate()
  await new Promise((r) => setTimeout(r, 1000))
  writeFileSync(join(BUILD, 'icon.png'), frame.resize({ width: SIZE, height: SIZE }).toPNG())
  app.quit()
})
