import { watch, type FSWatcher } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, isAbsolute, relative } from 'node:path'
import type { ChatItem, ChatTool } from '@shared/remote'
import { findTranscript } from './claude-logs'

// A Claude Code session as a phone shows it: what was asked, what Claude said, and each tool it used as one
// line, read from the session's transcript and followed as Claude Code appends to it.

// Where to start reading an old transcript: its last few megabytes are plenty for a phone.
const TAIL_BYTES = 3 * 1024 * 1024
const MAX_ITEMS = 300
const OUTPUT_MAX = 4000
const DETAIL_MAX = 6000
const TEXT_MAX = 20_000

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n…` : s)

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** A path the way the phone shows it: relative to the session's folder when inside it. */
function shortPath(p: string, cwd?: string): string {
  if (!p) return ''
  if (cwd && isAbsolute(p)) {
    const rel = relative(cwd, p)
    if (!rel.startsWith('..')) return rel || basename(p)
  }
  return p.replace(/^\/Users\/[^/]+/, '~')
}

/** "- old / + new" lines for an edit, enough to see what changed. */
function miniDiff(oldText: string, newText: string): string {
  const minus = oldText ? oldText.split('\n').map((l) => `- ${l}`) : []
  const plus = newText ? newText.split('\n').map((l) => `+ ${l}`) : []
  return clip([...minus, ...plus].join('\n'), DETAIL_MAX)
}

/** One line for a tool call, and what to show when it is opened. */
export function describeTool(name: string, input: Record<string, unknown>, cwd?: string): Pick<ChatTool, 'name' | 'title' | 'detail' | 'icon'> {
  const path = shortPath(str(input.file_path) || str(input.path) || str(input.notebook_path), cwd)
  switch (name) {
    case 'Read':
      return { name, icon: 'doc', title: `Read ${path}` }
    case 'Write':
      return { name, icon: 'pencil', title: `Wrote ${path}`, detail: clip(str(input.content), DETAIL_MAX) }
    case 'Edit':
      return { name, icon: 'pencil', title: `Edited ${path}`, detail: miniDiff(str(input.old_string), str(input.new_string)) }
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? (input.edits as Array<Record<string, unknown>>) : []
      return { name, icon: 'pencil', title: `Edited ${path} (${edits.length})`, detail: clip(edits.map((e) => miniDiff(str(e.old_string), str(e.new_string))).join('\n\n'), DETAIL_MAX) }
    }
    case 'NotebookEdit':
      return { name, icon: 'pencil', title: `Edited ${path}` }
    case 'Bash':
      return { name, icon: 'terminal', title: str(input.description) || str(input.command).split('\n')[0], detail: `$ ${str(input.command)}` }
    case 'Grep':
      return { name, icon: 'search', title: `Searched “${str(input.pattern)}”${path ? ` in ${path}` : ''}` }
    case 'Glob':
      return { name, icon: 'search', title: `Found files ${str(input.pattern)}` }
    case 'WebFetch':
      return { name, icon: 'globe', title: `Read ${str(input.url).replace(/^https?:\/\//, '')}` }
    case 'WebSearch':
      return { name, icon: 'globe', title: `Searched the web for “${str(input.query)}”` }
    case 'Task':
    case 'Agent':
      return { name, icon: 'agent', title: str(input.description) || 'Ran an agent', detail: clip(str(input.prompt), DETAIL_MAX) }
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? (input.todos as Array<Record<string, unknown>>) : []
      const mark = (s: unknown): string => (s === 'completed' ? '✓' : s === 'in_progress' ? '→' : '·')
      return { name, icon: 'list', title: 'Updated the plan', detail: todos.map((t) => `${mark(t.status)} ${str(t.content)}`).join('\n') }
    }
    default: {
      const json = JSON.stringify(input, null, 1)
      return { name, icon: 'tool', title: name.replace(/^mcp__/, '').replace(/__/g, ' · '), detail: clip(json, DETAIL_MAX) }
    }
  }
}

/** What a tool result says, as text. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((b) => (b?.type === 'text' ? str(b.text) : b?.type === 'image' ? '[image]' : '')).join('\n')
  return ''
}

/** Turns transcript lines into chat items; keeps the items so later lines (tool results) can update them. */
export class ChatParser {
  private items = new Map<string, ChatItem>()
  private order: string[] = []

  /** Items changed by this line, in order. */
  take(line: string): ChatItem[] {
    if (!line.includes('"user"') && !line.includes('"assistant"')) return []
    let o: Record<string, any>
    try {
      o = JSON.parse(line)
    } catch {
      return []
    }
    if (o.isSidechain || (o.type !== 'user' && o.type !== 'assistant')) return []
    const at = Date.parse(o.timestamp) || undefined
    const cwd = str(o.cwd) || undefined
    const content = o.message?.content
    const changed: ChatItem[] = []

    if (o.type === 'user') {
      if (o.isMeta) return []
      if (typeof content === 'string') {
        const item = this.userText(o.uuid, content, at)
        if (item) changed.push(item)
        return changed
      }
      if (!Array.isArray(content)) return []
      for (const b of content) {
        if (b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          const tool = this.items.get(b.tool_use_id)
          if (!tool?.tool) continue
          tool.tool = { ...tool.tool, status: b.is_error ? 'error' : 'ok', output: clip(resultText(b.content), OUTPUT_MAX) }
          changed.push(tool)
        }
      }
      const typed = content.filter((b: any) => b?.type === 'text').map((b: any) => str(b.text)).join('\n')
      const item = typed ? this.userText(o.uuid, typed, at) : null
      if (item) changed.push(item)
      return changed
    }

    if (!Array.isArray(content)) return []
    content.forEach((b: any, i: number) => {
      if (b?.type === 'text' && str(b.text).trim()) {
        changed.push(this.put({ id: `${o.uuid}:${i}`, kind: 'assistant', text: clip(b.text.trim(), TEXT_MAX), at }))
      } else if (b?.type === 'tool_use' && typeof b.id === 'string') {
        const described = describeTool(str(b.name), (b.input ?? {}) as Record<string, unknown>, cwd)
        changed.push(this.put({ id: b.id, kind: 'tool', tool: { ...described, status: 'running' }, at }))
      }
    })
    return changed
  }

  private userText(uuid: string, raw: string, at?: number): ChatItem | null {
    const text = raw.trim()
    if (!text) return null
    // Slash commands and their output come back as tagged text; interruptions as a bracketed note.
    if (text.startsWith('[Request interrupted')) return this.put({ id: uuid, kind: 'note', text: 'Interrupted', at })
    if (text.startsWith('<')) {
      const command = text.match(/<command-name>([^<]+)<\/command-name>/)?.[1]
      return command ? this.put({ id: uuid, kind: 'note', text: command, at }) : null
    }
    return this.put({ id: uuid, kind: 'user', text: clip(text, TEXT_MAX), at })
  }

  private put(item: ChatItem): ChatItem {
    if (!this.items.has(item.id)) {
      this.order.push(item.id)
      if (this.order.length > MAX_ITEMS * 2) {
        for (const id of this.order.splice(0, this.order.length - MAX_ITEMS)) this.items.delete(id)
      }
    }
    this.items.set(item.id, item)
    return item
  }

  all(): ChatItem[] {
    return this.order.slice(-MAX_ITEMS).map((id) => this.items.get(id)!).filter(Boolean)
  }
}

/** Follows one session's transcript; `changed` gets items as they appear or update. */
export class ChatFollower {
  private parser = new ChatParser()
  private offset = 0
  /** Bytes of a line not finished yet; kept as bytes, since a chunk can end inside a character. */
  private carry: Buffer = Buffer.alloc(0)
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | undefined
  private reading = false
  private again = false
  private stopped = false

  private constructor(
    private path: string,
    private changed: (items: ChatItem[]) => void
  ) {}

  /** The session's chat so far, and a follower for what comes next; null when there is no transcript. */
  static async open(sessionId: string, changed: (items: ChatItem[]) => void): Promise<{ items: ChatItem[]; follower: ChatFollower } | null> {
    const path = await findTranscript(sessionId)
    if (!path) return null
    const f = new ChatFollower(path, changed)
    const size = (await stat(path)).size
    f.offset = Math.max(0, size - TAIL_BYTES)
    // Starting mid-file: the first line is partial.
    await f.read(f.offset > 0)
    f.watcher = watch(path, () => f.schedule())
    return { items: f.parser.all(), follower: f }
  }

  private schedule(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.pull(), 80)
  }

  private async pull(): Promise<void> {
    if (this.reading) {
      this.again = true
      return
    }
    this.reading = true
    try {
      const items = await this.read(false)
      if (items.length && !this.stopped) this.changed(dedupe(items))
    } catch {
      // The file may be rotating; the next change tries again.
    } finally {
      this.reading = false
      if (this.again) {
        this.again = false
        void this.pull()
      }
    }
  }

  private async read(skipFirst: boolean): Promise<ChatItem[]> {
    const size = (await stat(this.path)).size
    if (size < this.offset) {
      // Rewritten from scratch: start over.
      this.offset = 0
      this.carry = Buffer.alloc(0)
    }
    if (size === this.offset) return []
    const fh = await open(this.path, 'r')
    try {
      const buf = Buffer.alloc(size - this.offset)
      await fh.read(buf, 0, buf.length, this.offset)
      this.offset = size
      const all = Buffer.concat([this.carry, buf])
      const end = all.lastIndexOf(0x0a)
      this.carry = Buffer.from(all.subarray(end + 1))
      const lines = end < 0 ? [] : all.subarray(0, end).toString('utf8').split('\n')
      if (skipFirst) lines.shift()
      return lines.flatMap((l) => this.parser.take(l))
    } finally {
      await fh.close()
    }
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.timer)
    this.watcher?.close()
  }
}

/** The latest version of each item, in first-seen order. */
function dedupe(items: ChatItem[]): ChatItem[] {
  const last = new Map<string, ChatItem>()
  for (const i of items) last.set(i.id, i)
  return [...last.values()]
}
