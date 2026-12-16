import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { SHARED_REFERENCES_DIR } from '../paths.ts'
import { captureBlock } from './rex.ts'
import { getRexStateDir, listAgentRecords, type RexAgentRecord } from './state.ts'
import { decoratedRecord, fetchBlockStates, type BlockStates } from './view.ts'

export interface RexWebOptions {
  host?: string
  port?: number
  repoRoot?: string | null
  allRepos?: boolean
  stateRoot?: string
}

export interface RexWebHandle {
  url: string
  port: number
  server: Server
  close: () => Promise<void>
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

function htmlPath(): string {
  return join(SHARED_REFERENCES_DIR, 'rex', 'dashboard.html')
}

function selectRecords(opts: RexWebOptions): RexAgentRecord[] {
  const records = listAgentRecords(opts.stateRoot ?? getRexStateDir())
  if (opts.allRepos || !opts.repoRoot) return records
  return records.filter((record) => record.repoRoot === opts.repoRoot)
}

function buildSnapshot(opts: RexWebOptions): Record<string, unknown> {
  const records = selectRecords(opts)
  let states: BlockStates = { running: new Map(), present: new Map() }
  let warning: string | null = null
  if (records.length > 0) {
    try {
      states = fetchBlockStates(records)
    } catch (err) {
      warning = err instanceof Error ? err.message : String(err)
    }
  }
  return {
    generated_at: new Date().toISOString(),
    repo_root: opts.allRepos ? null : (opts.repoRoot ?? null),
    all_repos: Boolean(opts.allRepos),
    warning,
    agents: records.map((record) => decoratedRecord(record, states)),
  }
}

function findRecord(agentSelector: string, opts: RexWebOptions): RexAgentRecord | null {
  const records = listAgentRecords(opts.stateRoot ?? getRexStateDir())
  return (
    records.find(
      (record) =>
        record.agentId === agentSelector ||
        record.name === agentSelector ||
        record.label === agentSelector,
    ) ?? null
  )
}

function handler(opts: RexWebOptions) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    try {
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const content = readFileSync(htmlPath(), 'utf8')
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(content)
        return
      }
      if (url.pathname === '/api/agents') {
        json(res, 200, buildSnapshot(opts))
        return
      }
      if (url.pathname === '/api/capture') {
        const selector = url.searchParams.get('agent')
        if (!selector) {
          json(res, 400, { error: 'agent parameter is required' })
          return
        }
        const record = findRecord(selector, opts)
        if (!record) {
          json(res, 404, { error: `agent not found: ${selector}` })
          return
        }
        if (!record.blockId) {
          json(res, 404, { error: 'agent has no block' })
          return
        }
        try {
          const content = captureBlock(record.sessionId, record.blockId, 'text')
          json(res, 200, { agent_id: record.agentId, content })
        } catch (err) {
          json(res, 502, {
            agent_id: record.agentId,
            error: err instanceof Error ? err.message : String(err),
          })
        }
        return
      }
      json(res, 404, { error: 'not found' })
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  }
}

export async function startRexWebServer(opts: RexWebOptions = {}): Promise<RexWebHandle> {
  const host = opts.host ?? '127.0.0.1'
  const requestedPort = opts.port ?? 8787
  const server = createServer(handler(opts))
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(requestedPort, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    throw new Error('Could not resolve Rex web server port')
  }
  const displayHost = host === '::1' ? '[::1]' : host
  return {
    url: `http://${displayHost}:${address.port}`,
    port: address.port,
    server,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
