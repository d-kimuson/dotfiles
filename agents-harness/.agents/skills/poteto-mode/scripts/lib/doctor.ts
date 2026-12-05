import { existsSync } from 'node:fs'
import { openBoardDb } from './db.ts'
import { listInternalSkills } from './internal-skills.ts'
import { detectAvailableClis, isCommandAvailable, KNOWN_CLIS, loadModelsConfig } from './models.ts'
import { getDbPath, getModelsConfigPath, getPotetoModeHome } from './paths.ts'
import { validatePlaybooks } from './validate.ts'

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

  const configPath = getModelsConfigPath()
  if (!existsSync(configPath)) {
    checks.push({
      name: 'models-config',
      status: 'warn',
      detail: `Not found at ${configPath}. Run configure-poteto-mode playbook.`,
    })
  } else {
    try {
      const cfg = loadModelsConfig()
      if (!cfg || !cfg.roles || typeof cfg.roles !== 'object') {
        checks.push({
          name: 'models-config',
          status: 'fail',
          detail: `Invalid structure in ${configPath}`,
        })
      } else {
        const roleCount = Object.keys(cfg.roles).length
        checks.push({
          name: 'models-config',
          status: 'ok',
          detail: `Loaded (${roleCount} roles, transport=${cfg.transport})`,
        })

        const transportBin = KNOWN_CLIS[cfg.transport] ?? cfg.transport
        const transportOk = isCommandAvailable(transportBin)
        checks.push({
          name: `transport:${cfg.transport}`,
          status: transportOk ? 'ok' : 'warn',
          detail: transportOk
            ? `Command "${transportBin}" found in PATH`
            : `Command "${transportBin}" not found in PATH`,
        })

        for (const cli of cfg.clis ?? []) {
          const bin = KNOWN_CLIS[cli] ?? cli
          const ok = isCommandAvailable(bin)
          checks.push({
            name: `cli:${cli}`,
            status: ok ? 'ok' : 'warn',
            detail: ok ? `Command "${bin}" found in PATH` : `Command "${bin}" not found in PATH`,
          })
        }
      }
    } catch (err) {
      checks.push({
        name: 'models-config',
        status: 'fail',
        detail: `JSON parse error: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  const detected = detectAvailableClis()
    .filter((c) => c.available)
    .map((c) => c.name)
  checks.push({
    name: 'detected-clis',
    status: detected.length > 0 ? 'ok' : 'warn',
    detail: detected.length > 0 ? detected.join(', ') : 'None of known CLIs found in PATH',
  })

  const skills = listInternalSkills()
  checks.push({
    name: 'internal-skills',
    status: skills.length > 0 ? 'ok' : 'warn',
    detail: `${skills.length} skill(s) discovered`,
  })

  const issues = validatePlaybooks()
  const errors = issues.filter((i) => i.level === 'error')
  const warnings = issues.filter((i) => i.level === 'warning')
  checks.push({
    name: 'playbooks-validate',
    status: errors.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'ok',
    detail: `${errors.length} error(s), ${warnings.length} warning(s)`,
  })

  return checks
}
