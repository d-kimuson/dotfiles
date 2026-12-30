import { homedir } from 'node:os'
import { join } from 'node:path'
export const RUNTIMES = ['claude-code', 'pi', 'command-code', 'antigravity', 'codex', 'lazydsh'] as const
export type Runtime = (typeof RUNTIMES)[number]

const KNOWN_EFFORTS = new Set(['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

export interface ParsedCandidate {
  spec: string
  runtime: Runtime
  model: string
  effort: string | null
}

export interface RuntimeRecord {
  runtime: Runtime
  model: string
  effort: string | null
  providerSessionId: string
}

export function isRuntime(value: string): value is Runtime {
  return (RUNTIMES as readonly string[]).includes(value)
}

export function parseCandidate(spec: string): ParsedCandidate {
  const first = spec.indexOf(':')
  if (first <= 0) throw new Error(`Invalid model candidate: "${spec}"`)
  const runtime = spec.slice(0, first).trim()
  if (!isRuntime(runtime)) throw new Error(`Unsupported runtime in candidate: "${runtime}"`)
  const rest = spec.slice(first + 1)
  const last = rest.lastIndexOf(':')
  let model = rest
  let effort: string | null = null
  if (last > 0) {
    const suffix = rest.slice(last + 1)
    if (KNOWN_EFFORTS.has(suffix)) {
      model = rest.slice(0, last)
      effort = suffix
    }
  }
  if (!model) throw new Error(`Invalid model candidate: "${spec}"`)
  return { spec, runtime, model, effort }
}

export function normalizeEffort(runtime: Runtime, model: string, effort: string | null): string | null {
  if (effort === null || effort === '') return null
  if (effort === 'none') {
    if (runtime === 'claude-code' || runtime === 'codex' || runtime === 'lazydsh') return null
    if (runtime === 'pi' || runtime === 'command-code') return 'off'
    return 'none'
  }
  if (runtime === 'command-code' && /deepseek/i.test(model)) {
    if (effort === 'medium') return 'high'
    if (effort === 'xhigh') return 'max'
  }
  return effort
}

export function supportsSessionId(runtime: Runtime): boolean {
  return runtime === 'claude-code' || runtime === 'pi'
}

export function launchArgv(
  candidate: ParsedCandidate,
  opts: { brief: string; sessionId?: string; name?: string },
): string[] {
  const effort = normalizeEffort(candidate.runtime, candidate.model, candidate.effort)
  switch (candidate.runtime) {
    case 'claude-code': {
      const argv = ['claude', '--model', candidate.model]
      if (effort) argv.push('--effort', effort)
      if (opts.sessionId) argv.push('--session-id', opts.sessionId)
      if (opts.name) argv.push('--name', opts.name)
      argv.push(opts.brief)
      return argv
    }
    case 'pi': {
      const argv = ['pi', '--model', candidate.model, '--approve']
      if (effort) argv.push('--thinking', effort)
      if (opts.sessionId) argv.push('--session-id', opts.sessionId)
      if (opts.name) argv.push('--name', opts.name)
      argv.push(opts.brief)
      return argv
    }
    case 'command-code': {
      const argv = ['command-code', '--skip-onboarding', '--trust', '-m', candidate.model]
      if (effort) argv.push('--effort', effort)
      if (opts.name) argv.push('--name', opts.name)
      argv.push(opts.brief)
      return argv
    }
    case 'antigravity': {
      const argv = ['agy', '--model', candidate.model]
      if (effort) argv.push('--effort', effort)
      argv.push('--prompt-interactive', opts.brief)
      return argv
    }
    case 'codex': {
      const argv = ['codex', '--model', candidate.model]
      if (effort) argv.push('-c', `model_reasoning_effort=${effort}`)
      argv.push(opts.brief)
      return argv
    }
    case 'lazydsh': {
      const { provider, model } = splitProviderModel(candidate.model)
      // The wrapper exports the Nexus key and loads the Nexus DSH patches;
      // resolve it explicitly because the shell PATH can put mise's bin first.
      const argv = [lazydshBinary()]
      if (provider) argv.push('--provider', provider)
      argv.push('--model', model)
      if (effort) argv.push('--effort', effort)
      return argv
    }
  }
}

export function needsBriefSubmission(runtime: Runtime): boolean {
  return runtime === 'lazydsh'
}

function lazydshBinary(): string {
  return join(homedir(), '.local', 'bin', 'lazydsh')
}

function splitProviderModel(spec: string): { provider: string; model: string } {
  const slash = spec.indexOf('/')
  if (slash <= 0 || slash === spec.length - 1) return { provider: '', model: spec }
  return { provider: spec.slice(0, slash), model: spec.slice(slash + 1) }
}

export function resumeArgv(record: RuntimeRecord, opts: { brief?: string } = {}): string[] {
  const effort = record.effort
  const brief = opts.brief
  const sessionId = record.providerSessionId
  switch (record.runtime) {
    case 'claude-code': {
      const argv = ['claude', '--resume', sessionId, '--model', record.model]
      if (effort) argv.push('--effort', effort)
      if (brief) argv.push(brief)
      return argv
    }
    case 'pi': {
      const argv = ['pi', '--session', sessionId, '--model', record.model, '--approve']
      if (effort) argv.push('--thinking', effort)
      if (brief) argv.push(brief)
      return argv
    }
    case 'command-code': {
      const argv = ['command-code', '--resume', sessionId, '--skip-onboarding', '--trust', '-m', record.model]
      if (effort) argv.push('--effort', effort)
      if (brief) argv.push(brief)
      return argv
    }
    case 'antigravity': {
      const argv = ['agy', '--conversation', sessionId, '--model', record.model]
      if (effort) argv.push('--effort', effort)
      if (brief) argv.push('--prompt-interactive', brief)
      return argv
    }
    case 'codex': {
      const argv = ['codex', 'resume', sessionId, '--model', record.model]
      if (effort) argv.push('-c', `model_reasoning_effort=${effort}`)
      if (brief) argv.push(brief)
      return argv
    }
    case 'lazydsh': {
      const { provider, model } = splitProviderModel(record.model)
      const argv = [lazydshBinary(), '--resume', sessionId]
      if (provider) argv.push('--provider', provider)
      argv.push('--model', model)
      if (effort) argv.push('--effort', effort)
      return argv
    }
  }
}

export function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg
  return `'${arg.replaceAll("'", "'\\''")}'`
}

export function shellJoin(argv: string[]): string {
  return argv.map(shellQuote).join(' ')
}
