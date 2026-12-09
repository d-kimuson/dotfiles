import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { applyLinesToDocument, applySessionToDocument, DATA_ANCHOR, nextSessionRecord, recordLines, sessionEdit, toLine } from './dashboard.ts'

const defaults = { now: '2026-12-08T10:00:00+09:00', cwd: '/repo', repo: 'owner/repo' }

function applyEdit(doc: string, edit: { oldText: string; newText: string }): string {
  assert.equal(doc.split(edit.oldText).length, 2, 'oldText must match exactly once')
  return doc.replace(edit.oldText, edit.newText)
}

describe('dashboard session', () => {
  it('inserts a new session at the top of the data and replaces only its own line afterwards', () => {
    const other = '{"kind":"task","id":"t1"}'
    let doc = `<html>\n${DATA_ANCHOR}${other}\n</script>\n`

    const first = nextSessionRecord(null, { id: 'pi:abc', title: '調べる', taskId: 't1' }, defaults)
    doc = applyEdit(doc, sessionEdit(null, first))

    const second = nextSessionRecord(
      first,
      { id: 'pi:abc', status: 'waiting' },
      { ...defaults, now: '2026-12-08T11:00:00+09:00' },
    )
    doc = applyEdit(doc, sessionEdit(first, second))

    const lines = doc.split(DATA_ANCHOR)[1]?.split('\n</script>')[0]?.split('\n') ?? []
    assert.deepEqual(lines, [toLine(second), other])
    const record = JSON.parse(lines[0] ?? '{}')
    assert.equal(record.runtime, 'pi')
    assert.equal(record.status, 'waiting')
    assert.equal(record.taskId, 't1')
    assert.equal(record.startedAt, '2026-12-08T10:00:00+09:00')
    assert.equal(record.updatedAt, '2026-12-08T11:00:00+09:00')
  })

  it('updates a whole document by id even when the local record is stale', () => {
    const other = '{"kind":"task","id":"t1"}'
    const first = nextSessionRecord(null, { id: 'pi:abc', title: '調べる' }, defaults)
    let doc = applySessionToDocument(`<html>\n${DATA_ANCHOR}${other}\n</script>\n`, first)
    const edited = doc.replace('調べる', '人が直した題')
    const second = nextSessionRecord(first, { id: 'pi:abc', status: 'done' }, defaults)
    doc = applySessionToDocument(edited, second)
    assert.equal(doc, `<html>\n${DATA_ANCHOR}${toLine(second)}\n${other}\n</script>\n`)
    assert.throws(() => applySessionToDocument('<html></html>', second), /dashboard-data/)
  })

  it('rejects ids without a runtime prefix and new sessions without a title', () => {
    assert.throws(() => nextSessionRecord(null, { id: 'abc', title: 'x' }, defaults), /runtime/)
    assert.throws(() => nextSessionRecord(null, { id: 'pi:abc' }, defaults), /--title/)
  })
})

describe('dashboard put', () => {
  it('fills defaults, orders fields and keys a plan by its date', () => {
    const [plan, task] = recordLines(
      [
        JSON.stringify({ kind: 'plan', date: '2026-12-10', goal: 'g', steps: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', after: ['a'], critical: true }] }),
        JSON.stringify({ title: 'T', kind: 'task', id: 't', number: 3, column: 'todo' }),
      ].join('\n'),
    )
    assert.deepEqual(JSON.parse(plan!), {
      kind: 'plan',
      id: '2026-12-10',
      date: '2026-12-10',
      goal: 'g',
      steps: [
        { id: 'a', title: 'A', taskId: null, after: [], critical: false },
        { id: 'b', title: 'B', taskId: null, after: ['a'], critical: true },
      ],
    })
    assert.equal(task, JSON.stringify({ kind: 'task', id: 't', number: 3, title: 'T', description: '', column: 'todo', today: false, tags: [], start: null, due: null, links: [], log: [] }))
  })

  it('rejects unknown kinds, sessions, bad values and dangling step references', () => {
    assert.throws(() => recordLines('{"kind":"note"}'), /kind must be/)
    assert.throws(() => recordLines('{"kind":"session","id":"pi:1"}'), /ah dashboard session/)
    assert.throws(() => recordLines('{"kind":"task","id":"t","number":1,"title":"T","column":"later"}'), /column/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","after":["x"]}]}'), /unknown step x/)
  })

  it('replaces lines with the same kind and id and puts new lines first in their given order', () => {
    const doc = `<html>\n${DATA_ANCHOR}{"kind":"link","id":"x","title":"old"}\n{"kind":"task","id":"x"}\n</script>\n`
    const out = applyLinesToDocument(doc, ['{"kind":"link","id":"y"}', '{"kind":"link","id":"x","title":"new"}', '{"kind":"link","id":"z"}'])
    assert.equal(out, `<html>\n${DATA_ANCHOR}{"kind":"link","id":"y"}\n{"kind":"link","id":"z"}\n{"kind":"link","id":"x","title":"new"}\n{"kind":"task","id":"x"}\n</script>\n`)
  })
})
