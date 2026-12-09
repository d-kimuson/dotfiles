import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createHarnessFixture } from './testing/fixtures.ts'
import { verifyHarness } from './verify.ts'

test('正しい構造なら ok', () => {
  const fixture = createHarnessFixture([
    { kind: 'playbook', name: 'sample' },
    { kind: 'principle', name: 'sample-principle' },
  ])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
    assert.equal(report.checked, 2)
    assert.equal(report.errorCount, 0)
    assert.equal(report.warningCount, 0)
  } finally {
    fixture.cleanup()
  }
})

test('README.md 欠如は error', () => {
  const fixture = createHarnessFixture([{ kind: 'playbook', name: 'sample', readme: false }])

  try {
    const report = verifyHarness(fixture.root)
    const issue = report.issues.find((candidate) => candidate.code === 'missing-file')

    assert.equal(report.ok, false)
    assert.equal(issue?.file, 'README.md')
    assert.equal(issue?.severity, 'error')
  } finally {
    fixture.cleanup()
  }
})

test('本文ファイル欠如は error', () => {
  const fixture = createHarnessFixture([{ kind: 'playbook', name: 'sample', omitFile: true }])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, false)
    assert.ok(report.issues.some((issue) => issue.file === 'PLAYBOOK.md' && issue.code === 'missing-file'))
  } finally {
    fixture.cleanup()
  }
})

test('frontmatter がない場合は error', () => {
  const fixture = createHarnessFixture([{ kind: 'playbook', name: 'sample', frontmatter: null }])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, false)
    assert.ok(report.issues.some((issue) => issue.code === 'missing-frontmatter'))
  } finally {
    fixture.cleanup()
  }
})

test('description 欠如は error', () => {
  const fixture = createHarnessFixture([
    { kind: 'playbook', name: 'sample', frontmatter: { name: 'sample' } },
  ])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, false)
    assert.ok(report.issues.some((issue) => issue.code === 'missing-description'))
  } finally {
    fixture.cleanup()
  }
})

test('name がディレクトリ名と違う場合は warning（exit 0 相当）', () => {
  const fixture = createHarnessFixture([
    { kind: 'playbook', name: 'sample', frontmatter: { name: 'other', description: '説明' } },
    { kind: 'principle', name: 'sample-principle' },
  ])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
    assert.equal(report.warningCount, 1)
    assert.ok(report.issues.some((issue) => issue.code === 'name-mismatch'))
  } finally {
    fixture.cleanup()
  }
})

test('本文が空なら warning', () => {
  const fixture = createHarnessFixture([{ kind: 'playbook', name: 'sample', body: '' }])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
    assert.ok(report.issues.some((issue) => issue.code === 'empty-body'))
  } finally {
    fixture.cleanup()
  }
})

test('playbooks/principles ディレクトリがない場合は warning のみ', () => {
  const fixture = createHarnessFixture([])

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
    assert.equal(report.checked, 0)
    assert.equal(report.warningCount, 2)
  } finally {
    fixture.cleanup()
  }
})

const PROMPT_HEADER = '---\nname: sample\ndescription: sample の説明\n---\n\n'

test('prompt が $ARGUMENTS の区切りで終わっていれば ok', () => {
  const fixture = createHarnessFixture(
    [],
    [{ name: 'sample', content: `${PROMPT_HEADER}指示。\n\n---\n\n$ARGUMENTS\n` }],
  )

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.errorCount, 0)
    assert.ok(report.entries.some((entry) => entry.kind === 'prompt' && entry.name === 'sample'))
  } finally {
    fixture.cleanup()
  }
})

test('prompt の末尾に $ARGUMENTS の区切りがなければ error', () => {
  const fixture = createHarnessFixture(
    [],
    [
      { name: 'missing', content: `${PROMPT_HEADER}指示。\n` },
      { name: 'inline', content: `${PROMPT_HEADER}指示。引数: $ARGUMENTS\n` },
      { name: 'not-last', content: `${PROMPT_HEADER}指示。\n\n---\n\n$ARGUMENTS\n\n補足。\n` },
      { name: 'twice', content: `${PROMPT_HEADER}$ARGUMENTS を使う。\n\n---\n\n$ARGUMENTS\n` },
    ],
  )

  try {
    const report = verifyHarness(fixture.root)
    const flagged = report.issues
      .filter((issue) => issue.code === 'missing-arguments-footer')
      .map((issue) => issue.entry)
      .sort()

    assert.equal(report.ok, false)
    assert.deepEqual(flagged, ['inline', 'missing', 'not-last', 'twice'])
  } finally {
    fixture.cleanup()
  }
})

function principleFixture(playbookFrontmatter: Record<string, string>) {
  return createHarnessFixture([
    { kind: 'playbook', name: 'sample' },
    { kind: 'playbook', name: 'dev', frontmatter: { name: 'dev', description: 'dev の説明', ...playbookFrontmatter } },
    { kind: 'principle', name: 'alpha' },
    { kind: 'principle', name: 'beta' },
  ])
}

test('principle も README.md と frontmatter を検証する', () => {
  const fixture = createHarnessFixture([
    { kind: 'playbook', name: 'sample' },
    { kind: 'principle', name: 'broken', readme: false, frontmatter: { name: 'broken' } },
  ])

  try {
    const report = verifyHarness(fixture.root)
    const codes = report.issues.filter((issue) => issue.kind === 'principle').map((issue) => issue.code)

    assert.equal(report.ok, false)
    assert.deepEqual(codes.sort(), ['missing-description', 'missing-file'])
  } finally {
    fixture.cleanup()
  }
})

test('playbook が実在する principle だけを参照していれば ok', () => {
  const fixture = principleFixture({ principles: '[alpha, beta]' })

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
    assert.equal(report.warningCount, 0)
  } finally {
    fixture.cleanup()
  }
})

test('playbook が存在しない principle を参照していれば error で、名前を示す', () => {
  const fixture = principleFixture({ principles: '[alpha, missing]' })

  try {
    const report = verifyHarness(fixture.root)
    const issue = report.issues.find((candidate) => candidate.code === 'unknown-principle')

    assert.equal(report.ok, false)
    assert.equal(issue?.severity, 'error')
    assert.equal(issue?.kind, 'playbook')
    assert.equal(issue?.entry, 'dev')
    assert.match(issue?.message ?? '', /missing/)
  } finally {
    fixture.cleanup()
  }
})

test('principle のディレクトリはあっても PRINCIPLE.md がなければ参照は unknown-principle', () => {
  const fixture = createHarnessFixture([
    { kind: 'playbook', name: 'dev', frontmatter: { name: 'dev', description: 'd', principles: '[alpha]' } },
    { kind: 'principle', name: 'alpha', omitFile: true },
  ])

  try {
    const report = verifyHarness(fixture.root)

    assert.ok(report.issues.some((issue) => issue.code === 'unknown-principle'))
  } finally {
    fixture.cleanup()
  }
})

test('principles が不正な書式なら invalid-principles', () => {
  for (const principles of ['alpha', '[alpha, alpha]', '[Alpha]', '[]x']) {
    const fixture = principleFixture({ principles })

    try {
      const report = verifyHarness(fixture.root)

      assert.equal(report.ok, false, principles)
      assert.ok(
        report.issues.some((issue) => issue.kind === 'playbook' && issue.code === 'invalid-principles'),
        principles,
      )
    } finally {
      fixture.cleanup()
    }
  }
})

test('principles: [] は空のリストとして許す', () => {
  const fixture = principleFixture({ principles: '[]' })

  try {
    const report = verifyHarness(fixture.root)

    assert.equal(report.ok, true)
  } finally {
    fixture.cleanup()
  }
})
