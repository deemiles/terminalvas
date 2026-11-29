import { create } from 'zustand'
import type { MascotLine } from './components/ClaudeMascot'

/** What each terminal's mascot is saying right now, by node id. */
export const useMascotTalk = create<{ lines: Record<string, MascotLine> }>()(() => ({ lines: {} }))

export function say(nodeId: string, text: string): void {
  useMascotTalk.setState((s) => ({ lines: { ...s.lines, [nodeId]: { text, at: Date.now() } } }))
}
