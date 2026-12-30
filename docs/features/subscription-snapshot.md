# サブスクリプションのスナップショット

## 目的

各サブスクリプションの最新の rate limit を、ツールの外から 1 つのファイルを読むだけで分かるようにする。値は、Claude Code・agy の statusline と Pi の拡張がすでに取得しているものを使い、新たな取得はしない。

## 保存先と書き込む主体

`~/.agents/state/subscriptions/<name>.json` に、provider ごとの最新値を上書きで保存する。`~/.agents/state/` は Git の管理外である。

| ファイル | 書き込む主体 | 更新の時機 |
| --- | --- | --- |
| `claude-code.json` | `chezmoi/dot_claude/executable_statusline.sh` (stdin の `rate_limits`) | Claude Code の statusline の再描画 |
| `agy.json` | `chezmoi/dot_gemini/antigravity-cli/executable_statusline.sh` (stdin の `quota`) | agy の statusline の再描画 |
| `opencode-go.json`・`codex.json`・`zai.json`・`xai.json`・`nexus.json` | `chezmoi/private_dot_pi/private_agent/extensions/usage-status.ts` | Pi の quota の再取得 (`docs/features/llm-usage-observation.md`) |

どのツールも起動していない間は更新されない。読む側は `observedAt` で値の古さを判断する。

## 形式

```json
{
  "schemaVersion": 1,
  "provider": "claude-code",
  "observedAt": "2026-12-04T03:00:00Z",
  "windows": [
    { "kind": "rolling-5h", "usedPercent": 23.5, "resetAt": "2026-12-04T05:00:00Z" }
  ]
}
```

`kind` は、Pi のファイルでは `quota_observation` の値をそのまま使い、Claude Code と agy では各 statusline の jq が決める。agy で残量だけを返すバケットは `usedPercent` が `null` で、代わりに `remainingAmount` を持つ。

## 古い値で上書きしないための統合

statusline は、新しい応答がなくても再描画される。待機中のセッションは最後の応答の値を渡すため、そのまま書くと、ほかのセッションが書いた新しい値を古い値で上書きしてしまう。そこで statusline は、入力を前回のファイルと `kind` ごとに統合してから書く。

- `resetAt` の差が 5 分以内なら同じ枠とみなし、`usedPercent` の大きい側を採る。同じ枠の中で使用率は減らないためである。agy の `reset_in_seconds` から計算した `resetAt` は実行のたびにずれるため、差に幅を持たせる
- `resetAt` が 5 分を超えて新しい側は、新しい枠として採る
- 入力に無い枠は、`resetAt` が未来なら前回の値を残す

`resetAt` が無い枠と、agy の残量だけのバケットは統合せず、入力の値で上書きする。期限が無いと枠の切り替わりを判定できず、残量は補充で増えることもあるためである。

入力に枠が 1 つも無いとき (Claude Code のサブスクリプション外のログイン、最初の応答の前など) は書き込まない。Pi は API から直接取得した値なので統合せず、取得に成功した provider のファイルだけを上書きする。
