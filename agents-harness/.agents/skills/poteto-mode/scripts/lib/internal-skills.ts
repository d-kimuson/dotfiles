import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { INTERNAL_SKILLS_DIR } from './paths.ts'
import { parseYaml } from './yaml.ts'

export interface InternalSkillMeta {
  name: string
  description: string
  filePath: string
}

function parseFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return {}
  try {
    const parsed = parseYaml(match[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>
      return {
        name: typeof rec.name === 'string' ? rec.name.trim() : undefined,
        description: typeof rec.description === 'string' ? rec.description.trim() : undefined,
      }
    }
  } catch {
    // fallback to empty metadata
  }
  return {}
}

export function listInternalSkills(): InternalSkillMeta[] {
  if (!existsSync(INTERNAL_SKILLS_DIR)) return []
  const results: InternalSkillMeta[] = []
  for (const entry of readdirSync(INTERNAL_SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const skillFile = join(INTERNAL_SKILLS_DIR, entry.name, 'SKILL.md')
    if (!existsSync(skillFile)) continue
    const raw = readFileSync(skillFile, 'utf8')
    const fm = parseFrontmatter(raw)
    results.push({
      name: fm.name || entry.name,
      description: fm.description || '',
      filePath: skillFile,
    })
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

export function resolveInternalSkillPath(name: string): string | null {
  const cleaned = name.replace(/^internal-skills\//, '').replace(/\/SKILL\.md$/, '')
  const direct = join(INTERNAL_SKILLS_DIR, cleaned, 'SKILL.md')
  if (existsSync(direct)) return direct
  const found = listInternalSkills().find((s) => s.name === cleaned)
  return found ? found.filePath : null
}

export function searchInternalSkills(query: string): InternalSkillMeta[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (terms.length === 0) return listInternalSkills()

  return listInternalSkills().filter((skill) => {
    const body = readFileSync(skill.filePath, 'utf8').toLowerCase()
    const haystack = `${skill.name.toLowerCase()}\n${skill.description.toLowerCase()}\n${body}`
    return terms.every((term) => haystack.includes(term))
  })
}
