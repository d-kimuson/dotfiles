# Transport: rex

SubAgent / IndependentAgent は `ah rex` で起動する。runtime ごとの CLI コマンドは [references/agent-cli-adaption.md](references/agent-cli-adaption.md) を参照する。

## レイアウト

- SubAgent: Main Block の右カラムに縦積み（幅 `--column-ratio`、既定 30%）
- IndependentAgent: worktree ごとに Window を1つ作る
- 起動しても Main Window のフォーカスは維持する

## 起動

必ず cwd 上で下記コマンドで起動する

```bash
ah rex launch subagent --role <role> --name <task> --brief <file> [--label <text>] [--label-template <template>] [--main-block <block>] [--column-ratio <percent>] --json
ah rex launch independent --role <role> --name <task> --brief <file> [--label <text>] [--label-template <template>] [--repo <path>] [--base <ref>] [--branch <branch>] [--worktree <path>] --json
```

- モデルは `ah models <role>` の候補順にフォールバックする。`--model <runtime:model:effort>` で候補を固定する
- ラベルは既定で `--label` の値をそのまま使い、省略時は `--name` を使う
- `--label-template` は `{worktree}` `{label}` `{name}` `{role}` `{repo}` `{branch}` を展開する。worktree 名は SubAgent が現在の worktree（main worktree は branch、linked worktree はディレクトリ名）、IndependentAgent が worktree ディレクトリ名
- IndependentAgent の worktree 既定値は `$repo/.worktrees/<name>`、branch は `ah/<name>`、base は remote を fetch した `origin/main`（無ければ remote の default branch、remote が無ければ local `main`、無ければ `HEAD`）。`--worktree` の相対パスは repo root 基準
- 起動失敗時は作成した worktree と branch をロールバックする

## 記録・監視

起動結果の `agent_id`、`block_id`、`window_id`、`worktree`、分かれば `provider_session_id` / `resume_command` を handoff に書く。

```bash
ah rex list [--all] [--json]        # 既定は current repo の running のみ。--all-repos / --include-stopped / --all
ah rex show <agent-id> [--json]
ah rex read <agent-id> [--lines <n>] [--format text|html|vt] [--json]
ah rex wait <agent-id> [--for <duration>] [--json]   # 既定 5m
```

## 完了報告

子は `ah rex report` で親に報告し、親は `ah rex inbox` で受ける。

```bash
ah rex report --subject "<task>" --body-file <report-file>   # --to は AH_REX_PARENT_ID、--from は AH_REX_AGENT_ID が既定
ah rex inbox --wait 30m --json                              # recipient は AH_REX_AGENT_ID、無ければ $REX_BLOCK。受信後に削除
```

`--wait` の既定タイムアウトは 5 分。

- 親は agent を起動したら、完了報告を受けるまで `ah rex inbox --wait <作業の見込みより長い時間>` を常に 1 本待機させる。ターンを終える前にも、待機が動いていることを確かめる。Claude Code では Bash の `run_in_background` で走らせると、報告が届いた時点で親のセッションが起きる。受信したら内容をすぐユーザーに伝え、まだ報告していない agent が残っていれば待機を張り直す
- `ah rex wait` は Block のプロセスが終わるのを待つ。対話型の agent は報告の後も終わらないので、完了報告の待機には使わない

## 終了・再開

```bash
ah rex stop <agent-id> --json
ah rex resume <agent-id> [--brief <file>] [--json]
ah rex remove <agent-id> [--worktree] [--json]
```

- `stop` は Block を閉じる（state と worktree は残る）。`resume` は記録済み provider session id で新しい Block を作る
- 親は agent の完了報告を受けて成果 (commit の push、PR の merge、報告の内容) を確かめたら、その agent を `stop` してから `remove` する。IndependentAgent は `remove --worktree` で worktree も消す。終わった agent を残さない
- `remove --worktree` は worktree を削除し、branch `ah/<name>` は残す。不要なら `git branch -d ah/<name>`
