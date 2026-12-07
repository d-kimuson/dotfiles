# Transport: claude-code（リモート環境・Claude Code 単体向け）

この環境の transport が `claude-code`（リモート環境・Claude Code 単体向け）の場合、外部オーケストレータや他社プロバイダを使わず、Claude Code 組み込みの Agent / SubAgent 機能のみで SubAgent および IndependentAgent を実行する。

## 起動フロー

1. `ah models <role>` で指定ロールのモデル候補を確認する（Claude Code 上で実行可能なモデルを選択し、未指定または非対応の場合は親モデルを継承する）。
2. **同一ワークスペースの SubAgent（`worktree: false`）**:
   - Claude Code 組み込みの Agent ツールを同一ワークスペースでバックグラウンド起動する。
   - `readonly: true` 指定時は読み取り専用ツール・探索系エージェント（Explore / 読み取り限定指示）で起動する。
3. **worktree 分離の IndependentAgent（`worktree: true`）**:
   - Claude Code 組み込みの Agent ツールを `isolation: "worktree"` で起動し、独立した worktree 上で作業させる。
4. 起動プロンプトには以下を含める。
   - 必要に応じた `ah poteto-mode start-session --no-playbook --parent <親セッションID> <子識別子>` の実行指示
   - Playbook 指定がある場合: `ah poteto-mode use-playbook --session <子セッションID> <Playbook名>` の実行指示
   - 完了報告の返却形式（変更ファイル・検証コマンド・結果要約）
5. 親セッションは Agent ツールからの完了通知を受け取り、必要に応じて `ah poteto-mode board read --session <親セッションID>` も確認する。
