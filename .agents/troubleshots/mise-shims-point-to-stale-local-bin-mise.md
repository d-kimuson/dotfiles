# mise shims point to a stale ~/.local/bin/mise that cannot parse config.toml

## Symptom

On 2026-12-30 07:24 every mise shim (node, pnpm, python3) started failing:

```
mise ERROR error parsing config file: ~/.config/mise/config.toml
mise ERROR TOML parse error at line 7, column 23
7 | "npm:@opencode/cli" = { version = "2.6.7", allow_builds = ["@opencode/cli"] }
invalid value type
```

The shims were symlinks to `~/.local/bin/mise`, which was mise 2025.9.19 (it predates `allow_builds`). `~/.nix-profile/bin/mise` (2026.11.6) parses the same config fine. `mise reshim --force` from the Nix binary still links shims to `~/.local/bin/mise`.

## Cause

Unknown process rebuilt the shims at 07:24 while `~/.local/bin/mise` held an old official binary. The 2026-12-27 handoff says an official mise 2026.12.19 was installed for the TUF workaround; the binary at `~/.local/bin/mise` was 2025.9.19 afterwards.

## Workaround

Moved the old binary to `~/.local/bin/mise.2025.9.19.bak` and symlinked `~/.local/bin/mise` -> `~/.nix-profile/bin/mise`. Shims work again. Decide whether `~/.local/bin/mise` should exist at all.

## Occurrences

- 2026-12-30 play-fgo-0f (e7a4b11d) play-fgo
