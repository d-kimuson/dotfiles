# コマンド

## エージェントが設定変更を反映するとき

`dotfiles-apply`、`reload`、`reload-force` は `chezmoi/private_dot_config/zabrze/config.toml` に定義された zabrze abbreviation である。
通常の非対話シェルではコマンドとして実行できない。
エージェントは abbreviation を使わず、変更内容に対応するコマンドを個別に実行する。

| 変更内容 | 実行するコマンド |
| --- | --- |
| chezmoi の source state | `chezmoi diff`、`chezmoi apply`、`chezmoi verify` |
| home-manager の設定 | `chezmoi apply`、`home-manager switch` |
| mise の設定のみ | `chezmoi apply`、`mise install && mise reshim` |
| Claude Code / Codex / Command Code のマージ設定 | `node internal/src/cli.ts merge-config` |
| Pi の生成設定 | `node internal/src/cli.ts pi-agent deliver` |
| キーバインドの配布 | `node internal/src/cli.ts keybindings deliver` |
| スキル由来 slash commands の配布 | `~/.local/bin/ah commands deliver` |
| MCP の共通設定 | `node internal/src/cli.ts mcp deliver` |

この working tree は `~/.local/share/chezmoi` に置かれる前提である。
`internal-cli` の実装はこのパスを source root として参照する。
作業中の checkout がそのパスでない場合、対象マシンの設定を誤って別の source state から生成しないよう、配布コマンドを実行する前に確認する。

## ユーザー向け abbreviation

対話 zsh では次の abbreviation を利用できる。

| abbreviation | 展開内容 |
| --- | --- |
| `dotfiles-apply` | `~/.local/share/chezmoi/scripts/dotfiles-apply.sh`（`chezmoi apply --no-tty --keep-going`、`envrc.sh` の読み込み、`home-manager switch`、Pi 設定配布、Claude/Codex/Command Code 設定マージ、キーバインド配布、slash commands 配布） |
| `reload` | `chezmoi apply`、`home-manager switch`、`sharedrc.sh` の読み込み |
| `reload-force` | `chezmoi apply`、`home-manager switch`、ログインシェルの再起動 |

`dotfiles-apply` は MCP 設定を配布しない。
MCP 定義を変えた場合は `internal-cli mcp deliver` を追加で実行する。

`dotfiles-apply` が chezmoi の conflict やエラーで止まり、解消までエージェントに任せる場合は `/dotfiles-apply` (`docs/agents/prompts/dotfiles-apply.md`) を使う。

## 初期セットアップ

新しいマシンでは次を実行する。

```bash
bash -c "$(curl -fsLS https://raw.githubusercontent.com/d-kimuson/dotfiles/refs/heads/main/scripts/setup.sh)"
```

`scripts/setup.sh` は chezmoi と Nix を導入し、リポジトリを `chezmoi init --apply` で配布してから、home-manager を実行する。
完了後は `exec $SHELL -l` で新しいシェル設定を読み込む。

Nix daemon を使えないリモート環境では `scripts/setup-nix-flakes-for-cc-remote.sh` を使う。

## 更新

```bash
./scripts/update.sh
```

このスクリプトは Nix を利用可能にしてから、Nix の garbage collection、chezmoi apply、flake update、移行済みの nix profile パッケージ削除、home-manager switch、mise 対象 CLI の更新、mise 設定の source state への同期、`mise prune`、reshim、npm キャッシュの削除を実行する。

失敗時の修正・再発防止とコミットまでエージェントに任せる場合は `/update` (`docs/agents/prompts/update.md`) を使う。

## 検証

- chezmoi の配布結果：`chezmoi verify`
- すべての配布前確認：各 `internal-cli` の `--dry-run`
  - 配布先には MCP の env や headers などの秘密情報が含まれるため、`--dry-run` は変更されるキーパス (`+` 追加 / `~` 変更 / `-` 削除) だけを出力し、値は出力しない。
  - dry-run に設定内容を出力する処理を追加しない。差分表示は `internal/src/dry-run/describe-changes.ts` を使う。
