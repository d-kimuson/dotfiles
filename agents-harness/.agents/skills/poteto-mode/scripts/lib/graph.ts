import { listInternalSkills } from './internal-skills.ts'
import type { Playbook } from './playbook.ts'

export interface DepGraphOptions {
  includeRefs?: boolean
}

export function renderDepGraphAscii(
  playbooks: Playbook[],
  opts: DepGraphOptions = {},
): string {
  const byName = new Map(playbooks.map((p) => [p.name, p]))
  const skillNames = new Set(listInternalSkills().map((s) => s.name))
  const lines: string[] = []

  for (const pb of playbooks) {
    lines.push(`${pb.name} (${pb.description || 'no description'})`)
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
          const exists = byName.has(dep.playbook) ? '' : ' [MISSING]'
          lines.push(`  --[playbook${whenTag}]--> ${dep.playbook}${exists}`)
        } else if (dep.type === 'skill') {
          const exists = skillNames.has(dep.skill) ? '' : ' [MISSING]'
          lines.push(`  --[skill${whenTag}]--> internal-skills/${dep.skill}${exists}`)
        } else if (dep.type === 'agent') {
          const mode = dep.worktree ? 'worktree' : 'shared'
          const ro = dep.readonly ? '/ro' : ''
          const role = dep.role ?? 'default'
          if (dep.playbook) {
            const exists = byName.has(dep.playbook) ? '' : ' [MISSING]'
            lines.push(`  --[agent:${role}/${mode}${ro}${whenTag}]--> ${dep.playbook}${exists}`)
          } else if (dep.skill) {
            const exists = skillNames.has(dep.skill) ? '' : ' [MISSING]'
            lines.push(
              `  --[agent:${role}/${mode}${ro}${whenTag}]--> internal-skills/${dep.skill}${exists}`,
            )
          } else {
            const summary = (dep.content ?? '').split('\n')[0].slice(0, 48)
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
    `${prefix}_${name.replace(/[^a-zA-Z0-9_]/g, '_')}`
  const escapeLabel = (s: string) => s.replace(/"/g, "'")

  lines.push('  subgraph Playbooks')
  for (const pb of playbooks) {
    lines.push(`    ${safeId('pb', pb.name)}["${pb.name}"]`)
  }
  lines.push('  end')

  const skills = listInternalSkills()
  if (skills.length > 0) {
    lines.push('  subgraph InternalSkills')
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
    const fromId = safeId('pb', pb.name)
    for (const todo of pb.todos) {
      if (todo.type === 'playbook') {
        const arrow = todo.when ? '-.->' : '-->'
        const label = todo.when ? `playbook: ${escapeLabel(todo.when)}` : 'playbook'
        lines.push(`  ${fromId} ${arrow}|"${label}"| ${safeId('pb', todo.playbook)}`)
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
            `  ${fromId} -.->|"agent:${role} (${mode}${ro})${whenPart}"| ${safeId('pb', todo.playbook)}`,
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
  const byName = new Map(playbooks.map((p) => [p.name, p]))
  const skills = listInternalSkills()
  const skillByName = new Map(skills.map((s) => [s.name, s]))

  const pbModules = playbooks.map((pb) => {
    const relPath = pb.filePath.includes('/playbooks/')
      ? `playbooks/${pb.filePath.split('/playbooks/')[1]}`
      : pb.name
    return {
      id: `pb:${pb.name}`,
      name: pb.name,
      path: relPath,
      layer: 'Playbook',
      tags: ['Playbook'],
      description: pb.description || undefined,
    }
  })

  const skillModules = skills.map((sk) => ({
    id: `sk:${sk.name}`,
    name: sk.name,
    path: `internal-skills/${sk.name}/SKILL.md`,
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
      if (todo.type === 'playbook' && byName.has(todo.playbook)) {
        edgeIdx++
        pbAndSkillDeps.push({
          id: `e-${edgeIdx}`,
          from: `pb:${pb.name}`,
          to: `pb:${todo.playbook}`,
          contract: todo.when ? `playbook (条件: ${todo.when})` : 'playbook',
          description: todo.when ? `条件: ${todo.when}` : '同一セッションで連鎖実行',
        })
      } else if (todo.type === 'skill' && skillByName.has(todo.skill)) {
        edgeIdx++
        pbAndSkillDeps.push({
          id: `e-${edgeIdx}`,
          from: `pb:${pb.name}`,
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
        if (todo.playbook && byName.has(todo.playbook)) {
          edgeIdx++
          pbAndSkillDeps.push({
            id: `e-${edgeIdx}`,
            from: `pb:${pb.name}`,
            to: `pb:${todo.playbook}`,
            contract,
            description: todo.when ? `条件: ${todo.when}` : undefined,
          })
        } else if (todo.skill && skillByName.has(todo.skill)) {
          edgeIdx++
          pbAndSkillDeps.push({
            id: `e-${edgeIdx}`,
            from: `pb:${pb.name}`,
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
            from: `pb:${pb.name}`,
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
        from: `pb:${pb.name}`,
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
  <title>poteto-mode 依存関係グラフ</title>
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
  <dpk-app lang="ja" storage-key="poteto-mode-dependency-graph" page-nav="sidebar-wide">
    <script type="application/json">
      { "title": "poteto-mode 依存関係グラフ" }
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
