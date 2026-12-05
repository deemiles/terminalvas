import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { activeWorkspace, serialize, useBoard } from './store'
import { installZoomMouseFix } from './zoom-mouse-fix'
import { runMenuCommand } from './commands'
import './agents'
import './notch-feed'
import './remote'
import { dockFrames } from './dock-icon'
import { freshNodes, terminals, useRuntime } from './runtime'
import { resumeAgentCommand, startWaiting } from './crew'
import { openTaskComposer } from './composer'
import { App } from './components/App'

const SAVE_DELAY_MS = 300

// A file dropped outside a terminal must not open in the window (it would replace the board).
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => e.preventDefault())

// Handle for DevTools and end-to-end tests.
Object.assign(window, { __tv: { useBoard, useRuntime, terminals, dockFrames, openTaskComposer } })

void window.api.state.load().then(async (state) => {
  useBoard.getState().hydrate(state)
  // Claude was running in these when the app quit: each picks its own conversation back up, an agent as itself.
  for (const n of useBoard.getState().workspaces.flatMap((w) => w.nodes)) {
    if (n.kind !== 'terminal' || !n.resumeClaude || !n.claudeSession) continue
    freshNodes.set(n.id, n.crew ? await resumeAgentCommand(n) : `claude --resume ${n.claudeSession}`)
  }
  startWaiting()

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  useBoard.subscribe(() => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => window.api.state.save(serialize(useBoard.getState())), SAVE_DELAY_MS)
  })

  installZoomMouseFix(() => activeWorkspace().viewport.zoom)
  window.api.onMenu(runMenuCommand)

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
})
