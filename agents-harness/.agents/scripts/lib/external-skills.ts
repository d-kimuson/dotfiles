import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { SKILLS_DIR } from './paths.ts'
import { EXTERNAL_GROUP_DIR } from './skills.ts'

export interface LockEntry {
  readonly source: string
  readonly ref?: string
  readonly path: string
  readonly commit: string
  readonly treeSha: string
  readonly updatedAt: string
}

export interface Lock {
  readonly version: 1
  readonly skills: Readonly<Record<string, LockEntry>>
}

export interface ExternalSkillsOptions {
  readonly skillsDir?: string
}

const externalDir = (opts: ExternalSkillsOptions): string =>
  join(opts.skillsDir ?? SKILLS_DIR, EXTERNAL_GROUP_DIR)

const lockPath = (opts: ExternalSkillsOptions): string =>
  join(externalDir(opts), 'skills-lock.json')

const skillDir = (id: string, opts: ExternalSkillsOptions): string => join(externalDir(opts), id)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isLockEntry = (v: unknown): v is LockEntry =>
  isRecord(v) &&
  typeof v.source === 'string' &&
  (v.ref === undefined || typeof v.ref === 'string') &&
  typeof v.path === 'string' &&
  typeof v.commit === 'string' &&
  typeof v.treeSha === 'string' &&
  typeof v.updatedAt === 'string'

export const parseLock = (raw: unknown): Lock => {
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.skills)) {
    throw new Error('external skills lock: expected { version: 1, skills: {...} }')
  }
  for (const [id, entry] of Object.entries(raw.skills)) {
    if (!isLockEntry(entry)) throw new Error(`external skills lock: invalid entry "${id}"`)
  }
  return raw as unknown as Lock
}

export const serializeLock = (lock: Lock): string => {
  const skills = Object.fromEntries(
    Object.keys(lock.skills)
      .sort()
      .map((id) => [id, lock.skills[id]]),
  )
  return `${JSON.stringify({ version: 1, skills }, null, 2)}\n`
}

export const loadLock = (opts: ExternalSkillsOptions = {}): Lock => {
  const path = lockPath(opts)
  if (!existsSync(path)) return { version: 1, skills: {} }
  return parseLock(JSON.parse(readFileSync(path, 'utf8')))
}

const saveLock = (lock: Lock, opts: ExternalSkillsOptions): void => {
  mkdirSync(externalDir(opts), { recursive: true })
  writeFileSync(lockPath(opts), serializeLock(lock))
}

export const sourceUrl = (source: string): string =>
  /^[\w.-]+\/[\w.-]+$/.test(source) ? `https://github.com/${source}.git` : source

export const defaultGroup = (source: string): string | null => {
  const match = source.match(/^([\w.-]+)\/[\w.-]+$/)
  return match?.[1] ?? null
}

// Same object id git assigns to the directory, so it matches the upstream tree SHA.
export const gitTreeSha = (dir: string): string | null => {
  const entries: { name: string; sortKey: string; mode: string; sha: Buffer }[] = []
  for (const name of readdirSync(dir)) {
    if (IGNORED_FILES.includes(name)) continue
    const full = join(dir, name)
    const st = lstatSync(full)
    if (st.isDirectory()) {
      const sha = gitTreeSha(full)
      if (sha) entries.push({ name, sortKey: `${name}/`, mode: '40000', sha: Buffer.from(sha, 'hex') })
      continue
    }
    const content = st.isSymbolicLink() ? Buffer.from(readlinkSync(full)) : readFileSync(full)
    const mode = st.isSymbolicLink() ? '120000' : st.mode & 0o100 ? '100755' : '100644'
    entries.push({ name, sortKey: name, mode, sha: hashObject('blob', content) })
  }
  if (entries.length === 0) return null
  entries.sort((a, b) => Buffer.compare(Buffer.from(a.sortKey), Buffer.from(b.sortKey)))
  const body = Buffer.concat(
    entries.flatMap((e) => [Buffer.from(`${e.mode} ${e.name}\0`), e.sha]),
  )
  return hashObject('tree', body).toString('hex')
}

const IGNORED_FILES: readonly string[] = ['.git', '.DS_Store']

const hashObject = (type: string, body: Buffer): Buffer =>
  createHash('sha1')
    .update(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]))
    .digest()

export const isValidGroup = (group: string): boolean =>
  /^[\w.-]+$/.test(group) && group !== '.' && group !== '..'

export const findSkillPaths = (files: readonly string[]): string[] =>
  files
    .filter((f) => f === 'SKILL.md' || f.endsWith('/SKILL.md'))
    .map((f) => (f === 'SKILL.md' ? '.' : dirname(f)))
    .sort()

export type Selection =
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly error: string }

export const selectSkillPaths = (
  available: readonly string[],
  names: readonly string[],
  all: boolean,
): Selection => {
  const list = `available: ${available.map((p) => basename(p)).join(', ')}`
  if (available.length === 0) return { ok: false, error: 'no SKILL.md found in the source' }
  if (all) return { ok: true, paths: available }
  if (names.length === 0) {
    if (available.length === 1) return { ok: true, paths: available }
    return { ok: false, error: `pass --skill <name> or --all (${list})` }
  }
  const missing = names.filter((n) => !available.some((p) => basename(p) === n))
  if (missing.length > 0) return { ok: false, error: `not found: ${missing.join(', ')} (${list})` }
  return { ok: true, paths: available.filter((p) => names.includes(basename(p))) }
}

// Matches an id (`group/name`) or a whole group (`group`).
export const resolveTargets = (lock: Lock, targets: readonly string[]): string[] => {
  const ids = Object.keys(lock.skills).sort()
  if (targets.length === 0) return ids
  const unknown = targets.filter((t) => !ids.some((id) => id === t || id.startsWith(`${t}/`)))
  if (unknown.length > 0) throw new Error(`not in the external skills lock: ${unknown.join(', ')}`)
  return ids.filter((id) => targets.some((t) => id === t || id.startsWith(`${t}/`)))
}

interface Checkout {
  readonly dir: string
  readonly commit: string
  readonly files: () => string[]
  readonly treeSha: (path: string) => string | null
  readonly materialize: (paths: readonly string[]) => void
  readonly cleanup: () => void
}

const git = (args: readonly string[], cwd?: string): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const fetchSource = (source: string, ref: string | undefined): Checkout => {
  const dir = mkdtempSync(join(tmpdir(), 'ah-external-skill-'))
  try {
    git([
      'clone',
      '--quiet',
      '--depth',
      '1',
      '--filter=blob:none',
      '--no-checkout',
      ...(ref ? ['--branch', ref] : []),
      sourceUrl(source),
      dir,
    ])
  } catch (err) {
    rmSync(dir, { recursive: true, force: true })
    const detail = err instanceof Error && 'stderr' in err ? String(err.stderr).trim() : String(err)
    throw new Error(`git clone ${sourceUrl(source)} failed: ${detail}`)
  }
  return {
    dir,
    commit: git(['rev-parse', 'HEAD'], dir),
    files: () => git(['ls-tree', '-r', '--name-only', 'HEAD'], dir).split('\n').filter(Boolean),
    treeSha: (path) => {
      if (path === '.') return git(['rev-parse', 'HEAD^{tree}'], dir)
      const line = git(['ls-tree', '-d', 'HEAD', '--', path], dir)
      return line.match(/^040000 tree ([0-9a-f]+)\t/)?.[1] ?? null
    },
    materialize: (paths) => {
      const specs = paths.map((p) => (p === '.' ? '.' : `${p}/`))
      git(['checkout', '--quiet', 'HEAD', '--', ...specs], dir)
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

const groupBySource = (lock: Lock, ids: readonly string[]): Map<string, string[]> => {
  const bySource = new Map<string, string[]>()
  for (const id of ids) {
    const entry = lock.skills[id]
    if (!entry) continue
    const key = JSON.stringify([entry.source, entry.ref ?? null])
    bySource.set(key, [...(bySource.get(key) ?? []), id])
  }
  return bySource
}

const install = (checkout: Checkout, path: string, target: string): void => {
  rmSync(target, { recursive: true, force: true })
  mkdirSync(dirname(target), { recursive: true })
  cpSync(join(checkout.dir, path), target, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (src) => !IGNORED_FILES.includes(basename(src)),
  })
}

export interface AddOptions extends ExternalSkillsOptions {
  readonly source: string
  readonly skills: readonly string[]
  readonly all: boolean
  readonly group?: string
  readonly ref?: string
  readonly now?: string
}

export const addExternalSkills = (opts: AddOptions): string[] => {
  const group = opts.group ?? defaultGroup(opts.source)
  if (!group) throw new Error(`pass --group <group> for source "${opts.source}"`)
  if (!isValidGroup(group)) throw new Error(`invalid group "${group}": use letters, digits, ".", "_" or "-"`)
  if (group === EXTERNAL_GROUP_DIR || existsSync(join(opts.skillsDir ?? SKILLS_DIR, group))) {
    throw new Error(`group "${group}" is already used outside external/; pass another --group`)
  }

  const lock = loadLock(opts)
  const checkout = fetchSource(opts.source, opts.ref)
  try {
    const selection = selectSkillPaths(findSkillPaths(checkout.files()), opts.skills, opts.all)
    if (!selection.ok) throw new Error(selection.error)

    const added = selection.paths.map((path) => ({
      id: `${group}/${path === '.' ? basename(opts.source).replace(/\.git$/, '') : basename(path)}`,
      path,
    }))
    const duplicates = added.filter((a, i) => added.findIndex((b) => b.id === a.id) !== i)
    if (duplicates.length > 0) {
      const paths = added.filter((a) => duplicates.some((d) => d.id === a.id)).map((a) => a.path)
      throw new Error(`several skills map to the same id: ${paths.join(', ')}`)
    }
    const conflicts = added.filter(({ id }) => existsSync(skillDir(id, opts)))
    if (conflicts.length > 0) {
      throw new Error(
        `already installed: ${conflicts.map((c) => c.id).join(', ')} (use \`ah skills update\`)`,
      )
    }

    checkout.materialize(selection.paths)
    const skills = { ...lock.skills }
    for (const { id, path } of added) {
      install(checkout, path, skillDir(id, opts))
      skills[id] = {
        source: opts.source,
        ...(opts.ref ? { ref: opts.ref } : {}),
        path,
        commit: checkout.commit,
        treeSha: checkout.treeSha(path) ?? '',
        updatedAt: opts.now ?? new Date().toISOString(),
      }
    }
    saveLock({ version: 1, skills }, opts)
    return added.map((a) => a.id)
  } finally {
    checkout.cleanup()
  }
}

export const SKILL_STATUSES = ['up-to-date', 'outdated', 'modified', 'missing', 'gone'] as const
export type SkillStatus = (typeof SKILL_STATUSES)[number]

export interface SkillState {
  readonly id: string
  readonly entry: LockEntry
  readonly status: SkillStatus
  readonly remoteCommit: string
}

export const classify = (
  entry: LockEntry,
  localSha: string | null,
  remoteSha: string | null,
): SkillStatus => {
  if (localSha === null) return 'missing'
  if (localSha !== entry.treeSha) return 'modified'
  if (remoteSha === null) return 'gone'
  return remoteSha === entry.treeSha ? 'up-to-date' : 'outdated'
}

const inspect = (
  ids: readonly string[],
  opts: ExternalSkillsOptions,
  onSource: (checkout: Checkout, states: SkillState[]) => void = () => {},
): SkillState[] => {
  const lock = loadLock(opts)
  const results: SkillState[] = []
  for (const sourceIds of groupBySource(lock, ids).values()) {
    const first = lock.skills[sourceIds[0] ?? '']
    if (!first) continue
    const checkout = fetchSource(first.source, first.ref)
    try {
      const states = sourceIds.flatMap((id) => {
        const entry = lock.skills[id]
        if (!entry) return []
        const dir = skillDir(id, opts)
        const localSha = existsSync(dir) ? gitTreeSha(dir) : null
        const status = classify(entry, localSha, checkout.treeSha(entry.path))
        return [{ id, entry, status, remoteCommit: checkout.commit }]
      })
      onSource(checkout, states)
      results.push(...states)
    } finally {
      checkout.cleanup()
    }
  }
  return results.sort((a, b) => a.id.localeCompare(b.id))
}

export const checkExternalSkills = (
  targets: readonly string[],
  opts: ExternalSkillsOptions = {},
): SkillState[] => inspect(resolveTargets(loadLock(opts), targets), opts)

export interface UpdateOptions extends ExternalSkillsOptions {
  readonly targets: readonly string[]
  readonly force: boolean
  readonly now?: string
}

export interface UpdateResult {
  readonly updated: readonly string[]
  readonly skipped: readonly SkillState[]
}

export const updateExternalSkills = (opts: UpdateOptions): UpdateResult => {
  const lock = loadLock(opts)
  const skills = { ...lock.skills }
  const updated: string[] = []
  const skipped: SkillState[] = []
  const updatable: readonly SkillStatus[] = opts.force
    ? ['outdated', 'modified', 'missing']
    : ['outdated', 'missing']

  inspect(resolveTargets(lock, opts.targets), opts, (checkout, states) => {
    const targets = states.filter((s) => updatable.includes(s.status))
    skipped.push(...states.filter((s) => s.status === 'gone' || (s.status === 'modified' && !opts.force)))
    if (targets.length === 0) return
    checkout.materialize(targets.map((s) => s.entry.path))
    for (const { id, entry } of targets) {
      install(checkout, entry.path, skillDir(id, opts))
      skills[id] = {
        ...entry,
        commit: checkout.commit,
        treeSha: checkout.treeSha(entry.path) ?? entry.treeSha,
        updatedAt: opts.now ?? new Date().toISOString(),
      }
      updated.push(id)
    }
    saveLock({ version: 1, skills }, opts)
  })

  return { updated: updated.sort(), skipped }
}

export const removeExternalSkills = (
  targets: readonly string[],
  opts: ExternalSkillsOptions = {},
): string[] => {
  if (targets.length === 0) throw new Error('pass the skill ids or groups to remove')
  const lock = loadLock(opts)
  const ids = resolveTargets(lock, targets)
  const skills = { ...lock.skills }
  for (const id of ids) {
    rmSync(skillDir(id, opts), { recursive: true, force: true })
    delete skills[id]
  }
  for (const group of new Set(ids.map((id) => id.split('/')[0] ?? ''))) {
    const dir = join(externalDir(opts), group)
    if (existsSync(dir) && readdirSync(dir).length === 0) rmSync(dir, { recursive: true })
  }
  saveLock({ version: 1, skills }, opts)
  return ids
}

// Directories under external/ that the lock does not track, and lock entries without a directory.
export const findLockDrift = (
  opts: ExternalSkillsOptions = {},
): { readonly untracked: string[]; readonly missing: string[] } => {
  const root = externalDir(opts)
  if (!existsSync(root)) return { untracked: [], missing: [] }
  const lock = loadLock(opts)
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((g) => g.isDirectory())
    .flatMap((g) =>
      readdirSync(join(root, g.name), { withFileTypes: true })
        .filter((s) => s.isDirectory())
        .map((s) => `${g.name}/${s.name}`),
    )
  return {
    untracked: dirs.filter((id) => !lock.skills[id]).sort(),
    missing: Object.keys(lock.skills)
      .filter((id) => !dirs.includes(id))
      .sort(),
  }
}
