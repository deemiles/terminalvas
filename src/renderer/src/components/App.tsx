import { useBoard } from '../store'
import { Canvas } from './Canvas'
import { ContextMenu } from './ContextMenu'
import { HoverCard } from './HoverCard'
import { TaskComposer } from './TaskComposer'
import { TopBar } from './TopBar'
import { Welcome } from './Welcome'
import { ZoomControls } from './ZoomControls'

export function App() {
  const workspaces = useBoard((s) => s.workspaces)
  const activeId = useBoard((s) => s.activeWorkspaceId)
  return (
    <div className="app">
      <TopBar />
      <div className="canvas-stack">
        {workspaces.map((w) => (
          <Canvas key={w.id} ws={w} active={w.id === activeId} />
        ))}
        <ZoomControls />
      </div>
      <ContextMenu />
      <HoverCard />
      <TaskComposer />
      <Welcome />
    </div>
  )
}
