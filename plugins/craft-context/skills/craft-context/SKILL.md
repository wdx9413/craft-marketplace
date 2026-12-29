---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

跨端零 LLM 记忆与知识总线（`craft-ctx` / `<plugin_root>/bin/craft-ctx.mjs`，存储隔离于 `~/.craft_data/`，默认简体中文）。存·晋·用全走确定性 CLI，提示词仅定召回、沉淀与晋升门槛：

- 只读咨询用 `search 关键词 --read-only`。查决定用 `archive --subject decision`。跨端接续、文件整理前后核对、重复阻塞合并见 [单装流程](references/standalone.md)。日常学习保持静默，只有主助手向用户提出必要决定，风险与验证缺口不能隐瞒。
- **何时召回**：开工与排障先查 `search "<keywords>" [--path <dir>] [--error <sig>] [--history] [--all-projects]`；查外部/工作知识源（含 `index.md` / wiki）用 `search "<query>" --source <ID>`，用 `sources list` 查看来源，`sources doctor --source <ID>` 诊断，`sources boundary-check` 检查隔离。
- **何时沉淀**：在授权范围内从研发、阅读、写作和个人任务的实际结果提炼记忆、知识、经验与档案草稿（`upsert` / `note` / `collect [--apply]`）；严禁写入聊天原文、明文凭据或把公司/工作知识写入个人公开库。
- **何时晋升与同步**：先用 `migrate-project` 预览旧项目迁移，整理前用 `curate plan --target <ID>` 查看候选。`quality --id ID` 核对采用与反例后再 `promote`；`sync / publish / restore / documents-git` 先跑 `plan` 或 `diff`，经用户确认后再 `apply` / `commit` / `push`。
- 用 `pipeline` 查范围、缺证据、未绑定展示和实际验证。先核对草稿的来源、适用范围与反例。用户明确确认后用 promote --id ID --expected-revision N --confirm-user，经验另带任务和证据，先试用再复验。项目原文不直接升级为跨项目规则。
- **宿主与环境**：`sync-hosts` 脱敏采集宿主记忆，`env [--show|--reset]` 管本机环境，`audit-docs` / `maintain` / `feedback` / `forget` 维护质量。

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-context-advice.mjs`），不替代授权与验收。
