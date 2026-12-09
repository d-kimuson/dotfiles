import { basename, dirname } from 'node:path'

export interface CurrentSession {
  runtime: string
  id: string
}

// 実行環境がシェルに渡す変数からセッションを求める。子プロセスは親の変数を継承するため、
// 内側で動くことが多い実行環境から順に見る (Claude Code から起動した pi には両方の変数がある)。
export function currentSession(env: NodeJS.ProcessEnv = process.env): CurrentSession | null {
  if (env.PI_SESSION_ID) return { runtime: 'pi', id: env.PI_SESSION_ID }
  // command-code はセッション ID を変数で渡さないが、scratchpad を
  // /tmp/commandcode-<uid>/<cwd>/<session-id>/scratchpad に作り、パスを渡す。
  if (env.COMMANDCODE_SCRATCHPAD) {
    const id = basename(dirname(env.COMMANDCODE_SCRATCHPAD))
    if (id) return { runtime: 'command-code', id }
  }
  if (env.ANTIGRAVITY_CONVERSATION_ID) return { runtime: 'antigravity', id: env.ANTIGRAVITY_CONVERSATION_ID }
  if (env.CODEX_THREAD_ID) return { runtime: 'codex', id: env.CODEX_THREAD_ID }
  if (env.CLAUDE_CODE_SESSION_ID) return { runtime: 'claude-code', id: env.CLAUDE_CODE_SESSION_ID }
  return null
}

export function requireCurrentSession(env: NodeJS.ProcessEnv = process.env): CurrentSession {
  const session = currentSession(env)
  if (!session) {
    throw new Error('Cannot detect the session id of this runtime; pass it explicitly')
  }
  return session
}
