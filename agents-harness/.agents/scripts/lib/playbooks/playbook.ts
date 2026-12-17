import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { PLAYBOOKS_DIR, SHARED_REFERENCES_DIR } from '../paths.ts'
import { resolveSkillPath } from '../skills.ts'
import { parseYaml, type YamlValue } from '../yaml.ts'

export type TodoItem =
  | { type: 'plain'; content: string }
  | { type: 'playbook'; playbook: string; when?: string }
  | { type: 'skill'; skill: string; when?: string }
  | {
      type: 'agent'
      playbook?: string
      skill?: string
      content?: string
      role?: string
      worktree?: boolean
      readonly?: boolean
      when?: string
    }

export interface Playbook {
  name: string
  description: string
  references: string[]
  todos: TodoItem[]
  prompt: string
  filePath: string
}

export interface ResolvedReference {
  name: string
  filePath: string
  content: string
}

export interface PlaybookDirOptions {
  readonly playbooksDir?: string
}

function collectYamlFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectYamlFiles(fullPath))
    } else if (entry.isFile() && (entry.name.endsWith('.yaml') || entry.name.endsWith('.yml'))) {
      results.push(fullPath)
    }
  }
  return results.sort()
}

export function listPlaybookFiles(opts: PlaybookDirOptions = {}): string[] {
  return collectYamlFiles(opts.playbooksDir ?? PLAYBOOKS_DIR)
}

function asRecord(val: YamlValue, label: string): Record<string, YamlValue> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    throw new Error(`${label} must be a YAML mapping`)
  }
  return val as Record<string, YamlValue>
}

function optionalString(val: YamlValue | undefined): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined
}

export function parsePlaybookFile(filePath: string): Playbook {
  const raw = readFileSync(filePath, 'utf8')
  const parsed = asRecord(parseYaml(raw), filePath)

  const name =
    typeof parsed.name === 'string' && parsed.name.trim()
      ? parsed.name.trim()
      : basename(filePath, extname(filePath))
  const description = typeof parsed.description === 'string' ? parsed.description.trim() : ''

  const references: string[] = Array.isArray(parsed.references)
    ? parsed.references.filter((r): r is string => typeof r === 'string')
    : []

  const todos: TodoItem[] = []
  if (Array.isArray(parsed.todos)) {
    for (const entry of parsed.todos) {
      const obj = asRecord(entry, `${filePath} todo item`)
      const type = obj.type
      if (type === 'plain') {
        todos.push({ type: 'plain', content: String(obj.content ?? '') })
      } else if (type === 'playbook') {
        todos.push({
          type: 'playbook',
          playbook: String(obj.playbook ?? ''),
          when: optionalString(obj.when),
        })
      } else if (type === 'skill') {
        todos.push({
          type: 'skill',
          skill: String(obj.skill ?? ''),
          when: optionalString(obj.when),
        })
      } else if (type === 'agent' || type === 'subagent' || type === 'independent-agent') {
        const defaultWorktree = type === 'independent-agent'
        todos.push({
          type: 'agent',
          playbook: optionalString(obj.playbook),
          skill: optionalString(obj.skill),
          content: typeof obj.content === 'string' ? obj.content.trim() : undefined,
          role: optionalString(obj.role),
          worktree: typeof obj.worktree === 'boolean' ? obj.worktree : defaultWorktree,
          readonly: typeof obj.readonly === 'boolean' ? obj.readonly : false,
          when: optionalString(obj.when),
        })
      } else {
        throw new Error(`${filePath}: unknown todo type "${String(type)}"`)
      }
    }
  }

  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : ''

  return {
    name,
    description,
    references,
    todos,
    prompt,
    filePath,
  }
}

export function loadAllPlaybooks(opts: PlaybookDirOptions = {}): Playbook[] {
  return listPlaybookFiles(opts).map((fp) => parsePlaybookFile(fp))
}

export function loadPlaybookByName(
  name: string,
  opts: PlaybookDirOptions = {},
): Playbook | null {
  const all = loadAllPlaybooks(opts)
  return all.find((p) => p.name === name) ?? null
}

export function resolveReferencePath(refName: string): string | null {
  if (refName.startsWith('internal-skills/') || refName.startsWith('skills/')) {
    const cleaned = refName.replace(/^(internal-skills|skills)\//, '')
    return resolveSkillPath(cleaned)
  }
  const normalized = refName.replace(/\.md$/, '')
  const candidates = [
    join(SHARED_REFERENCES_DIR, `${normalized}.md`),
    join(SHARED_REFERENCES_DIR, 'transports', `${normalized}.md`),
    join(SHARED_REFERENCES_DIR, 'principles', `${normalized}.md`),
    join(SHARED_REFERENCES_DIR, 'knowledge', `${normalized}.md`),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function loadReference(refName: string): ResolvedReference | null {
  const filePath = resolveReferencePath(refName)
  if (!filePath) return null
  return {
    name: refName,
    filePath,
    content: readFileSync(filePath, 'utf8').trim(),
  }
}
