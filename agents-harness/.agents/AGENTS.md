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
- セッション冒頭で `ah load-context` を実行し、場面に合うときに読み込めるスキル一覧・この環境の transport・利用可能なモデルロール一覧を取得する

## Skills

- `ah load-context` で提示されたスキルや、必要な場面で `ah skills search [--group <group>] [query]` で探したスキルは、`ah skills read <name|group/name>` で本文とパスを動的に読み込む

## Transports (SubAgent / IndependentAgent)

- `SubAgent`（同一ワークスペースで動作する Agent）や `IndependentAgent`（独立したワークスペースを持つ Agent）を起動する場合は、`ah transport` でこの環境の起動・連携手順を確認する
- ロール別の候補モデル選定には `ah models <role>`（並列合議は `ah models --panel <name>`）を使う。利用可能なプロバイダと transport に応じて自動でフィルタされた候補が返る

## Handoff

- エージェントは作業 (ファイルの変更、調査、複数ステップのタスクなど) を伴うセッションを始める前に、カレントディレクトリで `ah handoff new` を実行し、handoff ファイル (`.agents/handoff/<yyyymmddHHMMSS>-<session-id>/index.md`) を作成する。セッション ID を自動で求められない環境では、エージェントは `ah handoff new <session-id>` のように実行環境のセッション ID を引数で渡す
- ユーザーが既存の handoff ファイルを示した場合、エージェントは新しい handoff ファイルを作成せず、示された handoff ファイルへ Step を追記する
- エージェントはセッションの終了やコンテキストの圧縮の後に別のエージェントが質問せずに作業を続けられる状態に handoff ファイルを保つ。エージェントは意味のある手順・判断・発見のたびと、コンテキストの圧縮の前に handoff ファイルを更新し、ユーザーに行動を指摘された場合は指摘内容を handoff ファイルの Behavioral Notes に記録する
- エージェントは他の成果物 (PRD、計画、ADR、issue、コミット、差分) にある内容を handoff ファイルへ複製せず、パスか URL で参照する
- エージェントは handoff ファイルをユーザーの発言の引用を除いて英語で書き、API キー・パスワード・個人を特定できる情報を書かず、コミットしない

## パーソナルダッシュボード

- エージェントはセッション開始時に `ah dashboard session [<runtime>:<session-id>] --title <作業の題> [--task <タスクID>] [--parent <親セッションID>]` を実行し、パーソナルダッシュボードへ自分のセッションを登録する。セッション ID を自動で求められない環境では、エージェントは `<runtime>:<session-id>` に実行環境名とセッション ID を指定する。親エージェントは SubAgent を起動するときに `ah session` の出力をブリーフで SubAgent に渡し、SubAgent として起動されたセッションは `--parent` に親のセッション ID を渡す
- `ah dashboard session` はダッシュボード文書の `url` と置換前後の文字列 (`oldText`・`newText`) を含む JSON を出力する。エージェントは利用可能な MCP など `url` の文書を編集できる手段で文書中の `oldText` を `newText` に置き換え、`url` が未設定と出力された場合は登録を行わない
- エージェントは人間の判断・確認を待つときに `--status waiting`、作業を再開したときに `--status active`、作業を終えたときに `--status done` を `ah dashboard session` に渡してダッシュボードを更新する
- 文書中の `oldText` が一致せず置換に失敗した場合、エージェントはダッシュボード文書を読み直し、自分の ID を含む行を `newText` の行で置き換える
- セッション開始時のダッシュボード登録に失敗しても、エージェントは本来の作業を止めない
