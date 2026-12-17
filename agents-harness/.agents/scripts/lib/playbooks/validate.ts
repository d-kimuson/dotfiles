import {
  loadModelsConfig,
  lookupRole,
  type ResolvedModelsConfig,
} from '../models.ts'
import { resolveSkillPath } from '../skills.ts'
import {
  listPlaybookFiles,
  parsePlaybookFile,
  resolveReferencePath,
  type Playbook,
  type PlaybookDirOptions,
} from './playbook.ts'

export interface ValidationIssue {
  level: 'error' | 'warning'
  source: string
  message: string
}

export interface ValidatePlaybooksOptions extends PlaybookDirOptions {
  readonly modelsConfig?: ResolvedModelsConfig | null
  readonly resolveReference?: (name: string) => string | null
  readonly resolveSkill?: (name: string) => string | null
}

export function validatePlaybooks(opts: ValidatePlaybooksOptions = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const resolveReference = opts.resolveReference ?? resolveReferencePath
  const resolveSkill = opts.resolveSkill ?? resolveSkillPath
  const files = listPlaybookFiles(opts)
  const playbooks: Playbook[] = []

  for (const fp of files) {
    try {
      playbooks.push(parsePlaybookFile(fp))
    } catch (err) {
      issues.push({
        level: 'error',
        source: fp,
        message: `YAML parse error: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  const byName = new Map<string, Playbook>()
  for (const pb of playbooks) {
    if (byName.has(pb.name)) {
      issues.push({
        level: 'error',
        source: pb.filePath,
        message: `Duplicate playbook name: "${pb.name}"`,
      })
    }
    byName.set(pb.name, pb)

    if (!pb.description) {
      issues.push({
        level: 'warning',
        source: pb.filePath,
        message: `Playbook "${pb.name}" has an empty description`,
      })
    }

    for (const ref of pb.references) {
      if (!resolveReference(ref)) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Missing reference "${ref}" in playbook "${pb.name}"`,
        })
      }
    }

    for (const todo of pb.todos) {
      if (todo.type === 'plain' && !todo.content.trim()) {
        issues.push({
          level: 'warning',
          source: pb.filePath,
          message: `Empty plain todo content in playbook "${pb.name}"`,
        })
      }
      if (todo.type === 'skill' && !resolveSkill(todo.skill)) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Missing skill "${todo.skill}" in playbook "${pb.name}"`,
        })
      }
      if (todo.type === 'agent' && !todo.playbook && !todo.skill && !todo.content) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Agent todo in playbook "${pb.name}" requires "playbook", "skill", or "content"`,
        })
      }
    }
  }

  const modelsConfig = opts.modelsConfig === undefined ? loadModelsConfig() : opts.modelsConfig

  for (const pb of playbooks) {
    for (const todo of pb.todos) {
      if (todo.type === 'playbook') {
        if (!todo.playbook || !byName.has(todo.playbook)) {
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Playbook "${pb.name}" references unknown playbook "${todo.playbook}"`,
          })
        }
      } else if (todo.type === 'agent') {
        if (todo.playbook && !byName.has(todo.playbook)) {
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Playbook "${pb.name}" references unknown playbook "${todo.playbook}"`,
          })
        }
        if (todo.skill && !resolveSkill(todo.skill)) {
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Playbook "${pb.name}" references unknown skill "${todo.skill}"`,
          })
        }
        if (todo.role && modelsConfig && !lookupRole(modelsConfig, todo.role)) {
          issues.push({
            level: 'warning',
            source: pb.filePath,
            message: `Playbook "${pb.name}" uses role "${todo.role}", which is not defined in models.json`,
          })
        }
      }
    }
  }

  // Cycle detection via DFS on unconditional playbook edges
  const state = new Map<string, 'visiting' | 'visited'>()
  const stack: string[] = []

  function dfs(name: string): void {
    state.set(name, 'visiting')
    stack.push(name)
    const pb = byName.get(name)
    if (pb) {
      for (const todo of pb.todos) {
        if (todo.type === 'plain') continue
        let next: string | undefined
        if (todo.type === 'playbook') next = todo.playbook
        else if (todo.type === 'agent') next = todo.playbook
        if (!next || !byName.has(next)) continue
        if (todo.when) continue
        const nextState = state.get(next)
        if (nextState === 'visiting') {
          const cycleStart = stack.indexOf(next)
          const cyclePath = [...stack.slice(cycleStart), next].join(' -> ')
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Circular playbook dependency detected: ${cyclePath}`,
          })
        } else if (!nextState) {
          dfs(next)
        }
      }
    }
    stack.pop()
    state.set(name, 'visited')
  }

  for (const name of byName.keys()) {
    if (!state.has(name)) {
      dfs(name)
    }
  }

  return issues
}
