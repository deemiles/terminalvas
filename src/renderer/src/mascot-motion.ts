import type { BoardNode } from '@shared/types'
import { activeWorkspace, useBoard } from './store'
import { currentViewport, screenToWorld } from './viewport'
import { say } from './mascot-talk'
import type { Mood } from './components/ClaudeMascot'

// The mascot in world px, and where it stands on its window's top edge.
const W = 48
const LEFT = 14

type Point = { x: number; y: number }

interface Actor {
  id: string
  /** Placed at home by React; a throw moves it with a transform. */
  el: HTMLElement
  mood: Mood
  busy: boolean
  offset: Point
}

const actors = new Map<string, Actor>()

export function registerActor(id: string, el: HTMLElement, mood: Mood): void {
  actors.set(id, { id, el, mood, busy: false, offset: { x: 0, y: 0 } })
}

export function updateMood(id: string, mood: Mood): void {
  const a = actors.get(id)
  if (a) a.mood = mood
}

export function unregisterActor(id: string): void {
  actors.delete(id)
}

const nodeOf = (id: string): BoardNode | undefined =>
  useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .find((n) => n.id === id)

/** Feet at rest: on the window's top edge, a little in from its left corner. */
function home(id: string): Point | null {
  const n = nodeOf(id)
  return n ? { x: n.x + LEFT, y: n.y + 1 } : null
}

/** Where it is drawn now: home, plus how far it has been thrown. */
function where(a: Actor): Point {
  const h = home(a.id) ?? { x: 0, y: 0 }
  return { x: h.x + a.offset.x, y: h.y + a.offset.y }
}

function place(a: Actor, p: Point, spin = 0): void {
  const h = home(a.id)
  if (!h) return
  a.offset = { x: p.x - h.x, y: p.y - h.y }
  a.el.style.transform = `translate(${a.offset.x}px, ${a.offset.y}px)${spin ? ` rotate(${spin}deg)` : ''}`
}

/** Off its window: picked up or flying. */
function leave(a: Actor): Point {
  a.busy = true
  a.el.dataset.away = '1'
  return where(a)
}

/** Back home on its window. */
function settle(a: Actor): void {
  a.offset = { x: 0, y: 0 }
  a.el.style.transform = ''
  delete a.el.dataset.away
  a.busy = false
}

const frame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve))
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

/** A jump along a parabola `height` px high. */
async function hop(a: Actor, from: Point, to: Point, ms: number, height: number): Promise<void> {
  const start = performance.now()
  for (;;) {
    const t = Math.min(1, ((await frame()) - start) / ms)
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
    place(a, { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - 4 * height * t * (1 - t) })
    if (t === 1) return
  }
}

// ---------- picked up and thrown ----------

const GRAVITY = 0.0035
const MAX_SPEED = 3
const BOUNCE = 0.45
const GRUMBLES = ['Уиии!', 'Ну и зачем?', 'Я тебе это припомню 😤', 'Ещё разок!']

const clampSpeed = (v: number): number => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v))

/**
 * Pointer down on a mascot: a click if it doesn't move (calls `onClick`), else it is carried by the
 * pointer and thrown on release, falling under gravity onto the windows' top edges.
 */
export function grab(id: string, e: React.PointerEvent, onClick: () => void): void {
  const a = actors.get(id)
  if (!a || a.busy || e.button !== 0) return
  e.stopPropagation()
  const canvas = a.el.closest<HTMLElement>('.canvas')
  if (!canvas) return
  const toWorld = (cx: number, cy: number): Point => {
    const r = canvas.getBoundingClientRect()
    return screenToWorld(cx - r.left, cy - r.top)
  }
  const start = where(a)
  const pointer = toWorld(e.clientX, e.clientY)
  const grip = { x: pointer.x - start.x, y: pointer.y - start.y }
  const trail: Array<{ t: number; p: Point }> = []
  let carried = false
  const el = a.el
  el.setPointerCapture(e.pointerId)

  const onMove = (ev: PointerEvent): void => {
    const q = toWorld(ev.clientX, ev.clientY)
    const p = { x: q.x - grip.x, y: q.y - grip.y }
    if (!carried && Math.hypot(p.x - start.x, p.y - start.y) * currentViewport().zoom < 4) return
    if (!carried) {
      carried = true
      leave(a)
    }
    place(a, p)
    trail.push({ t: performance.now(), p })
    if (trail.length > 6) trail.shift()
  }
  const onUp = (): void => {
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerup', onUp)
    el.removeEventListener('pointercancel', onUp)
    if (!carried) {
      onClick()
      return
    }
    const first = trail[0]
    const last = trail[trail.length - 1]
    const dt = Math.max(16, last.t - first.t)
    void fly(a, where(a), { x: clampSpeed((last.p.x - first.p.x) / dt), y: clampSpeed((last.p.y - first.p.y) / dt) })
  }
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
}

/** Flies, tumbling, until it comes to rest on a window's top edge (or falls off the board), then goes home. */
async function fly(a: Actor, from: Point, velocity: Point): Promise<void> {
  const nodes = activeWorkspace().nodes
  const floor = Math.max(...nodes.map((n) => n.y + n.h)) + 700
  const p = { ...from }
  const v = { ...velocity }
  let spin = 0
  let last = performance.now()
  const started = last
  let landed = false
  while (performance.now() - started < 5000 && p.y < floor) {
    const now = await frame()
    const dt = Math.min(32, now - last)
    last = now
    const prevY = p.y
    v.y += GRAVITY * dt
    p.x += v.x * dt
    p.y += v.y * dt
    spin += v.x * dt * 0.8
    if (v.y > 0) {
      const edge = nodes.find((n) => prevY <= n.y + 1 && p.y >= n.y + 1 && p.x + W / 2 >= n.x && p.x + W / 2 <= n.x + n.w)
      if (edge) {
        p.y = edge.y + 1
        if (v.y < 0.3) {
          landed = true
          break
        }
        v.y = -v.y * BOUNCE
        v.x *= 0.7
      }
    }
    place(a, p, spin)
  }
  place(a, p)
  say(a.id, a.mood === 'working' || a.mood === 'waiting' ? 'Эй, я работаю!' : pick(GRUMBLES))
  await sleep(landed ? 900 : 300)
  const back = home(a.id)
  if (back) {
    // Fell off the board: it drops back onto its own window from above.
    if (landed) await hop(a, p, back, 700, 80)
    else await hop(a, { x: back.x, y: back.y - 400 }, back, 450, 0)
  }
  settle(a)
}
