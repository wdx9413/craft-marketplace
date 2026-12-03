# craft-context Codex 插件安装说明

## 前提条件

- 已安装 [Codex](https://codex.openai.com/) 且可正常启动。
- Node.js 24+（插件产物为预编译 CJS，运行插件本身不需额外构建；如需从源码重建，请在 `craft-capability/capability/craft-context` 与 `craft-eval` 下运行 `npm run build`）。

## 一键安装（PowerShell，推荐）

在插件包目录 `craft-marketplace/plugins/craft-context/` 下以 PowerShell 运行：

```powershell
.\install.ps1
```

脚本会：
1. 校验 `.codex-plugin/plugin.json` 存在；
2. 将插件包复制到 Codex 插件根目录（默认 `%APPDATA%\Codex\plugins\craft-context`）；
3. 在当前工作区写入 `.craft-codebase.json` 项目级配置模板（若不存在则写入，存在则不覆盖）；
4. 验证安装并提示重启 Codex。

脚本是幂等的，可重复运行。

## 手动安装

1. 将 `craft-marketplace/plugins/craft-context/` 下全部文件复制到 Codex 插件根目录（如 `%APPDATA%\Codex\plugins\craft-context/`）。
2. 确保 `dist/plugin/craft-codex-hook.cjs` 与 `dist/plugin/craft-mcp.cjs` 已随产物一并复制。
3. 在工作区根写入 `.craft-codebase.json`（见本目录下的模板）。
4. 重启 Codex，使 Hook 与 MCP 工具面生效。

## 验证

重启 Codex 后，任意对话中应触发 `UserPromptSubmit` Hook，返回一段受限的 Craft Context receipt；可通过 `craft-eval context-audit` 对 receipt 做确定性审计（见 `craft-eval/examples/context-audit/`）。

自进化闭环优先使用带 `project_binding` 的 v2 工具：`craft_self_evolution_record`、`craft_self_evolution_promote_project`、`craft_self_evolution_promote_global`、`craft_self_evolution_lookup`、`craft_self_evolution_status`、`craft_self_evolution_feedback_bound`、`craft_self_evolution_world_model`、`craft_self_evolution_scenario`、`craft_self_evolution_notes`。旧四工具 `accumulate/promote/search/feedback` 只作兼容别名，同样要求 `project_binding` 并写入 canonical 项目 store。通过 `craft_context_tools_discover(intent="evolution")` 获取当前工具子集；默认 Context Agent 面受 Host 90 工具上限约束。

晋升只接受完整外部 verdict，插件自身不执行 `craft-eval`。页面、产品、脚本和排障内容先转成结构化 TaskTrace / ArtifactRef，再按 `asset_kind` 路由；场景使用结构化 selector，不依赖固定业务提示词。整个治理 store 只保存 ref、digest、scope、status、version、history 和 evidence/evaluation 引用，不保存 prompt、transcript 或工具原始输出。

诊断时先调用 `craft_self_evolution_status` 查看项目/全局状态计数，再用 `craft_self_evolution_lookup` 检查同项目、同场景的 content-free ref。`verdict` 缺字段、digest/version 不匹配、评测者不独立或硬门槛非零时候选进入 `diagnostic`。项目反馈必须绑定 receipt、asset、session、task、turn 和 evidence；`revoked` 是终态。

全局 `degraded/revoked` 会保留 `rollback_ref`、`review_required` 和审计快照。用 `craft_self_evolution_promote_global(action="rollback")` 查看回滚点，用 `action="restore"` 恢复上一个已验证 `global_current`，历史不会被删除。World 实体和关系也支持 `revoke`/`rollback` 与 `revoke_relation`/`restore_relation`，均要求证据。

若显式设置 `CRAFT_DATA_DIR`，必须同时配置到 Hook 与 MCP 进程；部分 Host 只把外层环境传给 Hook，不传给 MCP 子进程，导致 Hook 写出的 `project_binding` 在 MCP 侧不可见。写工具按 Host 审批策略请求批准，`approval policy=never` 会拒绝 `craft_context_open`、`craft_self_evolution_record` 等写路径；`response_detail=full` 必须同时提供 `max_tokens`。

安装脚本只复制真实打包的 `dist/plugin/craft-mcp.cjs` 与 `dist/plugin/craft-codex-hook.cjs`，并校验两者存在；不存在可绕过 `project_binding` 的独立 runtime 入口。

发布到远端 git 市场时，将本仓库作为 marketplace 源提交并推送；用户通过 `codex plugin marketplace add <git-url>` 或团队既有更新流程获取。更新后需重启 Codex，并在 `/hooks` 重新信任变更过的 hook 定义。发布前必须由主仓现有 build/pack 脚本重建 `dist/plugin/craft-mcp.cjs` 与 `dist/plugin/craft-codex-hook.cjs`，再同步 marketplace；不提供脱离 bundle 的旧运行时 fallback。

## 卸载

删除 Codex 插件根目录下的 `craft-context/` 子目录，并移除工作区中的 `.craft-codebase.json`（如由本插件写入）。

## 权限与数据边界

- 插件为只读 Codebase 索引，写入限于当前工作区与 `.craft_data/` 本地数据根；
 - 不写入凭据、密钥或原始聊天记录；
 - 不向远端写入数据（`local_only`）。
详见 `craft-capability/capability/craft-context/permission-boundary.ts`。
