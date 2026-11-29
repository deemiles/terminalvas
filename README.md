# Terminalvas

**[Website](https://deemiles.github.io/terminalvas/) · [Download for Mac](https://github.com/deemiles/terminalvas/releases/latest)**

An infinite canvas of real terminals for running coding agents side by side — Claude Code, Codex,
Gemini CLI or a plain shell, each in its own node. A clean-room take on the idea behind
[Symvibe](https://symvibe.com), built from its public feature list.

## Install

```sh
npm install
npm run app        # type-check, build, install /Applications/Terminalvas.app and open it
```

Then launch Terminalvas like any other app (Spotlight, Dock). To update after changing the code, run
`npm run app` again — or pick **Terminalvas → Update from Source…**, which runs it in a terminal on
the board. A running Terminalvas shows **Restart to update** once the new build is in; the board comes
back after the restart.

### For someone else's Mac

Download the latest notarized disk image from [Releases](https://github.com/deemiles/terminalvas/releases/latest),
or build one:

```sh
npm run share      # dist/Terminalvas-<version>-<arch>.dmg, signed with Developer ID and notarized by Apple
```

Notarization needs a `notarytool` keychain profile named `terminalvas` (`xcrun notarytool store-credentials terminalvas
--apple-id <id> --team-id 7UXYZ6MY8P`); `npm run share -- --no-notarize` skips it. The app runs the code in its
bundle; to update it, install a newer image. It's built for the Mac's own architecture (Apple Silicon here).

### Releasing

Bump `version` in `package.json`, run `npm run share`, tag `vX.Y.Z`, and attach the image to a GitHub release both
as `Terminalvas-X.Y.Z-arm64.dmg` and as `Terminalvas-arm64.dmg` (the landing page links to
`releases/latest/download/Terminalvas-arm64.dmg`). The landing page lives in `docs/` and is served by GitHub Pages.

## Develop

```sh
npm run dev        # Electron + Vite with HMR, on its own board (userData "Terminalvas Dev")
npm run e2e        # build, then drive the app with Playwright (E2E_APP=/Applications/Terminalvas.app for the installed one;
                   # E2E_FRESH=1 with it runs the bundle's own code, as on a Mac it was just copied to)
npm run typecheck
```

Requires macOS (Linux should work for development; packaging is macOS only) and Xcode Command Line
Tools if `node-pty` has no prebuild for your platform.

## Using the board

| Action | How |
| --- | --- |
| New terminal | Double-click empty canvas, `⌘T`, or **+ New** |
| New Claude Code / Codex / Gemini | `⌘⇧C` / `⌘⇧X` / `⌘⇧G` |
| New note | `⌘⇧N` |
| Pan | Two-finger scroll, drag empty canvas, or middle-drag anywhere |
| Zoom | Pinch or `⌘`+scroll; `⌘=` `⌘-` `⌘0` (100%) `⌘1` (fit all) |
| Move / resize node | Drag the header / the right or bottom edge |
| Zoom to a node | Double-click its header |
| Cycle nodes | `⌘]` / `⌘[` |
| Close node | `⌘W` (asks if a process is still running) |
| Group | `⇧`-drag empty canvas around nodes, `⌘G` (wraps the focused node), or **+ New → Group** |
| Join / leave a group | Drop a node so its center lands inside / outside the frame |
| Move / zoom to a group | Drag its label / double-click it; `+` on the label adds a terminal to it |
| Rename a group | Double-click its name |
| Group folder | Folder button on the label: new terminals in the group open there (click the folder chip to change it, `×` to clear) |
| Workspaces | Tabs in the title bar; double-click to rename, `⌘⇧T` for a new one |
| Quick actions | Right-click the board (new node or group right there), a group (add to it, rename, folder, color, ungroup) or a node (copy/paste, a terminal in the same folder, group / move to a group, close) |
| Notch island | A black island hanging from the camera notch, over every app: who works / needs you / has news; it pops open when Claude finishes or needs you, and on hover lists every Claude terminal, freshest first (click one to jump there). **View → Notch Island** turns it off |
| Answer from the notch | On a permission request: **Allow** (Enter on the dialog's default, Yes) or **Deny** (Esc); on a finished turn: **Reply…** types your next prompt into that terminal. Offered only while Claude runs there |
| Tasks | **+ New → Task…**, `⌘⇧A` or right-click: write what needs doing; Claude (Sonnet, read-only) looks at the folder and decides which agents it needs, often just one, with model, access and first message for each. Look the plan over (leave agents out if you like) and start: they go on the board as a group, left to right in the order they run. An agent that waits for others starts by itself once they report done, with their reports in its first message. The group counts agents done; right-click an agent to start it early or mark it done |
| Open a file | Double-click a file's path in a terminal's output: it opens in its default app (relative paths from the terminal's folder; a path Claude broke onto the next line works too). Apps and installers are only shown in Finder |
| Drop files | Drag files from Finder onto a terminal: their paths are typed in, escaped, as Terminal.app does, the terminal gets the focus |
| Local preview | When a terminal prints a dev server address (`http://localhost:5173`…), its header offers **▶ Preview :5173**: the live site in a node next to it, with reload and open-in-browser |
| Keep the Mac awake | The coffee cup in the top bar runs `caffeinate -d` while it is on (it stops with the app, too) |
| Limits | Top bar: how much of the Claude 5-hour window and the weekly limit is used; click for when each resets |
| What a terminal is doing | Hover a Claude terminal's header: your last prompt and Claude's latest words |
| Mascot | Shows each Claude: working, needs you, new result, free, asleep after 3 quiet minutes, not running; cheers after a long turn; wears its group's color; click it to hear from it, or drag and throw it: it lands on a window, grumbles and goes home |
| Tests | A finished test run (vitest, jest, mocha, pytest, cargo, go) cheers the mascot with confetti when green and makes it sad when red; in a plain shell the window itself flashes green or shakes red |
| Voice | Speech button in the island: Milena says aloud when Claude finishes or needs you in a terminal you are not looking at (with the chime); turning it on says "Голос включён" |
| Dock icon | Shows the whole board's mood: Claude working, waiting for you (!), done (✓) or asleep |
| Unseen results | A terminal where Claude finished while you looked elsewhere glows green with *New result* (also counted on its workspace tab and the island) until you click it, go to it, or type the next prompt; kept across relaunches |
| Git | A group with a folder shows its repository on the header: branch, changed files, ↑ahead ↓behind. Click it for the changed files, **Commit** (stages everything), **Push** (publishes a new branch to origin) and **Pull** (fast-forward only) |
| Updates | An app installed from a release checks GitHub every few hours (and on **Terminalvas → Check for Updates…**), downloads the new notarized image, checks it is signed with our Developer ID and offers **Restart to update** |
| Claude Code integration | Asked on first launch; **Terminalvas → Claude Code Integration** adds or removes the hooks, **Welcome…** shows the first-run screen again |
| All terminals | Button at the top right: every terminal on every workspace with its status, groups fold like an accordion; click a terminal (or a group's target) to fly to it |

Scrolling over the focused terminal scrolls its history; over anything else it pans the board.
Inside terminals: `⇧↩` sends a newline to Claude Code, `⌘←/→` and `⌥←/→` jump like in iTerm.

## Architecture

```
src/main/       Electron main process
  boot.ts         entry of the installed app: picks which installed build to run
  builds.ts       notices newer builds, swaps in a repackaged bundle on quit
  pty.ts          PtyManager: node-pty sessions that outlive their views, with a replay buffer kept across runs
  claude-hooks.ts Claude Code hooks: added to ~/.claude/settings.json, posting to a local server per run
  claude-logs.ts  reads Claude transcripts: what a session is about
  claude-limits.ts subscription limits from the status line, kept across runs
  board-store.ts  board.json in userData (versioned), cwd of each shell captured on save/quit
  menu.ts         app menu = global shortcuts (they work while a terminal has focus)
  notch.ts        the notch island's window: transparent, above the menu bar, never focused
src/preload/    contextBridge → window.api
src/shared/     types and agent presets shared by both sides
src/renderer/   React UI
  store.ts        zustand board state (workspaces → nodes, viewport per workspace)
  runtime.ts      per-terminal live status (busy / idle / attention / exited), title, cwd, agent state
  agents.ts       hook events → agent state, notifications with sound, the Dock badge
  notch-feed.ts   what the notch island shows, published from the board
  mascot-motion.ts  a mascot thrown off its window: flight, landing, the hop home (transforms, not React)
  dock-icon.ts    draws the Dock icon's frames for the board's mood
  notch/          the notch island's own page (renderer/notch.html)
  zoom-mouse-fix.ts  remaps mouse coords so xterm selection works under the canvas' CSS scale
  components/     Canvas (pan/zoom), NodeFrame (drag/resize/header), GroupFrame, TerminalView (xterm.js),
                  ClaudeMascot (pixel Claude on a node's top edge: working / asleep / needs you / not running)
```

- **Sessions vs views.** A PTY lives in the main process keyed by node id. A view attaches, gets the
  output so far, then live chunks tagged with stream offsets, so remounts never duplicate or drop
  output. Closing a node is the only thing that kills its process.
- **Restore.** On relaunch shells reopen in their last folder. A terminal that had Claude running when
  the app quit runs `claude --resume <its session>` straight away (each board save records which
  terminals run Claude). Other agent nodes come back as a shell with a *Resume* button that runs the
  CLI's own resume (`claude --resume <id>` when the session is known, `codex resume --last`).
- **Agent status from hooks.** Once the user agrees on the welcome screen, Terminalvas adds `SessionStart`, `UserPromptSubmit`, `PostToolUse`,
  `Notification`, `Stop` and `SessionEnd` hooks to Claude Code's user settings (a backup of the file is
  kept next to it as `settings.json.terminalvas-backup`). Each hook posts to a local server through
  `$TERMINALVAS_HOOK_URL`, which only Terminalvas terminals have, so outside them it does nothing. Without
  hooks (Claude sessions started before the hooks were added) the status falls back to watching output.
- **Notifications.** When Claude needs you, or finishes a turn of 15 s or more, in a terminal you are not
  looking at: a chime (off from the island's speaker button), the notch island popping open (or a macOS
  notification while the notch island is off), either of which flies to the terminal on a click, and a
  count on the Dock icon.
- **Quitting.** Board, cwds, history and running Claude sessions are saved first; then every shell is
  stopped and waited for (up to 1.5 s) before the app exits, since a shell exit reaching node-pty
  during teardown aborts the process.
- **Notch island.** A `panel` window 560×460 at the top center of the built-in display, at status-window
  level on every Space. It ignores the mouse (forwarding moves to the page) except while the pointer is
  over the black shape, so clicks elsewhere reach the menu bar and apps underneath.
- **History.** On quit each terminal's last 512 KB of output is saved to `history/` in userData and shown,
  under a dim "restored" line, above the new shell next time.
- **Limits.** Claude Code hands subscription limits (`rate_limits.five_hour`, `.seven_day`) only to the
  status line, so Terminalvas routes the user's own status line command through
  `~/.claude/terminalvas-statusline.sh`, which prints exactly what it printed before and, inside
  Terminalvas terminals, also posts the input to the app. With no status line configured there is
  nothing to wrap and no limits are shown.
- **Terminal names.** A node keeps the last title its program set (Claude Code's session topic, minus
  the spinner) in `board.json`, so its header still says what it was for after the agent exits — Claude
  clears the title then — or the app relaunches.
- **Clean environment.** Variables identifying whatever launched the app (`CLAUDE_CODE_*`, `CMUX_*`,
  `ITERM_*`…) are not passed to shells; dotfiles still apply since shells start as login shells.
- **Groups.** A frame on the board plus a `groupId` on each member. Membership is decided where a node is
  dropped or created, not by geometry at every move, so dragging a group over other nodes never sweeps them
  in. The frame grows to fit its members and can't be resized smaller than them.
- **Updates.** `Terminalvas.app` is a shell (Electron + `boot.ts`) that `npm run app` repackages only
  when Electron, the icon or the boot code change. Each run otherwise installs just the app's code, as
  `~/Library/Application Support/Terminalvas/builds/<id>`, and points `current` at it; the bundle stays
  byte-identical, so macOS keeps the folder access you granted it (it is signed ad hoc, and a new
  signature would make macOS ask again). A build that crashes before the board loads is skipped on the
  next launch in favour of the last good one.
- **Status.** Output after a quiet period = busy; quiet for 1.5 s = idle; terminal bell in an
  unfocused node = needs attention (badge on its workspace tab).

## Roadmap (Symvibe feature parity)

- [x] Agent status from CLI hooks (Claude Code `Notification`/`Stop` hooks) instead of output heuristics
- [x] Mission map: sidebar listing every console with working / resting / needs-you
- [ ] Composer: launch N agents in a repo at once, laid out as a team with roles
- [x] Web tile: live localhost preview node
- [ ] Kanban, checklist and text nodes; images with ink markup
- [x] Git card on group headers (branch, changes, commit, push, pull)
- [ ] Loops: re-prompt a console on a schedule, on idle, or on matching output, until a goal is met
- [ ] Handoffs: summarize a session and brief a new agent
- [x] Subscription limits (5-hour window, week) in the top bar
- [ ] Multiple account profiles per CLI
- [ ] Voice planner (on-device dictation → board commands)
- [ ] Multi-select, snapping guides, undo
- [ ] Groups as teams: launch a group's agents together, broadcast a prompt to every member
- [x] Installable app that updates itself from the source checkout (`npm run app`)
- [x] Developer ID signing and notarization, to install on other machines
- [x] Updates from GitHub releases for installs from a disk image
