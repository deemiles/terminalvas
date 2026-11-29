import type { AgentMood } from '@shared/types'
import { PRESETS } from '@shared/presets'
import { useBoard } from './store'
import { useRuntime } from './runtime'
import { claudeMood } from './components/ClaudeMascot'

const SIZE = 512
// The macOS icon grid: the tile sits inside a margin, with rounded corners.
const TILE = { inset: 50, radius: 92 }
// The mascot's 16×10 pixel grid, drawn this many px per pixel, slightly below center.
const CELL = 18
const ORIGIN = { x: (SIZE - 16 * CELL) / 2, y: 210 }
const EYES = '#0f1115'

// How long each frame shows; slow moods barely move.
const FRAME_MS: Record<AgentMood, number> = { working: 220, waiting: 320, done: 420, idle: 420, sleeping: 900, away: 900 }

/** What the whole board is up to, as one mood: whatever most wants attention. */
function overallMood(): AgentMood {
  const terms = useRuntime.getState().terms
  const moods = useBoard
    .getState()
    .workspaces.flatMap((w) => w.nodes)
    .flatMap((n) => (n.kind === 'terminal' ? [claudeMood(n, terms[n.id])] : []))
  for (const mood of ['waiting', 'done', 'working', 'idle', 'sleeping'] as const) if (moods.includes(mood)) return mood
  return 'away'
}

/** One frame: the tile, the mascot in this mood and pose, and the mood's badge. */
function draw(mood: AgentMood, frame: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const g = canvas.getContext('2d')!

  const { inset, radius } = TILE
  const tile = new Path2D()
  tile.roundRect(inset, inset, SIZE - 2 * inset, SIZE - 2 * inset, radius)
  const bg = g.createLinearGradient(0, inset, 0, SIZE - inset)
  bg.addColorStop(0, '#242833')
  bg.addColorStop(1, '#0f1115')
  g.fillStyle = bg
  g.fill(tile)
  g.strokeStyle = 'rgba(255,255,255,0.08)'
  g.lineWidth = 3
  g.stroke(tile)

  const odd = frame % 2 === 1
  const lift = mood === 'done' && odd ? -1 : 0
  const px = (x: number, y: number, w: number, h: number, color: string): void => {
    g.fillStyle = color
    g.fillRect(ORIGIN.x + x * CELL, ORIGIN.y + (y + lift) * CELL, w * CELL, h * CELL)
  }
  const body = mood === 'away' ? '#6b6f78' : PRESETS.claude.color

  // Legs: two pairs taking turns while it moves.
  const walking = mood === 'working' || mood === 'idle'
  for (const [x, up] of [
    [3, walking && odd],
    [10, walking && odd],
    [5, walking && !odd],
    [12, walking && !odd]
  ] as const) {
    px(x, up ? 7 : 8, 1, 2, body)
  }
  px(2, 0, 12, 8, body)
  // Arms: typing while it works, one waving while it waits, both up when done.
  const armL = mood === 'done' ? 1 : mood === 'working' && odd ? 3 : 4
  const armR = mood === 'done' ? 1 : mood === 'waiting' ? (odd ? 1 : 2) : mood === 'working' && !odd ? 3 : 4
  px(0, armL, 2, 2, body)
  px(14, armR, 2, 2, body)

  if (mood === 'sleeping' || mood === 'away') {
    px(3, 3, 2, 1, EYES)
    px(11, 3, 2, 1, EYES)
  } else if (mood === 'done') {
    for (const [x, y] of [
      [3, 3],
      [4, 2],
      [5, 3],
      [10, 3],
      [11, 2],
      [12, 3]
    ])
      px(x, y, 1, 1, EYES)
  } else {
    const look = mood === 'working' ? (odd ? 1 : 0) : 0
    px(4 + look, 2, 1, 2, EYES)
    px(11 + look, 2, 1, 2, EYES)
  }

  // The badge in the top right corner says what it is about.
  const badge = (fill: string, text: string, color: string): void => {
    g.beginPath()
    g.arc(392, 132, 54, 0, Math.PI * 2)
    g.fillStyle = fill
    g.fill()
    g.fillStyle = color
    g.font = '800 64px -apple-system, BlinkMacSystemFont, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(text, 392, 136)
  }
  if (mood === 'waiting') badge('#f5b44a', '!', '#1a1205')
  else if (mood === 'done') badge('#8fd18b', '✓', '#0f1a0e')
  else if (mood === 'working') {
    g.save()
    g.translate(392, 132)
    g.rotate((frame * Math.PI) / 4)
    g.fillStyle = PRESETS.claude.color
    g.font = '700 96px -apple-system, BlinkMacSystemFont, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText('✳', 0, 6)
    g.restore()
  } else if (mood === 'sleeping') {
    g.fillStyle = 'rgba(214,218,226,0.75)'
    g.font = 'italic 700 56px -apple-system, BlinkMacSystemFont, sans-serif'
    g.fillText('z', 360, odd ? 150 : 170)
    g.font = 'italic 700 40px -apple-system, BlinkMacSystemFont, sans-serif'
    g.fillText('z', 400, odd ? 110 : 125)
  }
  return canvas.toDataURL('image/png')
}

/** The Dock icon's frames for a mood. */
export function dockFrames(mood: AgentMood): string[] {
  return Array.from({ length: mood === 'away' ? 1 : 2 }, (_, i) => draw(mood, i))
}

let shown: AgentMood | null = null

function refresh(): void {
  const mood = overallMood()
  if (mood === shown) return
  shown = mood
  window.api.dockFrames(dockFrames(mood), FRAME_MS[mood])
}

if (window.api.platform === 'darwin') {
  useBoard.subscribe(refresh)
  useRuntime.subscribe(refresh)
  refresh()
}
