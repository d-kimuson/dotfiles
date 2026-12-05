# command-code の deepseek-v4.1-flash が、ツール呼び出しをまたぐと自分の推論を忘れる

## Symptom

command-code で `deepseek/deepseek-v4.1-flash` を使うと、ツールを呼んだ後のターンで、それより前のターンで推論した内容を覚えていない。worker が方針を途中で見失う、同じ調査をやり直す、前のターンの判断と矛盾する作業をする、という形で現れる。

クライアントは推論を `{"type":"reasoning"}` として送っている。command-code のサーバーが上流の runanywhere (応答の modelId が `deepseek-v4.1-flash-dedicated`) に振り分けたときに、推論が落ちる。上流が pareto や DeepSeek 公式 API のときは推論が残る。どの上流に振り分けるかは、利用者の設定では選べない。

次の手順で再現を確かめられる。推論の中だけで 7 桁の数と英単語を決めさせ、`echo` を 2 回呼ばせた後で答えさせる。`ANSWER UNKNOWN` か、推論と違う値が返れば再発である。

```sh
command-code -p 'This is a memory test with 3 steps. Step 1: in your private reasoning ONLY, invent a random 7-digit number and a random uncommon English noun. Never write them in visible text or in any tool input. Then run the shell command `echo step1`. Step 2: after you see its output, run the shell command `echo step2`. Step 3: after you see that output, reply with exactly one line: `ANSWER <number> <noun>` using the values you invented in step 1. If you cannot recall them, reply `ANSWER UNKNOWN`. Do not guess.' \
  -m deepseek/deepseek-v4.1-flash-fast --effort high --yolo --max-turns 8 --skip-onboarding --no-skills --output-format json < /dev/null
```

## Workaround

`agents-harness/.agents/skills/legacy-harness/config/models.json` の command-code の候補を、`deepseek/deepseek-v4.1-flash-fast` にしてある。flash-fast は通常の flash の約 1.2 倍の料金で、様子を見ている。

flash-fast でも上の症状か再現の結果が出たら、作業を止めずに pi などほかの候補に切り替え、ユーザーに報告する。ユーザーは、flash-fast でも再発する場合に command-code の解約を検討する。報告には、再発したモデル、日時、応答の modelId (取れれば) を含める。

## Why Not Fixed

推論を落としているのは command-code のサーバー側で、利用者の設定やクライアントでは直せない。
