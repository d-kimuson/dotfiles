# nix 版 mise の npm provenance 検証が sigstore TUF の TLS で失敗する

## Symptom

`scripts/update.sh` の `mise upgrade --bump` で、provenance を持つ npm パッケージだけが失敗する。

```
mise ✗ npm:portless@0.19.0  failed: aube install failed: npm provenance for portless@0.19.0 did not verify: Verification failed: Trust root error: TUF error: TUF repository load failed: transport error: GET https://tuf-repo-cdn.sigstore.dev/17.root.json failed: error sending request for url (https://tuf-repo-cdn.sigstore.dev/17.root.json): client error (Connect): bad protocol version
```

`tuf-repo-cdn.sigstore.dev` は TLS 1.3 だけを受け付ける。nixpkgs の mise 2026.11.6 は macOS で Secure Transport (TLS 1.2 まで) を使うため接続できない。mise 2026.12.2 で修正された ([jdx/mise#16409](https://github.com/jdx/mise/issues/16409))。

## Workaround

`~/.nix-profile/bin/mise --version` が 2026.12.2 未満の間は、公式リリースの mise (rustls 版) を一時的に取得して、失敗したツールだけを更新する。provenance 検証は無効にしない (`MISE_NPM_PROVENANCE=false` は使わない)。

```bash
d="$TMPDIR/mise-dl"; mkdir -p "$d" && cd "$d"
gh release download v2026.12.2 -R jdx/mise -p 'mise-v2026.12.2-macos-arm64.tar.gz' -p SHASUMS256.txt --clobber
grep 'macos-arm64.tar.gz$' SHASUMS256.txt | shasum -a 256 -c && tar xzf mise-v2026.12.2-macos-arm64.tar.gz
cd ~ && "$d/mise/bin/mise" upgrade --bump -y <失敗したツール...>
cp ~/.config/mise/config.toml ~/.local/share/chezmoi/chezmoi/private_dot_config/mise/config.toml
```

## Why Not Fixed

mise は nixpkgs から入れており、nixpkgs が 2026.12.2 以上に追従するまで待つ。nix 側で mise を上書きビルドするほどの頻度ではない。
