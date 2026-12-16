# Transport: rex（Rex 上での端末オーケストレーション）

SubAgent（同一ワークスペース）と IndependentAgent（worktree 分離）は `ah rex` サブコマンドで起動する。Rex はセッション・ウィンドウ・ブロックと PTY の実行基盤を提供し、`ah rex` がレイアウト・worktree・モデル選択・メッセージング・再開情報を管理する。

runtime ごとの CLI 起動・effort 変換・onboarding/trust の扱い・resume command は次の reference に従う。

- [Claude Code](references/claude-code.md)
- [pi](references/pi.md)
- [Command Code](references/command-code.md)
- [Antigravity](references/antigravity.md)
- [Codex](references/codex.md)

## レイアウト

- 現在の Session に Main Window がある
- SubAgent は Main Window の右カラムに縦積みで追加する
- IndependentAgent は worktree 専用の Window を1つ作る
- 起動しても Main Window のフォーカスは奪わない

## 起動

### SubAgent

```bash
ah rex launch subagent --role <role> --name <task-name> --brief <brief-file> --json
```

- `$REX_BLOCK` を Main Block として、その右カラムへ SubAgent 用の Block を追加する
- 既に SubAgent がいる場合は右カラムの一番下に追加する
- `--main-block <block>` で Main Block を、`--column-ratio <percent>` で右カラムの幅を指定できる
- デフォルトの候補は `ah models <role>` の順に試し、起動に失敗したら次の候補へフォールバックする
- `--model <runtime:model:effort>` を指定した場合はその候補だけを使う

### IndependentAgent

```bash
ah rex launch independent --role <role> --name <task-name> --brief <brief-file> --json
```

- デフォルトの worktree は `$repo/.worktrees/<task-name>`
- `--worktree <path>` で上書きできる
- デフォルトの branch は `ah/<task-name>`（`--branch <branch>` で上書き）
- `--base <ref>` を省略した場合、リモートがあれば fetch してからベースを決める。`origin` がある場合は `origin/main` を使い、リモートが無ければ `HEAD` を使う
- `$repo/.worktrees/` が ignore されていなければ `.git/info/exclude` に追加する
- 起動に使う worktree は `--repo <path>` で対象リポジトリを指定できる。省略時は現在のディレクトリの git root
- 起動に失敗した場合は作成した worktree と branch をロールバックする

## 起動結果と記録

`--json` の結果から、少なくとも次を handoff に書く。

- `agent_id`
- `kind` (`subagent` / `independent`)
- `candidate` (`runtime:model:effort`)
- `session_id`、`window_id`、`block_id`
- `cwd`、`repo_root`
- IndependentAgent の場合は `worktree` (`path`、`branch`、`base`)
- `provider_session_id` と `resume_command` が分かっていればそれも書く

`ah rex report` を実行すると、子の環境変数から provider session id を取得して state に記録する。Claude Code と pi は起動時に `--session-id` を渡すため、起動直後から `provider_session_id` が入る。

## 監視と読み取り

```bash
ah rex list [--json]
ah rex show <agent-id> [--json]
ah rex read <agent-id> [--lines <n>] [--format text|html|vt] [--json]
ah rex wait <agent-id> [--for <duration>] [--json]
```

- `ah rex list` はデフォルトで現在のリポジトリに関連する生きた agent だけを返す
  - `--all-repos` で他リポジトリも含める
  - `--include-stopped` で停止済みも含める
  - `--all` は両方を含める
  - `--repo <path>` で比較対象リポジトリを指定できる
- `ah rex read` は Rex の `capture` をラップして画面とスクロールバックを返す
- `ah rex wait` は子プロセスの終了または Block のクローズを待つ。デフォルトのタイムアウトは 5 分で、`--for <duration>` で上書きする

## 完了報告

子は完了時に、ブリーフの末尾に追記された指示に従って次を実行する。

```bash
ah rex report --subject "<task-name>" --body-file <report-file>
```

- `--to` を省略すると環境変数 `AH_REX_PARENT_ID` を使う
- `--from` を省略すると環境変数 `AH_REX_AGENT_ID` を使う
- 本文は必ずファイル経由で渡す。コマンドラインに本文を直接埋め込まない

親は次のコマンドで報告を待つ。

```bash
ah rex inbox --wait 30m --json
```

- recipient を省略すると環境変数 `AH_REX_AGENT_ID`、無ければ `$REX_BLOCK` を使う
- `--wait` のデフォルトのタイムアウトは 5 分
- 受信したメッセージは既読として処理される

`rex send` は相手の端末に文字を入力するだけで、エージェント間のメッセージングには使わない。エージェントの TUI にユーザー入力として注入されるため、許可ダイアログや実行中の入力と衝突する。

報告を受けたら、子の成果物 (ファイル・diff) を自分で確かめる。

## 子の終了

報告を受けて成果物を確かめた後に Block を閉じる。

```bash
ah rex stop <agent-id> --json
```

- `ah rex stop` は `rex block close` で Block を閉じる
- state と provider session id、worktree は残す
- Block ID は消えるので再利用できない

IndependentAgent の worktree が不要になったら、変更を取り込んだ後に削除する。

```bash
ah rex remove <agent-id> --worktree --json
```

`--worktree` を付けると `git worktree remove` を実行する。未コミットの変更がある場合は失敗する。`--worktree` を付けない場合は state だけを削除する。

## 閉じた子の再開

```bash
ah rex resume <agent-id> --json
```

- state に記録された `provider_session_id` と `resume_command` を使って新しい Block を作る
- SubAgent は Main Window の右カラムに、IndependentAgent は同じ worktree の新しい Window に起動する
- 新しい `block_id` / `window_id` を state に更新する
- provider session id が記録されていない場合は再開できない。子に `ah rex report` を実行させて記録する
- `--brief <file>` を渡すと再開後に追加の指示を渡す

## 複数の子と異常時

- 複数の子を呼ぶときは、全員を起動してから報告をまとめて待つ
- 子が進まないときは `ah rex read <agent-id>` で画面を読む。runtime 固有の起動ダイアログで止まった場合は各 runtime の reference の対処を使う
- メッセージの待機で無限に止まらないよう、`ah rex wait` と `ah rex inbox --wait` はデフォルト 5 分でタイムアウトする
- 作業中の子を止めると PTY ごと止まるので、`ah rex stop` は成果物を確認した後に実行する
