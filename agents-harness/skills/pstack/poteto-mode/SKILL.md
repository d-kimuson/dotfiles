---
name: poteto-mode
description: Playbook の連鎖とロール別モデルルーティングで複数 Agent セッションを協調実行するハーネス。作業セッションの開始・Playbook 実行・セッション間通信に使う。
autoload: true
command: true
---

# poteto-mode

`ah` CLI（`PATH` に無い場合は `~/.local/bin/ah`）経由で実行する。

## 手順

1. セッション冒頭で `start-session` を実行する。
   ```bash
   ah poteto-mode start-session --cli <cli-prefix> <identifier>
   ```
   子 Agent として Playbook 指定で起動された場合は `--no-playbook --parent <parent-session-id>` を付ける。

2. 出力された Playbook 一覧から 1 つ選び、`use-playbook` を実行する。
   ```bash
   ah poteto-mode use-playbook --session <session-id> <playbook-name>
   ```

3. 取得した Todo リストをセッションファイルの `## Todos` へ転記し、進捗と Handoff を更新しながら完了させる。

## コマンド一覧

### poteto-mode サブコマンド

| コマンド | 用途 |
|---|---|
| `ah poteto-mode start-session [--no-playbook] [--cli <prefix>] [--parent <id>] <identifier>` | セッション開始 |
| `ah poteto-mode use-playbook [--session <id>] [--force-refs] <name>` | Playbook と参照原則を取得 |
| `ah poteto-mode archive-session <session-id>` | セッションをアーカイブ |
| `ah poteto-mode board list [--all]` | アクティブセッション一覧を表示 |
| `ah poteto-mode board send --from <id> --to <id> <message>` | 他セッションへメッセージ送信 |
| `ah poteto-mode board read --session <id> [--all]` | 自セッション宛のメッセージ取得 |
| `ah poteto-mode show-dep-graph [--format ascii\|mermaid\|html] [--include-refs]` | Playbook・Reference 依存グラフを出力 |
| `ah poteto-mode validate` | Playbook・参照整合性を検証 |

### 共通トップレベルコマンド

| コマンド | 用途 |
|---|---|
| `ah load-context` | 初動ロード対象のスキル一覧・スキルグループ一覧・現在の transport・利用可能なモデルロール一覧を取得 |
| `ah skills search [--group <group>] [query]` | スキルを検索・グループ絞り込みして名前・説明を取得 |
| `ah skills read <name\|group/name>` | 指定スキルの本文とファイルパスを取得 |
| `ah transport [--name]` | この環境の SubAgent / IndependentAgent 起動・連携手順を取得 |
| `ah models [role] \| --panel <name>` | ロール別フォールバック一覧・並列パネル一覧を取得 |
| `ah doctor` | 環境と設定を診断 |
