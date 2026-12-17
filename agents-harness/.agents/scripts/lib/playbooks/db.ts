import { DatabaseSync } from 'node:sqlite'
import { ensureRuntimeDirs, getDbPath } from '../paths.ts'

export function openPlaybookDb(): DatabaseSync {
  ensureRuntimeDirs()
  const db = new DatabaseSync(getDbPath())
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA foreign_keys = ON;')

  db.exec(`
    DROP TABLE IF EXISTS sessions;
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

export function getLoadedRefs(db: DatabaseSync, sessionId: string): Set<string> {
  const rows = db
    .prepare('SELECT ref_name FROM session_refs WHERE session_id = ?')
    .all(sessionId)
  return new Set(
    rows.filter(
      (row): row is { ref_name: string } =>
        typeof row === 'object' &&
        row !== null &&
        'ref_name' in row &&
        typeof row.ref_name === 'string',
    ).map((row) => row.ref_name),
  )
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
