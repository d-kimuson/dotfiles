import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { loadModelsConfig, loadProvidersLocal, lookupRole, providerOfCandidate } from './models.ts'

describe('models & environment filtering', () => {
  it('extracts provider from candidate specs', () => {
    assert.equal(providerOfCandidate('claude-code:claude-opus-5-5:high'), 'claude-code')
    assert.equal(providerOfCandidate('pi:opencode-go/deepseek-v4.1-flash:high'), 'opencode-go')
    assert.equal(providerOfCandidate('pi:openai-codex/gpt-6.1-terra:high'), 'openai-codex')
    assert.equal(
      providerOfCandidate('command-code:deepseek/deepseek-v4.1-flash-fast:high'),
      'command-code',
    )
    assert.equal(providerOfCandidate('antigravity:gemini-4-neon:medium'), 'antigravity')
    assert.equal(providerOfCandidate('codex:gpt-6.1-terra:high'), 'openai-codex')
    assert.equal(
      providerOfCandidate('lazydsh:fireworks/deepseek-v4p1-flash-1214-ultrafast:high'),
      'fireworks',
    )
  })

  it('fills keys missing from providers.local.json with the legacy state providers.json', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ah-models-test-'))
    const providersLocalPath = join(tmp, 'providers.local.json')
    const legacyStateProvidersPath = join(tmp, 'legacy-providers.json')
    try {
      writeFileSync(providersLocalPath, JSON.stringify({ dashboard: { url: 'https://example.com/p/x' } }), 'utf8')
      writeFileSync(legacyStateProvidersPath, JSON.stringify({ providers: ['claude-code'] }), 'utf8')
      const { config, path } = loadProvidersLocal({ providersLocalPath, legacyStateProvidersPath })
      assert.equal(path, providersLocalPath)
      assert.deepEqual(config?.providers, ['claude-code'])
      assert.equal(config?.dashboard?.url, 'https://example.com/p/x')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('filters core roles, specialists, and panels by providers.local.json and env overrides', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ah-models-test-'))
    const modelsPath = join(tmp, 'models.json')
    const providersLocalPath = join(tmp, 'providers.local.json')
    const legacyStateProvidersPath = join(tmp, 'legacy-providers.json')

    try {
      writeFileSync(
        modelsPath,
        JSON.stringify({
          roles: {
            core: {
              worker: {
                description: 'Balanced general worker',
                candidates: ['claude-code:claude-opus-5-5:medium', 'antigravity:gemini-4-neon:medium'],
              },
              'cheap-worker': {
                description: 'Fast lightweight worker',
                candidates: ['pi:opencode-go/deepseek-v4.1-flash:high', 'claude-code:sonnet:medium'],
              },
            },
            featured: {
              writer: {
                description: 'Technical writing',
                candidates: ['antigravity:gemini-4-neon:medium', 'claude-code:claude-opus-5-5:medium'],
              },
            },
          },
          panels: {
            review: {
              description: 'Cross-vendor review',
              candidates: [
                'claude-code:claude-opus-5-5:xhigh',
                'pi:openai-codex/gpt-6.1-terra:high',
                'antigravity:gemini-4-neon:high',
              ],
            },
          },
        }),
        'utf8',
      )

      writeFileSync(
        providersLocalPath,
        JSON.stringify({
          transport: 'orca',
          providers: ['claude-code', 'opencode-go'],
        }),
        'utf8',
      )

      // 1. Local config (orca + claude-code, opencode-go)
      const localRes = loadModelsConfig({
        modelsPath,
        providersLocalPath,
        legacyStateProvidersPath,
        env: {},
        isCommandAvailableFn: () => true,
      })
      assert.ok(localRes)
      assert.equal(localRes.transport, 'orca')
      assert.equal(localRes.roles.core.worker?.description, 'Balanced general worker')
      assert.deepEqual(localRes.roles.core.worker?.candidates, ['claude-code:claude-opus-5-5:medium'])
      assert.deepEqual(localRes.roles.core['cheap-worker']?.candidates, [
        'pi:opencode-go/deepseek-v4.1-flash:high',
        'claude-code:sonnet:medium',
      ])
      assert.deepEqual(lookupRole(localRes, 'writer')?.candidates, [
        'claude-code:claude-opus-5-5:medium',
      ])
      assert.deepEqual(localRes.panels.review?.candidates, ['claude-code:claude-opus-5-5:xhigh'])

      // 2. AH_TRANSPORT=claude-code automatically restricts to claude-code only
      const ccWebRes = loadModelsConfig({
        modelsPath,
        providersLocalPath,
        legacyStateProvidersPath,
        env: { AH_TRANSPORT: 'claude-code' },
        isCommandAvailableFn: () => true,
      })
      assert.ok(ccWebRes)
      assert.equal(ccWebRes.transport, 'claude-code')
      assert.deepEqual(ccWebRes.providers, ['claude-code'])
      assert.deepEqual(ccWebRes.roles.core['cheap-worker']?.candidates, ['claude-code:sonnet:medium'])

      // 3. AH_PROVIDERS override
      const envProvidersRes = loadModelsConfig({
        modelsPath,
        providersLocalPath,
        legacyStateProvidersPath,
        env: { AH_TRANSPORT: 'orca', AH_PROVIDERS: 'antigravity,openai-codex' },
        isCommandAvailableFn: () => true,
      })
      assert.ok(envProvidersRes)
      assert.deepEqual(envProvidersRes.roles.core['cheap-worker']?.candidates, [])
      assert.deepEqual(lookupRole(envProvidersRes, 'writer')?.candidates, [
        'antigravity:gemini-4-neon:medium',
      ])
      assert.deepEqual(envProvidersRes.panels.review?.candidates, [
        'pi:openai-codex/gpt-6.1-terra:high',
        'antigravity:gemini-4-neon:high',
      ])
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
