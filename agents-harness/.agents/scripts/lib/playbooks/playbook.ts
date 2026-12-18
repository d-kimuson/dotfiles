import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative } from 'node:path'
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
  id: string
  name: string
  description: string
  references: string[]
  todos: TodoItem[]
  prompt: string
  filePath: string
  file: string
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

export function resolvePlaybooksDir(opts: PlaybookDirOptions = {}): string {
  return opts.playbooksDir ?? PLAYBOOKS_DIR
}

export function listPlaybookFiles(opts: PlaybookDirOptions = {}): string[] {
  return collectYamlFiles(resolvePlaybooksDir(opts))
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

function relativePlaybookFile(filePath: string, rootDir: string): string {
  return relative(rootDir, filePath).replace(/\\/g, '/')
}

function playbookId(filePath: string, rootDir: string): string {
  return relativePlaybookFile(filePath, rootDir).replace(/\.(ya?ml)$/, '')
}

export function parsePlaybookFile(
  filePath: string,
  opts: PlaybookDirOptions = {},
): Playbook {
  const raw = readFileSync(filePath, 'utf8')
  const parsed = asRecord(parseYaml(raw), filePath)
  const rootDir = opts.playbooksDir ?? dirname(filePath)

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
    id: playbookId(filePath, rootDir),
    name,
    description,
    references,
    todos,
    prompt,
    filePath,
    file: relativePlaybookFile(filePath, rootDir),
  }
}

export function loadAllPlaybooks(opts: PlaybookDirOptions = {}): Playbook[] {
  const playbooksDir = resolvePlaybooksDir(opts)
  return listPlaybookFiles({ playbooksDir }).map((fp) =>
    parsePlaybookFile(fp, { playbooksDir }),
  )
}

export interface PlaybookLookup {
  readonly playbook: Playbook | null
  readonly ambiguous: readonly Playbook[]
}

function dirOf(id: string): string {
  const slash = id.lastIndexOf('/')
  return slash === -1 ? '' : id.slice(0, slash)
}

// id (playbook ディレクトリからの相対パス) を優先し、省略された参照は同じ階層、
// それでもなければ一意な name に解決する。
export function lookupPlaybook(
  playbooks: readonly Playbook[],
  ref: string,
  fromId?: string,
): PlaybookLookup {
  const exact = playbooks.find((p) => p.id === ref)
  if (exact) return { playbook: exact, ambiguous: [] }

  if (fromId && !ref.includes('/')) {
    const dir = dirOf(fromId)
    if (dir) {
      const sibling = playbooks.find((p) => p.id === `${dir}/${ref}`)
      if (sibling) return { playbook: sibling, ambiguous: [] }
    }
  }

  const byName = playbooks.filter((p) => p.name === ref)
  if (byName.length === 1 && byName[0]) return { playbook: byName[0], ambiguous: [] }
  return { playbook: null, ambiguous: byName }
}

export function loadPlaybookByName(
  name: string,
  opts: PlaybookDirOptions = {},
): Playbook | null {
  return lookupPlaybook(loadAllPlaybooks(opts), name).playbook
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
