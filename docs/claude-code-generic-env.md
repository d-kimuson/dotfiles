# Claude Code on the web (`claude-code-generic-env`)

Claude Code on the web でこの dotfiles の User Scope Harness（`AGENTS.md`、`ah` CLI、`skills`、`commands`、`poteto-mode`）を使うための正規版セットアップ手順。

汎用テンプレートである `d-kimuson/claude-code-generic-env` 側では User Scope 環境設定を抽象（プレースホルダ）に留め、この dotfiles 前提の具体的な配布手順はこのドキュメントを正本とする。

## Allowed Domains

Claude Code on the web の環境設定に追加するドメイン一覧（[デフォルトリスト](https://code.claude.com/docs/en/cloud-environments#default-allowed-domains)を含む前提）。

```text
*.cachix.org
*.jdx.dev
go.dev
dl.google.com
download.java.net
cache.ruby-lang.org
```

| ドメイン | 用途 |
| --- | --- |
| `*.jdx.dev` | mise: バージョン一覧・Java メタデータ取得 |
| `dl.google.com` | mise: Go ダウンロード（`go.dev` からのリダイレクト先） |

## セットアップスクリプト

Claude Code on the web の環境セットアップスクリプトとして次を設定する。

```bash
#!/usr/bin/env bash
set -euo pipefail

# Nix is preinstalled in the default image (flakes enabled)
nix profile add nixpkgs#direnv

# Trust .envrc under /home/user without `direnv allow`
mkdir -p ~/.config/direnv
cat >~/.config/direnv/direnv.toml <<'EOF'
[whitelist]
prefix = ["/home/user"]
EOF

# ah CLI runs .ts files directly with Node.js (requires Node 22.18+ type stripping)
nix profile add nixpkgs#nodejs_26
nix profile add nixpkgs#chezmoi

# =====================================================
# ============ Configure User Scope Harness ===========
# =====================================================

chezmoi init https://github.com/d-kimuson/dotfiles.git

# Apply only the agent harness targets: a full apply would overwrite ~/.gitconfig
# and break the cloud environment's git setup (commit signing, proxy).
# ~/.local/bin/ah runs through ~/.claude/hooks/mise-shims.sh, so apply it too.
mkdir -p ~/.claude/hooks
chezmoi apply ~/.agents ~/.claude/CLAUDE.md ~/.local/bin/ah ~/.claude/hooks/mise-shims.sh

# Lock this environment to single-provider Claude Code transport.
# `ah models` automatically filters `~/.agents/config/models.json` to `claude-code` only,
# and `ah transport` returns `claude-code.md`.
# `dashboard.url` is the personal dashboard that `ah dashboard` points sessions to.
mkdir -p ~/.agents/config
cat >~/.agents/config/providers.local.json <<'EOF'
{
  "transport": "claude-code",
  "providers": ["claude-code"],
  "dashboard": { "url": "TBD" }
}
EOF

# Generate slash commands (~/.claude/commands/) from skill frontmatter and verify setup.
~/.local/bin/ah commands deliver
~/.local/bin/ah doctor

# =====================================================
# ========== End Configure User Scope Harness =========
# =====================================================

# Prebuild devShells so they are included in the environment cache
shopt -s nullglob
for envrc in /home/user/*/.envrc; do
  direnv exec "$(dirname "$envrc")" true
done

# Install runtimes with mise only for repositories that have version files
declare -A idiomatic_tools=(
  [.node-version]=node [.nvmrc]=node [.python-version]=python
  [.ruby-version]=ruby [.go-version]=go [.java-version]=java
)
mise_dirs=()
for dir in /home/user/*/; do
  found=false
  for f in mise.toml .mise.toml .tool-versions "${!idiomatic_tools[@]}"; do
    [[ -e "$dir$f" ]] && found=true
  done
  $found && mise_dirs+=("$dir")
done

if ((${#mise_dirs[@]} > 0)); then
  nix profile add nixpkgs#mise
  mise settings add trusted_config_paths /home/user
  # Disabled because the GitHub API returns 403 and attestation verification fails
  mise settings set github_attestations false
  declare -A enabled_tools=()
  for dir in "${mise_dirs[@]}"; do
    for f in "${!idiomatic_tools[@]}"; do
      [[ -e "$dir$f" ]] && enabled_tools[${idiomatic_tools[$f]}]=1
    done
  done
  for tool in "${!enabled_tools[@]}"; do
    mise settings add idiomatic_version_file_enable_tools "$tool"
  done
  echo 'eval "$(mise activate bash --shims)"' >>~/.bashrc
  for dir in "${mise_dirs[@]}"; do
    (cd "$dir" && mise install --yes)
  done
fi
```

## パーソナルダッシュボード

`providers.local.json` の `dashboard.url` に、パーソナルダッシュボードの文書の URL を書く。URL は未定 (TBD) である。

- `ah dashboard` は、設定した URL とテンプレート (`~/.agents/references/dashboard/template.html`) のパスを出力する。
- `ah dashboard session ...` は、セッションの行を書き換えるための置き換え前と後の文字列を出力する。文書への書き込みは、この環境で使える MCP を使ってエージェントが行う。

## セッション内での更新

環境キャッシュを作り直さずに最新の dotfiles を取り込む場合は次を実行する。

```bash
chezmoi update --apply=false \
  && mkdir -p ~/.claude/hooks \
  && chezmoi apply ~/.agents ~/.claude/CLAUDE.md ~/.local/bin/ah ~/.claude/hooks/mise-shims.sh \
  && ~/.local/bin/ah commands deliver \
  && ~/.local/bin/ah doctor
```

## 環境変数での一時上書き

`~/.agents/config/providers.local.json` の代わりに環境変数でも transport と利用可能プロバイダを制御できる。

- `AH_TRANSPORT`: `claude-code` / `orca` など
- `AH_PROVIDERS`: カンマ区切り（例: `claude-code`）

`AH_TRANSPORT=claude-code` を指定した場合、単一プロバイダ環境として `ah models` は自動的に `claude-code:*` 候補のみを返す。

## 注意事項

- ネイティブの `~/.claude/skills` へスキルをリンクする必要はない。スキルはすべて `ah skills load` / `ah skills search` / `ah skills read` 経由で読み込む。
- `nix profile add nixpkgs#nodejs_26` はイメージ既定の Node.js より前の `PATH` に置かれる前提である。`ah` は Node.js の型ストリッピングに依存するため、`node --version` が 22.18 未満だと失敗する。
- GitHub は Allowed Domains ではなく GitHub プロキシの制限を受け、セッションにアタッチしていないリポジトリ（`NixOS/nixpkgs` 含む）への API アクセスは 403 になる。
  - `flake.lock` でロック済みの `github:` input は `cache.nixos.org` から取得できる。
  - `nix flake update` はローカルで行う。cloud 上で解決したい input は `git+https://github.com/NixOS/nixpkgs?ref=nixpkgs-unstable&shallow=1` 形式を使う。
