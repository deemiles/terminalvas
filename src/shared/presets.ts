import type { PresetId } from './types'

export interface Preset {
  id: PresetId
  label: string
  /** Typed into a fresh login shell; undefined = plain shell. */
  command?: string
  /** Continues the most recent session through the CLI's own resume, offered after a relaunch. */
  resume?: string
  color: string
}

export const PRESETS: Record<PresetId, Preset> = {
  shell: { id: 'shell', label: 'Terminal', color: '#8b93a7' },
  claude: { id: 'claude', label: 'Claude Code', command: 'claude', resume: 'claude --continue', color: '#d97757' },
  codex: { id: 'codex', label: 'Codex', command: 'codex', resume: 'codex resume --last', color: '#10a37f' },
  gemini: { id: 'gemini', label: 'Gemini CLI', command: 'gemini', color: '#4f8cf7' }
}

export const PRESET_ORDER: PresetId[] = ['shell', 'claude', 'codex', 'gemini']
