---
name: arena
description: "同一タスクに N 個の候補を並列投入し、最良のベースを選定して落選案の強みを接ぎ木・検証する。"
---

# Arena

同一タスクに N 個の候補を並列投入し、最良のベースを選定して落選案の強みを接ぎ木・検証する。

## 参照原則

- `~/.agents/references/principles/separate-before-serializing-shared-state.md`
- `~/.agents/references/principles/laziness-protocol.md`
- `~/.agents/references/principles/redesign-from-first-principles.md`
- `~/.agents/references/principles/prove-it-works.md`

## 手順（タスクリスト）

着手前に各フェーズ（Frame / Fan out / Cross-judge / Pick / Graft / Verify）を 1 項目ずつ含むタスクリストを開く。

1. **Phase A (Frame)**: 成果物の定義、3〜6 個の採点可能な評価ルーブリック、ランナー構成、各候補の独立出力先（git worktree または `/tmp/arena-<slug>/candidate-<n>/`）を確定する。
2. **Phase B (Fan out)**（エージェント実行: `role: worker`, `worktree: true`）: 同一のタスク契約・共有グラウンディングのパス・独立出力先・代替案と却下理由を含む簡潔な根拠の提出指示を添え、N 体の候補エージェント（worktree 分離の IndependentAgent）を 1 ターンで並列起動する。
3. **Phase C (Cross-judge)**（エージェント実行: `role: reviewer`, `worktree: false`, `readonly: true`）: Phase B 全候補の完了後、親と別ベンダーのモデルから同一ワークスペースの読み取り専用 SubAgent を 1 体起動し、パスラベル別に各ルーブリック基準で採点およびベース推奨を行わせる。
4. **Phase D (Pick a base)**: 全候補を端から端まで読み、全体印象ではなくルーブリック基準ごとに採点し、Phase C のクロスジャッジ結果と比較してベース案を選定する。
5. **Phase E (Graft)**: 落選候補を再度確認し、ベースに移植する価値のある要素（通常は候補あたり 1〜2 点）を選び、単一のメンタルモデルを保ったまま手作業で統合する。
6. **Phase F (Verify)**: 統合した成果物を通常の成果物と同様に検証し、最終成果物と統合ノートを出力する。

## Phase A: Frame

すべての候補に同一のプロンプトを渡すため、プロンプト自体が契約となる。

1. 各候補が生成すべき成果物を明示する。
2. このタスクにおける成功条件として、3〜6 個の具体的かつ採点可能な評価ルーブリックを策定する。ルーブリックは Phase D の選定者専用であり、候補にはタスクのみを提示する。
3. ランナーは `models.json` の `panels`（`poteto-mode models --panel <name>`、デフォルトは `review` またはタスク用パネル）から選択する。該当パネルが未定義の場合は `poteto-mode models worker` から異ベンダー・複数モデルを選定する。利用不可のモデルがあれば同ロールの次候補にフォールバックするかその枠を落とし、最低 2 ランナーを維持したうえでその旨を明記する。多様な設計方向を探る場合は候補数を増やし、判断より生成量が律速する作業では同一モデルを反復してよい。各エージェントのモデルと推論レベルは `models.json` の定義に従う。
4. `principles/separate-before-serializing-shared-state` に従い、各候補に独立した出力先（可能なら git worktree、不可なら `/tmp/arena-<slug>/candidate-<n>/`）を割り当てる。

## Phase B: Fan out

全 N 体の候補を worktree 分離の IndependentAgent として 1 回の指示でバックグラウンド並列起動する。各候補にはタスク、共有グラウンディングのパス、自身の出力先パスを与え、成果物とあわせて検討した代替案および却下理由を簡潔に報告させる。出力を出せない候補があった場合は N-1 で続行し、脱落を記録する。

## Phase C: Cross-judge

Phase B 完了後、`ah models reviewer`（または `ah models --panel <name>`）から親と別ベンダーのモデルを選び、同一ワークスペースの読み取り専用 SubAgent（`role: reviewer`, `readonly: true`）を 1 体起動する。親モデルが不明な場合は先頭候補を使い、ベンダー確認を行えなかった旨を明記する。別ベンダー候補が利用不可の場合は後続候補を試し、不可ならジャッジをスキップしてその旨を明記する。Phase D の読み込みと並行し、ジャッジはパスラベルごとに各ルーブリック基準で採点しベースを推奨する。

## Phase D: Pick a base

選定前にすべての候補を端から端まで読む。全体印象ではなくルーブリック基準ごとに採点し、Phase C の結果と比較する。一致は選定の裏付けとなり、不一致は一方のバイアスまたはルーブリックの曖昧さを示すため双方の根拠を読んで判断する。将来の保守者が不変条件を壊さず最も拡張しやすいベースを選ぶ。拮抗時は `principles/laziness-protocol` に従い、境界がより明確または API がより小さい方を選ぶ。

## Phase E: Graft

落選候補から移植価値のある要素（通常 1〜2 点、大部分ではない）を拾い、`principles/redesign-from-first-principles` に従って単一のメンタルモデルのもとに手作業で統合する。機械的な貼り付けは行わない。

候補が 1 つの形状に収束した場合は強い合意とみなして記録し、接ぎ木せずそのまま採用する。大きく発散した場合は Phase A の仕様不足であるため、平均化せず再定義してやり直す。

## Phase F: Verify

`principles/prove-it-works` に従い統合成果物を検証する。arena が見逃した問題が見つかった場合、Phase A の誤りなら再定義して再実行し、他候補が捉えていた見落としなら Phase E に戻って接ぎ木する。取り繕わない。

## 出力形式

統合した成果物 1 点と、以下を記した簡潔な統合ノートを返す。

- 採用したベースとその理由
- クロスジャッジの判定（または Phase C をスキップした旨）
- 各接ぎ木要素と出典候補
- 却下した案とその理由
- 収束・脱落の有無
- 検証結果
