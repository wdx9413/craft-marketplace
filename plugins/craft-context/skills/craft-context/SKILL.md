---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

跨端零 LLM 记忆与知识总线（`craft-ctx` / `<plugin_root>/bin/craft-ctx.mjs`，存储隔离于 `~/.craft_data/`，默认简体中文）。存·晋·用全走确定性 CLI，提示词仅定召回、沉淀与晋升门槛：

- **何时召回**：开工与排障先查 `search "<keywords>" [--path <dir>] [--error <sig>] [--history] [--all-projects]`；查外部/工作知识源（含 `index.md` / wiki）用 `search "<query>" --source <ID>`，状态与隔离校验用 `sources list|doctor|boundary-check`。
- **何时沉淀**：仅在已验证排障或复盘后记录可复用结论与反例（`upsert` / `note` / `collect [--apply]`）；严禁写入聊天原文、明文凭据或把公司/工作知识写入个人公开库。
- **何时晋升与同步**：`quality --id ID` 核对采用与反例后再 `promote`；`sync / publish / restore / curate / documents-git` 先跑 `plan` 或 `diff`，经用户确认后再 `apply` / `commit` / `push`。
- **宿主与环境**：`sync-hosts` 脱敏采集宿主记忆，`env [--show|--reset]` 管本机环境，`audit-docs` / `maintain` / `feedback` / `forget` 维护质量。

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-context-advice.mjs`），不替代授权与验收。
