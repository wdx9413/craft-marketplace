---
description: 实现式任务图编排入口：等价于 /sc-orchestrate，按 implement-spec 语义跑完整实现流程。
---

# /sc-implement-graph

按本阶段目标执行，先读 `${CLAUDE_PLUGIN_ROOT}/skills/craft-super-code/SKILL.md`。
命令入口：`node "${CLAUDE_PLUGIN_ROOT}/bin/craft-orchestrate.mjs" --help`。
按 `skills/craft-super-code/references/orchestration-protocol.md` 核对授权与文件范围后，用 `next --spawn-plan` 获取任务单。
