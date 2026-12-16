# Runtime: Antigravity (`antigravity`)

CLI: `agy`

## 起動

候補 `antigravity:<model>:<effort>` は `--model <model>` と `--effort <effort>` へ変換する。

```bash
agy --model <model> --effort <effort> --prompt-interactive "<brief>"
```

- `--prompt-interactive` を使うと初回プロンプトを渡しつつ対話セッションを続ける。`--print` / `--prompt` は非対話モードなので使わない。
- `--effort`: `none` / `low` / `medium` / `high` / `xhigh` / `max`。
- 使える model と effort は `agy models` で `<model>-<effort>` の一覧として確認する。一覧に無い組み合わせを渡すと起動しない。近い値へ読み替える必要がある。
- 必要に応じて `--dangerously-skip-permissions` を使えるが、権限を自動承認するため transport の自動起動以外では安易に付けない。

## 再開

```bash
agy --conversation <session-id> --model <model> --effort <effort> ["--prompt-interactive" "<brief>"]
```

`--resume` は `--conversation` の別名。provider session id は環境変数 `ANTIGRAVITY_CONVERSATION_ID` から取得できる。
