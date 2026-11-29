import { app, Menu, type MenuItemConstructorOptions } from 'electron'
import type { MenuCommand, UpdateStatus } from '@shared/types'

// Plain Ctrl+<key> belongs to the shell on other platforms, so app shortcuts move to Ctrl+Shift there.
const mod = (key: string): string => (process.platform === 'darwin' ? `Cmd+${key}` : `Ctrl+Shift+${key}`)

/** Present only in the installed app. */
export interface UpdateMenu extends UpdateStatus {
  restart(): void
  /** Present for an app installed from a release image. */
  check?(): void
}

export interface ClaudeMenu {
  on: boolean
  toggle(): void
  welcome(): void
}

export interface NotchMenu {
  on: boolean
  toggle(): void
}

export function buildMenu(send: (cmd: MenuCommand) => void, update?: UpdateMenu, notch?: NotchMenu, claude?: ClaudeMenu): Menu {
  const item = (label: string, accelerator: string | undefined, cmd: MenuCommand): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => send(cmd)
  })

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [appMenu(send, update, claude)] : []),
    {
      label: 'File',
      submenu: [
        item('New Terminal', mod('T'), 'new-terminal'),
        item('New Claude Code', mod('Shift+C'), 'new-agent:claude'),
        item('New Codex', mod('Shift+X'), 'new-agent:codex'),
        item('New Gemini CLI', mod('Shift+G'), 'new-agent:gemini'),
        item('New Note', mod('Shift+N'), 'new-note'),
        item('New Group', mod('G'), 'new-group'),
        item('New Task…', mod('Shift+A'), 'new-task'),
        { type: 'separator' },
        item('New Workspace', mod('Shift+T'), 'new-workspace'),
        { type: 'separator' },
        item('Close Node', mod('W'), 'close-node')
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        item('Clear Terminal', mod('K'), 'clear-terminal')
      ]
    },
    {
      label: 'View',
      submenu: [
        item('Zoom In', mod('='), 'zoom-in'),
        item('Zoom Out', mod('-'), 'zoom-out'),
        item('Actual Size', mod('0'), 'zoom-reset'),
        item('Fit All', mod('1'), 'zoom-fit'),
        { type: 'separator' },
        item('Next Node', mod(']'), 'focus-next'),
        item('Previous Node', mod('['), 'focus-prev'),
        { type: 'separator' },
        ...(notch ? [{ label: 'Notch Island', type: 'checkbox' as const, checked: notch.on, click: notch.toggle }, { type: 'separator' as const }] : []),
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  return Menu.buildFromTemplate(template)
}

function appMenu(send: (cmd: MenuCommand) => void, update?: UpdateMenu, claude?: ClaudeMenu): MenuItemConstructorOptions {
  const updates: MenuItemConstructorOptions[] = update
    ? [
        { type: 'separator' },
        update.check
          ? { label: 'Check for Updates…', click: update.check }
          : { label: 'Update from Source…', enabled: !!update.sourceDir, click: () => send('update-from-source') },
        { label: update.version ? `Restart to Update to ${update.version}` : 'Restart to Update', enabled: update.ready, click: update.restart }
      ]
    : []
  const integration: MenuItemConstructorOptions[] = claude
    ? [
        { type: 'separator' },
        { label: 'Claude Code Integration', type: 'checkbox', checked: claude.on, click: claude.toggle },
        { label: 'Welcome…', click: claude.welcome }
      ]
    : []
  return {
    label: app.name,
    submenu: [
      { role: 'about' },
      ...updates,
      ...integration,
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' }
    ]
  }
}
