# Craft Marketplace

Craft 是一个拥有知识、记忆和能力资产，并能通过验证持续进化的通用Agent 。

它让 AI 不只完成眼前一次对话，还能把项目知识、用户偏好、重要决定、执行证据和已验证的做事方法沉淀下来；下次遇到相似任务时，AI 能在受控边界内复用更可靠的方法。

## 你能用 Craft 得到什么

- **知识库与长期记忆**：接入 README、项目文档、Obsidian、Serena、Wiki 等来源；记录项目背景、偏好、决定、未完成事项和已验证经验。新会话按需读取，不必反复解释上下文。
- **可验证的工作流**：把“任务目标 → 执行 → 真实结果验收”留下证据。模型说完成不算完成，测试、文件状态、外部回执或人工确认才算。
- **受控自进化**：从多次脱敏执行记录中提炼候选 Workflow；候选先经过评测、灰度和回滚保护，证明有效后才会进入可复用能力库，不会直接改坏已有方法。

```text
知识 / 记忆 / 执行记录
        ↓
Craft 发现合适能力并组织执行
        ↓
验收结果、保存证据、沉淀经验
        ↓
评测通过后，成为下一次可复用的 Workflow
```

Craft 可以作为 Codex、Claude 或 IDE 的外挂控制台使用；它不替代模型本身，而是让模型的知识、记忆、工具选择和自我改进变得可管理、可验证、可回滚。桌面端 Craft Studio 由源码仓库单独打包发布：它复用同一套本地运行时和数据目录，提供紧凑的任务、上下文和模型配置工作台；桌面壳不进入 MCP 插件包。

## 本仓库

这是 Craft 的轻量发布仓库，供 Codex、Claude 和兼容 MCP Host 安装插件。它只保存可运行发布物：市场清单、插件 manifest、Skill、图标和已打包的 MCP bundle；不包含 Craft 源码、测试、依赖目录或主仓库 Git 历史。

## 推送前的检查

每个 checkout 装一次 pre-push 门禁：

```text
git config core.hooksPath .githooks
```

它拒绝把归档或没有构建证明、超过 4 MB 的文件推进仓库，并报告 Git 历史的体积。发布插件在 `plugins/<component>/dist/plugin/` 下的 `.cjs`/`.js` bundle 若被该组件 `build-inputs.json` 记录的 sha256 摘要证明，可以超过 4 MB；归档和其它大文件仍会被拒绝。门禁读取 Git 通过 stdin 传入的真实待推 ref；也可以直接运行 `node scripts/pre-push-check.mjs <base> <head>` 检查一个范围。**它不改写历史，也不替你 force push**——那始终是人的决定。

历史里若已积累了归档，先测量再决定：

```text
node scripts/clean-history.mjs            # 只测量
node scripts/clean-history.mjs --apply    # 重写历史（随后仍需你决定推送）
```

仓库里**不含任何 `.zip`**。打包归档由 `scripts/pack-marketplace.mjs` 在发布时生成到 `dist/packages/`，属于构建输出而非发布物：宿主安装的是 `plugins/` 下的载荷本身，不需要一份仓库的压缩副本。归档若被提交，只会成为同一份载荷的陈旧副本——`pack-marketplace.mjs` 本身也已把 `dist/packages/` 排除在它记录的文件清单之外。

## 安装

将本仓库作为 Git Marketplace 添加到 Host。本仓库发布代码检索插件 `craft-codebase`、`craft-context`（Knowledge/Memory/Experience）、只读 token 统计插件 `craft-usage`、Super Code Skill 包 `craft-super-code`，以及本地文本脱敏插件 `craft-datasec`。

### Claude Code

本仓库同时提供 Claude Code Marketplace，清单位于 `.claude-plugin/marketplace.json`。在 Claude Code 中添加市场后，通常先安装默认入口：

```text
/plugin marketplace add https://github.com/wdx9413/craft-marketplace.git
/plugin install craft-context@craft-marketplace
/plugin install craft-datasec@craft-marketplace
```

`craft-datasec` 只注册同步脱敏 hook，不依赖 `craft-context`、MCP 或本地模型；说明见 [craft-datasec](plugins/craft-datasec/skills/craft-datasec/SKILL.md)。Codex 可用 `codex plugin add craft-datasec@craft-marketplace` 安装。安装后需新建会话确认 hook 已加载。

`craft-context` 是 Knowledge、Memory、Experience 三层的统一入口，并提供统一的上下文预算与来源回执；Codex/Claude 插件提供一个共享 Hook，在提示阶段形成统一的上下文回执。代码检索由独立插件 `craft-codebase` 提供。

- `craft-context`：统一上下文预算、来源回执，并提供 Knowledge、Memory、Experience 各层的完整工具能力。
- `craft-usage`：只读统计 Claude Code、Antigravity 与 Codex 的 token 用量，按模型、插件和指令文件注入分桶。
- `craft-super-code`：按 L1/L2/L3 分级执行开发、验证和审查。优先遵循用户指定的分支或目录，否则优先使用独立 Git worktree。分支选择由 Agent 执行，插件不会强制切换分支。
- `craft-datasec`：本地文本脱敏 hook。

分层源码和内部组件继续保留在 Craft 源码仓库中；本发布仓不再分别分发 `craft-knowledge`、`craft-memory` 或 `craft-experience` 插件。

插件自包含：MCP 入口、Hook 与分析器只引用各自插件目录内的资源。

### Antigravity CLI

在市场仓库根目录执行 `agy plugin install ./plugins/craft-super-code`，将末尾的插件名换成其他插件即可分别安装。用 `agy plugin list` 核对版本和启用状态。Antigravity 读取各插件的 `.antigravity-plugin/plugin.json`，请对插件目录执行 `agy plugin validate`。

## 0.29.7 研发模式

默认使用人工门禁。可以直接说「用 craft-super-code 修复这个问题，先给我方案」。Agent 先只读分析，汇总目标、验收条件、风险和计划，等用户确认再创建工作树或修改代码。完成检查后提交验收证据，等待用户确认收尾。同一决定已有明确确认时无需重复询问。

要全自动执行，可说「本任务用 craft-super-code 全自动模式，修复问题并验证，保留本地改动」。Agent 在已授权范围内自行计划、实施、验证和返工，证据齐全后汇报。自动模式只对本任务有效。发布、推送或部署仍需对应授权，缺少授权、关键条件不明确或熔断时停止相关操作。

`craft-classify.mjs` 支持 `--mode manual|auto`，默认 manual。省略 `--gate` 保留原判档行为。指定 `--gate plan` 时，人工模式返回 WAIT_PLAN，全自动返回 IMPLEMENT。指定 `--gate acceptance` 时传入本次验证的 `--verify-exit` 和已执行审查的 `--review-verdict`，通过后分别返回 WAIT_ACCEPTANCE 或 READY。用 `--min-tier` 保留任务最高档位，L3 必须获得 LGTM。

门禁退出码 1 表示等待、返工或阻塞，2 表示参数错误。Agent 负责传入真实结果并遵守用户决定。CLI 不保存审批、不后台调度，也不会拦截绕过流程的宿主操作。

## 0.29.6 验收说明

- `craft-verify --mode lint|build|typecheck` 只运行对应检查。无法找到命令或反作弊检查无法读取 HEAD 时返回 2。反作弊检查覆盖已暂存和未暂存的受跟踪改动，另行检查未跟踪文件。
- `craft-review` 默认检查未暂存的受跟踪改动。暂存区用 `--staged`，已提交差异用 `--base REF`。空差异、超出配置上限、未配置模型均返回 2。仅完整回复 `LGTM` 表示通过。
- 使用本地设置中的多个模型时，通过 `--model ID` 指定获准接收差异的模型。可先用 `--dry-run` 在本地预览。
- Codex 和 Claude Code 的 PreCompact 钩子随包提供交接脚本。Antigravity 使用根目录的 hooks.json。

## 发布来源

- Craft 源码仓库：[wdx9413/craft](https://github.com/wdx9413/craft)
- Source revision/state and working-tree digest：见 `release.json`
- Capability 源码参照见 `release.json` 的 `build_inputs`。Context bundle 的实际依赖包版本和文件摘要见 `component_releases.craft-context.build_inputs`。
- Craft version：`0.29.7`

发布前应从源码仓库运行打包与 MCP smoke 检查；不要在本仓库手工修改 bundle。 修改打包配置、插件入口或随包资源时，用受影响的宿主加载本次生成的发布包，调用一次改动涉及的功能，记录宿主、包版本和实际结果。

安装 `craft-context` 即可使用 Knowledge、Memory、Experience。

## 插件聚合与 Host 优先级

本仓库同时是插件聚合市场：把 Craft 自有插件与业界常见插件列到目录里，由用户自行安装；Craft 内核不实现这些外部插件，也不默认执行安装命令。

- `catalog/host-priority.json` 定义固定解析顺序：`codex` → `claude` → `dsh` → `pi`。一个插件若同时支持多种 Host，按第一个实际存在清单的 Host 解析，避免重复注册 Hook/MCP。
- `catalog/recommended-plugins.json` 列出推荐插件：`craft-context`、`craft-datasec` 为默认安装；Craft Notes 是 Craft Context 使用的目录注记能力，目前没有独立 Host 插件载荷，因此解析结果会明确标为不可安装；业界插件包括 computer-use、agent-desktop、github、context7、playwright、linear、notion、slack、sentry 等。
- `scripts/resolve-plugin-host.mjs` 提供只读解析与推荐目录投影；`node --test tests/resolve-plugin-host.test.mjs` 验证优先级与单清单解析。
- 支持用户自定义导入 codex/claude/dsh/pi 清单，仍按上述顺序解析；导入的插件不会自动获得执行权。

## 默认自动安装与禁用

Craft 内核启动时读取 `~/.craft_data/settings.json` 的 `capabilities`：

```json
{
  "capabilities": {
    "autoInstall": true,
    "defaults": ["craft-context", "craft-datasec"],
    "installed": ["craft-context", "craft-datasec"],
    "disabled": []
  }
}
```

配置文件里既未安装、也未禁用的默认能力会在启动时自动登记为已安装（只写生命周期记录，不授予执行权），并把结果写回 `installed`。用户禁用/卸载后，能力名写入 `disabled`，自动安装不会再次启用它。

```text
craft capability list
craft capability install <id>
craft capability disable <id>
craft capability enable <id>
craft capability uninstall <id>
```

默认能力清单由内核源码管理，后续可增减；本发布仓发布 `craft-codebase`、`craft-context`、`craft-datasec`、`craft-usage`、`craft-super-code` 五个插件包。

## 领航员模式边界

领航员（Workbench `pilot` 模式）**只允许使用 Craft 内置执行器**，不调用 Codex CLI、
Claude CLI、DSH 或其它外部 Agent CLI。`/api/pilot/*` 与领航员派发路由会在进入内核前
把执行器收敛为 `craft`；显式传入外部 CLI 名称返回稳定错误 `PILOT_CRAFT_ONLY`。
其它模式（控制台/工作台/执行配置）仍可管理这些 Host，但领航员不会把任务交给它们。

Craft 默认也不把 Codex / Claude / DSH CLI 当作执行宿主：统一由用户配置模型给
Craft 内置 runtime 使用。原生驱动仅在 `settings.runtimeDependencies.externalCliDrivers`
显式开启时装配；外部 CLI 默认只作为插件清单来源被归一化，不执行、不写宿主配置。
插件来源优先级 `codex > claude > dsh > pi > craft > generic`，多宿主插件只解析一次。

能力对比、plan/goal 现状、MCP/Skill 归属见
[capability-comparison.md](docs/capability-comparison.md)：`craft run --goal` 与领航员
仍支持；依赖 Codex CLI 的 plan 模式随默认去依赖而关闭；MCP 工具、Skill 资产与
插件适配都在 `craft` 内核控制面，不在 `craft-capability`。

## 推荐插件分层

`catalog/recommended-plugins.json` 按风险分层，目录项只是推荐引用，不是随包内置：

- `bundled`：随本仓库发布的 Craft 自有插件。`craft-context`、`craft-datasec` 默认安装；`craft-codebase` 可独立安装。
- `recommended`：通用只读/本地插件，建议安装（context7、github、playwright/agent-browser、
  playwright-cli、chrome-devtools、serena、lsp、code-review、security-review、
  frontend-design、hookify、skill-creator、sentry），以及 `cli_tools`（gh/rg/fd/jq/git）。
- `credentialed_optional`：需要 token 或可写外部服务（notion、slack、linear、vercel、
  cloudflare、supabase、stripe），默认不装。
- `high_risk_not_default`：computer-use、agent-desktop、browser-use、remote-control，
  涉及桌面控制/远程执行/外发消息，永不默认安装，需用户显式授权。

判断依据：只读或本地、不开生产写、不自动发消息、清单里不含凭据的才可以进入默认推荐。

## 远程消息与定时拉取

Craft 已内置「拉取式」远程消息控制：webhook 入口、本地/挂载云目录轮询、
GitHub 仓库 issue/PR 只读轮询、0-Token 收件箱与脱敏门禁。配置在
`~/.craft_data/settings.json` 的 `messageSources`：

```json
{
  "messageSources": {
    "enabled": false,
    "intervalMs": 60000,
    "dropDirs": [],
    "githubRepos": [],
    "githubApiBaseUrl": "https://api.github.com",
    "githubTokenEnv": "GITHUB_TOKEN",
    "githubState": "issues"
  }
}
```

- `enabled=true` 后，`craft worker run` 在每个维护 tick 按 `intervalMs` 拉取一次。
- GitHub 源只发 GET、只读 open issue/PR，token 仅从环境变量读取，不写入 settings 或消息库。
- 跨重启用 `message_seen` 去重；单源失败按源上报，不影响其它源。
- 不做外发消息、不写远端对象；需要双向控制时须显式安装并授权外部插件。
