# パーソナルダッシュボードの公開が他セッションの更新と衝突し、手元の写しで上書きできない

## Symptom

パーソナルダッシュボードを Career Saku に `update_my_page(expectedRevision)` で公開したところ、次のエラーで失敗した。

```
ページが更新されています。最新内容を取得してから再試行してください
```

別のセッション (optimize-pc) が、手元の写しを取得した後に `ah dashboard put` の記録を同じページへ公開していた。手元の写しにはその記録が無かった。

## Cause

`ah dashboard put --help` と `ah dashboard session --help` の「文書全体を上書きする」手順は「文書をローカルファイルに保存し、`--file` で更新して上書きする」とだけ書き、上書きの直前に最新の文書を取得し直すことにも、revision が衝突したときの取り込み方にも触れない。daily-planning スキル (`process/daily-planning`) も手順 1 で文書を読むだけで、長いセッションの途中で行う書き込みの前に読み直す指示が無い。また、他セッションの session 行は `ah dashboard put` で取り込めない (`Use \`ah dashboard session\` for session records`) ので、衝突時に CLI だけで写しを最新にする手段が無い。

## Workaround

`get_my_page` で公開中のページを取得し、JSONL のデータブロックを手元の写しと比較した。公開中のページにだけある行 (session 行を含む) を手元の写しへ手で差し込み、公開し直した。

## Occurrences

- 2026-12-10 claude-code:32a6848c-64e4-4800-83f4-8deb39b55978 d-kimuson/dotfiles
