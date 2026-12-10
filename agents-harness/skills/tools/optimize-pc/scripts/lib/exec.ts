import { spawnSync } from 'node:child_process'

export type ExecResult = { stdout: string; stderr: string; exitCode: number }

export const exec = (cmd: string, args: string[], cwd?: string): ExecResult => {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', exitCode: result.error ? -1 : (result.status ?? -1) }
}

export const run = (cmd: string, args: string[], cwd?: string): string | null => {
  const result = exec(cmd, args, cwd)
  return result.exitCode === 0 ? result.stdout.trim() : null
}
