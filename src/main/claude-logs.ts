import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ClaudeDigest } from '@shared/types'

/** Claude Code's config folder: running sessions, transcripts, settings. */
export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
const PROJECTS = join(CLAUDE_DIR, 'projects')

// ---------- transcripts: what a session is about ----------

const transcripts = new Map<string, string>()

/** Hooks say where a session's transcript is; the others are looked up under projects/. */
export function rememberTranscript(sessionId: string, path: string): void {
  transcripts.set(sessionId, path)
}

export async function findTranscript(sessionId: string): Promise<string | null> {
  const known = transcripts.get(sessionId)
  if (known) return known
  for (const dir of await readdir(PROJECTS).catch(() => [] as string[])) {
    const path = join(PROJECTS, dir, `${sessionId}.jsonl`)
    if (await stat(path).then(() => true, () => false)) {
      transcripts.set(sessionId, path)
      return path
    }
  }
  return null
}

const TAIL_CHUNK = 256 * 1024
// Lines this long are tool results (screenshots, file dumps), never what a digest needs: skipped unread.
const LINE_MAX = 512 * 1024
// A long tool run can push the last words far from the end; stop looking past this.
const TAIL_MAX = 32 * 1024 * 1024
const TEXT_MAX = 600

const digestCache = new Map<string, { size: number; mtimeMs: number; digest: ClaudeDigest }>()

export async function claudeDigests(sessionIds: string[]): Promise<Record<string, ClaudeDigest>> {
  const result: Record<string, ClaudeDigest> = {}
  await Promise.all(
    sessionIds.map(async (id) => {
      const path = await findTranscript(id)
      const st = path && (await stat(path).catch(() => null))
      if (!path || !st) return
      const cached = digestCache.get(path)
      let digest = cached?.digest
      if (!cached || cached.size !== st.size || cached.mtimeMs !== st.mtimeMs) {
        digest = await readDigest(path, st.size).catch(() => ({}))
        digestCache.set(path, { size: st.size, mtimeMs: st.mtimeMs, digest })
      }
      result[id] = { ...digest, updatedAt: st.mtimeMs }
    })
  )
  return result
}

/** Reads the transcript backwards until it has the latest prompt and reply. */
async function readDigest(path: string, size: number): Promise<ClaudeDigest> {
  const digest: ClaudeDigest = {}
  await readBackwards(path, size, (line) => takeLine(digest, line))
  return digest
}

/** Everything Claude wrote in its latest message, as written: an agent's final report. */
export async function claudeLastReply(sessionId: string): Promise<string | null> {
  const path = await findTranscript(sessionId)
  const st = path && (await stat(path).catch(() => null))
  if (!path || !st) return null
  // A message's text and tool blocks are separate lines sharing the message id.
  let message: unknown
  const parts: string[] = []
  await readBackwards(path, st.size, (line) => {
    if (!line.includes('"assistant"') && !line.includes('"user"')) return false
    const o = parse(line)
    if (o?.type !== 'assistant' && o?.type !== 'user') return false
    const id = o.type === 'assistant' ? (o.message?.id ?? line) : undefined
    if (message !== undefined && id !== message) return true
    if (o.type === 'user') return false
    message = id
    const text = Array.isArray(o.message?.content)
      ? o.message.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n\n')
      : ''
    if (text.trim()) parts.unshift(text.trim())
    return false
  }).catch(() => undefined)
  return parts.length ? parts.join('\n\n') : null
}

/** Feeds the file's lines to `take`, last first, until it returns true. */
async function readBackwards(path: string, size: number, take: (line: string) => boolean): Promise<void> {
  const fh = await open(path, 'r')
  try {
    let end = size
    // Tail of a line whose beginning lies in an earlier chunk.
    let carry: Buffer = Buffer.alloc(0)
    // Inside a line too long to care about: drop bytes until its start.
    let skipping = false
    while (end > 0 && size - end < TAIL_MAX) {
      const start = Math.max(0, end - TAIL_CHUNK)
      const chunk = Buffer.alloc(end - start)
      await fh.read(chunk, 0, chunk.length, start)
      end = start
      const buf: Buffer = skipping ? chunk : Buffer.concat([chunk, carry])
      const cut = start > 0 ? buf.indexOf(0x0a) : -1
      if (start > 0 && cut < 0) {
        skipping ||= buf.length > LINE_MAX
        carry = skipping ? Buffer.alloc(0) : buf
        continue
      }
      let lines = buf.subarray(cut + 1).toString('utf8').split('\n')
      // The last piece belongs to the line being skipped.
      if (skipping) lines = lines.slice(0, -1)
      skipping = false
      carry = cut >= 0 ? buf.subarray(0, cut) : Buffer.alloc(0)
      for (let i = lines.length - 1; i >= 0; i--) if (take(lines[i])) return
    }
  } finally {
    await fh.close()
  }
}

const parse = (line: string): Record<string, any> | null => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const clip = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX)

function textBlocks(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join(' ')
}

/** Fills in whatever the line provides; true once prompt and reply are both in. */
function takeLine(d: ClaudeDigest, line: string): boolean {
  if (d.prompt === undefined && line.includes('"last-prompt"')) {
    const o = parse(line)
    if (o?.type === 'last-prompt' && typeof o.lastPrompt === 'string') d.prompt = clip(o.lastPrompt)
  } else if (d.reply === undefined && line.includes('"assistant"')) {
    const o = parse(line)
    const text = o?.type === 'assistant' ? clip(textBlocks(o.message?.content)) : ''
    if (text) d.reply = text
  } else if (d.prompt === undefined && line.includes('"user"')) {
    // Older transcripts have no last-prompt line: take the last thing typed, not tool results or command echoes.
    const o = parse(line)
    const content = o?.type === 'user' && !o.isMeta ? o.message?.content : undefined
    const text = clip(typeof content === 'string' ? content : textBlocks(content))
    if (text && !text.startsWith('<')) d.prompt = text
  }
  return d.prompt !== undefined && d.reply !== undefined
}
