import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))

export const AGENTS_DIR = resolve(__dirname, '..', '..')
export const HARNESS_ROOT = resolve(AGENTS_DIR, '..')
export const HARNESS_CONFIG_DIR = join(AGENTS_DIR, 'config')
export const TRACKED_MODELS_CONFIG_PATH = join(HARNESS_CONFIG_DIR, 'models.json')
export const SKILL_OVERRIDES_PATH = join(HARNESS_CONFIG_DIR, 'skill-overrides.json')
export const SKILLS_DIR = join(HARNESS_ROOT, 'skills')
export const SHARED_REFERENCES_DIR = join(AGENTS_DIR, 'references')

export const PLAYBOOKS_DIR = join(AGENTS_DIR, 'playbooks')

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

export function getPlaybooksHome(): string {
  return join(getAgentsHome(), 'state', 'playbooks')
}

export function getDbPath(): string {
  return join(getPlaybooksHome(), 'session-refs.sqlite')
}

export function ensureRuntimeDirs(): void {
  for (const dir of [
    getConfigDir(),
    getPlaybooksHome(),
  ]) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
  }
}
