import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { SHARED_REFERENCES_DIR } from './paths.ts'

export const HANDOFF_TEMPLATE_PATH = join(SHARED_REFERENCES_DIR, 'handoff', 'template.md')
const HANDOFF_DIR = join('.agents', 'handoff')

export function timestamp(date: Date): string {
  return [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
  ]
    .map((part) => String(part).padStart(2, '0'))
    .join('')
}

// 並行するセッションが同じファイルを奪い合わないよう、セッションごとにディレクトリを分ける。
export function handoffDirName(date: Date, sessionId: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(sessionId)) {
    throw new Error(`Session id must consist of [A-Za-z0-9._-]: "${sessionId}"`)
  }
  return `${timestamp(date)}-${sessionId}`
}

function git(cwd: string, ...args: string[]): string | undefined {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return undefined
  }
}

// プロジェクトの .gitignore は変えず、.git/info/exclude に handoff のディレクトリを足す。
function ensureIgnored(cwd: string, file: string): void {
  if (git(cwd, 'rev-parse', '--is-inside-work-tree') !== 'true') return
  if (git(cwd, 'check-ignore', '-q', file) !== undefined) return
  const exclude = git(cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude')
  const top = git(cwd, 'rev-parse', '--show-toplevel')
  if (exclude === undefined || top === undefined) return
  mkdirSync(dirname(exclude), { recursive: true })
  appendFileSync(exclude, `\n/${relative(top, join(cwd, HANDOFF_DIR))}/\n`)
}

export function createHandoff(cwd: string, sessionId: string | undefined, now: Date): string {
  const dir = join(cwd, HANDOFF_DIR, handoffDirName(now, sessionId ?? randomUUID()))
  const file = join(dir, 'index.md')
  if (existsSync(file)) return file
  mkdirSync(dir, { recursive: true })
  copyFileSync(HANDOFF_TEMPLATE_PATH, file)
  ensureIgnored(cwd, file)
  return file
}
