# chezmoi dotfiles

複数のマシンで同じ開発環境を再現するための設定と、その配布の仕組み。

## Ubiquitous Language

| 用語 | コード | 定義 |
| ---- | ------ | ---- |
| source state | `chezmoi/` (`.chezmoiroot`) | chezmoi が `$HOME` 以下へ配布するファイルの元。`~/.agents` の正本 (harness root) は含まない (`docs/overview.md`) |
| target state | `$HOME` 以下 | source state を apply した結果 |
| conflict | `chezmoi status` | chezmoi が書いた内容と異なる target state を、apply が上書きしようとする状態 |
| harness root | `agents-harness/.agents` | 共通 `AGENTS.md`、`config/models.json`、`references/transports/`、`scripts/ah.ts` の正本。通常マシンの配布先 `~/.agents` はここへの symlink。ネイティブ自動発見を避けるためスキル本体だけ `agents-harness/skills/` に置く |
| 管理層 | — | chezmoi・home-manager・mise・internal CLI・nix profile の区分。ツールや設定はどれか 1 つで管理する (`docs/overview.md`) |
| 反映 | — | 変更を対象マシンに適用すること (apply、switch、install、deliver) |
| 配布 (deliver) | `mcp deliver`、`pi-agent deliver`、`keybindings deliver`、`ah commands deliver` | 設定やスキル frontmatter から各ツールのファイルを生成して書き込む |
| マージ設定 | `merge-config` | ツールが書き換える既存の設定を残し、管理するキーだけを合わせる |
| dry-run | `--dry-run`、`internal/src/dry-run/describe-changes.ts` | 反映せず、変わるキーパスだけを示す |
| ローカル LLM | `local-llm/`、`localLLM` (`chezmoi/.chezmoidata.toml`) | 同じマシンのツールに `https://llama.localhost` で提供する llama.cpp のルータ。`localLLM` が true のマシンでだけ動かす |
| パーソナルダッシュボード | `ah dashboard`、`agents-harness/.agents/references/dashboard/template.html` | 本人のタスク・計画・エージェントのセッション・成果物・メッセージを 1 枚に載せる HTML 文書。英語の文脈では personal dashboard と書く |
| 秘密情報 | `shell/env-secrets.sh.tpl` | API キーなど。1Password の参照 (`op://…`) としてだけコミットする |

## Invariants

- dry-run は設定の値を出力しない (`internal/src/dry-run/describe-changes.test.ts`)
- 秘密情報の値はコミットしない (`docs/guidelines/review/index.md` の `Secret Review`)
