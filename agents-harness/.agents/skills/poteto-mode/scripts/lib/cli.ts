import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  countUnreadMessages,
  getLoadedRefs,
  getSession,
  listSessions,
  markSessionArchived,
  openBoardDb,
  readMessages,
  recordLoadedRef,
  sendMessage,
  upsertSession,
} from './db.ts'
import { runDoctor } from './doctor.ts'
import { renderDepGraphAscii, renderDepGraphHtml, renderDepGraphMermaid } from './graph.ts'
import {
  listInternalSkills,
  resolveInternalSkillPath,
  searchInternalSkills,
} from './internal-skills.ts'
import { detectAvailableClis, formatModelsSummary, loadModelsConfig } from './models.ts'
import {
  detectRepoRoot,
  ensureRuntimeDirs,
  getArchivedSessionsDir,
  getModelsConfigPath,
  getSessionsDir,
} from './paths.ts'
import { loadAllPlaybooks, loadPlaybookByName, loadReference, type TodoItem } from './playbook.ts'
import { validatePlaybooks } from './validate.ts'

function printHelp(): void {
  console.log(`poteto-mode CLI

Usage:
  poteto-mode start-session [--no-playbook] [--cli <prefix>] [--parent <session-id>] <identifier>
  poteto-mode use-playbook [--session <session-id>] [--force-refs] <name>
  poteto-mode archive-session <session-id>
  poteto-mode skills list
  poteto-mode skills search <query>
  poteto-mode models [role] | --panel <name>
  poteto-mode board list [--all]
  poteto-mode board send --from <session-id> --to <session-id> <message>
  poteto-mode board read --session <session-id> [--all]
  poteto-mode show-dep-graph [--format ascii|mermaid|html] [--include-refs]
  poteto-mode validate
  poteto-mode doctor`)
}

function formatTodoChecklist(todos: TodoItem[]): string {
  if (todos.length === 0) return '- [ ] (no todos defined)'
  return todos
    .map((t) => {
      if (t.type === 'plain') {
        return `- [ ] ${t.content}`
      }
      const whenPrefix = t.when ? `[条件: ${t.when}] ` : ''
      if (t.type === 'playbook') {
        return `- [ ] ${whenPrefix}[playbook] \`${t.playbook}\` を実行する`
      }
      if (t.type === 'skill') {
        const skillPath = resolveInternalSkillPath(t.skill)
        const pathNote = skillPath ? ` (${skillPath})` : ''
        return `- [ ] ${whenPrefix}[skill] \`${t.skill}\` を Read して実行する${pathNote}`
      }
      const mode = t.worktree ? 'worktree 分離' : '同一 workspace'
      const ro = t.readonly ? ', readonly' : ''
      const role = t.role ? `role=${t.role}` : 'role=default'
      if (t.playbook) {
        return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] \`${t.playbook}\` を委譲する`
      }
      if (t.skill) {
        const skillPath = resolveInternalSkillPath(t.skill)
        const pathNote = skillPath ? ` (${skillPath})` : ''
        return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] skill \`${t.skill}\` を委譲する${pathNote}`
      }
      return `- [ ] ${whenPrefix}[agent: ${role}, ${mode}${ro}] ${t.content ?? ''}`
    })
    .join('\n')
}

function cmdStartSession(args: string[]): number {
  let noPlaybook = false
  let cliPrefix = process.env.POTETO_MODE_CLI ?? 'agent'
  let parentSessionId: string | null = null
  const positional: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--no-playbook') {
      noPlaybook = true
    } else if (arg === '--cli' && args[i + 1]) {
      cliPrefix = args[++i]
    } else if (arg === '--parent' && args[i + 1]) {
      parentSessionId = args[++i]
    } else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`)
      return 1
    } else {
      positional.push(arg)
    }
  }

  const identifier = positional[0]
  if (!identifier) {
    console.error(
      'Usage: poteto-mode start-session [--no-playbook] [--cli <prefix>] [--parent <id>] <identifier>',
    )
    return 1
  }

  ensureRuntimeDirs()
  const modelsConfig = loadModelsConfig()
  if (!modelsConfig) {
    const detected = detectAvailableClis()
      .filter((c) => c.available)
      .map((c) => `${c.name} (${c.bin})`)
    console.log(`# poteto-mode setup required`)
    console.log(`- config_path: ${getModelsConfigPath()}`)
    console.log(`- detected_clis: ${detected.length > 0 ? detected.join(', ') : 'none'}`)
    console.log(`- next: poteto-mode use-playbook configure-poteto-mode`)
    return 0
  }

  const sessionId = `${cliPrefix}-${identifier}`
  const repoRoot = detectRepoRoot()
  const sessionFile = join(getSessionsDir(), `${sessionId}.md`)

  if (!existsSync(sessionFile)) {
    const template = `# Session: ${sessionId}

- **Repo**: \`${repoRoot}\`
- **Parent**: ${parentSessionId ? `\`${parentSessionId}\`` : 'none'}
- **Started At**: ${new Date().toISOString()}

## Todos

## Handoff

### ゴールと前提

### 決定事項と根拠

### 残課題・次アクション
`
    writeFileSync(sessionFile, template, 'utf8')
  }

  const db = openBoardDb()
  try {
    upsertSession(db, {
      id: sessionId,
      cliPrefix,
      identifier,
      repoRoot,
      parentSessionId,
      sessionFile,
    })

    const activeSessions = listSessions(db, { repoRoot })
    const unreadCount = countUnreadMessages(db, sessionId)

    console.log(`# poteto-mode session started`)
    console.log(`- session_id: ${sessionId}`)
    console.log(`- session_file: ${sessionFile}`)
    console.log(`- repo_root: ${repoRoot}`)
    console.log(`- unread_messages: ${unreadCount}`)
    console.log('')

    console.log(`## Models`)
    console.log(formatModelsSummary(modelsConfig))
    console.log('')

    const transportRef = loadReference(`transports/${modelsConfig.transport}`)
    if (transportRef) {
      console.log(`## Transport (${modelsConfig.transport})`)
      console.log(transportRef.content)
      console.log('')
    }

    if (!noPlaybook) {
      const playbooks = loadAllPlaybooks()
      console.log(`## Playbooks`)
      for (const pb of playbooks) {
        console.log(`- **${pb.name}**: ${pb.description}`)
      }
      console.log('')
    }

    console.log(`## Active Sessions (same repo)`)
    for (const s of activeSessions) {
      const selfTag = s.id === sessionId ? ' (self)' : ''
      const parentTag = s.parent_session_id ? ` [parent: ${s.parent_session_id}]` : ''
      console.log(`- ${s.id}${selfTag}${parentTag}`)
    }
  } finally {
    db.close()
  }

  return 0
}

function cmdUsePlaybook(args: string[]): number {
  let sessionId = process.env.POTETO_MODE_SESSION ?? null
  let forceRefs = false
  const positional: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--session' && args[i + 1]) {
      sessionId = args[++i]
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
    console.error('Usage: poteto-mode use-playbook [--session <session-id>] [--force-refs] <name>')
    return 1
  }

  const pb = loadPlaybookByName(name)
  if (!pb) {
    console.error(`Playbook not found: "${name}"`)
    return 1
  }

  const db = sessionId ? openBoardDb() : null
  try {
    const loadedRefs = db && sessionId ? getLoadedRefs(db, sessionId) : new Set<string>()

    console.log(`# Playbook: ${pb.name}`)
    if (pb.description) {
      console.log(`\n${pb.description}`)
    }

    console.log(`\n## Todos (session file へ転記して進める)`)
    console.log(formatTodoChecklist(pb.todos))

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
        if (refName.startsWith('internal-skills/')) {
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

function cmdSkills(args: string[]): number {
  const sub = args[0]
  if (sub === 'list') {
    const skills = listInternalSkills()
    if (skills.length === 0) {
      console.log('(no internal skills)')
      return 0
    }
    for (const sk of skills) {
      console.log(`- **${sk.name}**: ${sk.description}`)
      console.log(`  path: ${sk.filePath}`)
    }
    return 0
  }

  if (sub === 'search') {
    const query = args.slice(1).join(' ').trim()
    if (!query) {
      console.error('Usage: poteto-mode skills search <query>')
      return 1
    }
    const matches = searchInternalSkills(query)
    if (matches.length === 0) {
      console.log(`(no internal skills matching "${query}")`)
      return 0
    }
    for (const sk of matches) {
      console.log(`- **${sk.name}**: ${sk.description}`)
      console.log(`  path: ${sk.filePath}`)
    }
    return 0
  }

  console.error('Usage: poteto-mode skills <list|search> [query]')
  return 1
}

function cmdArchiveSession(args: string[]): number {
  const sessionId = args[0]
  if (!sessionId) {
    console.error('Usage: poteto-mode archive-session <session-id>')
    return 1
  }

  ensureRuntimeDirs()
  const db = openBoardDb()
  try {
    const session = getSession(db, sessionId)
    if (!session) {
      console.error(`Session not found: "${sessionId}"`)
      return 1
    }

    const archivedPath = join(getArchivedSessionsDir(), basename(session.session_file))
    if (existsSync(session.session_file)) {
      renameSync(session.session_file, archivedPath)
    }
    markSessionArchived(db, sessionId, archivedPath)
    console.log(`Archived session "${sessionId}" -> ${archivedPath}`)
  } finally {
    db.close()
  }

  return 0
}

function cmdModels(args: string[]): number {
  const cfg = loadModelsConfig()
  if (!cfg) {
    console.error(`models.json not found at ${getModelsConfigPath()}`)
    return 1
  }
  if (args[0] === '--panel') {
    const panelName = args[1]
    if (!panelName) {
      console.error('Usage: poteto-mode models --panel <panel-name>')
      return 1
    }
    const members = cfg.panels?.[panelName]
    if (!members) {
      console.error(`Panel "${panelName}" not found in models.json`)
      return 1
    }
    console.log(members.join('\n'))
    return 0
  }
  const role = args[0]
  if (role) {
    const chain = cfg.roles[role]
    if (!chain) {
      console.error(`Role "${role}" not found in models.json`)
      return 1
    }
    console.log(chain.join('\n'))
    return 0
  }
  console.log(formatModelsSummary(cfg))
  return 0
}

function cmdBoard(args: string[]): number {
  const sub = args[0]
  const rest = args.slice(1)
  const db = openBoardDb()

  try {
    if (sub === 'list') {
      const showAll = rest.includes('--all')
      const repoRoot = showAll ? undefined : detectRepoRoot()
      const sessions = listSessions(db, { repoRoot, includeArchived: showAll })
      if (sessions.length === 0) {
        console.log('(no sessions)')
        return 0
      }
      for (const s of sessions) {
        const unread = countUnreadMessages(db, s.id)
        console.log(
          `- ${s.id} [${s.status}] unread=${unread} repo=${s.repo_root} file=${s.session_file}`,
        )
      }
      return 0
    }

    if (sub === 'send') {
      let fromSession = ''
      let toSession = ''
      const bodyParts: string[] = []
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--from' && rest[i + 1]) {
          fromSession = rest[++i]
        } else if (rest[i] === '--to' && rest[i + 1]) {
          toSession = rest[++i]
        } else {
          bodyParts.push(rest[i])
        }
      }
      const body = bodyParts.join(' ').trim()
      if (!fromSession || !toSession || !body) {
        console.error('Usage: poteto-mode board send --from <session-id> --to <session-id> <message>')
        return 1
      }
      const msgId = sendMessage(db, {
        fromSession,
        toSession,
        repoRoot: detectRepoRoot(),
        body,
      })
      console.log(`Message #${msgId} sent: ${fromSession} -> ${toSession}`)
      return 0
    }

    if (sub === 'read') {
      let sessionId = process.env.POTETO_MODE_SESSION ?? ''
      let includeRead = false
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--session' && rest[i + 1]) {
          sessionId = rest[++i]
        } else if (rest[i] === '--all') {
          includeRead = true
        }
      }
      if (!sessionId) {
        console.error('Usage: poteto-mode board read --session <session-id> [--all]')
        return 1
      }
      const messages = readMessages(db, sessionId, { includeRead, markAsRead: true })
      if (messages.length === 0) {
        console.log('(no messages)')
        return 0
      }
      for (const m of messages) {
        const state = m.read_at ? 'read' : 'new'
        console.log(`[#${m.id} ${state}] ${m.created_at} from=${m.from_session}: ${m.body}`)
      }
      return 0
    }

    console.error('Usage: poteto-mode board <list|send|read> ...')
    return 1
  } finally {
    db.close()
  }
}

function cmdShowDepGraph(args: string[]): number {
  let format: 'ascii' | 'mermaid' | 'html' = 'ascii'
  let includeRefs = false
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--format' && args[i + 1]) {
      const f = args[++i]
      if (f === 'ascii' || f === 'mermaid' || f === 'html') {
        format = f
      } else {
        console.error(`Invalid format: ${f} (expected ascii, mermaid, or html)`)
        return 1
      }
    } else if (args[i] === '--include-refs') {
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
    console.log('OK: all playbooks, internal skills, and references are valid.')
    return 0
  }

  for (const issue of issues) {
    const tag = issue.level === 'error' ? 'ERROR' : 'WARN '
    console.log(`[${tag}] ${issue.message} (${issue.source})`)
  }
  const hasErrors = issues.some((i) => i.level === 'error')
  return hasErrors ? 1 : 0
}

function cmdDoctor(): number {
  const checks = runDoctor()
  for (const c of checks) {
    const tag = c.status.toUpperCase().padEnd(4, ' ')
    console.log(`[${tag}] ${c.name}: ${c.detail}`)
  }
  return checks.some((c) => c.status === 'fail') ? 1 : 0
}

export async function run(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp()
    return 0
  }

  try {
    switch (cmd) {
      case 'start-session':
        return cmdStartSession(rest)
      case 'use-playbook':
        return cmdUsePlaybook(rest)
      case 'archive-session':
        return cmdArchiveSession(rest)
      case 'skills':
        return cmdSkills(rest)
      case 'models':
        return cmdModels(rest)
      case 'board':
        return cmdBoard(rest)
      case 'show-dep-graph':
        return cmdShowDepGraph(rest)
      case 'validate':
        return cmdValidate()
      case 'doctor':
        return cmdDoctor()
      default:
        console.error(`Unknown command: ${cmd}`)
        printHelp()
        return 1
    }
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
}
