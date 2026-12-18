import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { renderDepGraphAscii } from './graph.ts'
import { loadAllPlaybooks, loadPlaybookByName, parsePlaybookFile } from './playbook.ts'
import { validatePlaybooks } from './validate.ts'

function withPlaybookDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'ah-playbooks-test-'))
  try {
    fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writePlaybook(dir: string, fileName: string, content: string): string {
  const path = join(dir, fileName)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

describe('playbooks', () => {
  it('parses the YAML spec including every todo type', () => {
    withPlaybookDir((dir) => {
      const path = writePlaybook(
        dir,
        'sample.yaml',
        `name: sample
description: "sample playbook"
references:
  - transports/orca
  - skills/core/writing
todos:
  - type: plain
    content: investigate
  - type: skill
    skill: core/writing
    when: "writing a document"
  - type: playbook
    playbook: child
  - type: agent
    role: worker
    worktree: true
    readonly: true
    content: implement
    when: "implementation is needed"
  - type: independent-agent
    skill: core/writing
prompt: |
  follow the steps
`,
      )

      const pb = parsePlaybookFile(path)
      assert.equal(pb.id, 'sample')
      assert.equal(pb.name, 'sample')
      assert.equal(pb.description, 'sample playbook')
      assert.deepEqual(pb.references, ['transports/orca', 'skills/core/writing'])
      assert.deepEqual(pb.todos, [
        { type: 'plain', content: 'investigate' },
        { type: 'skill', skill: 'core/writing', when: 'writing a document' },
        { type: 'playbook', playbook: 'child', when: undefined },
        {
          type: 'agent',
          playbook: undefined,
          skill: undefined,
          content: 'implement',
          role: 'worker',
          worktree: true,
          readonly: true,
          when: 'implementation is needed',
        },
        {
          type: 'agent',
          playbook: undefined,
          skill: 'core/writing',
          content: undefined,
          role: undefined,
          worktree: true,
          readonly: false,
          when: undefined,
        },
      ])
      assert.equal(pb.prompt, 'follow the steps')
    })
  })

  it('falls back to the file name and rejects unknown todo types', () => {
    withPlaybookDir((dir) => {
      const path = writePlaybook(dir, 'fallback-name.yaml', 'description: no name\n')
      const pb = parsePlaybookFile(path)
      assert.equal(pb.id, 'fallback-name')
      assert.equal(pb.name, 'fallback-name')

      const bad = writePlaybook(dir, 'bad.yaml', 'todos:\n  - type: mystery\n')
      assert.throws(() => parsePlaybookFile(bad), /unknown todo type "mystery"/)
    })
  })

  it('loads nested playbooks with hierarchical ids and resolves by id or unique name', () => {
    withPlaybookDir((dir) => {
      writePlaybook(dir, 'alpha.yaml', 'name: alpha\ndescription: a\n')
      writePlaybook(dir, 'nested/beta.yml', 'name: beta\ndescription: b\n')

      const all = loadAllPlaybooks({ playbooksDir: dir })
      assert.deepEqual(
        all.map((p) => p.id),
        ['alpha', 'nested/beta'],
      )
      assert.equal(loadPlaybookByName('beta', { playbooksDir: dir })?.id, 'nested/beta')
      assert.equal(loadPlaybookByName('nested/beta', { playbooksDir: dir })?.description, 'b')
      assert.equal(loadPlaybookByName('missing', { playbooksDir: dir }), null)
    })
  })

  it('validates duplicate names, missing targets, and dependency cycles', () => {
    withPlaybookDir((dir) => {
      writePlaybook(dir, 'a.yaml', 'name: a\ndescription: a\n')
      writePlaybook(dir, 'a.yml', 'name: a\ndescription: duplicate\n')
      writePlaybook(
        dir,
        'broken.yaml',
        `name: broken
description: broken
references:
  - references/does-not-exist
todos:
  - type: skill
    skill: missing-skill
  - type: playbook
    playbook: missing-playbook
  - type: agent
    role: worker
`,
      )
      writePlaybook(
        dir,
        'cycle-a.yaml',
        'name: cycle-a\ndescription: a\ntodos:\n  - type: playbook\n    playbook: cycle-b\n',
      )
      writePlaybook(
        dir,
        'cycle-b.yaml',
        'name: cycle-b\ndescription: b\ntodos:\n  - type: playbook\n    playbook: cycle-a\n',
      )

      const errors = validatePlaybooks({
        playbooksDir: dir,
        modelsConfig: null,
        resolveReference: () => null,
        resolveSkill: () => null,
      })
        .filter((i) => i.level === 'error')
        .map((i) => i.message)

      assert.ok(errors.some((m) => m.includes('Duplicate playbook id: "a"')))
      assert.ok(errors.some((m) => m.includes('Missing reference "references/does-not-exist"')))
      assert.ok(errors.some((m) => m.includes('Missing skill "missing-skill"')))
      assert.ok(errors.some((m) => m.includes('unknown playbook "missing-playbook"')))
      assert.ok(
        errors.some((m) => m.includes('requires "playbook", "skill", or "content"')),
      )
      assert.ok(errors.some((m) => m.includes('Circular playbook dependency detected')))
    })
  })

  it('accepts a valid playbook that chains nested sibling playbooks and a skill', () => {
    withPlaybookDir((dir) => {
      writePlaybook(dir, 'git/child.yaml', 'name: child\ndescription: child\n')
      writePlaybook(
        dir,
        'git/parent.yaml',
        `name: parent
description: parent
todos:
  - type: skill
    skill: core/writing
  - type: playbook
    playbook: child
`,
      )

      const errors = validatePlaybooks({
        playbooksDir: dir,
        modelsConfig: null,
        resolveReference: () => null,
        resolveSkill: (name) => (name === 'core/writing' ? '/skills/core/writing/SKILL.md' : null),
      }).filter((i) => i.level === 'error')
      assert.deepEqual(errors, [])
    })
  })

  it('rejects a playbook todo without a target', () => {
    withPlaybookDir((dir) => {
      writePlaybook(
        dir,
        'empty.yaml',
        'name: empty\ndescription: empty\ntodos:\n  - type: playbook\n',
      )

      const errors = validatePlaybooks({
        playbooksDir: dir,
        modelsConfig: null,
        resolveReference: () => null,
        resolveSkill: () => null,
      }).filter((i) => i.level === 'error')
      assert.ok(errors.some((i) => i.message.includes('requires a playbook name')))
    })
  })

  it('reports ambiguous playbook references by bare name across directories', () => {
    withPlaybookDir((dir) => {
      writePlaybook(dir, 'git/open.yaml', 'name: open\ndescription: git\n')
      writePlaybook(dir, 'other/open.yaml', 'name: open\ndescription: other\n')
      writePlaybook(dir, 'parent.yaml', 'name: parent\ndescription: parent\ntodos:\n  - type: playbook\n    playbook: open\n')

      const errors = validatePlaybooks({
        playbooksDir: dir,
        modelsConfig: null,
        resolveReference: () => null,
        resolveSkill: () => null,
      })
        .filter((i) => i.level === 'error')
        .map((i) => i.message)

      assert.ok(errors.some((m) => m.includes('ambiguous playbook reference "open"')))
    })
  })

  it('renders playbook and skill edges in the ascii dependency graph', () => {
    withPlaybookDir((dir) => {
      writePlaybook(dir, 'child.yaml', 'name: child\ndescription: child\n')
      writePlaybook(
        dir,
        'parent.yaml',
        `name: parent
description: parent
todos:
  - type: playbook
    playbook: child
  - type: skill
    skill: core/writing
`,
      )

      const ascii = renderDepGraphAscii(loadAllPlaybooks({ playbooksDir: dir }), {
        skillNames: new Set(['core/writing']),
      })
      assert.match(ascii, /--\[playbook\]--> child/)
      assert.match(ascii, /--\[skill\]--> skill:core\/writing/)
    })
  })
})
