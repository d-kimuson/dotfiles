# Transport: rex（Rex 上での端末オーケストレーション）

SubAgent（同一ワークスペース）と IndependentAgent（worktree 分離）は `ah rex` サブコマンドで起動する。Rex は Session・Window・Block と PTY の実行基盤を提供し、`ah rex` がレイアウト・worktree・モデル選択・メッセージング・再開情報を管理する。

runtime ごとの CLI 起動・effort 変換・onboarding/trust の扱い・resume command は [references.md](references.md) に従う。

## レイアウト

- Session は Main Window を持ち、その Main Block の右に SubAgent 用カラムを作る
- SubAgent は Main Block の右カラムに縦積みで追加する
- IndependentAgent は worktree 専用の Window を1つ作る
- 起動しても Main Window のフォーカスは奪わない

## 起動

### SubAgent

```bash
ah rex launch subagent --role <role> --name <task-name> --brief <brief-file> --json
```

- `$REX_BLOCK` を Main Block とし、右カラムの幅は `--column-ratio <percent>` で指定する（既定 30%）
- 既存の SubAgent がいる場合は同じカラムの一番下に縦積みで追加する
- `--main-block <block>` で Main Block を上書きできる
- モデルは `ah models <role>` の候補順にフォールバックする。`--model <runtime:model:effort>` を指定した場合はその候補だけを使う

### IndependentAgent

```bash
ah rex launch independent --role <role> --name <task-name> --brief <brief-file> --json
```

- 既定の worktree は `$repo/.worktrees/<task-name>`。`--worktree <path>` で上書きでき、相対パスは repo root 基準
- 既定の branch は `ah/<task-name>`（`--branch <branch>` で上書き）
- `--base <ref>` を省略し remote がある場合は fetch してから `origin/main` をベースにする。`origin/main` が無い場合は remote の default branch を使い、remote が無ければ `HEAD` を使う
- `$repo/.worktrees/` が ignore されていなければ `.git/info/exclude` に追加する
- `--repo <path>` で対象リポジトリを指定できる。省略時は現在のディレクトリの git root
- 起動に失敗した場合は作成した worktree と branch をロールバックする

## 記録と監視

`--json` の結果から、`agent_id`・`kind`・`candidate`・`session_id`・`window_id`・`block_id`・`cwd`・`repo_root`、IndependentAgent では `worktree` (`path`・`branch`・`base`)、分かっていれば `provider_session_id`・`resume_command` を handoff に書く。

```bash
ah rex list [--all] [--json]
ah rex show <agent-id> [--json]
ah rex read <agent-id> [--lines <n>] [--format text|html|vt] [--json]
ah rex wait <agent-id> [--for <duration>] [--json]
```

- `ah rex list` は現在のリポジトリに関連する running の agent だけを返す。`--all-repos` で他リポジトリ、`--include-stopped` で停止済みも含め、`--all` は両方を含める
- `ah rex read` は Rex の `capture` で画面とスクロールバックを返す
- `ah rex wait` は Block の終了を待ち、既定タイムアウトは 5 分

## 完了報告

子はブリーフ末尾の指示に従い、完了時に報告を送る。

```bash
ah rex report --subject "<task-name>" --body-file <report-file>
```

- `--to` を省略すると `AH_REX_PARENT_ID`、`--from` を省略すると `AH_REX_AGENT_ID` を使う
- 本文はファイル経由で渡す

親は `ah rex inbox --wait 30m --json` で報告を待つ。recipient を省略すると `AH_REX_AGENT_ID`、無ければ `$REX_BLOCK` を使う。`--wait` の既定タイムアウトは 5 分で、受信したメッセージは削除される。

`rex send` は端末への raw 入力であり、エージェント間のメッセージングには使わない。

## 終了と再開

```bash
ah rex stop <agent-id> --json
ah rex resume <agent-id> [--brief <brief-file>] [--json]
ah rex remove <agent-id> [--worktree] [--json]
```

- `ah rex stop` は Block を閉じる。Block ID は消えるが state と worktree は残る
- `ah rex resume` は記録した provider session id と resume command で新しい Block を作り、`block_id` / `window_id` を state に更新する
- provider session id が未記録の場合は再開できない。子に `ah rex report` を実行させて記録する
- `ah rex remove --worktree` は worktree を削除するが branch `ah/<name>` は残す。不要になった branch は `git branch -d ah/<name>` で削除する

## 異常時

- 子が進まないときは `ah rex read <agent-id>` で画面を読む。起動ダイアログで止まった場合は [references.md](references.md) の補足に従う
- 複数の子を呼ぶときは全員を起動してから報告をまとめて待つ
- 作業中の子を止めると PTY ごと止まるため、`ah rex stop` は成果物を確認した後に実行する
