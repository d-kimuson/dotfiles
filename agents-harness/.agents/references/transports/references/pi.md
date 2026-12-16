# Runtime: pi (`pi`)

CLI: `pi`

## 起動

候補 `pi:<provider>/<model>:<effort>` は `--model <provider>/<model>` と `--thinking <effort>` へ変換する。

```bash
pi --model <provider>/<model> --thinking <effort> [--session-id <uuid>] [--name <name>] "<brief>"
```

- `--thinking`: `off` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max`。transport の effort `none` は `off` に読み替える。
- `--session-id` には UUID を指定する。新しいセッション ID を事前に固定できる。
- プロジェクトローカルの設定や拡張を信頼させる場合は `--approve` を付ける。transport の自動起動では必要に応じて参照する。

## 再開

```bash
pi --session <session-id> --model <provider>/<model> --thinking <effort> ["<brief>"]
```

provider session id は環境変数 `PI_SESSION_ID` から取得できる。`--resume` は対話的なセッション選択になるため、transport からは `--session <id>` を使う。
