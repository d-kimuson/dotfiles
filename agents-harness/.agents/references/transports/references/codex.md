# Runtime: Codex (`codex`)

CLI: `codex`

## 起動

候補 `codex:<model>:<effort>` は `--model <model>` と `-c model_reasoning_effort=<effort>` へ変換する。

```bash
codex --model <model> [-c model_reasoning_effort=<effort>] "<brief>"
```

- effort の `none` は `model_reasoning_effort` を付けない。
- 作業ディレクトリは Rex 側の terminal cwd で指定する。

## 再開

```bash
codex resume <thread-id> --model <model> [-c model_reasoning_effort=<effort>] ["<brief>"]
```

provider session id は環境変数 `CODEX_THREAD_ID` から取得できる。
