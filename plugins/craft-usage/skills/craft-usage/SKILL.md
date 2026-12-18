---
name: craft-usage
description: Read-only token usage, cost estimation, cache-break & expensive-prompt diagnostics, commit impact receipts, self-contained HTML reports, and plugin trace health across Claude Code, Codex, and Antigravity via craft-usage. Use whenever analyzing token spend, prompt cache drops, session waste, or generating usage/impact reports.
---

# craft-usage

Invoke directly from this plugin's root (`../../bin/craft-usage.mjs`):

```bash
node "<plugin_root>/bin/craft-usage.mjs" [summary] [--days 7] [--host all|claude|codex|antigravity] [--with-git] [--root .] [--html usage-report.html] [--json]
node "<plugin_root>/bin/craft-usage.mjs" trace [--days 7] [--plugin all|craft-codebase|craft-super-code|craft-context|craft-datasec|craft-slim|craft-usage] [--json]
node "<plugin_root>/bin/craft-usage.mjs" audit <session.jsonl|--latest> [--html session-audit.html] [--json]
```

- `audit` surfaces `cacheBreaks`, `topPrompts` (% of session tokens), `subagentTypes` (>1M tok/call alerts), and compaction warnings.
- `--with-git` cross-references local `git log` (zero network) for SHA-deduplicated `commitsWithOurWork` and distinguishes `?` (git error) from `–` (honest zero).
- `--html` writes a self-contained single-file HTML report with embedded JSON & CSV export.
