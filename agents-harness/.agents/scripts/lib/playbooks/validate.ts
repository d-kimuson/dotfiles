import {
  loadModelsConfig,
  lookupRole,
  type ResolvedModelsConfig,
} from '../models.ts'
import { resolveSkillPath } from '../skills.ts'
import {
  lookupPlaybook,
  listPlaybookFiles,
  parsePlaybookFile,
  resolvePlaybooksDir,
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
  const playbooksDir = resolvePlaybooksDir(opts)
  const files = listPlaybookFiles({ playbooksDir })
  const playbooks: Playbook[] = []

  for (const fp of files) {
    try {
      playbooks.push(parsePlaybookFile(fp, { playbooksDir }))
    } catch (err) {
      issues.push({
        level: 'error',
        source: fp,
        message: `YAML parse error: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  const byId = new Map<string, Playbook>()
  for (const pb of playbooks) {
    if (byId.has(pb.id)) {
      issues.push({
        level: 'error',
        source: pb.filePath,
        message: `Duplicate playbook id: "${pb.id}"`,
      })
    }
    byId.set(pb.id, pb)

    if (!pb.description) {
      issues.push({
        level: 'warning',
        source: pb.filePath,
        message: `Playbook "${pb.id}" has an empty description`,
      })
    }

    for (const ref of pb.references) {
      if (!resolveReference(ref)) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Missing reference "${ref}" in playbook "${pb.id}"`,
        })
      }
    }

    for (const todo of pb.todos) {
      if (todo.type === 'plain' && !todo.content.trim()) {
        issues.push({
          level: 'warning',
          source: pb.filePath,
          message: `Empty plain todo content in playbook "${pb.id}"`,
        })
      }
      if (todo.type === 'skill' && !resolveSkill(todo.skill)) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Missing skill "${todo.skill}" in playbook "${pb.id}"`,
        })
      }
      if (todo.type === 'agent' && !todo.playbook && !todo.skill && !todo.content) {
        issues.push({
          level: 'error',
          source: pb.filePath,
          message: `Agent todo in playbook "${pb.id}" requires "playbook", "skill", or "content"`,
        })
      }
    }
  }

  const modelsConfig = opts.modelsConfig === undefined ? loadModelsConfig() : opts.modelsConfig

  const checkPlaybookRef = (pb: Playbook, ref: string | undefined): void => {
    if (!ref) return
    const found = lookupPlaybook(playbooks, ref, pb.id)
    if (found.playbook) return
    if (found.ambiguous.length > 0) {
      issues.push({
        level: 'error',
        source: pb.filePath,
        message: `Playbook "${pb.id}" has ambiguous playbook reference "${ref}" (matches: ${found.ambiguous.map((p) => p.id).join(', ')})`,
      })
      return
    }
    issues.push({
      level: 'error',
      source: pb.filePath,
      message: `Playbook "${pb.id}" references unknown playbook "${ref}"`,
    })
  }

  for (const pb of playbooks) {
    for (const todo of pb.todos) {
      if (todo.type === 'playbook') {
        if (todo.playbook) {
          checkPlaybookRef(pb, todo.playbook)
        } else {
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Playbook todo in playbook "${pb.id}" requires a playbook name`,
          })
        }
      } else if (todo.type === 'agent') {
        if (todo.playbook) checkPlaybookRef(pb, todo.playbook)
        if (todo.skill && !resolveSkill(todo.skill)) {
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Playbook "${pb.id}" references unknown skill "${todo.skill}"`,
          })
        }
        if (todo.role && modelsConfig && !lookupRole(modelsConfig, todo.role)) {
          issues.push({
            level: 'warning',
            source: pb.filePath,
            message: `Playbook "${pb.id}" uses role "${todo.role}", which is not defined in models.json`,
          })
        }
      }
    }
  }

  // Cycle detection via DFS on unconditional playbook edges
  const state = new Map<string, 'visiting' | 'visited'>()
  const stack: string[] = []

  function dfs(id: string): void {
    state.set(id, 'visiting')
    stack.push(id)
    const pb = byId.get(id)
    if (pb) {
      for (const todo of pb.todos) {
        if (todo.type === 'plain') continue
        let nextRef: string | undefined
        if (todo.type === 'playbook') nextRef = todo.playbook
        else if (todo.type === 'agent') nextRef = todo.playbook
        if (!nextRef || todo.when) continue
        const next = lookupPlaybook(playbooks, nextRef, pb.id).playbook
        if (!next) continue
        const nextState = state.get(next.id)
        if (nextState === 'visiting') {
          const cycleStart = stack.indexOf(next.id)
          const cyclePath = [...stack.slice(cycleStart), next.id].join(' -> ')
          issues.push({
            level: 'error',
            source: pb.filePath,
            message: `Circular playbook dependency detected: ${cyclePath}`,
          })
        } else if (!nextState) {
          dfs(next.id)
        }
      }
    }
    stack.pop()
    state.set(id, 'visited')
  }

  for (const id of byId.keys()) {
    if (!state.has(id)) {
      dfs(id)
    }
  }

  return issues
}
