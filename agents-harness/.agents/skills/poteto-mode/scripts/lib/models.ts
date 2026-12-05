import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { getModelsConfigPath } from './paths.ts'

export interface ModelsConfig {
  transport: string
  clis: string[]
  roles: Record<string, string[]>
  panels?: Record<string, string[]>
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

export function loadModelsConfig(): ModelsConfig | null {
  const path = getModelsConfigPath()
  if (!existsSync(path)) return null
  const raw = readFileSync(path, 'utf8')
  return JSON.parse(raw) as ModelsConfig
}

export function formatModelsSummary(config: ModelsConfig): string {
  const lines: string[] = [
    `transport: ${config.transport}`,
    `clis: ${config.clis.join(', ')}`,
    'roles:',
  ]
  for (const [role, chain] of Object.entries(config.roles)) {
    lines.push(`  - ${role}: ${chain.join(' -> ')}`)
  }
  if (config.panels && Object.keys(config.panels).length > 0) {
    lines.push('panels (parallel):')
    for (const [panel, members] of Object.entries(config.panels)) {
      lines.push(`  - ${panel}: [${members.join(', ')}]`)
    }
  }
  return lines.join('\n')
}
