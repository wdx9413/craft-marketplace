---
description: 按已确认的计划无人值守执行，记录裁决，失败时重修，达到预算或轮次上限就停下交接。换计划请用 --workspace 指定新的空目录。
---

# /sc-autopilot

按本阶段目标执行，先读 `${CLAUDE_PLUGIN_ROOT}/skills/craft-super-code/SKILL.md`。
命令入口：`node "${CLAUDE_PLUGIN_ROOT}/bin/craft-autopilot.mjs" --help`。
只在用户明确要求时按已确认的计划启动。恢复时核对计划、任务和工作区；不同计划使用独立的 --workspace，不要覆盖旧记录。
