import { memo, useEffect, useState } from 'react'
import type { AgentMood, TerminalNode } from '@shared/types'
import { PRESETS } from '@shared/presets'
import type { TermRuntime } from '../runtime'

export type Mood = AgentMood

const LABELS: Record<Mood, string> = {
  working: 'Claude is working',
  waiting: 'Claude needs you',
  done: 'Claude finished: result not looked at yet',
  idle: 'Claude is free: give it something to do',
  sleeping: 'Claude is asleep',
  away: 'Claude is not running here'
}

/** Short form for status pills. */
export const MOOD_LABELS: Record<Mood, string> = {
  working: 'Working',
  waiting: 'Needs you',
  done: 'New result',
  idle: 'Free',
  sleeping: 'Asleep',
  away: 'Not running'
}

/** How Claude in this terminal is doing; undefined for terminals Claude has never run in. */
export function claudeMood(node: TerminalNode, rt: TermRuntime | undefined): Mood | undefined {
  const live = !!(rt?.claude || rt?.agent)
  if (live) {
    // Hooks know for sure; without them, guess from the output.
    if (rt!.agent === 'working' || (!rt!.agent && rt!.status === 'busy')) return 'working'
    if (rt!.agent === 'waiting' || (!rt!.agent && rt!.status === 'attention')) return 'waiting'
  }
  // A finished result stays news until it is looked at, even once Claude has quit.
  if (node.unreadSince || rt?.celebrating) return 'done'
  // Free for a few minutes after a turn, then it nods off.
  if (live) return rt!.dozing ? 'sleeping' : 'idle'
  return node.preset === 'claude' || node.claudeSession ? 'away' : undefined
}

const PHRASES: Record<Mood, string[]> = {
  working: ['Кодю, не отвлекай 🙂', 'Почти готово… наверное', 'Читаю твой код. Хм.', 'Тесты, держитесь!'],
  waiting: ['Эй! Нужно твоё решение', 'Я тут жду тебя', 'Разреши, а? 🥺'],
  done: ['Готово! Принимай 🎉', 'Сделано!'],
  idle: ['Свободен! Дай задачу 🙂', 'Скучновато…', 'Что дальше, шеф?'],
  sleeping: ['Zzz… дай задачу — проснусь', '*сопит*', 'Ещё пять минуточек…'],
  away: ['Меня тут нет. Нажми Resume', 'Крепко сплю. Разбуди через Resume']
}

const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

function phrase(mood: Mood, deep: boolean, prompt?: string): string {
  if (mood === 'working' && prompt && Math.random() < 0.6) return `Делаю: «${prompt.length > 70 ? `${prompt.slice(0, 70)}…` : prompt}»`
  if (mood === 'sleeping' && deep) return 'Глубокий сон. Не будить 😴'
  return pick(PHRASES[mood])
}

const POKE_MS = 900
const SAY_MS = 2800

/** Something it says out loud; `at` tells two identical lines apart. */
export interface MascotLine {
  text: string
  at: number
}

interface Props {
  mood: Mood
  /** The small one in a list row: no speech, no poking. */
  inline?: boolean
  deep?: boolean
  /** Its group's color, worn as a hat. */
  hat?: string
  /** What it is working on, for when it is poked. */
  prompt?: string
  /** It just finished a long turn: hops and confetti. */
  celebrate?: boolean
  /** Changes whenever it is clicked: it jumps and answers. */
  poke?: number
  /** A line from outside: a chat with a neighbor, a grumble, a test result. */
  line?: MascotLine
  /** Tests just passed (confetti) or failed (sad). */
  reaction?: 'pass' | 'fail'
}

/** Claude Code's pixel mascot standing on the window's top edge, drawn on a 16×10 grid. */
export const ClaudeMascot = memo(function ClaudeMascot({
  mood,
  inline = false,
  deep = false,
  hat,
  prompt,
  celebrate = false,
  poke,
  line,
  reaction
}: Props) {
  const [poked, setPoked] = useState(0)
  const [say, setSay] = useState<MascotLine | null>(null)
  const asleep = mood === 'sleeping' || mood === 'away'
  const happy = mood === 'done' || reaction === 'pass'
  const sad = reaction === 'fail'

  useEffect(() => {
    if (!poke || inline) return
    setSay({ text: phrase(mood, deep, prompt), at: poke })
    setPoked(poke)
    // Only a new click counts; the mood it answers with is whatever it is at that moment.
  }, [poke])

  useEffect(() => {
    if (line && !inline) setSay(line)
  }, [line, inline])

  useEffect(() => {
    if (!poked) return
    const timer = setTimeout(() => setPoked(0), POKE_MS)
    return () => clearTimeout(timer)
  }, [poked])

  useEffect(() => {
    if (!say) return
    const timer = setTimeout(() => setSay(null), SAY_MS)
    return () => clearTimeout(timer)
  }, [say])

  const classes = [
    'mascot',
    `mascot-${mood}`,
    inline && 'mascot-inline',
    deep && asleep && 'mascot-deep',
    ((celebrate && mood === 'done') || reaction === 'pass') && 'mascot-celebrate',
    sad && 'mascot-sad',
    poked && 'mascot-poked'
  ]
  return (
    <div className={classes.filter(Boolean).join(' ')} title={LABELS[mood]} style={{ color: PRESETS.claude.color }}>
      <svg viewBox="0 0 16 10" width="48" height="30" shapeRendering="crispEdges" aria-hidden="true">
        <g className="mascot-sprite">
          <g className="mascot-legs-a">
            <rect x="3" y="8" width="1" height="2" />
            <rect x="10" y="8" width="1" height="2" />
          </g>
          <g className="mascot-legs-b">
            <rect x="5" y="8" width="1" height="2" />
            <rect x="12" y="8" width="1" height="2" />
          </g>
          <g className="mascot-body">
            <rect x="2" y="0" width="12" height="8" />
            <rect className="mascot-arm-l" x="0" y="4" width="2" height="2" />
            <rect className="mascot-arm-r" x="14" y="4" width="2" height="2" />
            <g className="mascot-eyes">
              {sad ? (
                // Sad eyes: drooping outward, and a tear.
                <>
                  <rect x="3" y="2" width="1" height="1" />
                  <rect x="4" y="3" width="1" height="1" />
                  <rect x="12" y="2" width="1" height="1" />
                  <rect x="11" y="3" width="1" height="1" />
                </>
              ) : asleep ? (
                <>
                  <rect x="3" y="3" width="2" height="1" />
                  <rect x="11" y="3" width="2" height="1" />
                </>
              ) : happy ? (
                // Happy eyes: little upturned arcs.
                <>
                  <rect x="3" y="3" width="1" height="1" />
                  <rect x="4" y="2" width="1" height="1" />
                  <rect x="5" y="3" width="1" height="1" />
                  <rect x="10" y="3" width="1" height="1" />
                  <rect x="11" y="2" width="1" height="1" />
                  <rect x="12" y="3" width="1" height="1" />
                </>
              ) : (
                <>
                  <rect x="4" y="2" width="1" height="2" />
                  <rect x="11" y="2" width="1" height="2" />
                </>
              )}
            </g>
            {sad && <rect className="mascot-tear" x="4" y="4" width="1" height="2" />}
            {hat && (
              <g className="mascot-hat" style={{ fill: hat }}>
                <rect x="4" y="-2" width="8" height="2" />
                <rect x="3" y="-1" width="10" height="1" />
                <rect x="7" y="-3" width="2" height="1" />
              </g>
            )}
          </g>
        </g>
      </svg>
      {mood === 'working' && <span className="mascot-spark">✳</span>}
      {mood === 'waiting' && <span className="mascot-bang">!</span>}
      {mood === 'done' && <span className="mascot-check">✓</span>}
      {((celebrate && mood === 'done') || reaction === 'pass') && (
        <span className="mascot-confetti">
          {['#8fd18b', '#e8c56d', '#6fa6ff', '#ef6b73', '#c792ea', '#5ccfe6'].map((c, i) => (
            <i key={c} style={{ background: c, '--i': i } as React.CSSProperties} />
          ))}
        </span>
      )}
      {mood === 'sleeping' && (
        <span className="mascot-zzz">
          <i>z</i>
          <i>z</i>
          <i>z</i>
        </span>
      )}
      {say && (
        <span key={say.at} className="mascot-say">
          {say.text}
        </span>
      )}
    </div>
  )
})
