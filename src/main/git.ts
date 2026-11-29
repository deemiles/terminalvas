import { execFile } from 'node:child_process'
import type { GitAction, GitActionResult, GitFile, GitStatus } from '@shared/types'
import { childEnv } from './pty'

const MAX_FILES = 200

function git(dir: string, args: string[], timeout = 15_000): Promise<{ ok: boolean; out: string }> {
  // Never wait for a password prompt nobody can see: a push that needs one fails with git's message instead.
  const env = { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  return new Promise((resolve) => {
    execFile('git', ['-C', dir, ...args], { env, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: err ? (stderr || stdout || err.message).trim() : stdout })
    })
  })
}

/** Branch, upstream and changed files of the repository the folder is in; null when it isn't in one. */
export async function gitStatus(dir: string): Promise<GitStatus | null> {
  const r = await git(dir, ['status', '--porcelain=v2', '--branch', '--untracked-files=normal'])
  if (!r.ok) return null
  const status: GitStatus = { branch: null, upstream: null, ahead: 0, behind: 0, files: [], truncated: false }
  for (const line of r.out.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      const head = line.slice(14)
      status.branch = head === '(detached)' ? null : head
    } else if (line.startsWith('# branch.upstream ')) status.upstream = line.slice(18)
    else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/)
      if (m) [status.ahead, status.behind] = [Number(m[1]), Number(m[2])]
    } else if (line && !line.startsWith('#')) {
      const file = parseEntry(line)
      if (!file) continue
      if (status.files.length < MAX_FILES) status.files.push(file)
      else status.truncated = true
    }
  }
  return status
}

function parseEntry(line: string): GitFile | null {
  const parts = line.split(' ')
  switch (parts[0]) {
    case '1':
      return { path: parts.slice(8).join(' '), code: codeOf(parts[1]) }
    case '2':
      return { path: parts.slice(9).join(' ').split('\t')[0], code: 'R' }
    case 'u':
      return { path: parts.slice(10).join(' '), code: 'U' }
    case '?':
      return { path: line.slice(2), code: '?' }
    default:
      return null
  }
}

/** One letter for the file, from git's index and worktree columns: A, M, D, R, U or ? (new). */
function codeOf(xy: string): GitFile['code'] {
  if (xy.includes('D')) return 'D'
  if (xy[0] === 'A') return 'A'
  if (xy.includes('R')) return 'R'
  return 'M'
}

export async function gitAction(dir: string, action: GitAction): Promise<GitActionResult> {
  switch (action.kind) {
    case 'commit': {
      const message = action.message.trim()
      if (!message) return { ok: false, output: 'Write a commit message first.' }
      const add = await git(dir, ['add', '-A'])
      if (!add.ok) return { ok: false, output: add.out }
      const r = await git(dir, ['commit', '-m', message])
      return { ok: r.ok, output: r.out.trim() }
    }
    case 'push': {
      const status = await gitStatus(dir)
      // A branch with no upstream yet goes to origin under its own name.
      const args = status?.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD']
      const r = await git(dir, args, 120_000)
      return { ok: r.ok, output: r.ok ? 'Pushed.' : r.out }
    }
    case 'pull': {
      const r = await git(dir, ['pull', '--ff-only'], 120_000)
      return { ok: r.ok, output: r.out.trim() }
    }
  }
}
