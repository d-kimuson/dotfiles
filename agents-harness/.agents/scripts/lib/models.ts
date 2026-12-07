import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  getLegacyPotetoModelsConfigPath,
  getLegacyStateProvidersPath,
  getModelsConfigPath,
  getProvidersLocalConfigPath,
  SHARED_REFERENCES_DIR,
} from './paths.ts'

export type RawModelEntry = string[] | { description?: string; candidates: string[] }

export interface RawModelsConfig {
  roles: {
    core: Record<string, RawModelEntry>
    featured?: Record<string, RawModelEntry>
  }
  panels?: Record<string, RawModelEntry>
  transport?: string
  clis?: string[]
}

export interface ProvidersLocalConfig {
  transport?: string
  providers?: string[]
}

export interface ResolvedModelEntry {
  description: string
  candidates: string[]
}

export interface ResolvedModelsConfig {
  transport: string
  providers: string[] | null
  roles: {
    core: Record<string, ResolvedModelEntry>
    featured: Record<string, ResolvedModelEntry>
  }
  panels: Record<string, ResolvedModelEntry>
  sources: {
    modelsPath: string
    providersPath: string | null
    transportSource: 'env' | 'local-config' | 'auto'
    providersSource: 'env' | 'local-config' | 'transport-default' | 'unrestricted'
  }
}

export const KNOWN_CLIS: Record<string, string> = {
  'claude-code': 'claude',
  codex: 'codex',
  antigravity: 'agy',
  pi: 'pi',
  'command-code': 'command-code',
  orca: 'orca',
}

export function isCommandAvailable(bin: string): boolean {
  try {
    execFileSync('which', [bin], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export function detectAvailableClis(): { name: string; bin: string; available: boolean }[] {
  return Object.entries(KNOWN_CLIS).map(([name, bin]) => ({
    name,
    bin,
    available: isCommandAvailable(bin),
  }))
}

export function providerOfCandidate(spec: string): string | null {
  const firstColon = spec.indexOf(':')
  if (firstColon === -1) return null
  const runtime = spec.slice(0, firstColon).trim()
  const rest = spec.slice(firstColon + 1)
  const secondColon = rest.indexOf(':')
  const model = (secondColon === -1 ? rest : rest.slice(0, secondColon)).trim()

  if (runtime === 'claude-code' || runtime === 'command-code' || runtime === 'antigravity') {
    return runtime
  }
  if (runtime === 'codex') {
    return 'openai-codex'
  }
  if (runtime === 'pi') {
    const slash = model.indexOf('/')
    if (slash <= 0) return null
    return model.slice(0, slash)
  }
  return null
}

function normalizeEntry(raw: RawModelEntry): ResolvedModelEntry {
  if (Array.isArray(raw)) {
    return { description: '', candidates: [...raw] }
  }
  return {
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    candidates: Array.isArray(raw.candidates) ? [...raw.candidates] : [],
  }
}

function filterCandidates(candidates: string[], allowedProviders: readonly string[] | null): string[] {
  if (allowedProviders === null) return [...candidates]
  return candidates.filter((spec) => {
    const provider = providerOfCandidate(spec)
    return provider !== null && allowedProviders.includes(provider)
  })
}

function resolveEntryMap(
  rawMap: Record<string, RawModelEntry> | undefined,
  allowedProviders: readonly string[] | null,
): Record<string, ResolvedModelEntry> {
  const result: Record<string, ResolvedModelEntry> = {}
  for (const [name, raw] of Object.entries(rawMap ?? {})) {
    const normalized = normalizeEntry(raw)
    result[name] = {
      description: normalized.description,
      candidates: filterCandidates(normalized.candidates, allowedProviders),
    }
  }
  return result
}

export interface LoadModelsOptions {
  modelsPath?: string
  providersLocalPath?: string
  legacyStateProvidersPath?: string
  env?: Record<string, string | undefined>
  isCommandAvailableFn?: (bin: string) => boolean
}

export function resolveExistingModelsConfigPath(opts: LoadModelsOptions = {}): string | null {
  if (opts.modelsPath) {
    return existsSync(opts.modelsPath) ? opts.modelsPath : null
  }
  const primary = getModelsConfigPath()
  if (existsSync(primary)) return primary
  const legacy = getLegacyPotetoModelsConfigPath()
  if (existsSync(legacy)) return legacy
  return null
}

function loadProvidersLocal(opts: LoadModelsOptions): {
  config: ProvidersLocalConfig | null
  path: string | null
} {
  const primary = opts.providersLocalPath ?? getProvidersLocalConfigPath()
  if (existsSync(primary)) {
    const parsed = JSON.parse(readFileSync(primary, 'utf8')) as ProvidersLocalConfig
    return { config: parsed, path: primary }
  }
  const legacyState = opts.legacyStateProvidersPath ?? getLegacyStateProvidersPath()
  if (existsSync(legacyState)) {
    const parsed = JSON.parse(readFileSync(legacyState, 'utf8')) as ProvidersLocalConfig
    return { config: parsed, path: legacyState }
  }
  return { config: null, path: null }
}

function parseProviderList(raw: string): string[] {
  return raw
    .split(/[\s,|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function resolveEnvironment(opts: LoadModelsOptions = {}): {
  transport: string
  providers: string[] | null
  providersPath: string | null
  transportSource: 'env' | 'local-config' | 'auto'
  providersSource: 'env' | 'local-config' | 'transport-default' | 'unrestricted'
} {
  const env = opts.env ?? process.env
  const checkCmd = opts.isCommandAvailableFn ?? isCommandAvailable
  const local = loadProvidersLocal(opts)

  let transport: string
  let transportSource: 'env' | 'local-config' | 'auto'
  const envTransport = env.AH_TRANSPORT?.trim()
  if (envTransport) {
    transport = envTransport
    transportSource = 'env'
  } else if (typeof local.config?.transport === 'string' && local.config.transport.trim()) {
    transport = local.config.transport.trim()
    transportSource = 'local-config'
  } else {
    transport = checkCmd('orca') ? 'orca' : 'claude-code'
    transportSource = 'auto'
  }

  let providers: string[] | null
  let providersSource: 'env' | 'local-config' | 'transport-default' | 'unrestricted'
  const envProviders = env.AH_PROVIDERS?.trim()
  if (envProviders !== undefined && envProviders.length > 0) {
    providers = parseProviderList(envProviders)
    providersSource = 'env'
  } else if (Array.isArray(local.config?.providers)) {
    providers = local.config.providers.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    providersSource = 'local-config'
  } else if (transport === 'claude-code') {
    providers = ['claude-code']
    providersSource = 'transport-default'
  } else {
    providers = null
    providersSource = 'unrestricted'
  }

  // claude-code transport cannot invoke external providers; constrain to claude-code
  if (transport === 'claude-code') {
    providers = providers === null ? ['claude-code'] : providers.filter((p) => p === 'claude-code')
  }

  return {
    transport,
    providers,
    providersPath: local.path,
    transportSource,
    providersSource,
  }
}

export function loadModelsConfig(opts: LoadModelsOptions = {}): ResolvedModelsConfig | null {
  const modelsPath = resolveExistingModelsConfigPath(opts)
  if (!modelsPath) return null
  const raw = JSON.parse(readFileSync(modelsPath, 'utf8')) as RawModelsConfig
  const envRes = resolveEnvironment(opts)

  return {
    transport: envRes.transport,
    providers: envRes.providers,
    roles: {
      core: resolveEntryMap(raw.roles?.core, envRes.providers),
      featured: resolveEntryMap(raw.roles?.featured, envRes.providers),
    },
    panels: resolveEntryMap(raw.panels, envRes.providers),
    sources: {
      modelsPath,
      providersPath: envRes.providersPath,
      transportSource: envRes.transportSource,
      providersSource: envRes.providersSource,
    },
  }
}

export function lookupRole(config: ResolvedModelsConfig, name: string): ResolvedModelEntry | null {
  return config.roles.core[name] ?? config.roles.featured[name] ?? null
}

export function loadTransportDoc(transport: string): { filePath: string; content: string } | null {
  const filePath = join(SHARED_REFERENCES_DIR, 'transports', `${transport}.md`)
  if (!existsSync(filePath)) return null
  return {
    filePath,
    content: readFileSync(filePath, 'utf8').trim(),
  }
}

export function formatModelsSummary(config: ResolvedModelsConfig): string {
  const lines: string[] = [
    `transport: ${config.transport}`,
    `providers: ${config.providers ? config.providers.join(', ') : '(unrestricted)'}`,
    'roles.core:',
  ]
  for (const [role, entry] of Object.entries(config.roles.core)) {
    const desc = entry.description ? ` — ${entry.description}` : ''
    lines.push(`  - ${role}${desc}`)
    lines.push(`    ${entry.candidates.length > 0 ? entry.candidates.join(' -> ') : '(none)'}`)
  }
  if (Object.keys(config.roles.featured).length > 0) {
    lines.push('roles.featured:')
    for (const [role, entry] of Object.entries(config.roles.featured)) {
      const desc = entry.description ? ` — ${entry.description}` : ''
      lines.push(`  - ${role}${desc}`)
      lines.push(`    ${entry.candidates.length > 0 ? entry.candidates.join(' -> ') : '(none)'}`)
    }
  }
  if (Object.keys(config.panels).length > 0) {
    lines.push('panels (parallel):')
    for (const [panel, entry] of Object.entries(config.panels)) {
      const desc = entry.description ? ` — ${entry.description}` : ''
      lines.push(`  - ${panel}${desc}`)
      lines.push(`    [${entry.candidates.join(', ')}]`)
    }
  }
  return lines.join('\n')
}
