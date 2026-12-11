import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SKILLS_DIR } from './paths.ts'
import { parseYaml } from './yaml.ts'

export interface SkillMeta {
  name: string
  group: string
  id: string
  description: string
  modelInvocable: boolean
  command: string | null
  filePath: string
}

interface ParsedFrontmatter {
  name?: string
  description?: string
  modelInvocable?: boolean
  command?: boolean | string
}

export function parseSkillFrontmatter(content: string): ParsedFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match || !match[1]) return {}
  try {
    const parsed = parseYaml(match[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>
      const rawCommand = rec.command
      const command =
        typeof rawCommand === 'boolean'
          ? rawCommand
          : typeof rawCommand === 'string' && rawCommand.trim().length > 0
            ? rawCommand.trim()
            : undefined
      return {
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : undefined,
        description: typeof rec.description === 'string' ? rec.description.trim() : undefined,
        modelInvocable: rec['model-invocable'] === true,
        command,
      }
    }
  } catch {
    // fallback to empty metadata
  }
  return {}
}

export interface ListSkillsOptions {
  skillsDir?: string
  group?: string
}

export const EXTERNAL_GROUP_DIR = 'external'

interface GroupDir {
  group: string
  dir: string
}

const listGroupDirs = (root: string): GroupDir[] => {
  const groups: GroupDir[] = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = join(root, entry.name)
    if (entry.name === EXTERNAL_GROUP_DIR) {
      for (const ext of readdirSync(dir, { withFileTypes: true })) {
        if (!ext.isDirectory() || ext.name.startsWith('.')) continue
        groups.push({ group: ext.name, dir: join(dir, ext.name) })
      }
      continue
    }
    groups.push({ group: entry.name, dir })
  }
  return groups
}

export function listSkills(opts: ListSkillsOptions = {}): SkillMeta[] {
  const root = opts.skillsDir ?? SKILLS_DIR
  if (!existsSync(root)) return []

  const results: SkillMeta[] = []
  for (const { group, dir: groupDir } of listGroupDirs(root)) {
    if (opts.group && group !== opts.group) continue

    for (const skillEntry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!skillEntry.isDirectory()) continue
      if (skillEntry.name.startsWith('.')) continue

      const skillFile = join(groupDir, skillEntry.name, 'SKILL.md')
      if (!existsSync(skillFile)) continue

      const raw = readFileSync(skillFile, 'utf8')
      const fm = parseSkillFrontmatter(raw)
      const name = fm.name || skillEntry.name
      const command =
        fm.command === true ? name : typeof fm.command === 'string' ? fm.command : null

      results.push({
        name,
        group,
        id: `${group}/${name}`,
        description: fm.description || '',
        modelInvocable: fm.modelInvocable === true,
        command,
        filePath: skillFile,
      })
    }
  }

  return results.sort((a, b) => a.id.localeCompare(b.id))
}

export function listModelInvocableSkills(opts: ListSkillsOptions = {}): SkillMeta[] {
  return listSkills(opts).filter((s) => s.modelInvocable)
}

export interface SkillGroupSummary {
  group: string
  count: number
}

export function listSkillGroups(opts: { skillsDir?: string } = {}): SkillGroupSummary[] {
  const counts = new Map<string, number>()
  for (const sk of listSkills({ skillsDir: opts.skillsDir })) {
    counts.set(sk.group, (counts.get(sk.group) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => a.group.localeCompare(b.group))
}

export function resolveSkill(nameOrId: string, opts: ListSkillsOptions = {}): SkillMeta | null {
  const cleaned = nameOrId
    .trim()
    .replace(/^internal-skills\//, '')
    .replace(/\/SKILL\.md$/, '')
  if (!cleaned) return null

  const all = listSkills(opts)
  const byId = all.find((s) => s.id === cleaned)
  if (byId) return byId

  const byName = all.find((s) => s.name === cleaned)
  return byName ?? null
}

export function resolveSkillPath(nameOrId: string, opts: ListSkillsOptions = {}): string | null {
  return resolveSkill(nameOrId, opts)?.filePath ?? null
}

export function searchSkills(query: string, opts: ListSkillsOptions = {}): SkillMeta[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const candidates = listSkills(opts)
  if (terms.length === 0) return candidates

  return candidates.filter((skill) => {
    const body = readFileSync(skill.filePath, 'utf8').toLowerCase()
    const haystack = `${skill.id.toLowerCase()}\n${skill.description.toLowerCase()}\n${body}`
    return terms.every((term) => haystack.includes(term))
  })
}

export function readSkillContent(skill: SkillMeta): string {
  return readFileSync(skill.filePath, 'utf8')
}
