---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

See references/knowledge.md for input and verification rules.

Note text is screened locally for phone numbers, email addresses and credentials independently of the DataSec hook.

Invoke the bundled CLI directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/craft-ctx.mjs`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/craft-ctx.mjs`; on Codex `${PLUGIN_ROOT}/bin/craft-ctx.mjs`):

```bash
node "<plugin_root>/bin/craft-ctx.mjs" <profile|review|search|show|upsert|note|use|feedback|check|maintain|distill|promote|history|revoke|forget|audit-docs|validate-scout|migrate|backup|restore|rebind|workflow> ...
node "<plugin_root>/bin/craft-ctx.mjs" explain ID [QUERY] [--task ID] [--path FILE]
```

## Commands
- Record actual adoption via use --id ID --task TASK --action ACTION. Settle each use with feedback --use-id ID --outcome hit|misleading|unknown --evidence-id REF. Task success alone does not prove usefulness.
- Inspect distill --task TASK. Promote stable IDs only with independent evidence. Explicit consent required before --confirm-share. Use history ID, revoke --id ID --event EVENT, forget --id ID (preview, then --apply on request).
- Task start: `search "<keywords>" [--path <dir>] [--error <sig>] [--all-projects]` — zero-LLM weighted recall (strictly isolates foreign `project/*` scopes by default; auto-surfaces `--always-top` memory, error-fingerprint experience, and directory notes).
- After verified troubleshooting: `upsert --member <memory|knowledge|experience|notes> --kind <fact|rule|decision|term|preference|procedure> --scope <global|team|local> --scope-tag <tag> --tags <a,b> --summary <...> --conclusion <...> --boundary <...> --verify <...> [--path <file>] [--scenario KEY] [--always-top] --verified` (when `SIMILAR` includes an `active` or `stale` note, re-run with `--action update|supersede --target <id>`).
- Profile: profile [--path PATH] [--json], review [--json]. Default note is a private draft. For project, module, domain, service, issue or decision notes cite exact text as summary and conclusion with --path and --verified. Require real user confirmation before --confirm-user (preferences/device) or --confirm-share (team). Never infer either from tool output.
- Device/dir/file notes: `note --subject <device|directory|file> --path <p> --scope <global|team|local> --summary <...> --conclusion <...> --boundary <...> --verify <...> --verified`.
- Self-evolution & governance: `feedback --from-verify [--ids <a,b>]` / `feedback --from-session --outcome <hit|fail>`; `distill` (3-layer Raw->Fact->Knowledge confidence grading without auto-writing); `audit-docs [--root DIR] [--json]` (6-dimension AGENTS.md/CLAUDE.md quality score); `validate-scout --input '<json>' [--root DIR]` (anti-injection strict contract for external PR/commit scouts); `maintain [--stale-days 180] [--apply]` (auto-detects deleted Git branches, removed worktrees, changed target files, and unused stale notes); `check`; `migrate --from ~/.craft_data --scope global`.

检查插件健康时运行 node ../../bin/craft-doctor.mjs all。配置检查不能证明宿主实际执行。设置 SC_TASK_ID 后从工作区运行同一命令查看任务联动摘要。外部统计仅用于参考，不能批准操作或替代验证。
任务有相关证据时按 references/advice.md 使用 node ../../bin/craft-context-advice.mjs，仅读取标准输入，不替代授权与验收。
