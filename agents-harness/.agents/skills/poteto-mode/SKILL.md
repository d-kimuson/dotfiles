---
name: poteto-mode
description: Playbook の連鎖とロール別モデルルーティングで複数 Agent セッションを協調実行するハーネス。作業セッションの開始・Playbook 実行・セッション間通信に使う。
---

# poteto-mode

## 手順

1. セッション冒頭で `start-session` を実行する。
   ```bash
   node <skill-dir>/scripts/poteto-mode.ts start-session --cli <cli-prefix> <identifier>
   ```
   子 Agent として Playbook 指定で起動された場合は `--no-playbook --parent <parent-session-id>` を付ける。

2. 出力された Playbook 一覧から 1 つ選び、`use-playbook` を実行する。
   ```bash
   node <skill-dir>/scripts/poteto-mode.ts use-playbook --session <session-id> <playbook-name>
   ```

3. 取得した Todo リストをセッションファイルの `## Todos` へ転記し、進捗と Handoff を更新しながら完了させる。

## コマンド一覧

| コマンド | 用途 |
|---|---|
| `start-session [--no-playbook] [--cli <prefix>] [--parent <id>] <identifier>` | セッション開始 |
| `use-playbook [--session <id>] [--force-refs] <name>` | Playbook と参照原則を取得 |
| `skills list` | `internal-skills` の一覧とファイルパスを取得（対象ファイルを Read して使う） |
| `skills search <query>` | `internal-skills` を検索してファイルパスを取得（対象ファイルを Read して使う） |
| `archive-session <session-id>` | セッションをアーカイブ |
| `models [role] \| --panel <name>` | ロール別フォールバック一覧・並列パネル一覧を取得 |
| `board list [--all]` | アクティブセッション一覧を表示 |
| `board send --from <id> --to <id> <message>` | 他セッションへメッセージ送信 |
| `board read --session <id> [--all]` | 自セッション宛のメッセージ取得 |
| `show-dep-graph [--format ascii\|mermaid\|html] [--include-refs]` | Playbook・Reference 依存グラフを出力 |
| `validate` | Playbook・参照整合性を検証 |
| `doctor` | 環境と設定を診断 |
