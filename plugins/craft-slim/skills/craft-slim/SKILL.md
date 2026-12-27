---
name: craft-slim
description: Zero-dependency live-zone tool output dehydrator (craft-slim) preserving prompt cache, JSON array outliers, stack frames, adaptive context-pressure limits, and optional private logs. Use when shrinking large command outputs, diffs, JSON payloads, or build/test logs to cut token waste. 实时命令输出脱水降 Token。
---

# craft-slim

Shrink noisy command outputs (`git diff/log/status`, `rg/grep`, `find/ls`, large JSON with error/statistical outliers preserved, and test/build logs with contiguous stack traces preserved) BEFORE they enter context, without touching historical turns.

- On **Antigravity**, **Codex** and **Claude Code**, `craft-slim-hook.mjs` transparently wraps safe single read-only/check commands (disable via `CRAFT_SLIM=off`).
- Automatically tightens line/char budgets when `CRAFT_SLIM_CONTEXT_PCT >= 70`, and reports estimated `tokensBeforeEst -> tokensAfterEst` savings.
- Direct / piped usage on all hosts (including **Codex**):
```bash
node "<plugin_root>/bin/craft-slim.mjs" -- git diff HEAD
npm test | node "<plugin_root>/bin/craft-slim.mjs" --hint log
```
- Use `--strategy fidelity` (default) to retain critical errors, `layered` for grouped evidence, or `hard` for strict output limits. Use `--expand PATH --cluster N` for eligible saved logs and `--retry` to measure repeated work.
- Slim screens output for phone numbers, email addresses and credentials independently of the DataSec hook. Detected values are masked and matching output is excluded from raw logs. Hooks use --no-save by default; --save retains eligible logs in ~/.craft_data/.../tmp/slim. Use --expand within the same task.

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-slim-advice.mjs`），不替代授权与验收。
