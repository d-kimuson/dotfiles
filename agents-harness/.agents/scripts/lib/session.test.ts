import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { currentSession } from './session.ts'

describe('currentSession', () => {
  it('prefers the innermost runtime when a child inherits the parent variables', () => {
    const env = { CLAUDE_CODE_SESSION_ID: 'parent', PI_SESSION_ID: 'child' }
    assert.deepEqual(currentSession(env), { runtime: 'pi', id: 'child' })
  })

  it('reads the command-code session id from the scratchpad path', () => {
    const env = {
      CLAUDE_CODE_SESSION_ID: 'parent',
      COMMANDCODE_SCRATCHPAD: '/private/tmp/commandcode-501/-repo/15e878dc-83c9/scratchpad',
    }
    assert.deepEqual(currentSession(env), { runtime: 'command-code', id: '15e878dc-83c9' })
  })

  it('reads the antigravity conversation id', () => {
    const env = { CLAUDE_CODE_SESSION_ID: 'parent', ANTIGRAVITY_CONVERSATION_ID: '6d0d0c1e' }
    assert.deepEqual(currentSession(env), { runtime: 'antigravity', id: '6d0d0c1e' })
  })

  it('returns null when no runtime variable is present', () => {
    assert.equal(currentSession({}), null)
  })
})
