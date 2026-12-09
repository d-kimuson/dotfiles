# Transport: orca（ローカル環境向け）

SubAgent（同一ワークスペース）と IndependentAgent（worktree 分離）は `orca` CLI で起動し、完了報告は orca のメールで受け取る。

## モデルの指定

`ah models <role>`（パネルは `ah models --panel <name>`）の候補 `runtime:model:effort` を、上から順に `--agent <agent-id> --model <model> --effort <effort>` へ変換して起動する。起動に失敗したら次の候補へフォールバックする。

| runtime | `--agent` | `--model` の形式 |
| --- | --- | --- |
| `claude-code` | `claude` | モデル ID (例: `claude-opus-5-5`) |
| `codex` | `codex` | モデル ID |
| `pi` | `pi` | `provider/id` (例: `opencode-go/deepseek-v4.1-flash`) |
| `antigravity` | `antigravity` | モデル ID |
| `command-code` | `command-code` | 指定できない。orca は `--model` を拒否し、`--effort` は `--model` なしでは使えないため、両方を付けずに起動する。子は `~/.commandcode/config.json` のモデルで動く |

## 起動

SubAgent（同一ワークスペース）:

```bash
orca agent launch --agent <agent-id> --model <model> --effort <effort> --prompt "<brief>" --json
```

IndependentAgent（現在のリポジトリの worktree 分離）:

```bash
orca worktree create --name <task-name> --parent-worktree active --agent <agent-id> --model <model> --effort <effort> --prompt "<brief>" --json
```

IndependentAgent（別リポジトリ）:

```bash
orca repo add --path <clone-path> --json   # 未登録の場合のみ
orca worktree create --repo path:<clone-path> --name <task-name> --no-parent --agent <agent-id> --model <model> --effort <effort> --prompt "<brief>" --json
```

- 別リポジトリの clone 先は orca の worktree 配置先 (`~/repos/<repo名>/`) と重ならない場所にする。重なると worktree が clone の中に作られ、untracked として見える
- 結果の `outcome.outcome` が `journaled` か `handed-to-terminal` なら起動済み。`outcome.handle` が子の handle になる

## 完了報告

`<brief>` の末尾に、親の handle（親の環境変数 `ORCA_TERMINAL_HANDLE` を展開した値）宛てに報告する指示を入れる。

```bash
orca orchestration send --to <parent-handle> --subject "<task-name>" --body "<結果要約>" --json
```

親は待機中に orca から通知を受け、`orca orchestration check --json` で報告を読む。子の途中経過は `orca agent read <orca_session_id> --json` で読める。
