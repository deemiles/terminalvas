import type { TerminalvasApi } from '@shared/types'

declare global {
  interface Window {
    api: TerminalvasApi
  }
}
