---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

跨端统一记忆总线与本机环境 CLI（`craft-ctx` 或 `<plugin_root>/bin/craft-ctx.mjs`，资产收口于 `~/.craft_data/`，默认简体中文）。

## 核心用法（热知识 / 冷档案 / 本机环境）
- **查热知识**：`search "<keywords>" [--path <dir>] [--error <sig>]`（单仓自动穿透父工作区与 `global`，同源宿主自动去重）。
- **查历史冷档案**：`search "<keywords>" --history`（按需检索同步自 Codex 的历史任务摘要）。
- **同步三端记忆**：`sync-hosts [--from codex,claude] [--dry-run]`（只读脱敏纳入 Codex & Claude 记忆）。
- **看/重置本机环境**：`env [--show|--reset]`（管理 `~/.craft_data/projects/<slug>/env.json` 中的 JDK/Maven 参数）。
- **排障后按需记录**：`upsert` / `note`（仅记录有复用价值的结论与反例）；维护用 `audit-docs` / `maintain` / `migrate`。

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-context-advice.mjs`），不替代授权与验收。
