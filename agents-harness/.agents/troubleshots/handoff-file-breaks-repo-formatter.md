# handoff ファイルがリポジトリの formatter チェックで pre-push を失敗させる

## Symptom

`git push` の pre-push フック (`pnpm lint` → `oxfmt --ignore-path .gitignore --check`) が、`.agents/handoff/<id>/index.md` の書式違反で失敗した。"Format issues found in above 1 files."

## Cause

`ah handoff new` が作る handoff ファイルはリポジトリ内 (`.agents/handoff/`) に置かれ、コミット対象外だが `.gitignore` に入っていないリポジトリでは formatter / linter の対象になる。

## Workaround

`pnpm exec oxfmt <handoff path>` で handoff ファイルを整形してから push し直した。

## Occurrences

- 2026-12-21 claude-code:9825a959-756e-4e52-8585-f3b26cc46ff1 d-kimuson/claude-code-viewer
