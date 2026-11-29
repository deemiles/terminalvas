import { create } from 'zustand'
import type { CrewPlan } from '@shared/types'
import { newId } from './ids'
import { useBoard } from './store'
import { useRuntime } from './runtime'

type Point = { x: number; y: number }

interface ComposerState {
  open: boolean
  /** World point the task's group goes to; the middle of the view when unset. */
  at?: Point
  /** Folder the planner reads and the agents work in. */
  cwd?: string
  text: string
  phase: 'write' | 'planning' | 'review'
  taskId?: string
  plan?: CrewPlan
  /** Agents of the plan the user left out. */
  dropped: string[]
  error?: string
}

/** The box a task is written in, planned by Claude, and its plan looked over before the agents start. */
export const useComposer = create<ComposerState>()(() => ({ open: false, text: '', phase: 'write', dropped: [] }))

/** Opens the task box; the folder defaults to the focused terminal's, else the last one used. */
export function openTaskComposer(opts: { at?: Point; cwd?: string } = {}): void {
  if (useComposer.getState().open) return
  const focused = useBoard.getState().activeNodeId
  const cwd = opts.cwd ?? (focused ? useRuntime.getState().terms[focused]?.cwd : undefined)
  useComposer.setState((s) => ({ open: true, at: opts.at, cwd: cwd ?? s.cwd, phase: 'write', plan: undefined, error: undefined, dropped: [] }))
}

export async function planTask(): Promise<void> {
  const { text, cwd, phase } = useComposer.getState()
  if (!text.trim() || !cwd || phase === 'planning') return
  const taskId = newId('task')
  useComposer.setState({ phase: 'planning', taskId, error: undefined })
  const res = await window.api.crew.plan(taskId, text.trim(), cwd)
  // Closed or cancelled meanwhile.
  if (useComposer.getState().taskId !== taskId || useComposer.getState().phase !== 'planning') return
  useComposer.setState('plan' in res ? { phase: 'review', plan: res.plan, dropped: [] } : { phase: 'write', error: res.error })
}

/** Back to the text, from the plan or while it is being made. */
export function backToText(): void {
  const { phase, taskId } = useComposer.getState()
  if (phase === 'planning' && taskId) window.api.crew.cancel(taskId)
  useComposer.setState({ phase: 'write', plan: undefined, taskId: undefined })
}

/** Closes the box; the text stays for next time unless the task was started. */
export function closeComposer(started = false): void {
  backToText()
  useComposer.setState({ open: false, error: undefined, ...(started ? { text: '' } : {}) })
}

export function toggleAgent(id: string): void {
  useComposer.setState((s) => ({ dropped: s.dropped.includes(id) ? s.dropped.filter((d) => d !== id) : [...s.dropped, id] }))
}

export async function chooseTaskFolder(): Promise<void> {
  const dir = await window.api.pickFolder('Folder the agents work in', useComposer.getState().cwd)
  if (dir) useComposer.setState({ cwd: dir })
}
