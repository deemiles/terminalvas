/** The line an agent ends its final report with; without it, it is still working or asking the user. */
export const DONE_MARK = '[[done]]'

const DONE_AT_END = /\s*[*_`]*\[\[done\]\][*_`]*\s*$/i

/** The report in an agent's message that finishes its part; null for any other message. */
export function finalReport(message: string): string | null {
  return DONE_AT_END.test(message) ? message.replace(DONE_AT_END, '').trim() : null
}
