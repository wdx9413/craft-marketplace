---
name: craft-usage
description: Read-only token usage, cost estimation, cache-break & expensive-prompt diagnostics, commit impact receipts, self-contained HTML reports, and plugin trace health across Claude Code, Codex, and Antigravity via craft-usage. Use whenever analyzing token spend, prompt cache drops, session waste, or generating usage/impact reports.
---

# craft-usage

See references/experiment.md for input and verification rules.

Invoke directly from this plugin's root (`../../bin/craft-usage.mjs`):

```bash
node "<plugin_root>/bin/craft-usage.mjs" [summary] [--days 7] [--host all|claude|codex|antigravity] [--with-git] [--root .] [--html usage-report.html] [--json]
node "<plugin_root>/bin/craft-usage.mjs" task TASK_ID [--host all|claude|codex|antigravity] [--json]
node "<plugin_root>/bin/craft-usage.mjs" trace [--days 7] [--plugin all|craft-codebase|craft-super-code|craft-context|craft-datasec|craft-slim|craft-usage] [--json]
node "<plugin_root>/bin/craft-usage.mjs" otel [--input records.json|--latest] [--days 7]
node "<plugin_root>/bin/craft-usage.mjs" review HOURS SESSION.jsonl [...]
node "<plugin_root>/bin/craft-usage.mjs" audit <session.jsonl|--latest> [--html session-audit.html] [--json]
```

- For cross-host comparisons use normalized `metering` and its completeness flags. Cache reads are part of total input. Missing counters and costs stay unknown. Snapshots without timings produce INTERNAL spans.
- Check `sources` for missing logs before comparing hosts. `pressure.hosts.claude.byRole` splits main, subagent and unknown requests. Plugin-associated requests can overlap.
- `audit` reports cache breaks, prompt shares and subagent calls. A parent log cannot price a child. `review` counts error events and scheduled retry delays, not elapsed time.
- `trace --focus --json` reports command counts and P95 by repository name. Check `error_allow` separately from successful DataSec decisions.
- `--with-git` cross-references local `git log` (zero network) for SHA-deduplicated `commitsWithOurWork` and distinguishes `?` (git error) from `–` (honest zero).
- `--html` writes a self-contained single-file HTML report with embedded JSON & CSV export.

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-usage-advice.mjs`），不替代授权与验收。
