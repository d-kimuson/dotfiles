# Transport runtime references

Coding Agent CLI を transport から起動・再開するときの基本コマンド。

- Claude Code: `claude --model <model> --effort <low|medium|high|xhigh|max> [--session-id <uuid>] [--name <name>] [--resume <session-id>] "<brief>"`
- pi: `pi --model <provider>/<model> --approve --thinking <off|minimal|low|medium|high|xhigh|max> [--session-id <uuid>] [--name <name>] [--session <session-id>] "<brief>"`
- Command Code: `command-code --skip-onboarding --trust -m <model> --effort <effort> [--name <name>] [--resume <session-id>] "<brief>"`
- Antigravity: `agy --model <model> --effort <none|low|medium|high|xhigh|max> [--prompt-interactive "<brief>"] [--conversation <session-id>]`
- Codex: `codex [resume <thread-id>] --model <model> [-c model_reasoning_effort=<effort>] "<brief>"`

## 補足

- effort の `none` は Claude Code と Codex ではオプションを付けない。pi と Command Code では `off` にする。
- Command Code の deepseek 系は `medium` を `high`、`xhigh` を `max` に読み替える。`--skip-onboarding` は taste onboarding を飛ばし、`--trust` はプロジェクトの初期 permission prompt を飛ばす。
- Antigravity は `agy models` の `<model>-<effort>` 一覧にある組み合わせだけ起動できる。初回プロンプトを渡す場合は `--prompt-interactive` を使う。
- Claude Code の workspace trust ダイアログが出た場合は `j` を送って `Yes, I trust this folder` に移動し、その後 Enter を別の入力として送る。番号キーは効かず、先に Enter を送ると終了する。
- pi の `--approve` は project-local ファイルを信頼して起動する。

## Session ID

| runtime | 取得元 |
| --- | --- |
| Claude Code | 環境変数 `CLAUDE_CODE_SESSION_ID` |
| pi | 環境変数 `PI_SESSION_ID` |
| Command Code | 環境変数 `COMMANDCODE_SCRATCHPAD` の1階層上のディレクトリ名 |
| Antigravity | 環境変数 `ANTIGRAVITY_CONVERSATION_ID` |
| Codex | 環境変数 `CODEX_THREAD_ID` |
