# legacy-harness の参照パスが存在しない ~/.agents/skills を指す

## Symptom

legacy-harness の SKILL.md と playbook が `~/.agents/skills/legacy-harness/...` を参照するが、`ls ~/.agents/skills` は `No such file or directory` を返す。エージェントは参照先のファイルを読めない。

## Cause

スキルの正本は `agents-harness/skills/legacy/legacy-harness/` にあり、`~/.agents/skills` は存在しない。`agents-harness/skills/legacy/legacy-harness/` 配下の 20 箇所が古いパスのまま残っている。

## Workaround

`ah skills read legacy/legacy-harness` が返すスキルのパスを基準に、参照先を読み替える。

## Occurrences

- 2026-12-10 claude-code:700c0245-7385-4fdd-8606-bbecb96c18b1 d-kimuson/dotfiles
