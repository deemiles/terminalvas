import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBoard } from '../store'
import { useRuntime } from '../runtime'
import { createNode, newGroup } from '../commands'
import { openTaskComposer } from '../composer'
import { useUpdate } from '../update'
import { NewMenu } from './NewMenu'
import { TerminalsIsland } from './TerminalsIsland'
import { LimitsMeter } from './LimitsMeter'
import { CoffeeButton } from './CoffeeButton'
import { RemoteButton } from './RemoteButton'

function WorkspaceTab({ id, name, active, closable }: { id: string; name: string; active: boolean; closable: boolean }) {
  const [editing, setEditing] = useState(false)
  // Count agents that rang for attention so a background workspace still shows it needs you.
  const nodeIds = useBoard(useShallow((s) => s.workspaces.find((w) => w.id === id)?.nodes.map((n) => n.id) ?? []))
  const needsYou = useRuntime((s) => nodeIds.filter((nid) => s.terms[nid]?.status === 'attention').length)
  const unread = useBoard((s) => s.workspaces.find((w) => w.id === id)?.nodes.filter((n) => n.kind === 'terminal' && n.unreadSince).length ?? 0)
  const { switchWorkspace, renameWorkspace, removeWorkspace } = useBoard.getState()

  return (
    <div className={`ws-tab${active ? ' active' : ''}`} onClick={() => switchWorkspace(id)} onDoubleClick={() => setEditing(true)}>
      {editing ? (
        <input
          autoFocus
          defaultValue={name}
          onBlur={(e) => {
            renameWorkspace(id, e.target.value.trim() || name)
            setEditing(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') setEditing(false)
          }}
        />
      ) : (
        <span>{name}</span>
      )}
      {needsYou > 0 && <span className="ws-badge">{needsYou}</span>}
      {unread > 0 && <span className="ws-badge done-badge">{unread}</span>}
      {closable && (
        <button
          className="ws-close"
          title="Close workspace"
          onClick={async (e) => {
            e.stopPropagation()
            const ok = await window.api.confirm(`Close workspace “${name}”?`, 'Its terminals keep running until the app quits.')
            if (ok) removeWorkspace(id)
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}

export function TopBar() {
  const workspaces = useBoard((s) => s.workspaces)
  const activeId = useBoard((s) => s.activeWorkspaceId)
  const updateReady = useUpdate((s) => s.ready)
  const updateVersion = useUpdate((s) => s.version)
  const mac = window.api.platform === 'darwin'

  return (
    <div className={`topbar${mac ? ' mac' : ''}`}>
      <div className="ws-tabs">
        {workspaces.map((w) => (
          <WorkspaceTab key={w.id} id={w.id} name={w.name} active={w.id === activeId} closable={workspaces.length > 1} />
        ))}
        <button className="ws-add" title="New workspace" onClick={() => useBoard.getState().addWorkspace()}>
          +
        </button>
      </div>
      <div className="topbar-right">
        {updateReady && (
          <button className="update-btn" title={updateVersion ? `Terminalvas ${updateVersion} is downloaded` : 'A newer build is installed'} onClick={() => window.api.update.restart()}>
            {updateVersion ? `Restart to update to ${updateVersion}` : 'Restart to update'}
          </button>
        )}
        <RemoteButton />
        {mac && <CoffeeButton />}
        <LimitsMeter />
        <NewMenu
          label="+ New"
          buttonClassName="primary-btn"
          onPick={(kind, preset) => createNode(kind, preset)}
          extra={[
            { label: 'Group', swatch: 'frame', onPick: newGroup },
            { label: 'Task…', swatch: 'task', onPick: () => openTaskComposer() }
          ]}
        />
        <TerminalsIsland />
      </div>
    </div>
  )
}
