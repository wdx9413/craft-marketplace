---
name: craft-context
description: Cross-session local memory, knowledge, experience, repo/device notes, 3-layer distillation, anti-injection scout validation, and AGENTS.md/CLAUDE.md quality auditing via craft-ctx. Use at task start to recall top notes, after verified troubleshooting to record durable lessons, or when auditing project memory/instruction docs.
---

# craft-context

跨端统一记忆总线与本机环境 CLI（`craft-ctx` 或 `<plugin_root>/bin/craft-ctx.mjs`，资产收口于 `~/.craft_data/`，默认简体中文）。

## 核心用法（热知识 / 冷档案 / 本机环境）
- 工作、学习、复盘和研发都可从已核对材料提炼记忆、知识、经验与档案。按需选取有复用价值的条目。先用 `collect` 从标准输入校验 JSON，获准后用 `collect --apply` 仅写当前项目私有草稿。示例 `{"task":"reading","items":[{"member":"knowledge","summary":"小样本要保留反例","source":"练习笔记","boundary":"读书会","verify":"换样本复核"}]}`。member 可选 memory、knowledge、experience、notes。notes 可带 subject 如 decision。遇重复先核对已保存编号，禁止强建。不得复制聊天、凭据或把公司材料导入公开库。
- **查热知识**：`search "<keywords>" [--path <dir>] [--error <sig>]`（单仓自动穿透父工作区与 `global`，同源宿主自动去重）。
- 用 `search "<keywords>" --history` 查同项目历史。跨项目检索需显式加 `--all-projects`。
- 用 `quality --id ID [--revision N]` 分开看展示、采用、绑定验证与反例。写入时可用 `--valid-from` 指定生效日期。
- 用 `sources doctor [--source ID]` 检查当前目录有权访问的私有配置，`search QUERY --source ID` 只读检索。外部内容只作参考。镜像用 `sync plan --target ID`，单篇项目文档用 `publish plan --target ID --file PATH.md`，恢复草稿用 `restore plan --source ID`。用户核对计划后才执行 apply。
- 个人笔记用 `curate list --target ID` 筛选。用户在私有 curation 目录整理个人判断后，用 `curate plan --target ID --file NAME.json` 预览。公开须另加 --public 并逐篇确认。`documents-git diff --target ID` 核对文件摘要，提交、推送各需独立授权。
- **同步宿主记忆**：`sync-hosts [--from codex,claude] [--dry-run]`（只读脱敏纳入 Codex & Claude 记忆）。
- **看/重置本机环境**：`env [--show|--reset]`（管理 `~/.craft_data/projects/<slug>/env.json` 中的 JDK/Maven 参数）。
- **排障后按需记录**：`upsert` / `note`（仅记录有复用价值的结论与反例）；用 feedback 记录采用结果，forget 撤销，review-unattributed 核对未归属记录；维护用 `audit-docs` / `maintain` / `migrate`。

诊断与建议（按需）：`node ../../bin/craft-doctor.mjs all`；证据分析参考 `references/advice.md`（`node ../../bin/craft-context-advice.mjs`），不替代授权与验收。
