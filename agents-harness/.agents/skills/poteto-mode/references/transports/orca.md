# Transport: orca（ローカル環境向け）

`models.json` の `transport` が `orca` の場合、SubAgent（同一ワークスペース）および Independent Agent（worktree 分離）の起動と制御は `orca` CLI を通じて行う。

## 起動フロー

1. `poteto-mode models <role>` で指定ロールの候補リスト（`runtime:model:effort` の優先順）を取得する。パネル実行の場合は `poteto-mode models --panel <panel-name>` で並列起動するモデル一覧を取得する。
2. 最上位の有効な候補を選び、起動・実行に失敗した場合は下位の候補へフォールバックする。
3. **同一ワークスペースの SubAgent（`worktree: false`）**:
   - 現在のワークスペースのまま `orca` で対象 CLI セッションを起動し、プロンプトを送信する（`orca send` 等）。
4. **worktree 分離の Independent Agent（`worktree: true`）**:
   - `orca` で子 worktree を作成し、分離ワークスペース上で対象 CLI セッションを起動する。
5. 起動プロンプトには以下を含める。
   - `poteto-mode start-session --no-playbook --parent <親セッションID> <子識別子>` の実行指示
   - Playbook 指定がある場合: `poteto-mode use-playbook --session <子セッションID> <Playbook名>` の実行指示
   - 完了時に `poteto-mode board send --from <子セッションID> --to <親セッションID> "<結果要約>"` で親へ通知する指示
6. 親セッションは `poteto-mode board read --session <親セッションID>` で子からの完了報告を回収する。
