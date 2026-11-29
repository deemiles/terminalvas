import { memo, useEffect, useRef } from 'react'
import type { NoteNode } from '@shared/types'
import { useBoard } from '../store'

export const NoteView = memo(function NoteView({ node, active }: { node: NoteNode; active: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (active) ref.current?.focus()
  }, [active])

  return (
    <textarea
      ref={ref}
      className="note-body"
      value={node.text}
      placeholder="Write a note…"
      spellCheck={false}
      onChange={(e) => useBoard.getState().updateNode(node.id, { text: e.target.value })}
    />
  )
})
