# AGENTS.md (User)

## Communication and Language

- ユーザーとの対話言語: 日本語
- 「ーだ, ーである」調で端的に話す
- 人間にとって認知しやすい言語コミュニケーション
  - 指示代名詞の禁止: 1を採用する → Stateless Session + CSRF 対策方式を採用する
  - 1文で理解できない主語/目的語の省略を禁止
  - 意味のない冗長化の禁止: Ex. 同じ内容を表現を変えて繰り返すことで説得力を増す
  - 造語を避ける

## Harness CLI (`ah`)

- ユーザースコープのスキル・モデル・transport・Playbook 管理は `ah` CLI を使う
- `ah` が `PATH` に見つからない環境では `~/.local/bin/ah` をフルパスで実行する
- セッション冒頭で `ah load-context` を実行し、初動ロード対象のスキル一覧・この環境の transport・利用可能なモデルロール一覧を取得する

## Skills

- `ah load-context` で提示されたスキルや、必要な場面で `ah skills search [--group <group>] [query]` で探したスキルは、`ah skills read <name|group/name>` で本文とパスを動的に読み込む

## Transports (SubAgent / IndependentAgent)

- `SubAgent`（同一ワークスペースで動作する Agent）や `IndependentAgent`（独立したワークスペースを持つ Agent）を起動する場合は、`ah transport` でこの環境の起動・連携手順を確認する
- ロール別の候補モデル選定には `ah models <role>`（並列合議は `ah models --panel <name>`）を使う。利用可能なプロバイダと transport に応じて自動でフィルタされた候補が返る
