# User Scope Harness

- User Scope に配置する私専用のハーネス
- `.agents/` が `~/.agents` の正本（`AGENTS.md`、`config/models.json`、`playbooks/`、`references/`、`scripts/ah.ts`、`troubleshots/`（ユーザースコープのハーネスの不都合の記録）、マシン固有の `config/*.local.json`・`poteto-mode/`・`state/`）。chezmoi (`chezmoi/symlink_dot_agents.tmpl`) が `~/.agents` をここへの symlink にする
- `skills/{group}/{name}/SKILL.md` だけはネイティブの `~/.agents/skills` 自動発見を避けるため `.agents/` の外に置き、`ah` CLI (`~/.agents/scripts/ah.ts` → `~/.local/bin/ah`) 経由でスキル一覧の取得 (`ah load-context`) と動的検索・読み込み (`ah skills search` / `ah skills read`) を行う
- 外部リポジトリの skill は `skills/external/{group}/{name}/` に置き、`ah skills add` / `outdated` / `update` / `remove` で取得元とバージョンを `skills/external/skills-lock.json` に記録して管理する (`docs/coding-agents.md`)
- frontmatter に `command: true`（またはコマンド名）を持つスキルは、`ah commands deliver` により Claude Code (`~/.claude/commands/`)・Pi (`~/.pi/agent/prompts/`)・Codex (`~/.codex/prompts/`)・Command Code (`~/.commandcode/commands/`)・Antigravity (`~/.gemini/config/skills/<cmd>/SKILL.md`) 向けの slash command を機械的に生成する
- スキルの `model-invocable` は `.agents/config/skill-overrides.json` で上書きできる (`docs/coding-agents.md`)
- `.agents/config/models.json`（→ `~/.agents/config/models.json`）がロール別モデル候補とパネルの正本（Git 管理）。環境ごとの `transport` と利用可能 `providers` は Git 管理外の `~/.agents/config/providers.local.json`（または環境変数 `AH_TRANSPORT` / `AH_PROVIDERS`）で指定し、`ah models` が自動でフィルタして返す
- `ah transport` でこの環境の SubAgent / IndependentAgent 起動手順（`.agents/references/transports/<transport>.md`）のみを取得できる。`rex` transport では `ah rex` サブコマンドで SubAgent / IndependentAgent の起動、worktree、レイアウト、監視、停止、再開、報告を操作する。runtime 固有の CLI 起動・resume 知識は `.agents/references/transports/references/agent-cli-adaption.md` に集約する
- `providers.local.json` の `dashboard.url` にパーソナルダッシュボードの URL を書く。`ah dashboard` は URL とテンプレート（`.agents/references/dashboard/template.html`）を示し、`ah dashboard session` はセッションの行を書き換える置き換え前と後の文字列を出力し、`--file` を付けると手元に保存した文書を書き換える。`ah dashboard put` は plan・task・link・message の行を検査して作る。ホストへの書き込みは、環境で使える MCP などを使ってエージェントが行う
- `ah sessions` は Claude Code・Codex・Pi・Command Code のセッションログから、期間内に本人が書いた発言を抜き出す。`process/daily-planning` スキルは、`ah sessions` などで集めた行動を Git 管理外の `~/.agents/state/daily-summaries/` に記録し、その日の計画をパーソナルダッシュボードに載せる。`process/retrospective` スキルは、デイリーサマリー・`ah sessions`・`~/.agents/troubleshots/` から対象期間の行動をまとめ、語彙・知識・判断・改善の観点で本人を grill する
- `process/configure-delivery-pipeline` スキルは、本人との対話で対象リポジトリに UX プロトタイプ・形式モデル・Ready / QA Criteria と、それらを読み込む project スコープのハーネスを作り、PR にする。`process/codebase-audit` スキルは、直近の変更からコードベースの劣化を診断し、議論用ページで本人と合意した改善を PR にする
- Playbook は `.agents/playbooks/<group>/<name>.yaml` に置き、ディレクトリ階層が id (`<group>/<name>`) になる。`ah playbooks <subcommand>` で一覧・実行・検証する。モデル解決 (`ah models`)・transport 確認 (`ah transport`)・診断 (`ah doctor`)・スキル管理 (`ah skills`) はトップレベルコマンドとして提供する
- 旧ハーネスは `skills/legacy/legacy-harness/` にまとめている (`/legacy-harness`)
- 外部 CLI の自動生成物やローカル状態など、Git 管理外にするファイルは `.gitignore` で除外している

## CLI と検証

```sh
pnpm ah doctor
pnpm ah load-context
pnpm ah commands deliver --dry-run
pnpm ah playbooks validate
pnpm test
pnpm exec tsc -p . --noEmit
```
