import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const AGENTS_DIR = resolve(__dirname, '..', '..')
export const HARNESS_ROOT = resolve(AGENTS_DIR, '..')
export const HARNESS_CONFIG_DIR = join(AGENTS_DIR, 'config')
export const TRACKED_MODELS_CONFIG_PATH = join(HARNESS_CONFIG_DIR, 'models.json')
export const SKILLS_DIR = join(HARNESS_ROOT, 'skills')
export const SHARED_REFERENCES_DIR = join(AGENTS_DIR, 'references')

export const POTETO_MODE_SKILL_DIR = join(SKILLS_DIR, 'pstack', 'poteto-mode')
export const PLAYBOOKS_DIR = join(POTETO_MODE_SKILL_DIR, 'playbooks')
export const POTETO_MODE_REFERENCES_DIR = join(POTETO_MODE_SKILL_DIR, 'references')

export function getAgentsHome(): string {
  return process.env.AH_HOME ? resolve(process.env.AH_HOME) : join(homedir(), '.agents')
}

export function getConfigDir(): string {
  return join(getAgentsHome(), 'config')
}

export function getModelsConfigPath(): string {
  return TRACKED_MODELS_CONFIG_PATH
}

export function getProvidersLocalConfigPath(): string {
  return join(getConfigDir(), 'providers.local.json')
}

export function getLegacyStateProvidersPath(): string {
  return join(getAgentsHome(), 'state', 'providers.json')
}

export function getSubscriptionsDir(): string {
  return join(getAgentsHome(), 'state', 'subscriptions')
}

export function getPotetoModeHome(): string {
  return process.env.POTETO_MODE_HOME
    ? resolve(process.env.POTETO_MODE_HOME)
    : join(getAgentsHome(), 'poteto-mode')
}

export function getLegacyPotetoModelsConfigPath(): string {
  return join(getPotetoModeHome(), 'config', 'models.json')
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
    getConfigDir(),
    getPotetoModeHome(),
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
