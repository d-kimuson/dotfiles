import { spawnSync } from 'node:child_process'

export type ExecResult = { stdout: string; stderr: string; exitCode: number }
export type ExecOptions = { cwd?: string; timeoutMs?: number }

// The default timeout keeps a TCC prompt (osascript on a new machine) from hanging the whole measurement.
export const exec = (cmd: string, args: string[], { cwd, timeoutMs = 120_000 }: ExecOptions = {}): ExecResult => {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs })
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', exitCode: result.error ? -1 : (result.status ?? -1) }
}

export const run = (cmd: string, args: string[], options?: ExecOptions): string | null => {
  const result = exec(cmd, args, options)
  return result.exitCode === 0 ? result.stdout.trim() : null
}
