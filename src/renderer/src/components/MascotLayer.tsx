import { memo, useEffect, useRef, useState } from 'react'
import type { TerminalNode, Workspace } from '@shared/types'
import { useBoard } from '../store'
import { markSeen, useRuntime } from '../runtime'
import { useMascotTalk } from '../mascot-talk'
import { grab, registerActor, unregisterActor, updateMood } from '../mascot-motion'
import { ClaudeMascot, claudeMood } from './ClaudeMascot'

// How far in from its window's left corner a mascot stands.
const LEFT = 14

/** The board's mascots, above every window and in board coordinates, so one can be thrown across the board. */
export function MascotLayer({ ws }: { ws: Workspace }) {
  return (
    <div className="mascot-layer">
      {ws.nodes.map((n) => (n.kind === 'terminal' ? <MascotActor key={n.id} node={n} /> : null))}
    </div>
  )
}

const MascotActor = memo(function MascotActor({ node }: { node: TerminalNode }) {
  const rt = useRuntime((s) => s.terms[node.id])
  const hat = useBoard((s) =>
    node.groupId ? s.workspaces.flatMap((w) => w.groups).find((g) => g.id === node.groupId)?.color : undefined
  )
  const line = useMascotTalk((s) => s.lines[node.id])
  const [poke, setPoke] = useState(0)
  const outer = useRef<HTMLDivElement>(null)
  const mood = claudeMood(node, rt)

  useEffect(() => {
    if (!mood || !outer.current) return
    registerActor(node.id, outer.current, mood)
    return () => unregisterActor(node.id)
    // Registered once the mascot appears; mood changes go through updateMood below.
  }, [node.id, !!mood])

  useEffect(() => {
    if (mood) updateMood(node.id, mood)
  }, [node.id, mood])

  if (!mood) return null
  return (
    <div
      ref={outer}
      className="mascot-actor"
      data-mascot={node.id}
      style={{ left: node.x + LEFT, top: node.y + 1 - 30 }}
      onPointerDown={(e) =>
        grab(node.id, e, () => {
          setPoke(Date.now())
          useBoard.getState().focusNode(node.id)
          markSeen(node.id)
        })
      }
    >
      <ClaudeMascot
        mood={mood}
        deep={rt?.deep}
        hat={hat}
        prompt={rt?.prompt}
        celebrate={rt?.celebrating}
        poke={poke}
        line={line}
        reaction={rt?.tests}
      />
    </div>
  )
})
