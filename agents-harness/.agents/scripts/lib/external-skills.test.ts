import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  addExternalSkills,
  checkExternalSkills,
  classify,
  defaultGroup,
  findLockDrift,
  findSkillPaths,
  gitTreeSha,
  isValidGroup,
  loadLock,
  parseLock,
  removeExternalSkills,
  resolveTargets,
  selectSkillPaths,
  sourceUrl,
  updateExternalSkills,
  type Lock,
  type LockEntry,
} from './external-skills.ts'
import { listSkills } from './skills.ts'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()

const write = (root: string, path: string, content: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

const entry = (over: Partial<LockEntry> = {}): LockEntry => ({
  source: 'acme/skills',
  path: 'skills/a',
  commit: 'c1',
  treeSha: 't1',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
})

describe('external skills: pure helpers', () => {
  it('derives the clone url and default group from owner/repo', () => {
    assert.equal(sourceUrl('cloudflare/skills'), 'https://github.com/cloudflare/skills.git')
    assert.equal(sourceUrl('file:///tmp/repo'), 'file:///tmp/repo')
    assert.equal(defaultGroup('cloudflare/skills'), 'cloudflare')
    assert.equal(defaultGroup('file:///tmp/repo'), null)
  })

  it('finds skill directories and selects them by name', () => {
    const paths = findSkillPaths(['README.md', 'skills/a/SKILL.md', 'skills/a/ref.md', 'skills/b/SKILL.md'])
    assert.deepEqual(paths, ['skills/a', 'skills/b'])
    assert.deepEqual(selectSkillPaths(paths, ['b'], false), { ok: true, paths: ['skills/b'] })
    assert.deepEqual(selectSkillPaths(paths, [], true), { ok: true, paths })
    assert.equal(selectSkillPaths(paths, [], false).ok, false)
    assert.equal(selectSkillPaths(paths, ['c'], false).ok, false)
    assert.deepEqual(selectSkillPaths(['skills/a'], [], false), { ok: true, paths: ['skills/a'] })
    assert.deepEqual(findSkillPaths(['SKILL.md']), ['.'])
  })

  it('accepts only single-segment group names', () => {
    assert.ok(isValidGroup('vercel-labs'))
    assert.ok(!isValidGroup('..'))
    assert.ok(!isValidGroup('a/b'))
  })

  it('resolves ids and groups against the lock', () => {
    const lock: Lock = { version: 1, skills: { 'acme/a': entry(), 'acme/b': entry(), 'other/c': entry() } }
    assert.deepEqual(resolveTargets(lock, []), ['acme/a', 'acme/b', 'other/c'])
    assert.deepEqual(resolveTargets(lock, ['acme']), ['acme/a', 'acme/b'])
    assert.deepEqual(resolveTargets(lock, ['other/c']), ['other/c'])
    assert.throws(() => resolveTargets(lock, ['nope']), /nope/)
  })

  it('classifies a skill from local, locked and remote tree SHAs', () => {
    const e = entry({ treeSha: 'locked' })
    assert.equal(classify(e, null, 'locked'), 'missing')
    assert.equal(classify(e, 'edited', 'locked'), 'modified')
    assert.equal(classify(e, 'locked', null), 'gone')
    assert.equal(classify(e, 'locked', 'locked'), 'up-to-date')
    assert.equal(classify(e, 'locked', 'newer'), 'outdated')
  })

  it('rejects a malformed lock', () => {
    assert.throws(() => parseLock({ version: 3, skills: {} }), /version: 1/)
    assert.throws(() => parseLock({ version: 1, skills: { x: { source: 1 } } }), /"x"/)
  })
})

describe('external skills: git', () => {
  it('computes the same tree SHA as git', () => {
    const repo = mkdtempSync(join(tmpdir(), 'ah-tree-sha-'))
    try {
      write(repo, 'd/SKILL.md', '---\nname: d\n---\n')
      write(repo, 'd/b-dir/x.md', 'x')
      write(repo, 'd/b.md', 'b')
      write(repo, 'd/run.sh', '#!/bin/sh\n')
      chmodSync(join(repo, 'd/run.sh'), 0o755)
      symlinkSync('b.md', join(repo, 'd/link'))
      git(repo, 'init', '-q')
      git(repo, 'add', '-A')
      git(repo, 'commit', '-qm', 'init')
      assert.equal(gitTreeSha(join(repo, 'd')), git(repo, 'rev-parse', 'HEAD:d'))
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('adds, detects updates and local edits, updates and removes skills', () => {
    const work = mkdtempSync(join(tmpdir(), 'ah-external-'))
    const upstream = join(work, 'upstream')
    const skillsDir = join(work, 'skills')
    const source = `file://${upstream}`
    const opts = { skillsDir }
    try {
      mkdirSync(upstream)
      write(upstream, 'skills/alpha/SKILL.md', '---\nname: alpha\ndescription: v1\n---\n')
      write(upstream, 'skills/alpha/references/r.md', 'r')
      write(upstream, 'skills/beta/SKILL.md', '---\nname: beta\n---\n')
      write(upstream, '.claude/skills/beta/SKILL.md', 'mirror')
      git(upstream, 'init', '-q')
      git(upstream, 'add', '-A')
      git(upstream, 'commit', '-qm', 'v1')
      mkdirSync(join(skillsDir, 'core'), { recursive: true })

      assert.throws(() => addExternalSkills({ ...opts, source, skills: [], all: true }), /--group/)
      assert.throws(
        () => addExternalSkills({ ...opts, source, skills: [], all: true, group: 'core' }),
        /already used/,
      )
      assert.throws(() => addExternalSkills({ ...opts, source, skills: [], all: false, group: 'acme' }), /--skill/)

      assert.deepEqual(addExternalSkills({ ...opts, source, skills: ['alpha'], all: false, group: 'acme' }), [
        'acme/alpha',
      ])
      assert.ok(existsSync(join(skillsDir, 'external/acme/alpha/references/r.md')))
      assert.ok(!existsSync(join(skillsDir, 'external/acme/beta')))
      assert.equal(loadLock(opts).skills['acme/alpha']?.treeSha, git(upstream, 'rev-parse', 'HEAD:skills/alpha'))
      assert.deepEqual(listSkills(opts).map((s) => s.id), ['acme/alpha'])
      assert.throws(
        () => addExternalSkills({ ...opts, source, skills: ['alpha'], all: false, group: 'acme' }),
        /already installed/,
      )

      assert.throws(
        () => addExternalSkills({ ...opts, source, skills: ['beta'], all: false, group: 'acme' }),
        /same id: \.claude\/skills\/beta, skills\/beta/,
      )
      rmSync(join(upstream, '.claude'), { recursive: true })
      git(upstream, 'commit', '-qam', 'drop mirror')
      addExternalSkills({ ...opts, source, skills: ['beta'], all: false, group: 'acme' })
      write(skillsDir, 'external/acme/beta/.DS_Store', 'finder')
      assert.deepEqual(
        checkExternalSkills([], opts).map((s) => [s.id, s.status]),
        [
          ['acme/alpha', 'up-to-date'],
          ['acme/beta', 'up-to-date'],
        ],
      )

      write(upstream, 'skills/alpha/SKILL.md', '---\nname: alpha\ndescription: v2\n---\n')
      git(upstream, 'commit', '-qam', 'v2')
      write(skillsDir, 'external/acme/beta/SKILL.md', 'edited locally')
      assert.deepEqual(
        checkExternalSkills([], opts).map((s) => [s.id, s.status]),
        [
          ['acme/alpha', 'outdated'],
          ['acme/beta', 'modified'],
        ],
      )

      const result = updateExternalSkills({ ...opts, targets: [], force: false })
      assert.deepEqual(result.updated, ['acme/alpha'])
      assert.deepEqual(result.skipped.map((s) => s.id), ['acme/beta'])
      assert.match(readFileSync(join(skillsDir, 'external/acme/alpha/SKILL.md'), 'utf8'), /v2/)
      assert.equal(loadLock(opts).skills['acme/alpha']?.commit, git(upstream, 'rev-parse', 'HEAD'))

      assert.deepEqual(updateExternalSkills({ ...opts, targets: ['acme/beta'], force: true }).updated, ['acme/beta'])
      assert.deepEqual(checkExternalSkills(['acme'], opts).map((s) => s.status), ['up-to-date', 'up-to-date'])

      write(skillsDir, 'external/acme/stray/SKILL.md', 'x')
      assert.deepEqual(findLockDrift(opts), { untracked: ['acme/stray'], missing: [] })
      rmSync(join(skillsDir, 'external/acme/stray'), { recursive: true })

      assert.deepEqual(removeExternalSkills(['acme'], opts), ['acme/alpha', 'acme/beta'])
      assert.ok(!existsSync(join(skillsDir, 'external/acme')))
      assert.deepEqual(loadLock(opts).skills, {})
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
