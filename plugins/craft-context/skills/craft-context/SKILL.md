---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

本地跨会话记忆与经验 CLI（`<plugin_root>/bin/craft-ctx.mjs`，默认用简体中文记录；详细规范见 `references/knowledge.md`）。写入内容会自动做本地敏感信息检查，**仅在真正有复用价值时按需调用，无需每轮刷账**。

## 常用引导
- **开工按需查**：`search "<keywords>" [--path <dir>] [--error <sig>] [--all-projects]`（默认隔离外仓项目）。
- **排障验证后按需记**：`upsert --member <memory|knowledge|experience|notes> --kind <fact|rule|decision|term|preference|procedure> --scope <global|team|local> --scope-tag <tag> --tags <a,b> --summary <...> --conclusion <...> --boundary <...> --verify <...> --verified`（遇到 `SIMILAR` 用 `--action update|supersede --target <id>`；涉及用户偏好/团队共享需经用户确认后加 `--confirm-user` / `--confirm-share`）。
- **低频维护（按需）**：`note`、`use` / `feedback`、`distill` / `promote`、`audit-docs`、`validate-scout`、`maintain`、`check`、`migrate`、`history` / `revoke` / `forget`。

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-context-advice.mjs`），不替代授权与验收。
