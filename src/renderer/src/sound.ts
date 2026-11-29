import { create } from 'zustand'

/** An on/off setting remembered in this browser profile. */
function toggle(key: string, fallback: boolean) {
  let on = fallback
  try {
    const stored = localStorage.getItem(key)
    if (stored) on = stored === 'on'
  } catch {
    // Default then.
  }
  return create<{ on: boolean; toggle(): void }>()((set, get) => ({
    on,
    toggle: () => {
      const next = !get().on
      try {
        localStorage.setItem(key, next ? 'on' : 'off')
      } catch {
        // Not remembered across runs then.
      }
      set({ on: next })
    }
  }))
}

export const useSound = toggle('terminalvas.sound', true)
/** Milena says it aloud when Claude finishes or needs you, along with the chime. */
export const useVoice = toggle('terminalvas.voice', false)

let ctx: AudioContext | null = null

/** A soft bell: sine with a quiet octave above, quick attack, long decay. */
function tone(freq: number, at: number, volume = 0.16): void {
  const audio = ctx!
  for (const [mult, gainMult] of [
    [1, 1],
    [2, 0.22]
  ]) {
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq * mult
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(volume * gainMult, at + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.65)
    osc.connect(gain).connect(audio.destination)
    osc.start(at)
    osc.stop(at + 0.7)
  }
}

// Done: a rising fifth. Needs you: a brighter three-note call.
const TUNES: Record<'done' | 'waiting', Array<[number, number]>> = {
  done: [
    [659.25, 0],
    [987.77, 0.12]
  ],
  waiting: [
    [880, 0],
    [880, 0.15],
    [1318.5, 0.3]
  ]
}

export function chime(kind: 'done' | 'waiting'): void {
  if (!useSound.getState().on) return
  ctx ??= new AudioContext()
  const now = ctx.currentTime + 0.02
  for (const [freq, delay] of TUNES[kind]) tone(freq, now + delay)
}
