# Transport: claude-code（リモート環境・Claude Code 単体向け）

`models.json` の `transport` が `claude-code` の場合、外部オーケストレータを使わず、Claude Code 組み込みの Agent / SubAgent 機能のみで SubAgent および Independent Agent を実行する。

## 起動フロー

1. `poteto-mode models <role>` で指定ロールのモデル候補を確認する（Claude Code 上で実行可能なモデルを選択し、未指定または非対応の場合は親モデルを継承する）。
2. **同一ワークスペースの SubAgent（`worktree: false`）**:
   - Claude Code 組み込みの Agent ツールを同一ワークスペースでバックグラウンド起動する。
   - `readonly: true` 指定時は読み取り専用ツール・探索系エージェント（Explore / 読み取り限定指示）で起動する。
3. **worktree 分離の Independent Agent（`worktree: true`）**:
   - Claude Code 組み込みの Agent ツールを `isolation: "worktree"` で起動し、独立した worktree 上で作業させる。
4. 起動プロンプトには以下を含める。
   - 必要に応じた `poteto-mode start-session --no-playbook --parent <親セッションID> <子識別子>` の実行指示
   - Playbook 指定がある場合: `poteto-mode use-playbook --session <子セッションID> <Playbook名>` の実行指示
   - 完了報告の返却形式（変更ファイル・検証コマンド・結果要約）
5. 親セッションは Agent ツールからの完了通知を受け取り、必要に応じて `poteto-mode board read --session <親セッションID>` も確認する。
