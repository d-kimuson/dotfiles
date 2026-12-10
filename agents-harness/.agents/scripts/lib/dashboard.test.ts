import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { applyLinesToDocument, applySessionToDocument, DATA_ANCHOR, nextSessionRecord, recordLines, resolveSessionId, sessionEdit, toLine } from './dashboard.ts'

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

  it('records a session url with any scheme, keeps it on later updates and rejects a url without a scheme', () => {
    const first = nextSessionRecord(null, { id: 'pi:abc', title: 'x', url: 'orca://session/abc' }, defaults)
    assert.equal(first.url, 'orca://session/abc')
    assert.equal(nextSessionRecord(first, { id: 'pi:abc', status: 'done' }, defaults).url, 'orca://session/abc')
    assert.equal(nextSessionRecord(null, { id: 'pi:abc', title: 'x' }, defaults).url, null)
    assert.throws(() => nextSessionRecord(null, { id: 'pi:abc', title: 'x', url: 'session/abc' }, defaults), /--url/)
    assert.throws(() => nextSessionRecord(null, { id: 'pi:abc', title: 'x', url: 'javascript:alert(1)' }, defaults), /--url/)
    assert.equal(nextSessionRecord(null, { id: 'pi:abc', title: 'x', url: 'https://claude.ai/code/s1' }, defaults).url, 'https://claude.ai/code/s1')
  })

  it('writes a stored record without url as the same line as before url existed', () => {
    const { url: _url, ...stored } = nextSessionRecord(null, { id: 'pi:abc', title: 'x' }, defaults)
    assert.equal(toLine(stored).includes('"url"'), false)
  })

  it('rejects ids without a runtime prefix and new sessions without a title', () => {
    assert.throws(() => nextSessionRecord(null, { id: 'abc', title: 'x' }, defaults), /runtime/)
    assert.throws(() => nextSessionRecord(null, { id: 'pi:abc' }, defaults), /--title/)
  })

  it('records a parent equal to the session itself as no parent, also when the stored record has it', () => {
    const self = nextSessionRecord(null, { id: 'pi:abc', title: 'x', parentSessionId: 'pi:abc' }, defaults)
    assert.equal(self.parentSessionId, null)
    const stale = { ...self, parentSessionId: 'pi:abc' }
    assert.equal(nextSessionRecord(stale, { id: 'pi:abc', status: 'done' }, defaults).parentSessionId, null)
  })

  it('gives a SubAgent sharing its parent\'s session id its own stable id derived from the title', () => {
    const currentId = () => 'claude-code:p1'
    const sub = resolveSessionId({ explicitId: undefined, currentId, parentSessionId: 'claude-code:p1', title: '調べる' })
    assert.match(sub, /^claude-code:p1\/[0-9a-f]{8}$/)
    assert.equal(resolveSessionId({ explicitId: undefined, currentId, parentSessionId: 'claude-code:p1', title: '調べる' }), sub)
    assert.notEqual(resolveSessionId({ explicitId: undefined, currentId, parentSessionId: 'claude-code:p1', title: '直す' }), sub)
    assert.equal(nextSessionRecord(null, { id: sub, title: '調べる', parentSessionId: 'claude-code:p1' }, defaults).parentSessionId, 'claude-code:p1')
    assert.equal(resolveSessionId({ explicitId: undefined, currentId, parentSessionId: 'pi:other', title: 't' }), 'claude-code:p1')
    assert.equal(resolveSessionId({ explicitId: 'pi:x', currentId, parentSessionId: 'claude-code:p1', title: 't' }), 'pi:x')
    assert.throws(() => resolveSessionId({ explicitId: undefined, currentId, parentSessionId: 'claude-code:p1', title: undefined }), /--title/)
  })
})

describe('dashboard put', () => {
  it('fills defaults, orders fields and keys a plan by its date', () => {
    const [plan, task] = recordLines(
      [
        JSON.stringify({ kind: 'plan', date: '2026-12-10', goal: 'g', steps: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', type: 'meeting', after: ['a'], critical: true, owner: 'agent', time: '10:30-12:00', change: 'added' }] }),
        JSON.stringify({ title: 'T', kind: 'task', id: 't', number: 3, column: 'todo' }),
      ].join('\n'),
    )
    assert.deepEqual(JSON.parse(plan!), {
      kind: 'plan',
      id: '2026-12-10',
      date: '2026-12-10',
      goal: 'g',
      change: null,
      steps: [
        { id: 'a', title: 'A', type: null, taskId: null, after: [], critical: false, owner: null, time: null, change: null },
        { id: 'b', title: 'B', type: 'meeting', taskId: null, after: ['a'], critical: true, owner: 'agent', time: '10:30-12:00', change: 'added' },
      ],
    })
    assert.equal(task, JSON.stringify({ kind: 'task', id: 't', number: 3, title: 'T', description: '', column: 'todo', today: false, tags: [], start: null, due: null, links: [], log: [], change: null }))
  })

  it('rejects unknown kinds, sessions, bad values and dangling step references', () => {
    assert.throws(() => recordLines('{"kind":"note"}'), /kind must be/)
    assert.throws(() => recordLines('{"kind":"session","id":"pi:1"}'), /ah dashboard session/)
    assert.throws(() => recordLines('{"kind":"task","id":"t","number":1,"title":"T","column":"later"}'), /column/)
    assert.throws(() => recordLines('{"kind":"task","id":"t","number":1,"title":"T","column":"todo","change":"removed"}'), /change/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","after":["x"]}]}'), /unknown step x/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","owner":"team"}]}'), /owner/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","type":"call"}]}'), /type/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","time":"10:30〜12:00"}]}'), /time/)
    assert.throws(() => recordLines('{"kind":"plan","date":"2026-12-10","goal":"g","steps":[{"id":"a","title":"A","time":"25:00"}]}'), /time/)
  })

  it('keeps the next action of a message and defaults it to null', () => {
    const base = { kind: 'message', id: 'm', url: 'https://example.com', source: 'slack', room: '#r', author: 'a', mine: false, text: '要約', at: '2026-12-10T10:00:00+09:00' }
    const [withAction, without] = recordLines([JSON.stringify({ ...base, nextAction: '返信する' }), JSON.stringify(base)].join('\n'))
    assert.equal(JSON.parse(withAction!).nextAction, '返信する')
    assert.equal(JSON.parse(without!).nextAction, null)
    assert.throws(() => recordLines(JSON.stringify({ ...base, nextAction: 1 })), /nextAction/)
  })

  it('defaults a message status to todo, keeps a given status and reads handled: true as done', () => {
    const base = { kind: 'message', id: 'm', url: 'https://example.com', source: 'gmail', room: 'r', author: 'a', mine: false, text: '要約', at: '2026-12-10T10:00:00+09:00' }
    const [none, open, legacy] = recordLines([JSON.stringify({ ...base, status: 'none' }), JSON.stringify(base), JSON.stringify({ ...base, handled: true })].join('\n'))
    assert.equal(JSON.parse(none!).status, 'none')
    assert.equal(JSON.parse(open!).status, 'todo')
    assert.equal(JSON.parse(legacy!).status, 'done')
    assert.equal('handled' in JSON.parse(legacy!), false)
    assert.throws(() => recordLines(JSON.stringify({ ...base, status: 'handled' })), /status/)
  })

  it('keeps the group of a link and defaults it to null', () => {
    const base = { kind: 'link', id: 'l', url: 'https://example.com', title: 'T', source: 'github', role: 'author', at: '2026-12-10T10:00:00+09:00' }
    const [grouped, plain] = recordLines([JSON.stringify({ ...base, group: '方針案: アカウント登録' }), JSON.stringify(base)].join('\n'))
    assert.equal(JSON.parse(grouped!).group, '方針案: アカウント登録')
    assert.equal(JSON.parse(plain!).group, null)
  })

  it('accepts the review column between human and done', () => {
    const [task] = recordLines('{"kind":"task","id":"t","number":1,"title":"T","column":"review"}')
    assert.equal(JSON.parse(task!).column, 'review')
  })

  it('replaces lines with the same kind and id and puts new lines first in their given order', () => {
    const doc = `<html>\n${DATA_ANCHOR}{"kind":"link","id":"x","title":"old"}\n{"kind":"task","id":"x"}\n</script>\n`
    const out = applyLinesToDocument(doc, ['{"kind":"link","id":"y"}', '{"kind":"link","id":"x","title":"new"}', '{"kind":"link","id":"z"}'])
    assert.equal(out, `<html>\n${DATA_ANCHOR}{"kind":"link","id":"y"}\n{"kind":"link","id":"z"}\n{"kind":"link","id":"x","title":"new"}\n{"kind":"task","id":"x"}\n</script>\n`)
  })
})
