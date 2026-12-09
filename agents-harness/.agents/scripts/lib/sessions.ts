// Claude Code・Codex・Pi・Command Code のセッションログから、期間内に本人が書いたメッセージだけを Markdown で出力する。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { zstdDecompressSync } from "node:zlib"

export type Agent = "claude" | "codex" | "pi" | "commandcode"
export type Session = { agent: Agent; path: string; cwd?: string; messages: { at: string; text: string }[] }

// パーソナルダッシュボードのカードに付けるセッションの参照 (`<provider> <id>`)。id はログのファイル名の末尾の UUID。
const PROVIDERS: Record<Agent, string> = { claude: "claude-code", codex: "codex", pi: "pi", commandcode: "command-code" }
export const sessionRef = (agent: Agent, path: string): string | undefined => {
  const id = path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(\.zst)?$/)?.[1]
  return id === undefined ? undefined : `${PROVIDERS[agent]} ${id}`
}

const DEFAULT_HOURS = 24

const textsOf = (content: unknown): string[] => {
  if (typeof content === "string") return [content]
  if (!Array.isArray(content)) return []
  return content.flatMap((part) =>
    (part?.type === "text" || part?.type === "input_text") && typeof part.text === "string" ? [part.text] : [],
  )
}

// エージェントが差し込む文脈や、別エージェントからの委譲文は本人の発言ではないので除く。slash command は "/name args" に戻す。
export const normalize = (text: string): string | undefined => {
  const command = text.match(/<command-name>(.*?)<\/command-name>/s)
  if (command !== null) {
    const args = text.match(/<command-args>(.*?)<\/command-args>/s)?.[1]?.trim()
    return [command[1]?.trim(), args].filter(Boolean).join(" ")
  }
  const trimmed = text.trim()
  if (trimmed === "" || trimmed.startsWith("<") || trimmed.startsWith("# AGENTS.md instructions")) return undefined
  if (/^(You are working inside Orca|Please carry out this task from my Orca coordinator|This session is being continued from a previous conversation)/.test(trimmed))
    return undefined
  return trimmed
}

export const parseSession = (agent: Agent, path: string, lines: string[]): Session => {
  const session: Session = { agent, path, messages: [] }
  for (const line of lines) {
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    let at: string | undefined
    let texts: string[] = []
    if (agent === "claude") {
      session.cwd ??= record.cwd
      if (record.type === "user" && record.isSidechain !== true && record.isMeta !== true) {
        at = record.timestamp
        texts = textsOf(record.message?.content)
      }
    } else if (agent === "codex") {
      if (record.type === "session_meta") session.cwd ??= record.payload?.cwd
      if (record.type === "response_item" && record.payload?.type === "message" && record.payload.role === "user") {
        at = record.timestamp
        texts = textsOf(record.payload.content)
      }
    } else {
      if (record.type === "session") session.cwd ??= record.cwd
      if (record.type === "message" && record.message?.role === "user") {
        at = record.timestamp
        texts = textsOf(record.message.content)
      }
    }
    if (at === undefined) continue
    for (const text of texts) {
      const normalized = normalize(text)
      // compaction や再送で同じ発言が繰り返し記録されるので、セッション内の重複は最初の 1 件だけ残す。
      if (normalized !== undefined && !session.messages.some((m) => m.text === normalized)) session.messages.push({ at, text: normalized })
    }
  }
  return session
}

const walk = (dir: string): string[] => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "subagents" ? [] : walk(path)
    return /\.jsonl(\.zst)?$/.test(entry.name) ? [path] : []
  })
}

export const renderMarkdown = (sessions: Session[], since: string, maxChars: number): string => {
  const out = [`# Session log since ${since}`, ""]
  for (const s of sessions) {
    out.push(`## ${s.agent} · ${s.cwd ?? "?"} · ${s.messages[0]?.at ?? ""}`, "", `log: ${s.path}`, ...(sessionRef(s.agent, s.path) === undefined ? [] : [`session: ${sessionRef(s.agent, s.path)}`]), "")
    for (const m of s.messages) {
      const text = m.text.replace(/\s+/g, " ")
      out.push(`- [${m.at}] ${text.length > maxChars ? `${text.slice(0, maxChars)}…` : text}`)
    }
    out.push("")
  }
  return out.join("\n")
}

export interface CollectOptions {
  since: string
  until?: string
  agents?: string[]
  home?: string
}

export const collectSessions = ({ since, until, agents, home = homedir() }: CollectOptions): Session[] => {
  const sinceMs = Date.parse(since)
  const untilMs = until === undefined ? Number.POSITIVE_INFINITY : Date.parse(until)
  if (Number.isNaN(sinceMs) || Number.isNaN(untilMs)) throw new Error("--since and --until must be dates or ISO 8601 date-times")
  const inRange = (at: string) => Date.parse(at) >= sinceMs && Date.parse(at) < untilMs
  const roots: [Agent, string][] = [
    ["claude", join(home, ".claude", "projects")],
    ["codex", join(home, ".codex", "sessions")],
    ["pi", join(home, ".pi", "agent", "sessions")],
    ["commandcode", join(home, ".commandcode", "projects")],
  ]
  return roots
    .filter(([agent]) => agents === undefined || agents.includes(agent))
    .flatMap(([agent, root]) =>
      walk(root)
        .filter((path) => statSync(path).mtimeMs >= sinceMs)
        .map((path) => {
          const raw = readFileSync(path)
          const text = path.endsWith(".zst") ? zstdDecompressSync(raw).toString("utf8") : raw.toString("utf8")
          const session = parseSession(agent, path, text.split("\n"))
          session.messages = session.messages.filter((m) => inRange(m.at))
          return session
        }),
    )
    .filter((s) => s.messages.length > 0)
    .sort((a, b) => (a.messages[0]?.at ?? "").localeCompare(b.messages[0]?.at ?? ""))
}

// YYYY-MM-DD はローカル時刻のその日の 0 時とする。
export const parseSince = (value: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`).toISOString() : value

export const SESSIONS_USAGE = `Usage: ah sessions [--since <date|date-time>] [--until <date|date-time>] [--agent <claude|codex|pi|commandcode>]... [--max-chars <n>]
  Prints, as Markdown, the messages the user wrote in Claude Code, Codex, Pi and Command Code sessions.
  A date (YYYY-MM-DD) means 00:00 local time. --since defaults to 24 hours ago; --until is exclusive and defaults to now.`

export const runSessions = (args: string[]): number => {
  const { values } = parseArgs({
    args,
    options: {
      since: { type: "string" },
      until: { type: "string" },
      "max-chars": { type: "string", default: "800" },
      agent: { type: "string", multiple: true },
      help: { type: "boolean", short: "h" },
    },
  })
  if (values.help === true) {
    console.log(SESSIONS_USAGE)
    return 0
  }
  const since = values.since === undefined ? new Date(Date.now() - DEFAULT_HOURS * 60 * 60 * 1000).toISOString() : parseSince(values.since)
  const until = values.until === undefined ? undefined : parseSince(values.until)
  const sessions = collectSessions({ since, until, agents: values.agent })
  console.log(renderMarkdown(sessions, until === undefined ? since : `${since} until ${until}`, Number(values["max-chars"])))
  return 0
}
