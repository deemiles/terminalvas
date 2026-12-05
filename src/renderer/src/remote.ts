import type { RemoteBoard, RemoteCreate, RendererAction } from '@shared/remote'
import type { TerminalNode } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { activeWorkspace, GROUP_PAD, useBoard } from './store'
import { forgetTerminal, terminalName, useRuntime } from './runtime'
import { useDigests } from './digests'
import { createNode, resumeCommand, SIZES } from './commands'
import { resumeAgentCommand, startTask } from './crew'
import { claudeMood } from './components/ClaudeMascot'

// The board as paired phones see it, and the board changes they ask for, run here as if clicked.

const PUBLISH_DELAY_MS = 200
let published = ''
let timer = 0

function snapshot(): RemoteBoard {
  const { workspaces, activeWorkspaceId } = useBoard.getState()
  const terms = useRuntime.getState().terms
  const digests = useDigests.getState().bySession
  return {
    activeWorkspaceId,
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      groups: w.groups.map((g) => ({ id: g.id, name: g.name, color: g.color, cwd: g.cwd })),
      terminals: w.nodes
        .filter((n): n is TerminalNode => n.kind === 'terminal')
        .map((n) => {
          const rt = terms[n.id]
          return {
            id: n.id,
            session: n.claudeSession,
            name: terminalName(n, rt),
            preset: n.preset,
            groupId: n.groupId,
            cwd: rt?.cwd ?? n.cwd,
            status: rt?.status ?? 'idle',
            mood: claudeMood(n, rt),
            live: !!(rt?.claude || rt?.agent),
            ask: rt?.agent === 'waiting' ? rt.ask : undefined,
            prompt: rt?.prompt ?? (n.claudeSession ? digests[n.claudeSession]?.prompt : undefined),
            unread: !!n.unreadSince
          }
        })
    }))
  }
}

function publish(): void {
  const board = snapshot()
  const json = JSON.stringify(board)
  if (json === published) return
  published = json
  window.api.remote.publishBoard(board)
}

const schedule = (): void => {
  clearTimeout(timer)
  timer = window.setTimeout(publish, PUBLISH_DELAY_MS)
}

useBoard.subscribe(schedule)
useRuntime.subscribe(schedule)
useDigests.subscribe(schedule)
schedule()

const findTerminal = (id: string): { node: TerminalNode; workspaceId: string } | undefined => {
  for (const w of useBoard.getState().workspaces) {
    const node = w.nodes.find((n): n is TerminalNode => n.kind === 'terminal' && n.id === id)
    if (node) return { node, workspaceId: w.id }
  }
}

/** A terminal where the phone asked: in its group (right of the members) or workspace, else the current one. */
function create(req: RemoteCreate): { id: string } {
  if (!PRESETS[req.preset]) throw new Error('Unknown terminal kind')
  const board = useBoard.getState()
  const groupWs = req.groupId ? board.workspaces.find((w) => w.groups.some((g) => g.id === req.groupId)) : undefined
  const wsId = groupWs?.id ?? (board.workspaces.some((w) => w.id === req.workspaceId) ? req.workspaceId! : board.activeWorkspaceId)
  if (wsId !== board.activeWorkspaceId) board.switchWorkspace(wsId)
  const ws = activeWorkspace()
  const group = ws.groups.find((g) => g.id === req.groupId)
  let at: { x: number; y: number } | undefined
  if (group) {
    const members = ws.nodes.filter((n) => n.groupId === group.id)
    const { w, h } = SIZES.terminal
    const x = members.length ? Math.max(...members.map((n) => n.x + n.w)) + GROUP_PAD : group.x + GROUP_PAD
    const y = members.length ? Math.min(...members.map((n) => n.y)) : group.y + GROUP_PAD
    at = { x: x + w / 2, y: y + h / 2 }
  }
  const node = createNode('terminal', req.preset, { at, groupId: group?.id, cwd: req.cwd, command: req.command })
  return { id: node.id }
}

async function run(action: RendererAction): Promise<unknown> {
  switch (action.kind) {
    case 'create':
      return create(action.req)
    case 'kill': {
      // The phone already asked "are you sure"; no dialog on the Mac.
      const found = findTerminal(action.id)
      if (!found) return null
      await window.api.pty.kill(action.id)
      forgetTerminal(action.id)
      useBoard.getState().removeNode(action.id)
      return null
    }
    case 'resume': {
      const found = findTerminal(action.id)
      if (!found) throw new Error('That terminal is gone')
      const { node } = found
      const command = node.crew && node.claudeSession ? await resumeAgentCommand(node) : resumeCommand(node)?.command
      if (!command) throw new Error('Nothing to resume in this terminal')
      window.api.pty.write(node.id, `${command}\r`)
      return null
    }
    case 'task': {
      const groupId = await startTask({ plan: action.plan, text: action.text, cwd: action.cwd, taskId: action.taskId, dropped: action.dropped })
      if (!groupId) throw new Error('The plan has no agents left to start')
      return { groupId }
    }
  }
}

window.api.remote.onDo(({ id, action }) => {
  run(action).then(
    (result) => window.api.remote.done(id, result ?? null),
    (err: unknown) => window.api.remote.done(id, null, err instanceof Error ? err.message : String(err))
  )
})
