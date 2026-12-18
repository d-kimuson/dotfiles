import { listSkills } from '../skills.ts'
import { lookupPlaybook, type Playbook } from './playbook.ts'

export interface DepGraphOptions {
  readonly includeRefs?: boolean
  readonly skillNames?: ReadonlySet<string>
}

export function renderDepGraphAscii(
  playbooks: Playbook[],
  opts: DepGraphOptions = {},
): string {
  const skillNames = opts.skillNames ?? new Set(listSkills().map((s) => s.name))
  const lines: string[] = []
  const describeTarget = (ref: string, fromId: string): string => {
    const found = lookupPlaybook(playbooks, ref, fromId)
    if (found.playbook) return found.playbook.id
    if (found.ambiguous.length > 0) {
      return `${ref} [AMBIGUOUS: ${found.ambiguous.map((p) => p.id).join(', ')}]`
    }
    return `${ref} [MISSING]`
  }

  for (const pb of playbooks) {
    lines.push(`${pb.id} (${pb.description || 'no description'})`)
    if (pb.references.length > 0 && opts.includeRefs !== false) {
      lines.push(`  refs: ${pb.references.join(', ')}`)
    }
    const deps = pb.todos.filter((t) => t.type !== 'plain')
    if (deps.length === 0) {
      lines.push('  (leaf playbook)')
    } else {
      for (const dep of deps) {
        const whenTag = dep.when ? ` when(${dep.when})` : ''
        if (dep.type === 'playbook') {
          lines.push(`  --[playbook${whenTag}]--> ${describeTarget(dep.playbook, pb.id)}`)
        } else if (dep.type === 'skill') {
          const exists = skillNames.has(dep.skill) ? '' : ' [MISSING]'
          lines.push(`  --[skill${whenTag}]--> skill:${dep.skill}${exists}`)
        } else if (dep.type === 'agent') {
          const mode = dep.worktree ? 'worktree' : 'shared'
          const ro = dep.readonly ? '/ro' : ''
          const role = dep.role ?? 'default'
          if (dep.playbook) {
            lines.push(
              `  --[agent:${role}/${mode}${ro}${whenTag}]--> ${describeTarget(dep.playbook, pb.id)}`,
            )
          } else if (dep.skill) {
            const exists = skillNames.has(dep.skill) ? '' : ' [MISSING]'
            lines.push(
              `  --[agent:${role}/${mode}${ro}${whenTag}]--> skill:${dep.skill}${exists}`,
            )
          } else {
            const summary = ((dep.content ?? '').split('\n')[0] ?? '').slice(0, 48)
            lines.push(`  --[agent:${role}/${mode}${ro}${whenTag}]--> (adhoc: ${summary})`)
          }
        }
      }
    }
  }

  return lines.join('\n')
}

export function renderDepGraphMermaid(
  playbooks: Playbook[],
  opts: DepGraphOptions = {},
): string {
  const lines: string[] = ['flowchart LR']
  const safeId = (prefix: string, name: string) =>
    `${prefix}_${[...name]
      .map((ch) => (/[A-Za-z0-9]/.test(ch) ? ch : `_${ch.codePointAt(0)!.toString(16)}_`))
      .join('')}`
  const escapeLabel = (s: string) => s.replace(/"/g, "'")

  const resolveId = (ref: string, fromId: string): string =>
    lookupPlaybook(playbooks, ref, fromId).playbook?.id ?? ref

  lines.push('  subgraph Playbooks')
  for (const pb of playbooks) {
    lines.push(`    ${safeId('pb', pb.id)}["${escapeLabel(pb.id)}"]`)
  }
  lines.push('  end')

  const skills = listSkills()
  if (skills.length > 0) {
    lines.push('  subgraph Skills')
    for (const sk of skills) {
      lines.push(`    ${safeId('sk', sk.name)}[["${sk.name}"]]`)
    }
    lines.push('  end')
  }

  if (opts.includeRefs) {
    const allRefs = new Set<string>()
    for (const pb of playbooks) {
      for (const ref of pb.references) {
        if (!ref.startsWith('internal-skills/')) allRefs.add(ref)
      }
    }
    if (allRefs.size > 0) {
      lines.push('  subgraph References')
      for (const ref of [...allRefs].sort()) {
        lines.push(`    ${safeId('ref', ref)}(["${ref}"])`)
      }
      lines.push('  end')
    }
  }

  for (const pb of playbooks) {
    const fromId = safeId('pb', pb.id)
    for (const todo of pb.todos) {
      if (todo.type === 'playbook') {
        const arrow = todo.when ? '-.->' : '-->'
        const label = todo.when ? `playbook: ${escapeLabel(todo.when)}` : 'playbook'
        lines.push(`  ${fromId} ${arrow}|"${label}"| ${safeId('pb', resolveId(todo.playbook, pb.id))}`)
      } else if (todo.type === 'skill') {
        const arrow = todo.when ? '-.->' : '-->'
        const label = todo.when ? `skill: ${escapeLabel(todo.when)}` : 'skill'
        lines.push(`  ${fromId} ${arrow}|"${label}"| ${safeId('sk', todo.skill)}`)
      } else if (todo.type === 'agent') {
        const mode = todo.worktree ? 'worktree' : 'shared'
        const ro = todo.readonly ? ',ro' : ''
        const role = todo.role ?? 'default'
        const whenPart = todo.when ? ` | ${escapeLabel(todo.when)}` : ''
        if (todo.playbook) {
          lines.push(
            `  ${fromId} -.->|"agent:${role} (${mode}${ro})${whenPart}"| ${safeId('pb', resolveId(todo.playbook, pb.id))}`,
          )
        } else if (todo.skill) {
          lines.push(
            `  ${fromId} -.->|"agent:${role} (${mode}${ro})${whenPart}"| ${safeId('sk', todo.skill)}`,
          )
        }
      }
    }
    for (const ref of pb.references) {
      if (ref.startsWith('internal-skills/')) {
        const skName = ref.replace(/^internal-skills\//, '')
        lines.push(`  ${fromId} -.->|skill-ref| ${safeId('sk', skName)}`)
      } else if (opts.includeRefs) {
        lines.push(`  ${fromId} -.->|ref| ${safeId('ref', ref)}`)
      }
    }
  }

  return lines.join('\n')
}

const DPK_VERSION = '0.5.1'

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data, null, 2).replace(/<\//g, '<\\/')
}

export function renderDepGraphHtml(playbooks: Playbook[]): string {
  const skills = listSkills()
  const skillByName = new Map(skills.map((s) => [s.name, s]))
  const resolvePlaybook = (ref: string, fromId: string): Playbook | null =>
    lookupPlaybook(playbooks, ref, fromId).playbook

  const pbModules = playbooks.map((pb) => {
    return {
      id: `pb:${pb.id}`,
      name: pb.id,
      path: `playbooks/${pb.file}`,
      layer: 'Playbook',
      tags: ['Playbook'],
      description: pb.description || undefined,
    }
  })

  const skillModules = skills.map((sk) => ({
    id: `sk:${sk.name}`,
    name: sk.name,
    path: `skills/${sk.id}/SKILL.md`,
    layer: 'Internal Skill',
    tags: ['Internal Skill'],
    description: sk.description || undefined,
  }))

  const pbAndSkillDeps: {
    id: string
    from: string
    to: string
    contract: string
    description?: string
  }[] = []
  let edgeIdx = 0

  for (const pb of playbooks) {
    for (const todo of pb.todos) {
      let target: Playbook | null = null
      if ((todo.type === 'playbook' || todo.type === 'agent') && todo.playbook) {
        target = resolvePlaybook(todo.playbook, pb.id)
      }
      if (todo.type === 'playbook' && target) {
        edgeIdx++
        pbAndSkillDeps.push({
          id: `e-${edgeIdx}`,
          from: `pb:${pb.id}`,
          to: `pb:${target.id}`,
          contract: todo.when ? `playbook (条件: ${todo.when})` : 'playbook',
          description: todo.when ? `条件: ${todo.when}` : '同一セッションで連鎖実行',
        })
      } else if (todo.type === 'skill' && skillByName.has(todo.skill)) {
        edgeIdx++
        pbAndSkillDeps.push({
          id: `e-${edgeIdx}`,
          from: `pb:${pb.id}`,
          to: `sk:${todo.skill}`,
          contract: todo.when ? `skill (条件: ${todo.when})` : 'skill',
          description: todo.when ? `条件: ${todo.when}` : 'internal-skill を実行',
        })
      } else if (todo.type === 'agent') {
        const mode = todo.worktree ? 'worktree' : 'shared'
        const ro = todo.readonly ? ', readonly' : ''
        const role = todo.role ?? 'default'
        const contract = todo.when
          ? `agent:${role} (${mode}${ro}) / ${todo.when}`
          : `agent:${role} (${mode}${ro})`
        if (target) {
          edgeIdx++
          pbAndSkillDeps.push({
            id: `e-${edgeIdx}`,
            from: `pb:${pb.id}`,
            to: `pb:${target.id}`,
            contract,
            description: todo.when ? `条件: ${todo.when}` : undefined,
          })
        } else if (todo.skill && skillByName.has(todo.skill)) {
          edgeIdx++
          pbAndSkillDeps.push({
            id: `e-${edgeIdx}`,
            from: `pb:${pb.id}`,
            to: `sk:${todo.skill}`,
            contract,
            description: todo.when ? `条件: ${todo.when}` : undefined,
          })
        }
      }
    }
    for (const ref of pb.references) {
      if (ref.startsWith('internal-skills/')) {
        const skName = ref.replace(/^internal-skills\//, '')
        if (skillByName.has(skName)) {
          edgeIdx++
          pbAndSkillDeps.push({
            id: `e-${edgeIdx}`,
            from: `pb:${pb.id}`,
            to: `sk:${skName}`,
            contract: 'skill-ref',
          })
        }
      }
    }
  }

  const refSet = new Set<string>()
  for (const pb of playbooks) {
    for (const ref of pb.references) {
      if (!ref.startsWith('internal-skills/')) refSet.add(ref)
    }
  }

  const refModules = [...refSet].sort().map((ref) => {
    const isPrinciple = ref.startsWith('principles/')
    const label = isPrinciple ? 'Principle' : 'Knowledge'
    return {
      id: `ref:${ref}`,
      name: ref.replace(/^(principles|knowledge)\//, ''),
      path: `references/${ref}.md`,
      layer: label,
      tags: [label],
    }
  })

  const allDeps = [...pbAndSkillDeps]
  for (const pb of playbooks) {
    for (const ref of pb.references) {
      if (ref.startsWith('internal-skills/')) continue
      edgeIdx++
      allDeps.push({
        id: `e-${edgeIdx}`,
        from: `pb:${pb.id}`,
        to: `ref:${ref}`,
        contract: 'reference',
      })
    }
  }

  const playbooksAndSkillsData = {
    modules: [...pbModules, ...skillModules],
    dependencies: pbAndSkillDeps,
  }

  const fullData = {
    modules: [...pbModules, ...skillModules, ...refModules],
    dependencies: allDeps,
  }

  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Playbook 依存関係グラフ</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
    }
    dpk-app {
      display: block;
      width: 100%;
      height: 100vh;
    }
  </style>
  <script type="module" src="https://cdn.jsdelivr.net/npm/dev-process-kit@${DPK_VERSION}/dist/index.js"></script>
</head>
<body>
  <dpk-app lang="ja" storage-key="playbook-dependency-graph" page-nav="sidebar-wide">
    <script type="application/json">
      { "title": "Playbook 依存関係グラフ" }
    </script>

    <dpk-page lang="ja" name="playbooks" label="Playbook × Skill">
      <dpk-board-dependency-graph heading="Playbook / Internal Skill 間の依存関係">
        <script type="application/json">
${safeJsonForScript(playbooksAndSkillsData)}
        </script>
      </dpk-board-dependency-graph>
    </dpk-page>

    <dpk-page lang="ja" name="all" label="全体 (+ Reference)">
      <dpk-board-dependency-graph heading="Playbook・Internal Skill・Principle・Knowledge 全体依存関係">
        <script type="application/json">
${safeJsonForScript(fullData)}
        </script>
      </dpk-board-dependency-graph>
    </dpk-page>
  </dpk-app>
</body>
</html>
`
}
