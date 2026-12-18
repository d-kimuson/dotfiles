import { currentSession } from '../session.ts'
import { resolveSkillPath } from '../skills.ts'
import { getLoadedRefs, openPlaybookDb, recordLoadedRef } from './db.ts'
import { renderDepGraphAscii, renderDepGraphHtml, renderDepGraphMermaid } from './graph.ts'
import {
  loadAllPlaybooks,
  loadReference,
  lookupPlaybook,
  type Playbook,
  type TodoItem,
} from './playbook.ts'
import { validatePlaybooks } from './validate.ts'

export function printPlaybooksHelp(): void {
  console.log(`ah playbooks

Usage:
  ah playbooks list
  ah playbooks use [--session <session-id>] [--force-refs] <name|id>
  ah playbooks graph [--format ascii|mermaid|html] [--include-refs]
  ah playbooks validate`)
}

function formatTodoChecklist(
  todos: TodoItem[],
  playbooks: readonly Playbook[],
  fromId: string,
): string {
  if (todos.length === 0) return '- [ ] (no todos defined)'
  const resolve = (ref: string): string =>
    lookupPlaybook(playbooks, ref, fromId).playbook?.id ?? ref
  return todos
    .map((t) => {
      if (t.type === 'plain') {
        return `- [ ] ${t.content}`
      }
      const whenPrefix = t.when ? `[条件: ${t.when}] ` : ''
      if (t.type === 'playbook') {
        return `- [ ] ${whenPrefix}[playbook] \`${resolve(t.playbook)}\` を実行する`
      }
      if (t.type === 'skill') {
        const skillPath = resolveSkillPath(t.skill)
        const pathNote = skillPath ? ` (${skillPath})` : ''
        return `- [ ] ${whenPrefix}[skill] \`${t.skill}\` を Read して実行する${pathNote}`
      }
      const mode = t.worktree ? 'worktree 分離' : '同一 workspace'
      const ro = t.readonly ? ', readonly' : ''
      const role = t.role ? `role=${t.role}` : 'role=default'
      if (t.playbook) {
        return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] \`${resolve(t.playbook)}\` を委譲する`
      }
      if (t.skill) {
        const skillPath = resolveSkillPath(t.skill)
        const pathNote = skillPath ? ` (${skillPath})` : ''
        return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] skill \`${t.skill}\` を委譲する${pathNote}`
      }
      return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] ${t.content ?? ''}`
    })
    .join('\n')
}

function cmdListPlaybooks(): number {
  const playbooks = loadAllPlaybooks()
  if (playbooks.length === 0) {
    console.log('(no playbooks)')
    return 0
  }
  for (const pb of playbooks) {
    console.log(`- **${pb.id}**: ${pb.description}`)
  }
  return 0
}

function cmdUsePlaybook(args: string[]): number {
  let sessionId = currentSession()?.id ?? null
  let forceRefs = false
  const positional: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === undefined) continue
    const next = args[i + 1]
    if (arg === '-h' || arg === '--help') {
      console.log(
        'Usage: ah playbooks use [--session <session-id>] [--force-refs] <name|id>\n  --session defaults to the current session (see `ah session`).',
      )
      return 0
    }
    if (arg === '--session' && next !== undefined) {
      sessionId = next
      i++
    } else if (arg === '--force-refs') {
      forceRefs = true
    } else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`)
      return 1
    } else {
      positional.push(arg)
    }
  }

  const name = positional[0]
  if (!name) {
    console.error(
      'Usage: ah playbooks use [--session <session-id>] [--force-refs] <name|id>',
    )
    return 1
  }

  const allPlaybooks = loadAllPlaybooks()
  const found = lookupPlaybook(allPlaybooks, name)
  if (!found.playbook) {
    if (found.ambiguous.length > 0) {
      console.error(
        `Ambiguous playbook "${name}": ${found.ambiguous.map((p) => p.id).join(', ')}`,
      )
    } else {
      console.error(`Playbook not found: "${name}"`)
    }
    return 1
  }
  const pb = found.playbook

  const db = sessionId ? openPlaybookDb() : null
  try {
    const loadedRefs = db && sessionId ? getLoadedRefs(db, sessionId) : new Set<string>()

    console.log(`# Playbook: ${pb.id}`)
    if (pb.description) {
      console.log(`\n${pb.description}`)
    }

    console.log(`\n## Todos (handoff ファイルの ## Todos へ転記して進める)`)
    console.log(formatTodoChecklist(pb.todos, allPlaybooks, pb.id))

    if (pb.prompt) {
      console.log(`\n## Prompt`)
      console.log(pb.prompt)
    }

    if (pb.references.length > 0) {
      console.log(`\n## References`)
      for (const refName of pb.references) {
        const ref = loadReference(refName)
        if (!ref) {
          console.log(`\n### ${refName} [MISSING]`)
          continue
        }
        if (refName.startsWith('internal-skills/') || refName.startsWith('skills/')) {
          console.log(`\n### ${refName} (Read file: ${ref.filePath})`)
          continue
        }
        if (!forceRefs && loadedRefs.has(refName)) {
          console.log(
            `\n### ${refName} (already loaded in session \`${sessionId}\` — ${ref.filePath})`,
          )
          continue
        }
        console.log(`\n### ${refName} (${ref.filePath})\n`)
        console.log(ref.content)
        if (db && sessionId) {
          recordLoadedRef(db, sessionId, refName)
        }
      }
    }
  } finally {
    db?.close()
  }

  return 0
}

function cmdShowDepGraph(args: string[]): number {
  let format: 'ascii' | 'mermaid' | 'html' = 'ascii'
  let includeRefs = false
  for (let i = 0; i < args.length; i++) {
    const cur = args[i]
    const next = args[i + 1]
    if (cur === '--format' && next !== undefined) {
      if (next === 'ascii' || next === 'mermaid' || next === 'html') {
        format = next
      } else {
        console.error(`Invalid format: ${next} (expected ascii, mermaid, or html)`)
        return 1
      }
      i++
    } else if (cur === '--include-refs') {
      includeRefs = true
    }
  }

  const playbooks = loadAllPlaybooks()
  if (format === 'html') {
    console.log(renderDepGraphHtml(playbooks))
  } else if (format === 'mermaid') {
    console.log(renderDepGraphMermaid(playbooks, { includeRefs }))
  } else {
    console.log(renderDepGraphAscii(playbooks, { includeRefs: true }))
  }
  return 0
}

function cmdValidate(): number {
  const issues = validatePlaybooks()
  if (issues.length === 0) {
    console.log('OK: all playbooks, skills, and references are valid.')
    return 0
  }

  for (const issue of issues) {
    const tag = issue.level === 'error' ? 'ERROR' : 'WARN '
    console.log(`[${tag}] ${issue.message} (${issue.source})`)
  }
  const hasErrors = issues.some((i) => i.level === 'error')
  return hasErrors ? 1 : 0
}

export function runPlaybooks(argv: string[]): number {
  const [sub, ...rest] = argv
  if (!sub || sub === '-h' || sub === '--help') {
    printPlaybooksHelp()
    return 0
  }

  switch (sub) {
    case 'list':
      return cmdListPlaybooks()
    case 'use':
      return cmdUsePlaybook(rest)
    case 'graph':
      return cmdShowDepGraph(rest)
    case 'validate':
      return cmdValidate()
    default:
      console.error(`Unknown playbooks subcommand: ${sub}`)
      printPlaybooksHelp()
      return 1
  }
}
