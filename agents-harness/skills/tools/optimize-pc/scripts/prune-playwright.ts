import { readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { exec } from './lib/exec.ts'
import { parseDu, selectOldPlaywrightDirs } from './lib/parse.ts'

const root = join(homedir(), 'Library/Caches/ms-playwright')
const apply = process.argv.includes('--apply')

const names = (() => {
  try {
    return readdirSync(root).filter((name) => statSync(join(root, name)).isDirectory())
  } catch {
    return []
  }
})()

const targets = selectOldPlaywrightDirs(names).map((name) => {
  const path = join(root, name)
  const result = exec('du', ['-sk', path])
  return { path, bytes: parseDu(result.stdout, result.stderr, result.exitCode).bytes }
})

if (apply) for (const target of targets) rmSync(target.path, { recursive: true, force: true })

process.stdout.write(
  `${JSON.stringify({ applied: apply, freedBytes: targets.reduce((sum, t) => sum + (t.bytes ?? 0), 0), targets }, null, 2)}\n`,
)
