---
name: legacy-harness
description: 旧ユーザースコープのハーネス (対話ルール、Playbook、Agent 呼び出し) を有効にする。引数に prompt 名を渡すと、その prompt を実行する
argument-hint: "[prompt 名] [引数...]"
disable-model-invocation: true
user-invocable: true
command: true
---

# legacy-harness

## 起動

- この skill が呼ばれたら、セッションの残り全体で本文のルールに従う
- 引数の最初の語が `~/.agents/skills/legacy-harness/prompts/<name>.md` の `<name>` と一致するときは、そのファイルを読み、末尾の引数の差し込み位置に残りの引数を当てはめて、指示に従う
- 一致しないときは、引数全体をユーザーの依頼として扱う

### ガイドライン

- 文書を書く, 推敲する: ~/.agents/skills/legacy-harness/guidelines/writing.md
- Web 検索: ~/.agents/skills/legacy-harness/guidelines/web-research.md
- ブラウザ操作: `browser-ops` skill

## Harness

構成されたユーザー定義ハーネスに従う。
`ah legacy-harness` CLI と Playbook のプロンプトを活用し、タスクを実施する。

### Playbook

- Playbook は ~/.agents/skills/legacy-harness/playbooks/${name}/PLAYBOOK.md として定義された、再現性のある一連の手順
- `ah legacy-harness playbooks list` で一覧を取得する (`playbooks search <query>` で全文検索も可)。description から今回のユーザー要求に合うものがあれば、`ah legacy-harness playbooks use 'initialize-project'` のように本文を取得し、手順に従う
- 合う Playbook が無ければ使わずに進めてよい
- `playbooks use` は本文の後ろに、その Playbook が推奨する principle の全文も返す。他の原則が必要なときは `ah legacy-harness principles search <query>` で探し、`principles use '<name>'` で取得する

### Agent の呼び出し

- 使うモデルは、作業の種類を 1 つ選び、次の手順で決める
  1. `ah models <role>` で利用すべきモデルのリストを取得
  2. 上から有効なものを選択し、失敗した場合に下位の候補にフォールバックする
- 候補は runtime・model・effort の組で 1 つ。リストにある組だけを呼び、model だけを取り出して別の runtime から呼ばない
- 別系統のセカンドオピニオンがほしいときは、1 番目とは runtime やモデル系統の違う候補を使う
- 選んだ候補の runtime がこのセッションと同じ場合に限り、組み込みの手段 (サブエージェント呼び出しなど) で呼ぶ。組み込みの手段に、別の runtime の候補の model を指定しない (例: command-code のセッションが、組み込みの agent tool で `claude-fable-5-2` を呼ばない)
- 選んだ候補の runtime がこのセッションと違う場合は、`~/.agents/skills/legacy-harness/references/agent-call-over-cli.md` の手順で CLI を介して呼ぶ
- どの候補も呼べない場合は、自分と同一モデルの Agent で代用する。Playbook が代用を禁じている役割 (worker-advisor の Advisor) は、代用せずにその Playbook に従う

### Other CLI Usage

```bash
ah legacy-harness --help
```
