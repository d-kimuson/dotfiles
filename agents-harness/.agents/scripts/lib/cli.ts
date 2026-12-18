import { readFileSync, writeFileSync } from 'node:fs'
import { run as runLegacyHarness } from '../../../skills/legacy/legacy-harness/scripts/agent-core/cli.ts'
import { deliverCommands } from './commands.ts'
import { runDoctor } from './doctor.ts'
import { createHandoff } from './handoff.ts'
import { requireCurrentSession } from './session.ts'
import { runSessions } from './sessions.ts'
import {
  formatModelsSummary,
  loadModelsConfig,
  loadTransportDoc,
  lookupRole,
  resolveEnvironment,
} from './models.ts'
import { getModelsConfigPath } from './paths.ts'
import { runRexCli } from './rex/cli.ts'
import { runPlaybooks } from './playbooks/cli.ts'
import { listPlaybookFiles } from './playbooks/playbook.ts'
import {
  listModelInvocableSkills,
  listSkillGroups,
  readSkillContent,
  resolveSkill,
  searchSkills,
} from './skills.ts'
import {
  addExternalSkills,
  checkExternalSkills,
  removeExternalSkills,
  updateExternalSkills,
} from './external-skills.ts'
import { formatSubscriptionsText, loadSubscriptions } from './subscriptions.ts'
import {
  applyLinesToDocument,
  applySessionToDocument,
  DATA_ANCHOR,
  recordLines,
  detectRepo,
  getDashboardUrl,
  loadSessionState,
  localIsoString,
  nextSessionRecord,
  resolveSessionId,
  saveSessionState,
  SESSION_STATUSES,
  type SessionStatus,
  sessionEdit,
  TEMPLATE_PATH,
} from './dashboard.ts'

function printHelp(): void {
  console.log(`ah (agents-harness CLI)

Usage:
  ah load-context
  ah skills search [--group <group>] [query]
  ah skills read <name|group/name>
  ah skills add <owner/repo|git-url> [--skill <name>]... [--all] [--group <group>] [--ref <branch|tag>]
  ah skills outdated [<group/name|group>]...
  ah skills update [<group/name|group>]... [--force]
  ah skills remove <group/name|group>...
  ah commands deliver [--dry-run]
  ah models [role] | --panel <name>
  ah transport [--name]
  ah rex <subcommand> ...
  ah playbooks <subcommand> ...
  ah dashboard
  ah session
  ah sessions [--since <date>] [--until <date>] [--agent <name>]...
  ah dashboard session [<runtime>:<session-id>] [--title <title>] [--status active|waiting|done]
                         [--task <task-id>] [--parent <session-id>] [--model <model>] [--repo <owner/name>] [--cwd <path>] [--url <uri>] [--file <path>]
  ah dashboard put <records.jsonl> [--file <path>]
  ah handoff new [<session-id>]
  ah subscriptions [provider] [--json]
  ah doctor

Extensions:
  ah rex --help
  ah playbooks --help
  ah legacy-harness <subcommand> ...`)
}

function cmdLoadContext(): number {
  const lines: string[] = ['# Context', '']

  const invocableSkills = listModelInvocableSkills()
  lines.push('## Skills (`ah skills read <id>` when the task matches the description)')
  if (invocableSkills.length === 0) {
    lines.push('(none)')
  } else {
    for (const sk of invocableSkills) {
      lines.push(`- **${sk.id}**: ${sk.description}`)
    }
  }
  lines.push('')

  const groups = listSkillGroups()
  lines.push('## Skill Groups (`ah skills search --group <group> [query]`)')
  if (groups.length === 0) {
    lines.push('(none)')
  } else {
    for (const g of groups) {
      lines.push(`- **${g.group}** (${g.count})`)
    }
  }
  lines.push('')

  const env = resolveEnvironment()
  lines.push('## Transport')
  lines.push(`- current: \`${env.transport}\` (\`ah transport\` で SubAgent / IndependentAgent の起動・連携手順を確認)`)
  lines.push('')

  const cfg = loadModelsConfig()
  if (cfg) {
    lines.push('## Model Roles (`ah models <role>`)')
    const availableCore = Object.entries(cfg.roles.core).filter(([, e]) => e.candidates.length > 0)
    const availableFeatured = Object.entries(cfg.roles.featured).filter(
      ([, e]) => e.candidates.length > 0,
    )
    if (availableCore.length > 0) {
      lines.push('### core')
      for (const [role, entry] of availableCore) {
        lines.push(`- **${role}**: ${entry.description}`)
      }
    }
    if (availableFeatured.length > 0) {
      lines.push('### featured')
      for (const [role, entry] of availableFeatured) {
        lines.push(`- **${role}**: ${entry.description}`)
      }
    }
    lines.push('')

    const availablePanels = Object.entries(cfg.panels).filter(([, e]) => e.candidates.length > 0)
    if (availablePanels.length > 0) {
      lines.push('## Model Panels (`ah models --panel <name>`)')
      for (const [panel, entry] of availablePanels) {
        lines.push(`- **${panel}**: ${entry.description}`)
      }
      lines.push('')
    }
  }

  const playbookCount = listPlaybookFiles().length
  if (playbookCount > 0) {
    lines.push('## Playbooks')
    lines.push(`${playbookCount} playbook(s) (\`ah playbooks list\` / \`ah playbooks use <name|id>\`)`)
    lines.push('')
  }

  console.log(lines.join('\n').trimEnd())
  return 0
}

function cmdSkills(args: string[]): number {
  const sub = args[0]
  const rest = args.slice(1)

  if (sub === 'search') {
    let group: string | undefined
    const queryParts: string[] = []
    for (let i = 0; i < rest.length; i++) {
      const cur = rest[i]
      const next = rest[i + 1]
      if (cur === '--group' && next !== undefined) {
        group = next
        i++
      } else if (cur !== undefined) {
        queryParts.push(cur)
      }
    }
    const query = queryParts.join(' ').trim()
    if (!query && !group) {
      console.error('Usage: ah skills search [--group <group>] [query]')
      return 1
    }
    const matches = searchSkills(query, { group })
    if (matches.length === 0) {
      const scope = group ? ` in group "${group}"` : ''
      const qLabel = query ? ` matching "${query}"` : ''
      console.log(`(no skills${qLabel}${scope})`)
      return 0
    }
    for (const sk of matches) {
      console.log(`- **${sk.id}**: ${sk.description}`)
    }
    return 0
  }

  if (sub === 'read' || sub === 'show') {
    const target = rest[0]
    if (!target) {
      console.error('Usage: ah skills read <name|group/name>')
      return 1
    }
    const skill = resolveSkill(target)
    if (!skill) {
      console.error(`Skill not found: "${target}"`)
      return 1
    }
    console.log(`<!-- skill: ${skill.id} (${skill.filePath}) -->`)
    console.log(readSkillContent(skill).trim())
    return 0
  }

  if (sub === 'add') return cmdSkillsAdd(rest)
  if (sub === 'outdated') return cmdSkillsOutdated(rest)
  if (sub === 'update') return cmdSkillsUpdate(rest)
  if (sub === 'remove') return cmdSkillsRemove(rest)

  console.error('Usage: ah skills <search|read|add|outdated|update|remove> ...')
  return 1
}

const SKILLS_ADD_USAGE =
  'Usage: ah skills add <owner/repo|git-url> [--skill <name>]... [--all] [--group <group>] [--ref <branch|tag>]'

function cmdSkillsAdd(args: string[]): number {
  const skills: string[] = []
  let source: string | undefined
  let group: string | undefined
  let ref: string | undefined
  let all = false
  for (let i = 0; i < args.length; i++) {
    const cur = args[i]
    const next = args[i + 1]
    if ((cur === '--skill' || cur === '-s') && next !== undefined) {
      skills.push(next)
      i++
    } else if (cur === '--group' && next !== undefined) {
      group = next
      i++
    } else if (cur === '--ref' && next !== undefined) {
      ref = next
      i++
    } else if (cur === '--all') {
      all = true
    } else if (cur !== undefined && !cur.startsWith('-') && source === undefined) {
      source = cur
    } else {
      console.error(SKILLS_ADD_USAGE)
      return 1
    }
  }
  if (!source) {
    console.error(SKILLS_ADD_USAGE)
    return 1
  }
  const added = addExternalSkills({ source, skills, all, group, ref })
  for (const id of added) console.log(`+ ${id}`)
  return 0
}

function cmdSkillsOutdated(args: string[]): number {
  const states = checkExternalSkills(args)
  for (const s of states) {
    console.log(`${s.status.padEnd(10)} ${s.id} (${s.entry.source}@${s.remoteCommit.slice(0, 7)})`)
  }
  return states.some((s) => s.status !== 'up-to-date') ? 1 : 0
}

function cmdSkillsUpdate(args: string[]): number {
  const force = args.includes('--force')
  const targets = args.filter((a) => a !== '--force')
  const { updated, skipped } = updateExternalSkills({ targets, force })
  for (const id of updated) console.log(`updated   ${id}`)
  for (const s of skipped) {
    const hint = s.status === 'modified' ? 'local changes; pass --force to overwrite' : 'removed upstream'
    console.log(`skipped   ${s.id} (${hint})`)
  }
  if (updated.length === 0 && skipped.length === 0) console.log('(all up to date)')
  return skipped.length > 0 ? 1 : 0
}

function cmdSkillsRemove(args: string[]): number {
  for (const id of removeExternalSkills(args)) console.log(`- ${id}`)
  return 0
}

function cmdCommands(args: string[]): number {
  const sub = args[0]
  const rest = args.slice(1)
  if (sub === 'deliver') {
    const dryRun = rest.includes('--dry-run')
    const results = deliverCommands({ dryRun })
    const prefix = dryRun ? '[dry-run] ' : ''
    for (const r of results) {
      console.log(
        `${prefix}${r.target} (${r.dir}): written=${r.written.length}, unchanged=${r.unchanged.length}, removed=${r.removed.length}`,
      )
      for (const f of r.written) console.log(`  + ${f}`)
      for (const f of r.removed) console.log(`  - ${f}`)
    }
    return 0
  }
  console.error('Usage: ah commands deliver [--dry-run]')
  return 1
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
      console.error('Usage: ah models --panel <panel-name>')
      return 1
    }
    const panel = cfg.panels[panelName]
    if (!panel) {
      console.error(`Panel "${panelName}" not found in models.json`)
      return 1
    }
    console.log(panel.candidates.join('\n'))
    return 0
  }
  const role = args[0]
  if (role) {
    const entry = lookupRole(cfg, role)
    if (!entry) {
      console.error(`Role "${role}" not found in models.json`)
      return 1
    }
    console.log(entry.candidates.join('\n'))
    return 0
  }
  console.log(formatModelsSummary(cfg))
  return 0
}

function cmdTransport(args: string[]): number {
  const env = resolveEnvironment()
  if (args.includes('--name')) {
    console.log(env.transport)
    return 0
  }
  const doc = loadTransportDoc(env.transport)
  if (!doc) {
    console.error(`Transport reference not found for "${env.transport}"`)
    return 1
  }
  console.log(`<!-- transport: ${env.transport} (${doc.filePath}) -->`)
  console.log(doc.content)
  return 0
}

const DASHBOARD_SESSION_USAGE = `Usage: ah dashboard session [<runtime>:<session-id>] [--title <title>] [--status active|waiting|done]
                            [--task <task-id>] [--parent <session-id>] [--model <model>] [--repo <owner/name>] [--cwd <path>] [--url <uri>] [--file <path>]
  <runtime>:<session-id> defaults to the current session (see \`ah session\`). When --parent equals the
  current session id (a SubAgent that shares its parent's id), the id defaults to <parent>/<hash of --title>,
  so pass the same --title on every call. A parent equal to the session's own id is recorded as no parent.
  --url is a URI with a scheme (https://... or a custom scheme such as orca://...) that opens the session.
  Records the session locally and prints the url of the dashboard document with oldText and newText.
  This command does not touch the document at url; update it in one of two ways:
  - The host can replace text in the document: replace oldText with newText. If oldText is not found,
    re-read the document and replace the line containing the session id with the matching line of newText.
  - The host can only overwrite the whole document: save the document to a local file, run this command
    again with --file <path> to update the file in place, and overwrite the document with the file.`

const DASHBOARD_PUT_USAGE = `Usage: ah dashboard put <records.jsonl> [--file <path>]
  Validates plan, task, link and message records (one JSON object per line) and prints the url of the
  dashboard document with each record as a document line. Fields:
    plan:    date (YYYY-MM-DD), goal (one sentence), change?,
             steps [{id, title, type? (task|reply|meeting), taskId?, after? [step ids], critical?, owner? (me|agent),
                     time? (HH:MM or HH:MM-HH:MM), change?}]
    task:    id, number, title, column (todo|doing|human|review|done|archived), description?, today?, tags?, start?, due?,
             links? [{url, label}], log? [{at, author, text}], change?
  change (added|changed) marks a proposal awaiting the user's review; put the record again without it once reviewed.
    link:    id, url, title, source, role (author|edit|review|comment|view), group? (heading shared by related links),
             taskId?, at (ISO 8601)
    message: id, url, source, room, author, mine, text (one-sentence summary), nextAction?, taskId?,
             status? (todo = the user must act (default) | done = handled | none = nothing for the user to do),
             at (ISO 8601)
  column: doing = an agent is working, human = waiting on the user, review = waiting on someone else's review or answer.
  A plan's id is its date. Update the document in one of two ways:
  - The host can replace text in the document: for each line, replace the document line with the same kind
    and id. Insert the remaining lines right after anchor (replace anchor with anchor followed by the lines).
  - The host can only overwrite the whole document: save the document to a local file, run this command
    with --file <path> to update the file in place, and overwrite the document with the file.`

const HANDOFF_USAGE = `Usage: ah handoff new [<session-id>]
  <session-id> defaults to the current session (see \`ah session\`).`

function isHelp(arg: string | undefined): boolean {
  return arg === '-h' || arg === '--help'
}

function cmdSession(args: string[]): number {
  if (isHelp(args[0])) {
    console.log('Usage: ah session\n  Prints <runtime>:<session-id> of the current session.')
    return 0
  }
  const session = requireCurrentSession()
  console.log(`${session.runtime}:${session.id}`)
  return 0
}

function cmdDashboard(args: string[]): number {
  const url = getDashboardUrl()
  if (args[0] === undefined) {
    console.log(`url: ${url ?? '(not configured: set dashboard.url in providers.local.json)'}`)
    console.log(`template: ${TEMPLATE_PATH}`)
    return 0
  }
  if (isHelp(args[0])) {
    console.log(DASHBOARD_SESSION_USAGE)
    return 0
  }
  if (args[0] === 'put') return cmdDashboardPut(url, args.slice(1))
  if (args[0] !== 'session') {
    console.error(DASHBOARD_SESSION_USAGE)
    return 1
  }
  if (args.slice(1).some(isHelp)) {
    console.log(DASHBOARD_SESSION_USAGE)
    return 0
  }
  const explicitId = args[1] !== undefined && !args[1].startsWith('--') ? args[1] : undefined
  const flags = new Map<string, string>()
  for (let i = explicitId ? 2 : 1; i < args.length; i += 2) {
    const key = args[i]
    const value = args[i + 1]
    if (!key?.startsWith('--') || value === undefined) {
      console.error(`Invalid option: ${key ?? ''}`)
      return 1
    }
    flags.set(key.slice(2), value)
  }
  const status = flags.get('status')
  if (status !== undefined && !(SESSION_STATUSES as readonly string[]).includes(status)) {
    console.error(`--status must be one of ${SESSION_STATUSES.join(', ')}`)
    return 1
  }
  const id = resolveSessionId({
    explicitId,
    currentId: () => {
      const session = requireCurrentSession()
      return `${session.runtime}:${session.id}`
    },
    parentSessionId: flags.get('parent'),
    title: flags.get('title'),
  })
  const previous = loadSessionState(id)
  const cwd = flags.get('cwd') ?? process.cwd()
  const next = nextSessionRecord(
    previous,
    {
      id,
      status: status as SessionStatus | undefined,
      title: flags.get('title'),
      model: flags.get('model'),
      repo: flags.get('repo'),
      cwd: flags.get('cwd'),
      url: flags.get('url'),
      taskId: flags.get('task'),
      parentSessionId: flags.get('parent'),
    },
    { now: localIsoString(new Date()), cwd, repo: previous ? null : detectRepo(cwd) },
  )
  saveSessionState(next)
  const file = flags.get('file')
  if (file !== undefined) {
    writeFileSync(file, applySessionToDocument(readFileSync(file, 'utf8'), next))
    console.log(JSON.stringify({ url, file }, null, 2))
    return 0
  }
  console.log(JSON.stringify({ url, ...sessionEdit(previous, next) }, null, 2))
  return 0
}

const SUBSCRIPTIONS_USAGE = `Usage: ah subscriptions [provider] [--json]
  Shows the latest rate limit usage of each subscription, recorded by the statusline and runtime extensions.
  used:     share of the window's limit already consumed
  elapsed:  share of the window's duration already passed
  pace:     used / elapsed. Above 1.0x the limit runs out before the window resets
  observed: age of the record. An old or expired record does not show the current usage
  Providers of \`ah models\` candidates: claude-code:* -> claude-code, antigravity:* -> agy,
  pi:openai-codex/* and codex:* -> codex, pi:opencode-go/* -> opencode-go`

function cmdSubscriptions(args: string[]): number {
  if (args.some(isHelp)) {
    console.log(SUBSCRIPTIONS_USAGE)
    return 0
  }
  const asJson = args.includes('--json')
  const provider = args.find((a) => !a.startsWith('-'))
  const subs = loadSubscriptions({ provider })
  if (asJson) {
    console.log(JSON.stringify(subs, null, 2))
    return 0
  }
  console.log(formatSubscriptionsText(subs))
  return 0
}

function cmdHandoff(args: string[]): number {
  if (isHelp(args[0]) || isHelp(args[1])) {
    console.log(HANDOFF_USAGE)
    return 0
  }
  if (args[0] !== 'new' || (args[1] !== undefined && args[1].startsWith('-'))) {
    console.error(HANDOFF_USAGE)
    return 1
  }
  const sessionId = args[1] ?? requireCurrentSession().id
  console.log(createHandoff(process.cwd(), sessionId, new Date()))
  return 0
}

function cmdDoctor(): number {
  const checks = runDoctor()
  for (const c of checks) {
    const tag = c.status.toUpperCase().padEnd(4, ' ')
    console.log(`[${tag}] ${c.name}: ${c.detail}`)
  }
  return checks.some((c) => c.status === 'fail') ? 1 : 0
}

function cmdDashboardPut(url: string | null, args: string[]): number {
  if (args.some(isHelp)) {
    console.log(DASHBOARD_PUT_USAGE)
    return 0
  }
  const [input, flag, file] = args
  if (input === undefined || (flag !== undefined && (flag !== '--file' || file === undefined)) || args.length > 3) {
    console.error(DASHBOARD_PUT_USAGE)
    return 1
  }
  const lines = recordLines(readFileSync(input === '-' ? 0 : input, 'utf8'))
  if (file !== undefined) {
    writeFileSync(file, applyLinesToDocument(readFileSync(file, 'utf8'), lines))
    console.log(JSON.stringify({ url, file, count: lines.length }, null, 2))
    return 0
  }
  console.log(JSON.stringify({ url, anchor: DATA_ANCHOR, lines }, null, 2))
  return 0
}

export async function run(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp()
    return 0
  }

  try {
    switch (cmd) {
      case 'load-context':
        return cmdLoadContext()
      case 'skills':
        return cmdSkills(rest)
      case 'commands':
        return cmdCommands(rest)
      case 'models':
        return cmdModels(rest)
      case 'transport':
        return cmdTransport(rest)
      case 'rex':
        return await runRexCli(rest)
      case 'subscriptions':
        return cmdSubscriptions(rest)
      case 'dashboard':
        return cmdDashboard(rest)
      case 'handoff':
        return cmdHandoff(rest)
      case 'session':
        return cmdSession(rest)
      case 'sessions':
        return runSessions(rest)
      case 'doctor':
        return cmdDoctor()
      case 'playbooks':
        return runPlaybooks(rest)
      case 'legacy-harness':
        return await runLegacyHarness(rest)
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
