import { memo } from 'react'
import type { WebNode } from '@shared/types'

/**
 * A local dev server's page. Until the node is focused a shield lies over it, so a click focuses the node
 * and the wheel pans the board, as with an unfocused terminal; after that the page gets the mouse.
 */
export const WebView = memo(function WebView({ node, active, reload }: { node: WebNode; active: boolean; reload: number }) {
  return (
    <div className="web-body">
      <iframe key={reload} src={node.url} title={node.url} />
      {!active && <div className="web-shield" />}
    </div>
  )
})
