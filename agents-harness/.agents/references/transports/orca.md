# Transport: orca（ローカル環境向け）

SubAgent（同一ワークスペース）と IndependentAgent（worktree 分離）は `orca` CLI で起動し、完了報告は orca のメールで受け取る。

## モデルの指定

`ah models <role>`（パネルは `ah models --panel <name>`）の候補 `runtime:model:effort` を、上から順に `--agent <agent-id> --model <model> --effort <effort>` へ変換して起動する。起動に失敗したら次の候補へフォールバックする。

候補は runtime・model・effort の組である。model が `:` を含むとき (例: `command-code:meta/muse-ember-1.1:free:high`) は、最初の `:` より前を runtime、最後の `:` より後を effort、その間を model (`meta/muse-ember-1.1:free`) とする。model だけを取り出して別の runtime で動かさない (例: Claude Code 組み込みの Agent ツールに `gemini-4-neon` を指定しない)。

| runtime | `--agent` | `--model` の形式 |
| --- | --- | --- |
| `claude-code` | `claude` | モデル ID (例: `claude-opus-5-5`) |
| `codex` | `codex` | モデル ID |
| `pi` | `pi` | `provider/id` (例: `opencode-go/deepseek-v4.1-flash`) |
| `antigravity` | `antigravity` | モデル ID |
| `command-code` | (下記の別手順) | モデル ID (例: `deepseek/deepseek-v4.1-flash-fast`) |

- effort の `none` は pi と command-code では `off` と書く
- command-code の deepseek には `medium` と `xhigh` が無いので、`high` と `max` に読み替える
- antigravity の model は effort を除いた名前 (例: `gemini-4-neon`) を渡す。使える model と effort は `agy models` の一覧 (`<model>-<effort>`) で確かめ、一覧に無い effort は近い値に読み替える。一覧に無い値を渡すと起動しない

## 起動

SubAgent（同一ワークスペース）:

```bash
orca agent launch --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

IndependentAgent（現在のリポジトリの worktree 分離）:

```bash
orca worktree create --name <task-name> --parent-worktree active --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

IndependentAgent（別リポジトリ）:

```bash
orca repo add --path <clone-path> --json   # 未登録の場合のみ
orca worktree create --repo path:<clone-path> --name <task-name> --no-parent --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

- 子は `--surface terminal` で起動する。チャットで起動した子は terminal handle を持たず、CLI から閉じられない
- 別リポジトリの clone 先は orca の worktree 配置先 (`~/repos/<repo名>/`) と重ならない場所にする。重なると worktree が clone の中に作られ、untracked として見える
- 結果の `outcome.kind` が `terminal` (または `structured`) で、`prompt.outcome` が `journaled` か `handed-to-terminal` なら起動済み。`outcome.handle` が子の handle になる
- 起動の応答が失われたときは、エラーに含まれる operationId を `--retry-launch <operationId>` に渡して同じコマンドを再実行する。新しい起動として再実行しない

command-code は `orca agent launch` と `orca worktree create --agent` でモデルを指定できない (orca が `--model` を拒否する)。command-code は、orca の端末で CLI を直接起動する。IndependentAgent の場合は `--agent` なしの `orca worktree create` で worktree を作り、その worktree を `--worktree` に渡す:

```bash
orca terminal create --worktree <selector> --title <task-name> --command "command-code --skip-onboarding -m <model> --effort <effort> \"\$(cat <brief-file>)\"" --json
```

- `<brief-file>` にはブリーフを書いたファイルのパスを入れる。ブリーフを `--command` に直接埋め込むと、引用符が崩れる
- 結果の `terminal.handle` が子の handle になる。途中経過は `orca terminal read --terminal <handle> --json` で読む

## 完了報告

完了報告は親の handle (親の環境変数 `ORCA_TERMINAL_HANDLE` を展開した値) 宛てに届く。`ORCA_TERMINAL_HANDLE` が無い親は報告を受け取れないので、orca 以外の手段で呼ぶ。orca を再起動すると親の handle は無効になり、子の報告は `terminal_not_found` で届かない。その場合は `orca agent list --json` の `lastAssistantMessage` で子の最終発言を読む。

`<brief>` の末尾に、報告を書いたファイルを親の handle 宛てに送る指示を入れる。本文を `--body` に直接渡すと、バッククォートなどが shell の引用で欠ける:

```bash
orca orchestration send --to <parent-handle> --subject "<task-name>" --body-file <report-file> --json
```

親は待機中に orca から通知を受け、`orca orchestration check --json` で報告を読む。子の途中経過は `orca agent read <orca_session_id> --json` で読める。報告を受けたら、子の成果物 (ファイル・diff) を自分で確かめる。

## 子の記録と終了

起動の結果から、task-name・`runtime:model:effort`・子の terminal handle (起動結果の `outcome.handle`、command-code の子は `terminal.handle`)・worktree の id (IndependentAgent) を handoff に書く。`orca_session_id` が分かれば一緒に書く。

子の利用が終わったら、報告を受けて成果物を確かめた後に次を行う。作業中の子を閉じると PTY ごと止まるので、閉じるのは確認の後にする。

- 子の provider セッションを探し、hit の `sessionId` と `resumeCommand` を handoff に書く:

  ```bash
  orca search "<brief に含めた特徴的な語>" --agent <agent> --path <子の実行ディレクトリ> --since <起動時刻 (ISO 8601、オフセット付き)> --limit 5 --json
  ```

- 子のターミナルを閉じる:

  ```bash
  orca terminal close --terminal <handle> --json
  ```

  `orca terminal close --worktree <selector> --all` は workspace の全ターミナルと resume record を消すので使わない。

- IndependentAgent の worktree は、変更を取り込んで不要になったら消す:

  ```bash
  orca worktree rm --worktree id:<repoId>::<path> --json
  ```

  新しいホストでは `--force` でもブランチは残る。`--delete-branch` は Orca が base へのマージを証明できたときだけブランチを消し、証明できなければ残る。`current`/`active` は渡せない。未コミットの変更がある worktree は消さない。

- `orca terminal list --json` と `orca agent list --json` から子が消えたことを確かめる。

## 閉じた子の再開

閉じると子は Orca の一覧から消え、`orca agent show <orca_session_id>` は `places: []`、`orca agent read` は `agent_no_transcript` を返す。`orca_session_id` だけでは再開できない。

provider のセッションは残るので、handoff に書いた `resumeCommand` を新しいターミナルで実行する。

```bash
orca terminal create --worktree id:<repoId>::<path> --title <task-name> --command "<resumeCommand>" --json
```

`--worktree` には子が動いていた worktree (`id:<repoId>::<path>`) を指定する。結果の `terminal.handle` は次の終了のために handoff に書く。控えが無いときは `orca search` で会話の内容から探し、hit の `resumeCommand` を使う。`orca search` は Agent Session History が有効 (`orca search --index-status --json` の `result.enabled` が `true`) なホストでだけ使え、`resumeCommand` はこのマシンのホストの hit にだけ付く。worktree を消した子は再開できない。

## 複数の子と異常時

- 複数の子を呼ぶときは、全員を起動してから報告をまとめて待つ。書き込む子どうしは worktree か編集範囲を分ける
- 子が進まないときは `orca terminal read --terminal <handle> --json` で画面を読む。claude のフォルダ信頼ダイアログで止まっていれば、`orca terminal send --terminal <handle> --text 'j'` で `Yes, I trust this folder` に移してから、別の `send` で `--enter` を送る。番号キーは効かず、先に Enter を送ると claude が終了する
- 子を止めるときは、`orca agent show <orca_session_id> --json` で子の terminal を確かめ、`orca terminal close --terminal <handle> --json` で閉じる
- ここに無いコマンドやフラグが要るとき、またはコマンドが想定外に失敗したときは、`orca skills get orchestration` でインストール済みの orca に合った手順書を読む
