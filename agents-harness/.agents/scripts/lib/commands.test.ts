import {
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { COMMAND_TARGETS, deliverCommands, MANAGED_MARKER } from './commands.ts'

describe('commands deliver', () => {
  it('generates commands for all targets, removes stale managed files, and preserves unmanaged files', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ah-commands-test-'))
    const skillsDir = join(tmp, 'skills')
    const homeDir = join(tmp, 'home')
    try {
      mkdirSync(join(skillsDir, 'poteto-mode', 'poteto-mode'), { recursive: true })
      writeFileSync(
        join(skillsDir, 'poteto-mode', 'poteto-mode', 'SKILL.md'),
        `---
name: poteto-mode
description: Harness runner
command: true
---
body`,
        'utf8',
      )

      mkdirSync(join(skillsDir, 'tools', 'plain-skill'), { recursive: true })
      writeFileSync(
        join(skillsDir, 'tools', 'plain-skill', 'SKILL.md'),
        `---
name: plain-skill
description: No slash command
---
body`,
        'utf8',
      )

      // Seed a stale managed file and a manual unmanaged file in Claude commands
      const claudeDir = join(homeDir, '.claude', 'commands')
      mkdirSync(claudeDir, { recursive: true })
      writeFileSync(join(claudeDir, 'stale.md'), `${MANAGED_MARKER}\nold`, 'utf8')
      writeFileSync(join(claudeDir, 'manual.md'), '# custom command\n', 'utf8')

      // Seed a stale managed skill-dir and a manual skill-dir in Antigravity skills
      const agyStaleDir = join(homeDir, '.gemini', 'config', 'skills', 'stale-skill')
      const agyManualDir = join(homeDir, '.gemini', 'config', 'skills', 'manual-skill')
      mkdirSync(agyStaleDir, { recursive: true })
      mkdirSync(agyManualDir, { recursive: true })
      writeFileSync(join(agyStaleDir, 'SKILL.md'), `${MANAGED_MARKER}\nold`, 'utf8')
      writeFileSync(join(agyManualDir, 'SKILL.md'), '---\nname: manual-skill\n---\n', 'utf8')

      const results = deliverCommands({ skillsDir, homeDir })
      assert.equal(results.length, COMMAND_TARGETS.length)

      const claudeRes = results.find((r) => r.target === 'claude-code')
      assert.deepEqual(claudeRes?.written, ['poteto-mode.md'])
      assert.deepEqual(claudeRes?.removed, ['stale.md'])

      assert.equal(existsSync(join(claudeDir, 'stale.md')), false)
      assert.equal(existsSync(join(claudeDir, 'manual.md')), true)

      const generated = readFileSync(join(claudeDir, 'poteto-mode.md'), 'utf8')
      assert.match(generated, /use `poteto-mode\/poteto-mode` skill by running `ah skills read poteto-mode\/poteto-mode`\./)
      assert.doesNotMatch(generated, /not in PATH/)
      assert.match(generated, /\$ARGUMENTS/)

      // Verify other targets also received the file
      assert.equal(existsSync(join(homeDir, '.pi', 'agent', 'prompts', 'poteto-mode.md')), true)
      assert.equal(existsSync(join(homeDir, '.codex', 'prompts', 'poteto-mode.md')), true)
      assert.equal(
        existsSync(join(homeDir, '.commandcode', 'commands', 'poteto-mode.md')),
        true,
      )

      // Verify Antigravity skill-dir target
      const agySkillFile = join(homeDir, '.gemini', 'config', 'skills', 'poteto-mode', 'SKILL.md')
      assert.equal(existsSync(agySkillFile), true)
      const agyContent = readFileSync(agySkillFile, 'utf8')
      assert.match(agyContent, /^---\nname: poteto-mode\n/m)
      assert.match(agyContent, /ah skills read poteto-mode\/poteto-mode/)
      assert.equal(existsSync(agyStaleDir), false)
      assert.equal(existsSync(agyManualDir), true)

      // Second run is idempotent
      const second = deliverCommands({ skillsDir, homeDir })
      for (const r of second) {
        assert.deepEqual(r.written, [])
        assert.deepEqual(r.removed, [])
        assert.equal(r.unchanged.length, 1)
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('replaces a dangling symlink at a target directory with a real directory', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ah-commands-test-'))
    const skillsDir = join(tmp, 'skills')
    const homeDir = join(tmp, 'home')
    try {
      mkdirSync(join(skillsDir, 'tools', 'cmd-skill'), { recursive: true })
      writeFileSync(
        join(skillsDir, 'tools', 'cmd-skill', 'SKILL.md'),
        `---
name: cmd-skill
description: With slash command
command: true
---
body`,
        'utf8',
      )
      const claudeDir = join(homeDir, '.claude', 'commands')
      mkdirSync(join(homeDir, '.claude'), { recursive: true })
      symlinkSync('../.agents/prompts', claudeDir)

      deliverCommands({ skillsDir, homeDir })

      assert.equal(lstatSync(claudeDir).isDirectory(), true)
      assert.equal(existsSync(join(claudeDir, 'cmd-skill.md')), true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
