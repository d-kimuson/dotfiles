import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  collectWantedBlocks,
  isMissingSessionError,
  LAUNCH_NEXT_STEP,
  parseDurationMs,
  printAgent,
  selectRecordsForList,
  type BlockStates,
} from './rex/cli.ts'
import { findSubagentColumn, terminalLayout } from './rex/layout.ts'
import { renderAgentLabel } from './rex/naming.ts'
import { launchArgv, normalizeEffort, parseCandidate, resumeArgv } from './rex/runtime.ts'
import {
  deleteAgentRecord,
  findAgentRecord,
  listAgentRecords,
  loadAgentRecord,
  readMailboxMessages,
  saveAgentRecord,
  sendMailboxMessage,
  type RexAgentRecord,
} from './rex/state.ts'
import {
  currentWorktreeContext,
  prepareWorktree,
  removeWorktree,
  resolveRepoRoot,
  type CommandRunner,
} from './rex/worktree.ts'
import type { RexSessionInspect } from './rex/rex.ts'

function makeRecord(overrides: Partial<RexAgentRecord>): RexAgentRecord {
  return {
    agentId: 'rex-task-abcd',
    kind: 'subagent',
    name: 'task',
    role: 'worker',
    candidate: 'claude-code:claude-opus-5-5:medium',
    runtime: 'claude-code',
    model: 'claude-opus-5-5',
    effort: 'medium',
    sessionId: 'session:a',
    windowId: 'window:a',
    blockId: 'block:a',
    mainBlockId: 'block:main',
    parentId: 'block:main',
    cwd: '/repo',
    repoRoot: '/repo',
    worktree: null,
    providerSessionId: 'session-provider',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stoppedAt: null,
    ...overrides,
  }
}

describe('rex runtime adapters', () => {
  it('parses candidates including models with colons', () => {
    const commandCode = parseCandidate('command-code:meta/muse-ember-1.1:free:high')
    assert.equal(commandCode.runtime, 'command-code')
    assert.equal(commandCode.model, 'meta/muse-ember-1.1:free')
    assert.equal(commandCode.effort, 'high')

    const pi = parseCandidate('pi:openai-codex/gpt-6.1-terra:medium')
    assert.equal(pi.runtime, 'pi')
    assert.equal(pi.model, 'openai-codex/gpt-6.1-terra')
    assert.equal(pi.effort, 'medium')

    const noEffort = parseCandidate('claude-code:sonnet')
    assert.equal(noEffort.model, 'sonnet')
    assert.equal(noEffort.effort, null)

    assert.throws(() => parseCandidate('unknown:model:high'), /Unsupported runtime/)
  })

  it('normalizes efforts per runtime and model', () => {
    assert.equal(normalizeEffort('claude-code', 'claude-opus-5-5', 'none'), null)
    assert.equal(normalizeEffort('pi', 'openai-codex/gpt-6.1-terra', 'none'), 'off')
    assert.equal(normalizeEffort('command-code', 'deepseek/deepseek-v4.1-flash-fast', 'medium'), 'high')
    assert.equal(normalizeEffort('command-code', 'deepseek/deepseek-v4.1-flash-fast', 'xhigh'), 'max')
    assert.equal(normalizeEffort('antigravity', 'gemini-4-neon', 'none'), 'none')
  })

  it('builds launch commands with runtime-specific flags', () => {
    const claude = parseCandidate('claude-code:claude-opus-5-5:none')
    assert.deepEqual(launchArgv(claude, { brief: 'work', sessionId: 'uuid-1', name: 'job' }), [
      'claude',
      '--model',
      'claude-opus-5-5',
      '--session-id',
      'uuid-1',
      '--name',
      'job',
      'work',
    ])

    const pi = parseCandidate('pi:openai-codex/gpt-6.1-terra:none')
    assert.deepEqual(launchArgv(pi, { brief: 'work', sessionId: 'uuid-2' }), [
      'pi',
      '--model',
      'openai-codex/gpt-6.1-terra',
      '--approve',
      '--thinking',
      'off',
      '--session-id',
      'uuid-2',
      'work',
    ])

    const cc = parseCandidate('command-code:deepseek/deepseek-v4.1-flash-fast:medium')
    assert.deepEqual(launchArgv(cc, { brief: 'work' }), [
      'command-code',
      '--skip-onboarding',
      '--trust',
      '-m',
      'deepseek/deepseek-v4.1-flash-fast',
      '--effort',
      'high',
      'work',
    ])

    const agy = parseCandidate('antigravity:gemini-4-neon:high')
    assert.deepEqual(launchArgv(agy, { brief: 'work' }), [
      'agy',
      '--model',
      'gemini-4-neon',
      '--effort',
      'high',
      '--prompt-interactive',
      'work',
    ])

    const codex = parseCandidate('codex:gpt-6.1-terra:xhigh')
    assert.deepEqual(launchArgv(codex, { brief: 'work' }), [
      'codex',
      '--model',
      'gpt-6.1-terra',
      '-c',
      'model_reasoning_effort=xhigh',
      'work',
    ])

    const lazydsh = parseCandidate('lazydsh:fireworks/deepseek-v4p1-flash-1214-ultrafast:high')
    assert.deepEqual(launchArgv(lazydsh, { brief: 'work' }), [
      `${process.env.HOME}/.local/bin/lazydsh`,
      '--provider',
      'fireworks',
      '--model',
      'deepseek-v4p1-flash-1214-ultrafast',
      '--effort',
      'high',
    ])
  })

  it('builds resume commands with provider session ids', () => {
    assert.deepEqual(
      resumeArgv(
        { runtime: 'claude-code', model: 'claude-opus-5-5', effort: 'high', providerSessionId: 'sid' },
        { brief: 'again' },
      ),
      ['claude', '--resume', 'sid', '--model', 'claude-opus-5-5', '--effort', 'high', 'again'],
    )
    assert.deepEqual(
      resumeArgv({ runtime: 'pi', model: 'openai-codex/gpt-6.1-terra', effort: 'off', providerSessionId: 'sid' }),
      ['pi', '--session', 'sid', '--model', 'openai-codex/gpt-6.1-terra', '--approve', '--thinking', 'off'],
    )
    assert.deepEqual(
      resumeArgv({ runtime: 'antigravity', model: 'gemini-4-neon', effort: 'high', providerSessionId: 'sid' }, { brief: 'go' }),
      ['agy', '--conversation', 'sid', '--model', 'gemini-4-neon', '--effort', 'high', '--prompt-interactive', 'go'],
    )
    assert.deepEqual(
      resumeArgv({ runtime: 'codex', model: 'gpt-6.1-terra', effort: 'high', providerSessionId: 'sid' }),
      ['codex', 'resume', 'sid', '--model', 'gpt-6.1-terra', '-c', 'model_reasoning_effort=high'],
    )
    assert.deepEqual(
      resumeArgv(
        { runtime: 'lazydsh', model: 'fireworks/deepseek-v4p1-flash-1214-ultrafast', effort: 'high', providerSessionId: 'sid' },
        { brief: 'again' },
      ),
      [`${process.env.HOME}/.local/bin/lazydsh`, '--resume', 'sid', '--provider', 'fireworks', '--model', 'deepseek-v4p1-flash-1214-ultrafast', '--effort', 'high'],
    )
  })
})

describe('rex duration and state', () => {
  it('parses duration strings', () => {
    assert.equal(parseDurationMs('5m'), 300_000)
    assert.equal(parseDurationMs('30s'), 30_000)
    assert.equal(parseDurationMs('250ms'), 250)
    assert.equal(parseDurationMs('2h'), 7_200_000)
    assert.throws(() => parseDurationMs('5'), /Invalid duration/)
  })

  it('stores, finds, lists, and deletes agent records', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-rex-state-'))
    try {
      const a = makeRecord({ agentId: 'rex-a-1111', name: 'alpha', createdAt: '2026-01-01T00:00:00.000Z' })
      const b = makeRecord({
        agentId: 'rex-b-2222',
        name: 'beta',
        kind: 'independent',
        createdAt: '2026-01-02T00:00:00.000Z',
      })
      saveAgentRecord(b, root)
      saveAgentRecord(a, root)
      assert.deepEqual(loadAgentRecord(a.agentId, root), a)
      assert.deepEqual(findAgentRecord('alpha', root), a)
      assert.equal(findAgentRecord('rex-a-1111', root)?.name, 'alpha')
      assert.deepEqual(
        listAgentRecords(root).map((record) => record.agentId),
        ['rex-a-1111', 'rex-b-2222'],
      )
      assert.equal(deleteAgentRecord(a.agentId, root), true)
      assert.equal(loadAgentRecord(a.agentId, root), null)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('delivers mailbox messages once and supports peek', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-rex-mailbox-'))
    try {
      sendMailboxMessage({ to: 'block:main', from: 'rex-a-1111', subject: 'done', body: 'body' }, root)
      const peeked = readMailboxMessages('block:main', { rootDir: root, peek: true })
      assert.equal(peeked.length, 1)
      assert.equal(peeked[0]?.subject, 'done')
      const read = readMailboxMessages('block:main', { rootDir: root })
      assert.equal(read.length, 1)
      assert.deepEqual(readMailboxMessages('block:main', { rootDir: root }), [])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('classifies missing Rex sessions and ignores stopped records when querying blocks', () => {
    assert.equal(isMissingSessionError(new Error('Error: session target "session:abc" not found')), true)
    assert.equal(isMissingSessionError(new Error('session not found')), true)
    assert.equal(isMissingSessionError(new Error('session_not_found')), true)
    assert.equal(isMissingSessionError(new Error('Error: connection refused')), false)
    assert.equal(isMissingSessionError(new Error('Error: permission denied')), false)

    const wanted = collectWantedBlocks([
      makeRecord({ agentId: 'live', sessionId: 'session:a', blockId: 'block:1' }),
      makeRecord({ agentId: 'same-session', sessionId: 'session:a', blockId: 'block:2' }),
      makeRecord({
        agentId: 'stopped',
        sessionId: 'session:missing',
        blockId: 'block:3',
        stoppedAt: '2026-01-03T00:00:00.000Z',
      }),
      makeRecord({ agentId: 'no-block', sessionId: 'session:b', blockId: null }),
    ])
    assert.deepEqual([...wanted.keys()], ['session:a'])
    assert.deepEqual([...(wanted.get('session:a') ?? [])], ['block:1', 'block:2'])
  })

  it('selects list records by repository, live status, and stopped flag', () => {
    const liveRecords = [
      makeRecord({ agentId: 'live-1', repoRoot: '/repo-a', blockId: 'block:1' }),
      makeRecord({ agentId: 'live-2', repoRoot: '/repo-b', blockId: 'block:2' }),
      makeRecord({ agentId: 'stopped-1', repoRoot: '/repo-a', blockId: 'block:3', stoppedAt: '2026-01-03T00:00:00.000Z' }),
    ]
    const states: BlockStates = {
      running: new Map([['session:a', new Set(['block:1', 'block:2'])]]),
      present: new Map([['session:a', new Set(['block:1', 'block:2', 'block:3'])]]),
    }
    assert.deepEqual(
      selectRecordsForList(liveRecords, states, {
        allRepos: false,
        includeStopped: false,
        repoFilter: '/repo-a',
        sessionFallback: null,
      }).map((r) => r.agentId),
      ['live-1'],
    )
    assert.deepEqual(
      selectRecordsForList(liveRecords, states, {
        allRepos: false,
        includeStopped: true,
        repoFilter: '/repo-a',
        sessionFallback: null,
      }).map((r) => r.agentId),
      ['live-1', 'stopped-1'],
    )
    assert.deepEqual(
      selectRecordsForList(liveRecords, states, {
        allRepos: true,
        includeStopped: true,
        repoFilter: null,
        sessionFallback: null,
      }).map((r) => r.agentId),
      ['live-1', 'live-2', 'stopped-1'],
    )
    assert.deepEqual(
      selectRecordsForList(liveRecords, states, {
        allRepos: false,
        includeStopped: false,
        repoFilter: null,
        sessionFallback: 'session:a',
      }).map((r) => r.agentId),
      ['live-1', 'live-2'],
    )
  })
})

describe('rex naming', () => {
  it('renders default and custom agent labels', () => {
    const vars = {
      worktree: 'feature-auth',
      label: '認証機能の実装',
      name: 'feature-auth',
      role: 'worker',
      repo: 'chezmoi',
      branch: 'ah/feature-auth',
    }
    assert.equal(renderAgentLabel(undefined, vars), '認証機能の実装')
    assert.equal(renderAgentLabel(undefined, { ...vars, label: 'feature-auth' }), 'feature-auth')
    assert.equal(renderAgentLabel('{repo}/{branch}:{label}', vars), 'chezmoi/ah/feature-auth:認証機能の実装')
    assert.throws(() => renderAgentLabel('{unknown}', vars), /Unknown label template placeholder/)
  })
})

describe('rex worktree and layout', () => {
  it('creates a default worktree under $repo/.worktrees and ignores it', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-rex-worktree-'))
    const repo = join(root, 'repo')
    const gitEnv = {
      ...process.env,
      HOME: root,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    }
    try {
      execFileSync('git', ['init', '-b', 'main', repo], { stdio: 'ignore', env: gitEnv })
      execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com'], { env: gitEnv })
      execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test'], { env: gitEnv })
      writeFileSync(join(repo, 'README.md'), 'test\n', 'utf8')
      execFileSync('git', ['-C', repo, 'add', 'README.md'], { env: gitEnv })
      execFileSync('git', ['-C', repo, 'commit', '-m', 'init'], { stdio: 'ignore', env: gitEnv })
      const gitRunner: CommandRunner = (cwd, command, args) => {
        const res = spawnSync(command, args, { cwd, encoding: 'utf8', env: gitEnv })
        if (res.error) throw res.error
        return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' }
      }
      assert.equal(realpathSync(resolveRepoRoot(repo, gitRunner) ?? ''), realpathSync(repo))

      const worktree = prepareWorktree({ repoRoot: repo, name: 'task-1', runner: gitRunner })
      assert.equal(worktree.path, join(repo, '.worktrees', 'task-1'))
      assert.equal(worktree.branch, 'ah/task-1')
      assert.equal(worktree.base, 'main')
      assert.equal(currentWorktreeContext(repo, gitRunner)?.worktreeName, 'main')
      assert.equal(currentWorktreeContext(worktree.path, gitRunner)?.worktreeName, 'task-1')
      assert.equal(realpathSync(resolveRepoRoot(worktree.path, gitRunner) ?? ''), realpathSync(repo))
      assert.ok(existsSync(join(worktree.path, 'README.md')))
      assert.match(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8'), /\/\.worktrees\//)

      const status = execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8', env: gitEnv })
      assert.equal(status.trim(), '')
      removeWorktree(worktree, gitRunner)
      assert.equal(existsSync(worktree.path), false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('fetches the default remote and uses origin/main when no base is given', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-rex-worktree-fake-'))
    const repoRoot = join(root, 'repo')
    const calls: string[][] = []
    const runner: CommandRunner = (_cwd, _command, args) => {
      const gitArgs = args.slice(2)
      calls.push(gitArgs)
      if (gitArgs[0] === 'check-ignore') return { status: 0, stdout: '', stderr: '' }
      if (gitArgs[0] === 'remote') return { status: 0, stdout: 'origin\n', stderr: '' }
      if (gitArgs[0] === 'fetch') return { status: 0, stdout: '', stderr: '' }
      if (gitArgs[0] === 'rev-parse') return { status: 0, stdout: 'abc123\n', stderr: '' }
      if (gitArgs[0] === 'worktree') return { status: 0, stdout: '', stderr: '' }
      return { status: 0, stdout: '', stderr: '' }
    }
    try {
      const worktree = prepareWorktree({ repoRoot, name: 'task-2', runner })
      assert.equal(worktree.base, 'origin/main')
      assert.ok(calls.some((args) => args.join(' ') === 'fetch origin'))
      const addCall = calls.find((args) => args[0] === 'worktree' && args[1] === 'add')
      assert.ok(addCall)
      assert.equal(addCall?.at(-1), 'origin/main')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('falls back to the remote default branch when origin/main is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'ah-rex-worktree-master-'))
    const repoRoot = join(root, 'repo')
    const calls: string[][] = []
    const runner: CommandRunner = (_cwd, _command, args) => {
      const gitArgs = args.slice(2)
      calls.push(gitArgs)
      if (gitArgs[0] === 'check-ignore') return { status: 0, stdout: '', stderr: '' }
      if (gitArgs[0] === 'remote') return { status: 0, stdout: 'origin\n', stderr: '' }
      if (gitArgs[0] === 'fetch') return { status: 0, stdout: '', stderr: '' }
      if (gitArgs[0] === 'symbolic-ref') return { status: 0, stdout: 'origin/master\n', stderr: '' }
      if (gitArgs[0] === 'rev-parse') {
        const ref = gitArgs.at(-1) ?? ''
        if (ref.includes('origin/main')) return { status: 1, stdout: '', stderr: 'not found' }
        return { status: 0, stdout: 'abc123\n', stderr: '' }
      }
      if (gitArgs[0] === 'worktree') return { status: 0, stdout: '', stderr: '' }
      return { status: 0, stdout: '', stderr: '' }
    }
    try {
      const worktree = prepareWorktree({ repoRoot, name: 'task-master', runner })
      assert.equal(worktree.base, 'origin/master')
      const addCall = calls.find((args) => args[0] === 'worktree' && args[1] === 'add')
      assert.equal(addCall?.at(-1), 'origin/master')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('finds the SubAgent column even when another pane is right of Main', () => {
    const inspect: RexSessionInspect = {
      session_id: 'session:a',
      label: 'a',
      active_window_id: 'window:w',
      windows: [
        {
          window_id: 'window:w',
          label: 'w',
          focused_block_id: 'block:main',
          layers: [
            {
              layer_id: 'layer:l',
              kind: 'tiled',
              layout: {
                split: {
                  split_id: 'split:root',
                  direction: 'horizontal',
                  ratio: 0.5,
                  before: {
                    split: {
                      split_id: 'split:main-sub',
                      direction: 'horizontal',
                      ratio: 0.7,
                      before: { block_id: 'block:main' },
                      after: { block_id: 'block:top' },
                    },
                  },
                  after: { block_id: 'block:editor' },
                },
              },
              blocks: [
                { block_id: 'block:main', label: 'main', placement: 'placed' },
                { block_id: 'block:top', label: 'sub', placement: 'placed' },
                { block_id: 'block:editor', label: 'editor', placement: 'placed' },
              ],
            },
          ],
        },
      ],
    }
    const column = findSubagentColumn(inspect, 'block:main', ['block:top'])
    assert.equal(column?.block_id, 'block:top')
    assert.deepEqual(terminalLayout({
      command: ['pi', '--model', 'x'],
      cwd: '/repo',
      label: 'task',
      env: { AH_REX_AGENT_ID: 'rex-task-1' },
    }), {
      block: {
        flavor: 'com.superlogical.terminal.shell',
        label: 'task',
        options: {
          command: ['pi', '--model', 'x'],
          cwd: '/repo',
          env: { AH_REX_AGENT_ID: 'rex-task-1' },
        },
      },
    })
  })
})

describe('printAgent', () => {
  const record = makeRecord({})
  const states: BlockStates = { running: new Map(), present: new Map() }

  function capture(fn: () => void): string {
    const original = console.log
    const lines: string[] = []
    console.log = (...args: unknown[]) => { lines.push(args.join(' ')) }
    try {
      fn()
    } finally {
      console.log = original
    }
    return lines.join('\n')
  }

  it('adds the next step after launch in text and JSON output', () => {
    assert.match(LAUNCH_NEXT_STEP, /ah rex inbox --wait/)
    const text = capture(() => printAgent(record, states, false, LAUNCH_NEXT_STEP))
    assert.ok(text.endsWith(`next_step: ${LAUNCH_NEXT_STEP}`))
    const json = JSON.parse(capture(() => printAgent(record, states, true, LAUNCH_NEXT_STEP)))
    assert.equal(json.next_step, LAUNCH_NEXT_STEP)
    assert.equal(json.agent_id, record.agentId)
  })

  it('omits the next step for other commands', () => {
    assert.doesNotMatch(capture(() => printAgent(record, states, false)), /next_step/)
    assert.equal('next_step' in JSON.parse(capture(() => printAgent(record, states, true))), false)
  })
})
