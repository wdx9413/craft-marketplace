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
node "<plugin_root>/bin/craft-usage.mjs" audit <session.jsonl|--latest> [--html session-audit.html] [--json]
```

- `audit` surfaces `cacheBreaks`, `topPrompts` (% of session tokens), `subagentTypes` (>1M tok/call alerts), and compaction warnings.
- `--with-git` cross-references local `git log` (zero network) for SHA-deduplicated `commitsWithOurWork` and distinguishes `?` (git error) from `–` (honest zero).
- `--html` writes a self-contained single-file HTML report with embedded JSON & CSV export.

检查插件健康时运行 node ../../bin/craft-doctor.mjs all。配置检查不能证明宿主实际执行。设置 SC_TASK_ID 后从工作区运行同一命令查看任务联动摘要。外部统计仅用于参考，不能批准操作或替代验证。
任务有相关证据时按 references/advice.md 使用 node ../../bin/craft-usage-advice.mjs，仅读取标准输入，不替代授权与验收。
