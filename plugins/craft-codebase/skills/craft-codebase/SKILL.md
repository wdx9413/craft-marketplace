---
name: craft-codebase
description: Symbol-level outline, definition, annotation-aware slicing, and bounded impact via craft-cb. Use for symbols, call impact, and large-file reads; use rg/git for literals or history.
---

# craft-codebase

Invoke the bundled CLI directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/craft-cb.mjs`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/craft-cb.mjs`; on Codex `${PLUGIN_ROOT}/bin/craft-cb.mjs`):

```bash
node "<plugin_root>/bin/craft-cb.mjs" <command> ...
```

## Tool Division
- Literals, error strings, configs, Git history: use native `rg` / `git`.
- Symbol definitions, interface implementations, call impact, large-file slices: use `craft-cb.mjs`.

## Commands (Pipe-Delimited Output)
- deps <file> shows imports and reverse edges. diff-impact [--base REF] [--staged] reports symbols, calls and tests. Single-shot --lsp closes after each query.
- `outline <file>` — class/method signatures & line ranges (no bodies).
- `symbol <name> [scope]` — locate symbol declarations.
- `read <file:start-end>` — read slice with contiguous Javadoc/JSDoc & annotations (`@Transactional`, `@Async`).
- `impact <symbol> [--lsp]` — direct callers & related tests (capped at 15–20 with directory summary; >5 callers triggers tier escalation; optional `--lsp` uses lazy LSP with `[syntactic]` fallback).
