import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { handoffDirName } from './handoff.ts'

describe('handoff', () => {
  it('names the directory after the local start time and the session id', () => {
    const date = new Date(2026, 11, 8, 6, 57, 37)
    assert.equal(handoffDirName(date, 'abc-123'), '20261208065737-abc-123')
  })

  it('rejects session ids that are unsafe as a directory name', () => {
    assert.throws(() => handoffDirName(new Date(), '../x'), /Session id/)
    assert.throws(() => handoffDirName(new Date(), 'claude-code:abc'), /Session id/)
  })
})
