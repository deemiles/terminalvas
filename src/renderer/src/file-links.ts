import type { IBuffer, Terminal } from '@xterm/xterm'
import { useRuntime } from './runtime'

// What a path is made of; anything else (spaces, quotes, brackets, box lines, bullets) ends it.
const PATH_CHAR = /[\p{L}\p{N}/._~@+=,:%#&!$-]/u
// A :line:col suffix and sentence punctuation after it are not part of the file's name.
const TAIL = /(?::\d+(?::\d+)?)?[.,:;!]*$/

interface Line {
  text: string
  /** First and last buffer rows of the line. */
  top: number
  bottom: number
}

/** The line around buffer row y, with the rows the terminal wrapped it onto joined back up. */
function lineAt(buf: IBuffer, y: number): Line | null {
  if (!buf.getLine(y)) return null
  let top = y
  while (top > 0 && buf.getLine(top)?.isWrapped) top--
  let bottom = y
  while (buf.getLine(bottom + 1)?.isWrapped) bottom++
  let text = ''
  for (let r = top; r <= bottom; r++) text += buf.getLine(r)!.translateToString(r === bottom)
  return { text, top, bottom }
}

const leadingToken = (text: string): string => text.trimStart().match(new RegExp(`^${PATH_CHAR.source}+`, 'u'))?.[0] ?? ''
const trailingToken = (text: string): string => text.trimEnd().match(new RegExp(`${PATH_CHAR.source}+$`, 'u'))?.[0] ?? ''

/**
 * Paths the double-clicked word may be, likeliest first. Claude breaks a long path onto the next line
 * itself (no wrap mark), so a word touching the edge of its line is also tried joined with its neighbours.
 */
function candidates(term: Terminal): string[] {
  const sel = term.getSelectionPosition()
  if (!sel) return []
  const buf = term.buffer.active
  const line = lineAt(buf, sel.start.y)
  if (!line) return []
  // xterm's word may begin with a bullet or a box line; start at its first path character.
  const startAt = (sel.start.y - line.top) * term.cols + sel.start.x
  let i = startAt
  while (i < line.text.length && i < startAt + 4 && !PATH_CHAR.test(line.text[i])) i++
  if (!PATH_CHAR.test(line.text[i] ?? '')) return []
  let from = i
  let to = i + 1
  while (from > 0 && PATH_CHAR.test(line.text[from - 1])) from--
  while (to < line.text.length && PATH_CHAR.test(line.text[to])) to++
  const word = line.text.slice(from, to)

  const prev = from === line.text.length - line.text.trimStart().length ? lineAt(buf, line.top - 1) : null
  const next = to === line.text.trimEnd().length ? lineAt(buf, line.bottom + 1) : null
  const before = prev ? trailingToken(prev.text) : ''
  const after = next ? leadingToken(next.text) : ''
  const all = [before + word + after, word + after, before + word, word]
    .filter((p, k, list) => p && list.indexOf(p) === k)
    .flatMap((p) => [p.replace(TAIL, ''), p])
  return [...new Set(all)].filter((p) => p.includes('/') && !p.includes('://'))
}

/** Double-clicking a file's path in the terminal opens the file, relative paths from the terminal's folder. */
export function openFilesOnDoubleClick(id: string, term: Terminal, host: HTMLElement): () => void {
  const onDoubleClick = (): void => {
    const paths = candidates(term)
    if (paths.length === 0) return
    void window.api.openFile(paths, useRuntime.getState().terms[id]?.cwd).then((opened) => {
      if (opened) term.clearSelection()
    })
  }
  host.addEventListener('dblclick', onDoubleClick)
  return () => host.removeEventListener('dblclick', onDoubleClick)
}
