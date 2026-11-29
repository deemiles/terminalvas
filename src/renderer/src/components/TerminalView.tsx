import { memo, useEffect, useRef } from 'react'
import { Terminal, type ITerminalOptions } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import type { PtyAttachOptions, PtyAttachResult, PtyDataEvent, TerminalNode } from '@shared/types'
import { onPtyData, onPtyExit } from '../pty-bus'
import { openFilesOnDoubleClick } from '../file-links'
import { freshNodes, markBell, markInput, markOutput, markTitle, scanForLocalUrl, scanForTests, terminals, useRuntime } from '../runtime'

const OPTIONS: ITerminalOptions = {
  fontFamily: '"JetBrains Mono", "MesloLGS NF", Menlo, Monaco, "Symbols Nerd Font Mono", monospace',
  fontSize: 13,
  lineHeight: 1.12,
  cursorBlink: true,
  scrollback: 10_000,
  macOptionIsMeta: true,
  macOptionClickForcesSelection: true,
  allowProposedApi: true,
  theme: {
    background: '#0f1115',
    foreground: '#d6dae2',
    cursor: '#d6dae2',
    cursorAccent: '#0f1115',
    selectionBackground: '#36415c',
    black: '#1b1e25',
    red: '#ef6b73',
    green: '#8fd18b',
    yellow: '#e8c56d',
    blue: '#6fa6ff',
    magenta: '#c792ea',
    cyan: '#5ccfe6',
    white: '#c9ced8',
    brightBlack: '#5c6370',
    brightRed: '#ff8a91',
    brightGreen: '#a9e5a5',
    brightYellow: '#f5d88a',
    brightBlue: '#94bdff',
    brightMagenta: '#dcb0f5',
    brightCyan: '#8be2f2',
    brightWhite: '#f1f3f7'
  }
}

// iTerm-style "natural text editing" plus Claude Code's newline on Shift+Enter.
const KEY_SEQUENCES: Array<{ match: (e: KeyboardEvent) => boolean; seq: string }> = [
  { match: (e) => e.key === 'Enter' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey, seq: '\x1b\r' },
  { match: (e) => e.key === 'ArrowLeft' && e.metaKey, seq: '\x01' },
  { match: (e) => e.key === 'ArrowRight' && e.metaKey, seq: '\x05' },
  { match: (e) => e.key === 'Backspace' && e.metaKey, seq: '\x15' },
  { match: (e) => e.key === 'ArrowLeft' && e.altKey && !e.metaKey, seq: '\x1bb' },
  { match: (e) => e.key === 'ArrowRight' && e.altKey && !e.metaKey, seq: '\x1bf' }
]

interface Props {
  node: TerminalNode
  active: boolean
  /** Bumped by the frame to request a fresh process after exit. */
  restartToken: number
}

export const TerminalView = memo(function TerminalView({ node, active, restartToken }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const host = hostRef.current!
    const id = node.id
    const term = new Terminal(OPTIONS)
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_e, uri) => window.api.openExternal(uri)))
    term.open(host)
    termRef.current = term
    terminals.set(id, term)

    const refit = (): void => {
      // Hidden workspaces have no size; fitting them would collapse the pty to 1 column.
      if (host.clientWidth < 40 || host.clientHeight < 20) return
      try {
        fit.fit()
      } catch {
        // Renderer not ready yet; the next resize will catch up.
      }
    }
    refit()

    term.attachCustomKeyEventHandler((e) => {
      const hit = KEY_SEQUENCES.find((k) => k.match(e))
      if (!hit) return true
      if (e.type === 'keydown') {
        markInput(id)
        window.api.pty.write(id, hit.seq)
      }
      e.preventDefault()
      return false
    })

    // Live chunks that race the attach reply are queued, then de-duplicated against the replay by offset.
    let replayEnd = -1
    const queued: PtyDataEvent[] = []
    const offData = onPtyData(id, (e) => {
      if (replayEnd < 0) {
        queued.push(e)
        return
      }
      if (e.end <= replayEnd) return
      term.write(e.data)
      markOutput(id)
      scanForLocalUrl(id, e.data)
      scanForTests(id, e.data)
    })
    const offExit = onPtyExit(id, (exitCode) =>
      useRuntime.getState().patch(id, { status: 'exited', exitCode, agent: undefined, claude: false })
    )
    // Bells inside replayed output (or last run's history) already rang once.
    let replaying = true

    const subs = [
      term.onData((d) => {
        markInput(id)
        window.api.pty.write(id, d)
      }),
      term.onResize(({ cols, rows }) => window.api.pty.resize(id, cols, rows)),
      term.onTitleChange((title) => markTitle(id, title)),
      term.onBell(() => !replaying && markBell(id))
    ]

    const offFileLinks = openFilesOnDoubleClick(id, term, host)

    let disposed = false
    const opts: PtyAttachOptions = { id, cols: term.cols, rows: term.rows, cwd: node.cwd }
    if (freshNodes.has(id)) opts.command = freshNodes.get(id)
    const request = restartToken > 0 ? window.api.pty.restart(opts) : window.api.pty.attach(opts)
    void request.then((res: PtyAttachResult) => {
      freshNodes.delete(id)
      if (disposed) return
      term.write(res.replay, () => {
        replaying = false
      })
      replayEnd = res.replayEnd
      for (const e of queued) if (e.end > replayEnd) term.write(e.data)
      queued.length = 0
      useRuntime.getState().patch(
        id,
        res.exitCode === null ? { status: 'idle', exitCode: undefined } : { status: 'exited', exitCode: res.exitCode }
      )
    })

    let frame = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refit)
    })
    ro.observe(host)
    void document.fonts.ready.then(() => !disposed && refit())

    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      ro.disconnect()
      offData()
      offExit()
      offFileLinks()
      subs.forEach((s) => s.dispose())
      if (terminals.get(id) === term) terminals.delete(id)
      termRef.current = null
      term.dispose()
    }
    // The pty session outlives this view; only identity and explicit restarts recreate it.
  }, [node.id, restartToken])

  useEffect(() => {
    if (active) termRef.current?.focus()
    else termRef.current?.blur()
  }, [active])

  return <div className="term-body" ref={hostRef} />
})
