---
name: craft-usage
description: Read-only token usage, cost estimates, and plugin trace health across Claude Code, Codex, and Antigravity via craft-usage.
---

# craft-usage

Invoke directly from this plugin's root (`../../bin/craft-usage.mjs`):

```bash
node "<plugin_root>/bin/craft-usage.mjs" [summary] [--days 7] [--host all|claude|codex|antigravity] [--json]
node "<plugin_root>/bin/craft-usage.mjs" trace [--days 7] [--plugin all|craft-codebase|craft-super-code|craft-context|craft-datasec|craft-slim|craft-usage] [--json]
node "<plugin_root>/bin/craft-usage.mjs" audit <session.jsonl|--latest> [--host all|codex|claude|antigravity] [--json]
```
