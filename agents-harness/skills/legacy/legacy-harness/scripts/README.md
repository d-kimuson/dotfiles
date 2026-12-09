# agent-core

`agent-core.ts` は Node の type stripping で動く、依存のない CLI。実装は `agent-core/`、テストは `*.test.ts`。

```sh
node .agents/skills/legacy-harness/scripts/agent-core.ts --root . <command>   # 開発中。本番は ~/.agents/skills/legacy-harness/scripts/agent-core.ts
node --test .agents/skills/legacy-harness/scripts
node_modules/.bin/tsc -p . --noEmit
```

## principles と playbooks use

`principles list` / `principles search <query>` / `principles use <name>` は `playbooks` と同じ実装 (`commands/collection.ts`、`content.ts` の `CONTENT_SPECS`) を使う。`principles/<name>/PRINCIPLE.md` と `README.md` を持つ。

- PLAYBOOK.md の frontmatter に `principles: [a, b]` (または `- a` の行のリスト) で推奨する principle を書く。順序が出力の順序になる。名前は kebab-case で、重複と、リストでない値 (`principles: a`、値なしの `principles:`) はエラー。キーがなければ principle なし。`principles: []` は空のリスト
- `playbooks use <name>` (と `prompt <playbook>`) は、Playbook 本文の後ろに `---` と `# 推奨される原則` の見出しを置き、各 principle の全文を `<principle name="...">` から `</principle>` で囲んで列挙順に続ける。principle がない Playbook は本文のまま。`--json` の `body` は Playbook 本文のままで、`principles` に `{ name, path, body }` の配列を持つ。`--with-frontmatter` は元ファイルだけを出す
- 参照先がなければ、何も出力せず exit 1 (`principles/<name>` が見つからないと stderr に出す)
- 実装は `agent-core/principles.ts` (`readPrincipleRefs` / `loadPlaybookPrinciples` / `renderPlaybookWithPrinciples`)。frontmatter のリストは `frontmatter.ts` の `readStringList` が厳密に読む。パーサは、値のあるキーに続くリスト項目とキーの重複もエラーにする

## verify

`verify` は `principles/` も playbooks と同じ基準 (`PRINCIPLE.md`・`README.md`・frontmatter) で検証し、さらに Playbook の `principles` を静的に検査する。書式が不正なら `invalid-principles`、存在しない principle (`principles/<name>/PRINCIPLE.md` がない) を指していれば `unknown-principle` で、どちらもエラー。
