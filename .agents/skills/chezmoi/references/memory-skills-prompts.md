# Memory / skills / prompts の一本化

## Memory

- どの CLI にもグローバルの user memory (`~/.claude/CLAUDE.md`、`~/.codex/AGENTS.md` など) を配らない。
- 旧ハーネスの指示は `agents-harness/.agents/skills/legacy-harness/SKILL.md` にあり、`/legacy-harness` で呼んだときだけ有効になる。
- 例外は Pi の `~/.pi/agent/AGENTS.md` で、pueue とタイムアウトの Pi 固有の指示だけを持つ。

## Skills

- 正本: `agents-harness/.agents/skills/` (`~/.agents/skills/`)
- Claude / Codex: `~/.claude/skills`、`~/.codex/skills` は `~/.agents/skills` への symlink。
- Command Code: `~/.agents/skills` を自動発見する。`~/.commandcode/skills` は作らない。
- OpenCode: `~/.config/opencode/skills` を `~/.agents/skills` への symlink にする。
- Pi: `~/.pi/agent/settings.json` の `skills` で `~/.agents/skills` を指定する。
- 外部 skill は `npx skills add ... -a codex` で `~/.agents/skills` に入れる。実体は working tree なので、git で commit すれば取り込みは完了する。
- import された複製 (`~/.commandcode/skills` など) は `run_once_before_*` で消す。

## Prompts

- 正本: `agents-harness/.agents/skills/legacy-harness/prompts/` (`~/.agents/skills/legacy-harness/prompts/`)
- CLI の commands (`~/.claude/commands` など) には配らない。`/legacy-harness <name> [引数...]` で呼ぶ。

## Project scope (Command Code)

プロジェクトでは `.agents/` を標準にし、Command Code が読めないものだけ `.commandcode/` に symlink する。

| パス | Command Code | 対応 |
| --- | --- | --- |
| `.agents/skills/` | 自動発見する (`.commandcode/skills/` が優先) | symlink 不要 |
| `.agents/prompts/` | 読まない (`.commandcode/commands/` のみ) | `.commandcode/commands` → `../.agents/prompts` |
| root `AGENTS.md` | 読む | symlink 不要 |
| `.agents/AGENTS.md` | 読まない | `.commandcode/AGENTS.md` → `../.agents/AGENTS.md` |
| `.agents/agents/` | 読まない (`.commandcode/agents/` のみ) | `.commandcode/agents` → `../.agents/agents` |
| `.agents/mods/` | 読まない (`.commandcode/mods/` のみ) | `.commandcode/mods` → `../.agents/mods` |

project taste は `.commandcode/taste/` にローカル保存される。Git 共有ではなく `npx taste push` / `npx taste pull` を使い、グローバル gitignore で `**/.commandcode/taste/` を無視する。
`**.commandcode/settings.local.json` も個人用なのでグローバル gitignore の対象にする。

project scope の symlink 同期は `kimuson-harness` skill の sync playbook を使う。

## 注意

- 正本を 1 つにし、コピーを作らない。
- CLI 固有の場所に独自 skill を置かない。必要な追加は Git 管理外のローカル層に置く。
- `~/.agents` のうち Git 管理外にする対象は `agents-harness/.gitignore` を参照する。`~/.agents` の仕組みは `docs/overview.md` を参照する。
