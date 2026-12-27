# macOS の clang 23 で gfxstream のビルドが失敗する

## Symptom

`home-manager switch` で `gfxstream-0.1.2` のビルドが次のエラーで失敗し、依存する `rutabaga_gfx`、`libkrun-efi`、`krunkit`、`colima` が連鎖的に失敗する。

```
../host/gl/glestranslator/EGL/MacNative.m:279:52: error: incompatible pointer types passing 'IOSurfaceRef *' (aka 'struct __IOSurface **') to parameter of type 'IOSurfaceRef' (aka 'struct __IOSurface *')
```

nixpkgs の Darwin 向けの既定の clang が 21.1.8 から 23.1.7 に上がったことで発生する (https://github.com/NixOS/nixpkgs/issues/607201)。

nixpkgs が gfxstream を修正したあとは、`home.nix.tmpl` の置換が当たらなくなり次のエラーで失敗する。

```
substituteStream() in derivation gfxstream-0.1.2: ERROR: pattern IOSurfaceRef\*\ surface\ =\ \(IOSurfaceRef\*\)iosurface\; doesn't match anything in file 'host/gl/glestranslator/EGL/MacNative.m'
```

## Workaround

- clang 23 のエラーが出る場合は、gfxstream を参照するパッケージを `pkgsWithGfxstreamFix` から参照する。
- `--replace-fail` のエラーが出る場合は、`chezmoi/private_dot_config/home-manager/home.nix.tmpl` の `pkgsWithGfxstreamFix` を削除し、`home.packages` の `pkgsWithGfxstreamFix.colima` を `pkgs.colima` に戻して `home-manager switch` を実行する。

## Why Not Fixed

nixpkgs の更新で発生した外部要因であり、nixpkgs に修正が入るまで `home.nix.tmpl` のワークアラウンドを残す。
