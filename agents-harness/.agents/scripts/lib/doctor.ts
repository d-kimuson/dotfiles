import { existsSync } from 'node:fs'
import {
  detectAvailableClis,
  isCommandAvailable,
  KNOWN_CLIS,
  loadModelsConfig,
  loadTransportDoc,
  resolveExistingModelsConfigPath,
} from './models.ts'
import {
  getDbPath,
  getModelsConfigPath,
  getPotetoModeHome,
  getProvidersLocalConfigPath,
  SHARED_REFERENCES_DIR,
  SKILLS_DIR,
} from './paths.ts'
import { openBoardDb } from './poteto-mode/db.ts'
import { validatePlaybooks } from './poteto-mode/validate.ts'
import { findLockDrift } from './external-skills.ts'
import { listSkills, loadSkillOverrides, type SkillMeta, type SkillOverrides } from './skills.ts'

export interface DoctorCheck {
  name: string
  status: 'ok' | 'warn' | 'fail'
  detail: string
}

export function runDoctor(): DoctorCheck[] {
  const checks: DoctorCheck[] = []

  checks.push({
    name: 'node-version',
    status: 'ok',
    detail: process.version,
  })

  checks.push({
    name: 'skills-dir',
    status: existsSync(SKILLS_DIR) ? 'ok' : 'fail',
    detail: SKILLS_DIR,
  })

  checks.push({
    name: 'shared-references',
    status: existsSync(SHARED_REFERENCES_DIR) ? 'ok' : 'warn',
    detail: SHARED_REFERENCES_DIR,
  })

  let overrides: SkillOverrides = {}
  let overridesError: string | null = null
  try {
    overrides = loadSkillOverrides()
  } catch (err) {
    overridesError = err instanceof Error ? err.message : String(err)
  }

  let skills: SkillMeta[] = []
  let skillsError: string | null = null
  try {
    skills = listSkills({ overrides })
  } catch (err) {
    skillsError = err instanceof Error ? err.message : String(err)
  }
  const invocableSkills = skills.filter((s) => s.modelInvocable)
  const commandSkills = skills.filter((s) => s.command !== null)
  let skillsStatus: 'ok' | 'warn' | 'fail'
  if (skillsError) skillsStatus = 'fail'
  else if (skills.length > 0) skillsStatus = 'ok'
  else skillsStatus = 'warn'
  checks.push({
    name: 'skills',
    status: skillsStatus,
    detail:
      skillsError ??
      `${skills.length} skill(s) discovered (${invocableSkills.length} model-invocable, ${commandSkills.length} command)`,
  })

  if (overridesError) {
    checks.push({
      name: 'skill-overrides',
      status: 'fail',
      detail: overridesError,
    })
  } else {
    const ids = Object.keys(overrides)
    const known = new Set(skills.map((s) => s.id))
    const unknown = ids.filter((id) => !known.has(id))
    let detail: string
    if (unknown.length > 0) {
      detail = `${ids.length} override(s); unknown skill id(s): ${unknown.join(', ')}`
    } else if (ids.length === 0) {
      detail = 'No overrides'
    } else {
      detail = `${ids.length} override(s) applied`
    }
    checks.push({
      name: 'skill-overrides',
      status: unknown.length > 0 ? 'warn' : 'ok',
      detail,
    })
  }

  try {
    const drift = findLockDrift()
    const problems = [
      ...drift.untracked.map((id) => `${id} is not in the lock`),
      ...drift.missing.map((id) => `${id} is locked but missing`),
    ]
    checks.push({
      name: 'external-skills-lock',
      status: problems.length === 0 ? 'ok' : 'warn',
      detail: problems.length === 0 ? 'lock matches skills/external/' : problems.join('; '),
    })
  } catch (err) {
    checks.push({
      name: 'external-skills-lock',
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
    })
  }

  checks.push({
    name: 'poteto-mode-home',
    status: 'ok',
    detail: getPotetoModeHome(),
  })

  try {
    const db = openBoardDb()
    db.prepare('SELECT 1').get()
    db.close()
    checks.push({
      name: 'sqlite-board',
      status: 'ok',
      detail: `WAL enabled at ${getDbPath()}`,
    })
  } catch (err) {
    checks.push({
      name: 'sqlite-board',
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
    })
  }

  const existingConfigPath = resolveExistingModelsConfigPath()
  if (existingConfigPath) {
    try {
      const cfg = loadModelsConfig()
      if (!cfg || !cfg.roles || typeof cfg.roles !== 'object') {
        checks.push({
          name: 'models-config',
          status: 'fail',
          detail: `Invalid structure in ${existingConfigPath}`,
        })
      } else {
        const coreCount = Object.keys(cfg.roles.core).length
        const featuredCount = Object.keys(cfg.roles.featured).length
        const providerSummary = cfg.providers ? cfg.providers.join(', ') : 'unrestricted'
        checks.push({
          name: 'models-config',
          status: 'ok',
          detail: `Loaded from ${existingConfigPath} (${coreCount} core, ${featuredCount} featured, transport=${cfg.transport} [${cfg.sources.transportSource}], providers=${providerSummary} [${cfg.sources.providersSource}])`,
        })

        const providersLocalPath = cfg.sources.providersPath
        checks.push({
          name: 'providers-local',
          status: providersLocalPath ? 'ok' : 'warn',
          detail: providersLocalPath
            ? `Loaded from ${providersLocalPath}`
            : `Not found at ${getProvidersLocalConfigPath()} (using ${cfg.sources.providersSource})`,
        })

        const transportDoc = loadTransportDoc(cfg.transport)
        const transportBin = KNOWN_CLIS[cfg.transport] ?? cfg.transport
        const transportOk = isCommandAvailable(transportBin)
        checks.push({
          name: `transport:${cfg.transport}`,
          status: transportOk && transportDoc ? 'ok' : 'warn',
          detail: [
            transportOk
              ? `Command "${transportBin}" found in PATH`
              : `Command "${transportBin}" not found in PATH`,
            transportDoc ? `doc ok` : `doc missing`,
          ].join(', '),
        })
      }
    } catch (err) {
      checks.push({
        name: 'models-config',
        status: 'fail',
        detail: `JSON parse error: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  } else {
    checks.push({
      name: 'models-config',
      status: 'warn',
      detail: `Not found at ${getModelsConfigPath()}. Run \`ah poteto-mode use-playbook configure-poteto-mode\`.`,
    })
  }

  const detected = detectAvailableClis()
    .filter((c) => c.available)
    .map((c) => c.name)
  checks.push({
    name: 'detected-clis',
    status: detected.length > 0 ? 'ok' : 'warn',
    detail: detected.length > 0 ? detected.join(', ') : 'None of known CLIs found in PATH',
  })

  try {
    const issues = validatePlaybooks()
    const errors = issues.filter((i) => i.level === 'error')
    const warnings = issues.filter((i) => i.level === 'warning')
    let playbooksStatus: 'ok' | 'warn' | 'fail'
    if (errors.length > 0) playbooksStatus = 'fail'
    else if (warnings.length > 0) playbooksStatus = 'warn'
    else playbooksStatus = 'ok'
    checks.push({
      name: 'playbooks-validate',
      status: playbooksStatus,
      detail: `${errors.length} error(s), ${warnings.length} warning(s)`,
    })
  } catch (err) {
    checks.push({
      name: 'playbooks-validate',
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
    })
  }

  return checks
}
