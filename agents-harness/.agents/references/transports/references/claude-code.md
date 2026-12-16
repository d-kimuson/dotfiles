# Runtime: Claude Code (`claude-code`)

CLI: `claude`

## 起動

候補 `claude-code:<model>:<effort>` は `--model <model>` と `--effort <effort>` へ変換する。

```bash
claude --model <model> --effort <effort> [--session-id <uuid>] [--name <name>] "<brief>"
```

- `--effort`: `low` / `medium` / `high` / `xhigh` / `max`。`none` の場合は `--effort` を付けない。
- `--session-id` には UUID を指定する。新しいセッション ID を事前に固定できる。
- 初回起動時に workspace trust のダイアログが出る場合がある。TUI で `Yes, I trust this folder` に移動するには `j` を送り、その後 Enter を送る。番号キーは効かない。先に Enter を送ると終了するので、`j` と Enter は別の入力として送る。
- 非対話モード (`-p`) では workspace trust ダイアログは出ないが、transport で使うのは通常の対話 TUI である。

## 再開

```bash
claude --resume <session-id> [--model <model>] [--effort <effort>] ["<brief>"]
```

provider session id は環境変数 `CLAUDE_CODE_SESSION_ID` から取得できる。
