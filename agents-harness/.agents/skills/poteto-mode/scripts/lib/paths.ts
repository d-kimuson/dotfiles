import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const SKILL_ROOT = resolve(__dirname, '..', '..')
export const PLAYBOOKS_DIR = join(SKILL_ROOT, 'playbooks')
export const REFERENCES_DIR = join(SKILL_ROOT, 'references')
export const INTERNAL_SKILLS_DIR = join(SKILL_ROOT, 'internal-skills')

export function getPotetoModeHome(): string {
  return process.env.POTETO_MODE_HOME
    ? resolve(process.env.POTETO_MODE_HOME)
    : join(homedir(), '.agents', 'poteto-mode')
}

export function getConfigDir(): string {
  return join(getPotetoModeHome(), 'config')
}

export function getModelsConfigPath(): string {
  return join(getConfigDir(), 'models.json')
}

export function getDbPath(): string {
  return join(getPotetoModeHome(), 'board.sqlite')
}

export function getSessionsDir(): string {
  return join(getPotetoModeHome(), 'sessions')
}

export function getArchivedSessionsDir(): string {
  return join(getPotetoModeHome(), 'archived', 'sessions')
}

export function ensureRuntimeDirs(): void {
  for (const dir of [
    getPotetoModeHome(),
    getConfigDir(),
    getSessionsDir(),
    getArchivedSessionsDir(),
  ]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
  }
}

export function detectRepoRoot(cwd: string = process.cwd()): string {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (out) return out
  } catch {
    // fallback to cwd outside git repositories
  }
  return resolve(cwd)
}
