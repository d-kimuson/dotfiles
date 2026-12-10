import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { exec, run } from './lib/exec.ts'
import { importantIgnoredPaths, isInside, isStaleWorktree, parseDu, parseOrcaWorktrees, parseWorktreeList } from './lib/parse.ts'

const home = homedir()
const roots = process.argv.slice(2).length > 0 ? process.argv.slice(2) : [home]

// find exits non-zero on unreadable directories (TCC), so keep its stdout regardless.
const findRepos = (root: string): string[] =>
  exec('find', [
      root,
      '-maxdepth',
      '4',
      '(',
      '-name',
      'Library',
      '-o',
      '-name',
      'node_modules',
      '-o',
      '-name',
      '.Trash',
      ')',
      '-prune',
      '-o',
      '-name',
      '.git',
      '-type',
      'd',
      '-print',
  ])
    .stdout.split('\n')
    .filter(Boolean)
    .map((gitDir) => dirname(gitDir))

const processCwds = exec('lsof', ['-d', 'cwd', '-Fn'])
  .stdout.split('\n')
  .filter((line) => line.startsWith('n/'))
  .map((line) => line.slice(1))

if (processCwds.length === 0) {
  process.stderr.write('lsof returned no process cwd; refusing to judge worktrees as unused\n')
  process.exit(1)
}

type PullRequest = { number: number; state: string; headRefOid: string; title: string; url: string }

const pullRequestAtHead = (repo: string, branch: string, head: string): PullRequest | null => {
  const out = run(
    'gh',
    ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,headRefOid,title,url', '--limit', '5'],
    { cwd: repo },
  )
  if (!out) return null
  const prs = JSON.parse(out) as PullRequest[]
  return prs.find((pr) => pr.state !== 'OPEN' && pr.headRefOid === head) ?? null
}

const newestFiles = (dirs: string[], limit: number) =>
  dirs
    .filter(existsSync)
    .flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => join(dir, name)))
    .filter((file) => /\.(jsonl|md)$/.test(file))
    .map((file) => {
      const stat = statSync(file)
      return { file, modifiedAt: stat.mtime.toISOString(), sizeBytes: stat.size }
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    .slice(0, limit)

const sessionLogs = (path: string) =>
  newestFiles(
    [
      join(home, '.claude/projects', path.replace(/[^a-zA-Z0-9]/g, '-')),
      join(home, '.pi/agent/sessions', `--${path.slice(1).replace(/\//g, '-')}--`),
    ],
    3,
  )

const orcaWorktrees = parseOrcaWorktrees(exec('orca', ['worktree', 'list', '--json', '--limit', '10000']).stdout)

const candidates = []
let skipped = 0

for (const repo of [...new Set(roots.flatMap(findRepos))]) {
  const list = run('git', ['worktree', 'list', '--porcelain'], { cwd: repo })
  if (!list) continue
  const defaultRef = run('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: repo })

  for (const wt of parseWorktreeList(list).slice(1)) {
    if (!wt.head || !existsSync(wt.path)) continue
    const merged =
      defaultRef !== null && exec('git', ['merge-base', '--is-ancestor', wt.head, defaultRef], { cwd: repo }).exitCode === 0
    const facts = {
      locked: wt.locked,
      hasProcessInside: processCwds.some((cwd) => isInside(cwd, wt.path)),
      dirty: (run('git', ['status', '--porcelain'], { cwd: wt.path }) ?? 'unknown') !== '',
      mergedIntoDefault: merged,
      closedPrAtHead: false,
    }
    if (!isStaleWorktree({ ...facts, mergedIntoDefault: true })) {
      skipped++
      continue
    }
    const pr = wt.branch ? pullRequestAtHead(repo, wt.branch, wt.head) : null
    facts.closedPrAtHead = pr !== null
    if (!isStaleWorktree(facts)) {
      skipped++
      continue
    }
    const size = exec('du', ['-sk', wt.path])
    candidates.push({
      path: wt.path,
      repo,
      branch: wt.branch,
      head: wt.head,
      lastCommit: run('git', ['log', '-1', '--format=%cs %s', wt.head], { cwd: repo }),
      reason: merged ? `merged into ${defaultRef}` : `PR #${pr?.number} ${pr?.state.toLowerCase()}`,
      pullRequest: pr,
      sizeBytes: parseDu(size.stdout, size.stderr, size.exitCode).bytes,
      ignoredFilesToKeep: importantIgnoredPaths(run('git', ['status', '--porcelain', '--ignored'], { cwd: wt.path }) ?? ''),
      sessionLogs: sessionLogs(wt.path),
      handoffs: newestFiles([join(wt.path, '.agents/handoff')], 2),
      orcaWorktree: orcaWorktrees.get(wt.path) ?? null,
    })
  }
}

process.stdout.write(`${JSON.stringify({ candidates, skipped }, null, 2)}\n`)
