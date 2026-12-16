# Transport runtime references

Coding Agent CLI を transport から起動・再開するときには下記コマンドを利用。オプションは下記のまま指定し、追加/削除するのはトラブルが発生した場合に限る。

- Claude Code: `claude --model <model> --effort <low|medium|high|xhigh|max> [--session-id <uuid>] [--name <name>] [--resume <session-id>] "<brief>"`
- pi: `pi --model <provider>/<model> --approve --thinking <off|minimal|low|medium|high|xhigh|max> [--session-id <uuid>] [--name <name>] [--session <session-id>] "<brief>"`
- Command Code: `command-code --skip-onboarding --trust -m <model> --effort <effort> [--name <name>] [--resume <session-id>] "<brief>"`
- Antigravity: `agy --model <model> --effort <none|low|medium|high|xhigh|max> [--prompt-interactive "<brief>"] [--conversation <session-id>]`
- Codex: `codex [resume <thread-id>] --model <model> [-c model_reasoning_effort=<effort>] "<brief>"`

## 補足

- `none` effort: Claude Code, Codex ではオプションを付けない
- Command Code の deepseek 系は `medium` を `high`、`xhigh` を `max` に読み替える
- Claude Code の workspace trust ダイアログが出た場合は `j` を送って `Yes, I trust this folder` に移動し、その後 Enter を別の入力として送る
