---
name: craft-codebase
description: Symbol-level outline, definition, annotation-aware slicing, bounded call impact, and git hotspot shallow-module scan via craft-cb. Use whenever inspecting local symbols, callers/impact, large files, or architecture refactoring hotspots; use rg/git for literals and dknow for remote cross-repo graphs.
---

# craft-codebase

Invoke the bundled CLI directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/craft-cb.mjs`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/craft-cb.mjs`; on Codex `${PLUGIN_ROOT}/bin/craft-cb.mjs`):

```bash
node "<plugin_root>/bin/craft-cb.mjs" <command> ...
```

## Tool Division
- Local literals, error strings, configs, Git history: use native `rg` / `git`.
- Local symbol definitions, interface implementations, call impact, large-file slices, architecture hotspots: use `craft-cb.mjs`.
- Remote cross-repo callers, resource dependencies (DB/MQ/Apollo), or Repo Wiki: route to `dknow`.

## Commands (Pipe-Delimited Output)
- deps <file> shows imports and reverse edges. diff-impact [--base REF] [--staged] reports symbols, calls and tests. Single-shot --lsp closes after each query.
- `outline <file>` — class/method signatures & line ranges (no bodies).
- `symbol <name> [scope]` — locate symbol declarations.
- `read <file:start-end>` — read slice with contiguous Javadoc/JSDoc & annotations (`@Transactional`, `@Async`).
- `impact <symbol> [--lsp]` — direct callers & related tests (capped at 15–20 with directory summary; >5 callers triggers caller regression checks; optional `--lsp` uses lazy LSP with `[syntactic]` fallback).
- `hotspots [--root DIR] [--max N] [--json]` — scan recent git churn + symbol density to highlight shallow-module deepening candidates alongside `GLOSSARY.md` / `docs/adr/`.

检查插件健康时运行 node ../../bin/craft-doctor.mjs all。配置检查不能证明宿主实际执行。设置 SC_TASK_ID 后从工作区运行同一命令查看任务联动摘要。外部统计仅用于参考，不能批准操作或替代验证。
任务有相关证据时按 references/advice.md 使用 node ../../bin/craft-codebase-advice.mjs，仅读取标准输入，不替代授权与验收。
