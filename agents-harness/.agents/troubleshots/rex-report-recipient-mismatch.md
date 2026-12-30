# ah rex report の宛先と ah rex inbox の既定の受信者が食い違い、報告が届かない

## Symptom

子が `ah rex report --to claude-code:<親のセッション ID>` で送った報告 2 件 ("reported ... to claude-code:...") を、親の `ah rex inbox` (既定) は `{"messages": []}` と返した。`ah rex inbox --recipient claude-code:<親のセッション ID>` で初めて受け取れた。

## Cause

- `ah rex report` は `AH_REX_PARENT_ID` が無いと `--to` を要求し、任意の文字列を宛先として受け付ける。
- `ah rex inbox` の既定の受信者は `AH_REX_AGENT_ID`、無ければ `$REX_BLOCK` であり、セッション ID 宛ての報告を読まない。
- `ah rex launch` を通さず rex のペインで手動起動した子 (起動オーバーヘッド回避のため) には `AH_REX_PARENT_ID` が入らない。ブリーフには `ah session` のセッション ID を「親セッション」として渡しており、子はそれを `--to` に使った。

## Workaround

ブリーフの報告コマンドに `--to <親の REX_BLOCK>` を明記した。親は `ah rex inbox --recipient <セッション ID>` も確かめる。

## Occurrences

- 2026-12-22 claude-code:e7a4b11d-683d-4ebf-a91c-b55733f9afd2 play-fgo
