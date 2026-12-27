---
name: craft-codebase
description: Symbol-level outline, definition, annotation-aware slicing, bounded call impact, and git hotspot shallow-module scan via craft-cb. Use whenever inspecting local symbols, callers/impact, large files, or architecture refactoring hotspots; use rg/git for literals and dknow for remote cross-repo graphs.
---

# craft-codebase

Invoke the bundled CLI from `<plugin_root>/bin/craft-cb.mjs` (`${CLAUDE_PLUGIN_ROOT}` on Claude Code, `${PLUGIN_ROOT}` on Codex):

- **Division**: literals/configs/history → `rg`/`git`; local symbols/callers/slices → `craft-cb.mjs`; cross-repo/Wiki → `dknow`.
- **5 Daily Commands**:
  - `outline <file>` — signatures & line ranges (no bodies).
  - `symbol <name> [scope]` — locate declarations.
  - `read <file:start-end>` — slice with Javadoc/JSDoc & annotations.
  - `impact <symbol> [--lsp]` — bounded direct callers & tests (lazy single-shot LSP fallback).
  - `scip-import INDEX.json --generation-snapshot ID` — verify the index against the original source snapshot. LSP is opt-in (--lsp). Inspect errors and skipped locations before relying on results.
  - `business-impact [symbol] [--base REF] [--staged] [--max N] --json` — inspect static contract, field, event and test candidates. Runtime coverage requires separate evidence.
  - `diff-impact [--base REF] [--staged]` — changed symbols, callers, and affected tests.
- **On-demand**: `deps <file>` (imports/reverse edges), `hotspots [--root DIR] [--max N] [--json]` (git churn + shallow-module scan).

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-codebase-advice.mjs`），不替代授权与验收。
