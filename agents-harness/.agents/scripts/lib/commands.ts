import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { listSkills, type SkillMeta } from './skills.ts'

export const MANAGED_MARKER = '<!-- managed-by: ah-commands-deliver -->'

export interface CommandTarget {
  name: string
  format: 'flat' | 'skill-dir'
  dir: (home: string) => string
}

export const COMMAND_TARGETS: readonly CommandTarget[] = [
  { name: 'claude-code', format: 'flat', dir: (home) => join(home, '.claude', 'commands') },
  { name: 'pi', format: 'flat', dir: (home) => join(home, '.pi', 'agent', 'prompts') },
  { name: 'codex', format: 'flat', dir: (home) => join(home, '.codex', 'prompts') },
  { name: 'command-code', format: 'flat', dir: (home) => join(home, '.commandcode', 'commands') },
  {
    name: 'antigravity',
    format: 'skill-dir',
    dir: (home) => join(home, '.gemini', 'config', 'skills'),
  },
]

export interface DeliverCommandsOptions {
  skillsDir?: string
  homeDir?: string
  dryRun?: boolean
}

export interface TargetDeliveryResult {
  target: string
  dir: string
  written: string[]
  unchanged: string[]
  removed: string[]
}

export function renderCommandFile(skill: SkillMeta): string {
  const description = skill.description.replace(/\r?\n/g, ' ').trim()
  const escapedDesc = description ? JSON.stringify(description) : '""'
  return [
    '---',
    `description: ${escapedDesc}`,
    '---',
    MANAGED_MARKER,
    `use \`${skill.id}\` skill by running \`ah skills read ${skill.id}\`.`,
    '',
    '$ARGUMENTS',
    '',
  ].join('\n')
}

export function renderSkillDirCommandFile(cmdName: string, skill: SkillMeta): string {
  const description = skill.description.replace(/\r?\n/g, ' ').trim()
  const escapedDesc = description ? JSON.stringify(description) : '""'
  return [
    '---',
    `name: ${cmdName}`,
    `description: ${escapedDesc}`,
    '---',
    MANAGED_MARKER,
    `use \`${skill.id}\` skill by running \`ah skills read ${skill.id}\`.`,
    '',
  ].join('\n')
}

export function deliverCommands(opts: DeliverCommandsOptions = {}): TargetDeliveryResult[] {
  const home = opts.homeDir ?? homedir()
  const dryRun = opts.dryRun ?? false

  const skills = listSkills({ skillsDir: opts.skillsDir }).filter((s) => s.command !== null)
  const seen = new Map<string, SkillMeta>()
  for (const sk of skills) {
    const cmdName = sk.command!
    const prev = seen.get(cmdName)
    if (prev) {
      throw new Error(
        `Duplicate slash command name "${cmdName}" declared by "${prev.id}" and "${sk.id}"`,
      )
    }
    seen.set(cmdName, sk)
  }

  const results: TargetDeliveryResult[] = []

  for (const target of COMMAND_TARGETS) {
    const dir = target.dir(home)
    const written: string[] = []
    const unchanged: string[] = []
    const removed: string[] = []

    if (!dryRun && !existsSync(dir)) {
      if (lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
        unlinkSync(dir)
      }
      mkdirSync(dir, { recursive: true })
    }

    if (target.format === 'flat') {
      const expectedFiles = new Set<string>()
      for (const [cmdName, skill] of seen.entries()) {
        const fileName = `${cmdName}.md`
        expectedFiles.add(fileName)
        const filePath = join(dir, fileName)
        const nextContent = renderCommandFile(skill)

        if (existsSync(filePath) && readFileSync(filePath, 'utf8') === nextContent) {
          unchanged.push(fileName)
        } else {
          if (!dryRun) {
            writeFileSync(filePath, nextContent, 'utf8')
          }
          written.push(fileName)
        }
      }

      if (existsSync(dir)) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.md')) continue
          if (expectedFiles.has(entry.name)) continue
          const filePath = join(dir, entry.name)
          const content = readFileSync(filePath, 'utf8')
          if (content.includes(MANAGED_MARKER)) {
            if (!dryRun) {
              unlinkSync(filePath)
            }
            removed.push(entry.name)
          }
        }
      }
    } else {
      const expectedDirs = new Set<string>()
      for (const [cmdName, skill] of seen.entries()) {
        expectedDirs.add(cmdName)
        const skillDir = join(dir, cmdName)
        const filePath = join(skillDir, 'SKILL.md')
        const relLabel = `${cmdName}/SKILL.md`
        const nextContent = renderSkillDirCommandFile(cmdName, skill)

        if (existsSync(filePath) && readFileSync(filePath, 'utf8') === nextContent) {
          unchanged.push(relLabel)
        } else {
          if (!dryRun) {
            mkdirSync(skillDir, { recursive: true })
            writeFileSync(filePath, nextContent, 'utf8')
          }
          written.push(relLabel)
        }
      }

      if (existsSync(dir)) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue
          if (expectedDirs.has(entry.name)) continue
          const skillDir = join(dir, entry.name)
          const filePath = join(skillDir, 'SKILL.md')
          if (!existsSync(filePath)) continue
          const content = readFileSync(filePath, 'utf8')
          if (content.includes(MANAGED_MARKER)) {
            if (!dryRun) {
              rmSync(skillDir, { recursive: true, force: true })
            }
            removed.push(`${entry.name}/SKILL.md`)
          }
        }
      }
    }

    results.push({
      target: target.name,
      dir,
      written: written.sort(),
      unchanged: unchanged.sort(),
      removed: removed.sort(),
    })
  }

  return results
}
