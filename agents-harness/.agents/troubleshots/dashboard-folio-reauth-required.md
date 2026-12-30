# Personal dashboard update fails because the folio server needs re-authentication

## Symptom

`ah dashboard session` printed oldText/newText, but `folio_edit_document` on `projects/パーソナルダッシュボード/personal-dashboard.html` returned:

```
Server "folio" requires re-authentication. Call portal_toggle_servers to re-authenticate.
```

## Cause

The global AGENTS.md rule "パーソナルダッシュボード" assumes the folio server of the Personal MCP Portal is authenticated. `ah dashboard session --help` gives no fallback when the host cannot write the document.

## Workaround

None in session. The session record exists locally (`ah dashboard session` records it); the folio document was not updated. The user needs to re-authenticate folio in the Personal MCP Portal.

## Occurrences

- 2026-12-12 claude-code:108d8e05-09d0-4eb3-b59e-2c643648426e d-kimuson/dev-process-kit
- 2026-12-12 claude-code:280cdade-91a8-49e4-9f0e-fdb485c6dbba d-kimuson/dotfiles
- 2026-12-12 claude-code:700c0245-7385-4fdd-8606-bbecb96c18b1 d-kimuson/dotfiles
- 2026-12-12 claude-code:b5b909bb-f7cc-4866-8211-0a1aecf4bba6 d-kimuson/dotfiles
- 2026-12-26 claude-code:5e59d63b-e4bc-4f9e-955b-b7c0eccf38c8 play-fgo (fgo-app worktree)
- 2026-12-26 claude-code:65f829cd-717d-46bf-97a8-2633a467cd92 play-fgo (fgo-calc worktree)
- 2026-12-26 claude-code:5e59d63b-e4bc-4f9e-955b-b7c0eccf38c8 play-fgo (.worktrees/fgo-app)
- 2026-12-26 claude-code:5e59d63b-e4bc-4f9e-955b-b7c0eccf38c8 play-fgo (.worktrees/fgo-app, status waiting)
- 2026-12-27 claude-code:5e59d63b-e4bc-4f9e-955b-b7c0eccf38c8 play-fgo (.worktrees/fgo-app, status done)
