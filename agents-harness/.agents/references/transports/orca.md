# Transport: orca

SubAgent / IndependentAgent は `orca` で起動し、完了報告は orca のメールで受ける。runtime ごとの CLI コマンドは [references/agent-cli-adaption.md](references/agent-cli-adaption.md) を参照する。

## モデル

`ah models <role>` の候補 `runtime:model:effort` を候補順に `--agent <agent-id> --model <model> --effort <effort>` へ変換し、失敗したら次の候補へフォールバックする。model に `:` が含まれる場合は最後の `:` より後を effort、それ以前を model とする。

| runtime | `--agent` |
| --- | --- |
| `claude-code` | `claude` |
| `codex` | `codex` |
| `pi` | `pi` |
| `antigravity` | `antigravity` |
| `command-code` | (下記の別手順) |

## 起動

SubAgent:

```bash
orca agent launch --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

IndependentAgent（現在のリポジトリ）:

```bash
orca worktree create --name <task-name> --parent-worktree active --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

IndependentAgent（別リポジトリ）:

```bash
orca repo add --path <clone-path> --json   # 未登録の場合のみ
orca worktree create --repo path:<clone-path> --name <task-name> --no-parent --agent <agent-id> --model <model> --effort <effort> --surface terminal --prompt "<brief>" --json
```

- `--surface terminal` で起動すると `outcome.handle` が得られる。`outcome.kind` が `terminal` / `structured` で、`prompt.outcome` が `journaled` / `handed-to-terminal` なら起動済み
- 応答が失われた場合はエラーの operationId を `--retry-launch <operationId>` に渡して同じコマンドを再実行する
- clone 先は `~/repos/<repo名>/` 以外にする
- command-code は orca の agent launch / worktree create で model を指定できない。`--agent` なしの `orca worktree create` で worktree を作り、`orca terminal create` で CLI を起動する:

```bash
orca terminal create --worktree <selector> --title <task-name> \
  --command "command-code <flags> \"\$(cat <brief-file>)\"" --json
```

  `<flags>` は reference の Command Code 起動コマンドから展開する。`terminal.handle` が子の handle で、途中経過は `orca terminal read --terminal <handle> --json` で読む。

## 完了報告

子は親の `ORCA_TERMINAL_HANDLE` 宛てに報告を送る。orca 再起動後は親の handle が無効になるため、届かない場合は `orca agent list --json` の `lastAssistantMessage` を読む。

子のブリーフ末尾に `orca orchestration send --to <parent-handle> --subject "<task-name>" --body-file <report-file> --json` を書く。親は `orca orchestration check --json` で報告を読み、成果物を確認する。子の途中経過は `orca agent read <orca_session_id> --json` で読める。

## 記録・終了

handoff に task-name、`runtime:model:effort`、terminal handle、worktree id、分かれば `orca_session_id` を書く。終了前に成果物を確認する。

- `orca search "<brief の特徴的な語>" --agent <agent> --path <dir> --since <ISO 8601> --limit 5 --json` で `sessionId` / `resumeCommand` を handoff に記録する
- ターミナルを閉じる: `orca terminal close --terminal <handle> --json`
- worktree を消す: `orca worktree rm --worktree id:<repoId>::<path> --json`。`--delete-branch` は base へのマージ証明時のみ有効で、未コミット変更がある worktree は消せない
- `orca terminal list --json` と `orca agent list --json` から子が消えたことを確認する

## 再開

閉じた子は `orca_session_id` だけでは再開できない。handoff の `resumeCommand` を新しい terminal で実行する。

```bash
orca terminal create --worktree id:<repoId>::<path> --title <task-name> --command "<resumeCommand>" --json
```

`resumeCommand` が無い場合は `orca search` で探す。`orca search` は Agent Session History が有効なホストでだけ使え、同一ホストの hit にだけ `resumeCommand` が付く。worktree を消した子は再開できない。

## 複数・異常時

- 複数の子は全員起動してから報告を待つ。書き込む子どうしは worktree か編集範囲を分ける
- 進まない子は `orca terminal read --terminal <handle> --json` で画面を見る。起動ダイアログは runtime reference の補足を使う
- 停止は `orca agent show <orca_session_id> --json` で terminal を確認し、`orca terminal close --terminal <handle> --json` で閉じる
- 未記載の操作は `orca skills get orchestration` で手順を読む
