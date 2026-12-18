---
name: figure-it-out
description: "既存の狭い Playbook に当てはまらない大規模移行や多段階変更に対し、厳密さを調整した仮説検証型の独自 Playbook を設計・実行し、監査可能な判断記録を残す。"
---

# Figure It Out

既存の Playbook に合致しないタスクでは、コードを書く前にワークフロー（Playbook）自体を成果物として設計する。厳密さをタスクに見合った水準に調整し、科学的手法（仮説検証ループ）で進め、人間が席を離れたあとから監査できる判断記録を残す。

## 参照原則

- `~/.agents/references/principles/prove-it-works.md`
- `~/.agents/references/principles/never-block-on-the-human.md`
- `~/.agents/references/principles/foundational-thinking.md`
- `~/.agents/references/principles/laziness-protocol.md`
- `~/.agents/references/principles/separate-before-serializing-shared-state.md`
- `~/.agents/references/principles/sequence-verifiable-units.md`
- `~/.agents/references/principles/encode-lessons-in-structure.md`

## 手順（タスクリスト）

着手前にタスクリストを開き、先頭で poteto-mode の原則を確認したうえで Phase A〜E を項目として登録する。

1. **Phase A (Frame)**: グラウンディングを行い、反証可能な完了条件・定量化したスコープとブロッカー・厳密さレベルを確定し、長時間実行になる場合はトレードオフを提示してチェックポイントを取る。
2. **Phase B (Design the workflow)**: リスクの高い未知から順に独立して着地可能な単位へ分解し、変更前ベースライン付き検証ハーネス・必要に応じた設計検討・並列化単位を含むフェーズ一覧を書き出し、実行ステップをタスクリストに展開する。
   - 不可逆（one-way-door）な設計判断を伴う場合は `architect` スキルを実行する。
3. **Phase C (Run the loop)**: 各単位を仮説→最小変更→実成果物への検証→保持またはリバートの実験ループで逐次検証しながら実行する。
4. **Phase D (Keep the audit trail)**: `show-me-your-work` playbook に従い判断記録を残す。
5. **Phase E (Verify and hand back)**: ハーネスだけでなく実プロダクト上で Phase A の完了条件全体を検証し、再発する修正をゲート・リント・チェック・スクリプトとして構造化して結果を返却する。

## Phase A: Frame

まずグラウンディングを行い、以下を明言できるまで実行を開始しない。

- 反証可能な述語としての完了条件（`principles/prove-it-works`）。
- 定量化したスコープ（概算の作業単位数・工数、およびグラウンディングで見つかったブロッカー）。
- 厳密さレベル（高めに倒す。不可逆な判断や影響範囲が大きい箇所は高く、可逆で低リスクな箇所は低くする。厳密さとは「頑張る」ではなくゲートと成果物で担保することである）。

可逆な作業は `principles/never-block-on-the-human` に従い進めてよいが、数時間に及ぶ長時間実行に入る前は一度フレーミングとトレードオフを提示してチェックポイントを取る。

## Phase B: Design the workflow

- 独立して着地可能な原子的単位に分解し、最もリスクの高い未知から順に並べる。機能実装より先に足場と検証を整える（`principles/foundational-thinking`）。
- 作業前に検証ハーネスを構築し、変更前状態のベースラインを取得して「旧値 vs 新値」で比較できるようにする。
- 不可逆（one-way-door）な設計判断には `architect`（内部で `arena` を実行）を使う。形状が既に確定している機械的作業には使わない。確定済み設計への二度目の `arena` は過剰設計である（`principles/laziness-protocol`）。
- 並列化する場合は明確な継ぎ目に沿ってのみ分割し、各ワーカーに独立した worktree またはブランチを割り当てる（`principles/separate-before-serializing-shared-state`）。過剰に並列化しない。各エージェントのモデルと推論レベルは `models.json` のロール定義に従って選ぶ。
- 設計したフェーズ一覧を文書化し、Phase C と Phase D の間に具体的な実行ステップとしてタスクリストへ追加する。判断記録（Phase D）は最後にまとめず、各ステップが着地するたびに 1 行ずつ織り込む。

## Phase C: Run the loop

各単位を 1 つの実験として扱う。仮説を立て、最小の変更を行い、実成果物に対して完了条件を測定し、前進したら保持・前進しなければリバートする。検証を末尾にまとめず、`principles/sequence-verifiable-units` に従い単位ごとに検証してから次へ進む。

- 自己申告ではなく実成果物を直接検査して検証する。あまりに簡単に通った場合はシステムより観測手法を疑う。
- 委譲した作業には必ずジャッジを組み合わせる。ワーカーがゲートをすり抜けた場合はリセットして契約を強化し、ゲート自体に誤りがある場合は迂回せず独立した変更としてゲートを修正する。
- 判定は `VERIFIED`、`NOT VERIFIED`、`INCONCLUSIVE` のいずれかとする。`INCONCLUSIVE` は合格ではない。ネガティブな結果を隠さない。

## Phase D: Keep the audit trail

判断記録は `show-me-your-work` playbook に委ねる。`figure-it-out` の作業は通常規模が大きいため、レビューアが PR で確認できるようログをコミットする前提で扱う。判断記録と diff の組によって人間の信頼を得る。

## Phase E: Verify and hand back

ハーネス上だけでなく実プロダクト上で Phase A の完了条件全体を検証する。繰り返された修正はゲート・リントルール・チェック・スクリプトとして構造化する（`principles/encode-lessons-in-structure`）。

## 返却内容

設計した Playbook、選択した厳密さレベルとその理由、判断記録のパス、完了条件に対して検証済みの事項、未解決の事項を報告する。
