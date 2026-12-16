# Runtime: Command Code (`command-code`)

CLI: `command-code`（短縮形 `cmd`）

## 起動

候補 `command-code:<model>:<effort>` は `-m <model>` と `--effort <effort>` へ変換する。

```bash
command-code --skip-onboarding --trust -m <model> --effort <effort> [--name <name>] "<brief>"
```

- 自動起動では `--skip-onboarding` を付けて taste onboarding を飛ばす。
- プロジェクトの初期 permission prompt を飛ばす場合は `--trust` を付ける。
- effort の `none` は `off` に読み替える。
- `deepseek` 系のモデルは `medium` と `xhigh` に対応しないため、`medium` は `high`、`xhigh` は `max` に読み替える。
- model は `deepseek/deepseek-v4.1-flash-fast` や `meta/muse-ember-1.1:free` のように `provider/model` 形式で指定する。model に `:` が含まれる場合は、候補の最後の `:` より前を model、最後を effort として扱う。

## 再開

```bash
command-code --resume <session-id> --skip-onboarding --trust -m <model> --effort <effort> ["<brief>"]
```

provider session id は環境変数 `COMMANDCODE_SCRATCHPAD` のパスから取得できる。パスは `/tmp/commandcode-<uid>/<cwd>/<session-id>/scratchpad` の形なので、`scratchpad` の2階層上のディレクトリ名が session id になる。
