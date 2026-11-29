import { activeWorkspace, useBoard } from '../store'
import { currentViewport, fitAll, zoomBy } from '../viewport'

export function ZoomControls() {
  const zoom = useBoard((s) => activeWorkspace(s)?.viewport.zoom ?? 1)
  return (
    <div className="zoom-controls">
      <button title="Zoom out (⌘−)" onClick={() => zoomBy(0.8)}>
        −
      </button>
      <button className="zoom-value" title="Actual size (⌘0)" onClick={() => zoomBy(1 / currentViewport().zoom)}>
        {Math.round(zoom * 100)}%
      </button>
      <button title="Zoom in (⌘=)" onClick={() => zoomBy(1.25)}>
        +
      </button>
      <button title="Fit all (⌘1)" onClick={fitAll}>
        ⤢
      </button>
    </div>
  )
}
