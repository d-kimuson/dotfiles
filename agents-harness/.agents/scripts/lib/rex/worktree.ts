import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve as resolvePath } from 'node:path'

export interface CommandResult {
  status: number
  stdout: string
  stderr: string
}

export type CommandRunner = (cwd: string, command: string, args: string[]) => CommandResult

export interface WorktreeRecord {
  repoRoot: string
  path: string
  branch: string
  base: string
}

export interface PrepareWorktreeOptions {
  repoRoot: string
  name: string
  worktree?: string
  branch?: string
  base?: string
  runner?: CommandRunner
}

const WORKTREE_NAME_RE = /^[A-Za-z0-9._-]+$/
const IGNORE_LINE = '/.worktrees/'
const DEFAULT_WORKTREES_DIR = '.worktrees'

export function defaultCommandRunner(): CommandRunner {
  return (cwd, command, args) => {
    const res = spawnSync(command, args, { cwd, encoding: 'utf8' })
    if (res.error) throw res.error
    return {
      status: res.status ?? 1,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
    }
  }
}

function git(repoRoot: string, args: string[], runner: CommandRunner): CommandResult {
  return runner(repoRoot, 'git', ['-C', repoRoot, ...args])
}

function failureMessage(prefix: string, result: CommandResult): string {
  const detail = (result.stderr || result.stdout).trim()
  return detail ? `${prefix}: ${detail}` : prefix
}

export function validateWorktreeName(name: string): void {
  if (!WORKTREE_NAME_RE.test(name)) {
    throw new Error(`Task name must consist of [A-Za-z0-9._-]: "${name}"`)
  }
}

export function resolveRepoRoot(cwd: string, runner: CommandRunner = defaultCommandRunner()): string | null {
  const res = runner(cwd, 'git', ['rev-parse', '--show-toplevel'])
  if (res.status !== 0) return null
  const top = res.stdout.trim()
  if (!top) return null
  const common = runner(cwd, 'git', ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (common.status === 0) {
    const commonDir = common.stdout.trim()
    if (commonDir) {
      const resolvedCommon = resolvePath(commonDir)
      if (basename(resolvedCommon) === '.git') return dirname(resolvedCommon)
    }
  }
  return resolvePath(top)
}

export function ensureWorktreesIgnored(repoRoot: string, runner: CommandRunner = defaultCommandRunner()): void {
  const check = git(repoRoot, ['check-ignore', '-q', `${DEFAULT_WORKTREES_DIR}/`], runner)
  if (check.status === 0) return
  const exclude = git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'], runner)
  if (exclude.status !== 0) throw new Error(failureMessage('git rev-parse --git-path info/exclude failed', exclude))
  const excludePath = exclude.stdout.trim()
  if (!excludePath) throw new Error('git rev-parse --git-path info/exclude returned an empty path')
  const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : ''
  const lines = current.split(/\r?\n/).map((line) => line.trim())
  if (lines.includes(IGNORE_LINE) || lines.includes(DEFAULT_WORKTREES_DIR)) return
  mkdirSync(dirname(excludePath), { recursive: true })
  const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : ''
  appendFileSync(excludePath, `${prefix}${IGNORE_LINE}\n`)
}

function resolveBase(repoRoot: string, runner: CommandRunner): string {
  const remotesResult = git(repoRoot, ['remote'], runner)
  if (remotesResult.status !== 0) throw new Error(failureMessage('git remote failed', remotesResult))
  const remotes = remotesResult.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const remote = remotes.includes('origin') ? 'origin' : remotes[0]
  if (!remote) {
    const head = git(repoRoot, ['rev-parse', '--verify', 'HEAD^{commit}'], runner)
    if (head.status !== 0) throw new Error(failureMessage('Cannot resolve HEAD for worktree base', head))
    return 'HEAD'
  }
  const fetch = git(repoRoot, ['fetch', remote], runner)
  if (fetch.status !== 0) throw new Error(failureMessage(`git fetch ${remote} failed`, fetch))
  const base = `${remote}/main`
  const verify = git(repoRoot, ['rev-parse', '--verify', `${base}^{commit}`], runner)
  if (verify.status !== 0) throw new Error(failureMessage(`Cannot resolve worktree base ${base}`, verify))
  return base
}

export function prepareWorktree(opts: PrepareWorktreeOptions): WorktreeRecord {
  validateWorktreeName(opts.name)
  const runner = opts.runner ?? defaultCommandRunner()
  const repoRoot = resolvePath(opts.repoRoot)
  const path = opts.worktree
    ? isAbsolute(opts.worktree)
      ? resolvePath(opts.worktree)
      : resolvePath(repoRoot, opts.worktree)
    : join(repoRoot, DEFAULT_WORKTREES_DIR, opts.name)
  const branch = opts.branch ?? `ah/${opts.name}`
  mkdirSync(dirname(path), { recursive: true })
  ensureWorktreesIgnored(repoRoot, runner)
  const base = opts.base ?? resolveBase(repoRoot, runner)
  const add = git(repoRoot, ['worktree', 'add', '-b', branch, path, base], runner)
  if (add.status !== 0) throw new Error(failureMessage(`git worktree add failed for ${path}`, add))
  return { repoRoot, path, branch, base }
}

export function removeWorktree(worktree: Pick<WorktreeRecord, 'repoRoot' | 'path'>, runner: CommandRunner = defaultCommandRunner()): void {
  const res = git(worktree.repoRoot, ['worktree', 'remove', worktree.path], runner)
  if (res.status !== 0) throw new Error(failureMessage(`git worktree remove failed for ${worktree.path}`, res))
}

export function rollbackWorktree(worktree: WorktreeRecord, runner: CommandRunner = defaultCommandRunner()): void {
  const remove = git(worktree.repoRoot, ['worktree', 'remove', '--force', worktree.path], runner)
  if (remove.status !== 0) {
    rmSync(worktree.path, { recursive: true, force: true })
    git(worktree.repoRoot, ['worktree', 'prune'], runner)
  }
  git(worktree.repoRoot, ['branch', '-D', worktree.branch], runner)
}
