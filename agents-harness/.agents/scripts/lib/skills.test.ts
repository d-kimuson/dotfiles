import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  listModelInvocableSkills,
  listSkillGroups,
  listSkills,
  loadSkillOverrides,
  parseSkillFrontmatter,
  parseSkillOverrides,
  resolveSkill,
  searchSkills,
} from './skills.ts'

function createSkill(root: string, group: string, name: string, content: string): string {
  const dir = join(root, group, name)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'SKILL.md')
  writeFileSync(file, content, 'utf8')
  return file
}

describe('skills', () => {
  it('parses frontmatter fields including model-invocable and command', () => {
    const fm = parseSkillFrontmatter(`---
name: poteto-mode
description: multi-agent harness
model-invocable: true
command: true
---
body`)
    assert.equal(fm.name, 'poteto-mode')
    assert.equal(fm.description, 'multi-agent harness')
    assert.equal(fm.modelInvocable, true)
    assert.equal(fm.command, true)
  })

  it('discovers grouped and external skills, filters model-invocable/group, searches, and resolves by id or name', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-skills-test-'))
    try {
      createSkill(
        root,
        'poteto-mode',
        'poteto-mode',
        `---
name: poteto-mode
description: Playbook harness
model-invocable: true
command: true
---
Playbook body`,
      )
      createSkill(
        root,
        'external/cloudflare',
        'wrangler',
        `---
name: wrangler
description: Cloudflare Wrangler CLI
command: cf-wrangler
---
Deploy workers with wrangler`,
      )

      const all = listSkills({ skillsDir: root })
      assert.equal(all.length, 2)
      assert.deepEqual(
        all.map((s) => s.id),
        ['cloudflare/wrangler', 'poteto-mode/poteto-mode'],
      )

      const cfOnly = listSkills({ skillsDir: root, group: 'cloudflare' })
      assert.equal(cfOnly.length, 1)
      assert.equal(cfOnly[0]?.command, 'cf-wrangler')

      const invocable = listModelInvocableSkills({ skillsDir: root })
      assert.deepEqual(
        invocable.map((s) => s.id),
        ['poteto-mode/poteto-mode'],
      )

      assert.equal(resolveSkill('wrangler', { skillsDir: root })?.id, 'cloudflare/wrangler')
      assert.equal(
        resolveSkill('cloudflare/wrangler', { skillsDir: root })?.id,
        'cloudflare/wrangler',
      )
      assert.equal(
        resolveSkill('internal-skills/poteto-mode', { skillsDir: root })?.id,
        'poteto-mode/poteto-mode',
      )

      const groups = listSkillGroups({ skillsDir: root })
      assert.deepEqual(groups, [
        { group: 'cloudflare', count: 1 },
        { group: 'poteto-mode', count: 1 },
      ])

      const found = searchSkills('workers', { skillsDir: root })
      assert.deepEqual(
        found.map((s) => s.id),
        ['cloudflare/wrangler'],
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('validates skill overrides and applies model-invocable overrides over frontmatter', () => {
    assert.deepEqual(parseSkillOverrides({}, 'test.json'), {})
    assert.deepEqual(
      parseSkillOverrides(
        {
          'external/alpha': { 'model-invocable': true },
          'external/beta': {},
        },
        'test.json',
      ),
      {
        'external/alpha': { modelInvocable: true },
        'external/beta': {},
      },
    )
    assert.throws(() => parseSkillOverrides([], 'test.json'), /expected an object/)
    assert.throws(() => parseSkillOverrides({ '': {} }, 'test.json'), /empty skill id/)
    assert.throws(() => parseSkillOverrides({ 'a/b': true }, 'test.json'), /must be an object/)
    assert.throws(
      () => parseSkillOverrides({ 'a/b': { command: true } }, 'test.json'),
      /unknown key\(s\) command/,
    )
    assert.throws(
      () => parseSkillOverrides({ 'a/b': { 'model-invocable': 'yes' } }, 'test.json'),
      /must be a boolean/,
    )

    const root = mkdtempSync(join(tmpdir(), 'ah-skill-overrides-test-'))
    try {
      createSkill(
        root,
        'external/acme',
        'alpha',
        `---
name: alpha
description: Alpha skill
---
body`,
      )
      createSkill(
        root,
        'poteto-mode',
        'poteto-mode',
        `---
name: poteto-mode
description: Poteto skill
model-invocable: true
---
body`,
      )
      const overridesPath = join(root, 'skill-overrides.json')
      writeFileSync(
        overridesPath,
        JSON.stringify({
          'acme/alpha': { 'model-invocable': true },
          'poteto-mode/poteto-mode': { 'model-invocable': false },
        }),
        'utf8',
      )

      assert.deepEqual(loadSkillOverrides(overridesPath), {
        'acme/alpha': { modelInvocable: true },
        'poteto-mode/poteto-mode': { modelInvocable: false },
      })
      assert.deepEqual(loadSkillOverrides(join(root, 'missing.json')), {})

      assert.deepEqual(
        listModelInvocableSkills({ skillsDir: root }).map((s) => s.id),
        ['poteto-mode/poteto-mode'],
      )
      const invocable = listModelInvocableSkills({ skillsDir: root, overridesPath })
      assert.deepEqual(
        invocable.map((s) => s.id),
        ['acme/alpha'],
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
