import { readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { exec } from './lib/exec.ts'
import { parseDu, selectUnusedNpxDirs } from './lib/parse.ts'

const root = join(homedir(), '.npm/_npx')
const apply = process.argv.includes('--apply')

const names = (() => {
  try {
    return readdirSync(root)
  } catch {
    return []
  }
})()

const commands = exec('ps', ['-Ao', 'command=']).stdout
const targets = selectUnusedNpxDirs(names, commands).map((name) => {
  const path = join(root, name)
  const result = exec('du', ['-sk', path])
  return { path, bytes: parseDu(result.stdout, result.stderr, result.exitCode).bytes }
})

if (apply) for (const target of targets) rmSync(target.path, { recursive: true, force: true })

process.stdout.write(
  `${JSON.stringify({ applied: apply, freedBytes: targets.reduce((sum, t) => sum + (t.bytes ?? 0), 0), inUse: names.length - targets.length, targets }, null, 2)}\n`,
)
