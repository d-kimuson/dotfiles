import { DatabaseSync } from 'node:sqlite'
import { ensureRuntimeDirs, getDbPath } from '../paths.ts'

export interface SessionRow {
  id: string
  cli_prefix: string
  identifier: string
  repo_root: string
  parent_session_id: string | null
  status: string
  session_file: string
  created_at: string
  updated_at: string
}

export function openBoardDb(): DatabaseSync {
  ensureRuntimeDirs()
  const db = new DatabaseSync(getDbPath())
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA foreign_keys = ON;')

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      cli_prefix TEXT NOT NULL,
      identifier TEXT NOT NULL,
      repo_root TEXT NOT NULL,
      parent_session_id TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      session_file TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_repo_status
      ON sessions(repo_root, status);

    DROP TABLE IF EXISTS messages;

    CREATE TABLE IF NOT EXISTS session_refs (
      session_id TEXT NOT NULL,
      ref_name TEXT NOT NULL,
      loaded_at TEXT NOT NULL,
      PRIMARY KEY (session_id, ref_name)
    );
  `)

  return db
}

export function upsertSession(
  db: DatabaseSync,
  params: {
    id: string
    cliPrefix: string
    identifier: string
    repoRoot: string
    parentSessionId?: string | null
    sessionFile: string
  },
): SessionRow {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO sessions (
      id, cli_prefix, identifier, repo_root, parent_session_id,
      status, session_file, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      repo_root = excluded.repo_root,
      parent_session_id = COALESCE(excluded.parent_session_id, sessions.parent_session_id),
      status = 'active',
      session_file = excluded.session_file,
      updated_at = excluded.updated_at
  `).run(
    params.id,
    params.cliPrefix,
    params.identifier,
    params.repoRoot,
    params.parentSessionId ?? null,
    params.sessionFile,
    now,
    now,
  )

  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(params.id) as unknown as SessionRow
}

export function getSession(db: DatabaseSync, id: string): SessionRow | undefined {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRow | undefined
}

export function listSessions(
  db: DatabaseSync,
  opts: { repoRoot?: string; includeArchived?: boolean } = {},
): SessionRow[] {
  const conditions: string[] = []
  const args: string[] = []

  if (opts.repoRoot) {
    conditions.push('repo_root = ?')
    args.push(opts.repoRoot)
  }
  if (!opts.includeArchived) {
    conditions.push("status = 'active'")
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  return db
    .prepare(`SELECT * FROM sessions ${where} ORDER BY updated_at DESC`)
    .all(...args) as unknown as SessionRow[]
}

export function markSessionArchived(
  db: DatabaseSync,
  id: string,
  archivedPath: string,
): void {
  const now = new Date().toISOString()
  db.prepare(`
    UPDATE sessions
    SET status = 'archived', session_file = ?, updated_at = ?
    WHERE id = ?
  `).run(archivedPath, now, id)
}

export function getLoadedRefs(db: DatabaseSync, sessionId: string): Set<string> {
  const rows = db
    .prepare('SELECT ref_name FROM session_refs WHERE session_id = ?')
    .all(sessionId) as unknown as { ref_name: string }[]
  return new Set(rows.map((r) => r.ref_name))
}

export function recordLoadedRef(
  db: DatabaseSync,
  sessionId: string,
  refName: string,
): void {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT OR IGNORE INTO session_refs (session_id, ref_name, loaded_at)
    VALUES (?, ?, ?)
  `).run(sessionId, refName, now)
}
