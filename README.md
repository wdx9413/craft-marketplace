# Craft Marketplace

## 从目标开始工作

直接说目标和授权范围，例如“修好同名记录会选错的问题，先在本地验证”。助手应自己查明选错的条件，构造反例，修复后重跑原例，并核对另一条记录没有变化。交付时说明实际结果、证据和未决项。只问问题时只读。

今天的工作顺序与跨项目复盘可用 [Personal Agent Kit](https://github.com/wdx9413/personal-agent-kit/blob/main/workflows/ai-native.md)，不需要将项目材料复制到个人知识库。

以下 `craft-ctx`、`craft-verify` 等是命令简称。若终端没有短命令，在目标项目用 `node "<对应插件根目录>/bin/命令名.mjs"` 追加参数，例如 `node "<Super Code 插件根目录>/bin/craft-verify.mjs" --help`。查实际启用目录和版本，不能将本地构建当成宿主已更新。

## 命令确认与参数改写

- 下载、管道解析、常规缓存清理和恢复单个现有普通文件不再触发 Super Code 的额外确认。执行下载内容前请核对来源。复合命令中的其他操作仍会单独检查。
- 对需要确认的命令，macOS 上的 Codex 通过系统对话框提供「仅允许本次」和「取消」。45 秒未响应、缺少会话或无法展示时会拒绝执行。保护分支强推、擦盘等操作仍直接拒绝。
- 仅在项目启用保护路径、必需材料或简报要求后检查 `CONSTRAINTS.md`。损坏的策略文件保留原有保护。代码安全、通用 SQL 规范和交付检查继续生效。

## 0.47.1 本地验证要点

- 先复现再重跑失败的用例。另一个测试通过、换任务编号重复同一改动，都不能证明经验已经独立复验。用 `history` 和 `quality` 读回修订和验证结果。
- 新计划使用独立的自动执行工作区。换会话时核对当前差异；多仓提交后按[交付说明](plugins/craft-super-code/skills/craft-super-code/references/cli-tools.md)对每个完整 HEAD 重新验收，合入、部署和生效单独核对。
- 运行下方隔离测试，并核对 `release.json` 的来源。未提交源码构建记录为 `dirty`，不表示已发布、升级或授信。

## 0.46.1 更新（2026-12-27）

- [Super Code](plugins/craft-super-code/skills/craft-super-code/SKILL.md) 的增量覆盖率按行和分支分别核算。常规默认 90%/85%，低风险 85%/75%，高风险 95%/90%，关键风险 100%/100%。保留项目和 CI 下限。用 `craft-delivery budget --json` 查看补测预算和剩余缺口。
- [Context](plugins/craft-context/skills/craft-context/SKILL.md) 可配置固定 Git 子目录、Obsidian、WebDAV 和腾讯文档。用 `craft-ctx sources doctor` 检查私有配置。个人草稿、公开、提交与推送分别确认。
- Codebase 补充契约影响分析，Usage 统一三端缓存计量，Slim 支持分层压缩和回读。DataSec 默认仍只检查中国大陆手机号和邮箱。

从 Git 市场更新后重开会话，并在 Codex 的 `/hooks` 核对变更。当前六个插件的版本与摘要以 `release.json` 的 `version` 和 `cli_plugins` 为准。`component_releases` 是独立组件的历史记录。

## 交付流程

[Super Code 交付流程与验收](plugins/craft-super-code/skills/craft-super-code/references/lifecycle.md)涵盖需求清单对照、分项交付、可配置的增量单测覆盖率、独立评审和 QA。受保护 CI 可另行校验修复前后的断言和双签名。

[历史安装与回退说明](docs/v035.md)

团队可以在每个仓库根目录提交 [craft-branches.yaml](plugins/craft-super-code/skills/craft-super-code/references/branch-roles.md)，分别记录主干、测试、预发等角色、分支名、用途和依据。在目标仓库运行 `node <plugin_root>/bin/craft-worktree.mjs topology --json` 核对来源和保护范围。未声明的测试、预发环境不会自动加入推广流程。合并、推送和部署仍需单独授权。

获批任务的 run 和 drive 会自动查询[项目知识](plugins/craft-super-code/skills/craft-super-code/references/knowledge.md)、分析作用范围内的调用关系并选取上下文。用 `craft-delivery session --json` 核对当前会话近期的 Datasec 事件。参见[调度与运行边界](plugins/craft-super-code/skills/craft-super-code/references/dispatch.md)、[隔离试验](plugins/craft-super-code/skills/craft-super-code/references/experiment.md)和[跨仓分工](plugins/craft-super-code/skills/craft-super-code/references/coordination.md)。

在目标仓库执行 `node <plugin_root>/bin/craft-delivery.mjs run --json`，可按以下字段核对本轮实际工作。这里的 `<plugin_root>` 指已安装的 Super Code 目录。

| 字段 | 核对内容 |
| --- | --- |
| [`analysis.event.selected`](plugins/craft-super-code/skills/craft-super-code/references/events.md) | 本轮按可用插件和预算选中的工作项。已执行项见 `analysis.performed`，项目知识反馈见 `learning`。 |
| [`impact.business.intelligence`](plugins/craft-super-code/skills/craft-super-code/references/intelligence.md) | 从已批准的文件识别技术栈、构建和环境线索，沿接口、状态和数据流定位受影响测试与缺口。设置 `SC_TEST_IMPACT=off` 可关闭影响分析。 |
| [`assurance`](plugins/craft-super-code/skills/craft-super-code/references/assurance.md) | 检查需求映射、恢复建议和各交付阶段的证据。建议不授予权限，缺少证据的阶段不能视为已完成。 |
| [`efficiency`](plugins/craft-super-code/skills/craft-super-code/references/efficiency.md) | 检查上下文增量、复用位置与实际用量。复用数不能直接换算成 Token 节省量。 |

插件缺失、任务未获批、保护异常或预算受限时，部分字段可能缺失。候选测试仍需执行并核对结果。

Super Code 支持带交接的「换个会话继续」。默认压缩三次后提醒，保留原工作区，新会话核验成功才移交受管租约。原生选项和自动打开取决于宿主支持。

常规安装、升级和回退直接使用插件目录，无需 ZIP。Super Code 默认「自动完成」（`plan` 前自动按 `craft-clarify` 查证事实与歧义，无歧义直接推进，有实质决策缺口时停下按设计前沿提问），需要人工门禁时可显式指定「手动确认」，也可直接手动调用 `craft-clarify`。两种模式使用相同的验证与独立评审要求，区别在于方案和验收由谁确认。

六个插件均可单独安装，宿主按需启动。具体发布来源和每包 SHA-256 摘要见 [release.json](release.json)。dirty 表示载荷来自尚未提交的工作树，不能仅从基线提交复现。

| 插件 | 入口 | 用途 |
| --- | --- | --- |
| craft-context | craft-ctx | 记忆、笔记、经验和知识的检索、采用、验证、晋升和撤销 |
| craft-super-code | craft-classify、craft-verify、craft-coverage、craft-review、craft-delivery | 分级、授权、验证、评审、独立验收和交接，含 craft-git、craft-contract、craft-diagnose |
| craft-codebase | craft-cb | 语义位置、依赖、变更影响与测试定位 |
| craft-slim | craft-slim | 对受支持的命令输出分级压缩，保留错误和退出状态 |
| craft-usage | craft-usage | 三端 Token、费用估算、Trace 和会话审计 |
| craft-datasec | hook | 默认仅检查中国大陆手机号和邮箱，附件与其他文本规则按需开启 |

## 三端使用

在本仓库根目录选择一组命令。下面以 Context 为例，其他插件替换名称。Claude Code 远端安装取决于已发布版本，本地验收请选择本地市场。

| 宿主 | 添加或安装 | 检查 |
| --- | --- | --- |
| Claude Code | 会话内运行 `/plugin marketplace add ./`，再运行 `/plugin install craft-context@craft-marketplace` | 检查 UserPromptSubmit 的实际输出 |
| Codex | `codex plugin marketplace add "$PWD"`，再运行 `codex plugin add craft-context@craft-marketplace` | 通过 /hooks 核对内容哈希及信任 |
| Antigravity | `agy plugin validate ./plugins/craft-context`，再按需运行 `agy plugin install ./plugins/craft-context` | 读取根 hooks.json，检查首次 PreInvocation |

### 启用数据保护前的检查

DataSec 默认只自动脱敏中国大陆手机号与邮箱，不阻断用户提示。Claude Code、Codex 在 PreToolUse 使用 `updatedInput`，Antigravity 使用 `overwrite`。DataSec 和 Slim 在 Codex 上实际改写参数时按协议同时返回 `permissionDecision: "allow"`。Claude Code 和 Codex 支持替换工具结果；Antigravity 仅改写参数。输入和失败事件不保证改写，`CRAFT_DATASEC_SCAN_FAILURES=on` 只在支持的事件上发不含原文的提醒。`CRAFT_DATASEC_ATTACHMENTS=on` 仅影响显式检查入口，不能代替宿主的附件拦截。

用 `node plugins/craft-datasec/bin/hook.mjs rules` 查看生效规则。`CRAFT_DATASEC_RULES` 可追加指定规则，`CRAFT_DATASEC_PROFILE=strict` 可开启扩展规则。项目自定义规则需要按 `datasec-custom-rules` 内容摘要授权。Context、Slim 和 Super Code 写入记忆、缓存或报告时另有独立保护。

Doctor 由 craft-common-base 统一维护，六个插件各自内置相同的诊断脚本。在市场根目录运行 `node plugins/craft-super-code/bin/craft-doctor.mjs codex plugins/craft-*` 可汇总检查六个插件。单独安装 DataSec 时仍可运行包内的 `node bin/craft-doctor.mjs codex`，其他宿主将参数改成 claude 或 antigravity。这个命令读取包内声明。Claude Code 和 Codex 的 runtime 会列出近 24 小时匹配的本地事件、未观察到的事件和下一步核对方法。请从实际项目目录运行诊断，任务期间沿用相同的 SC_TASK_ID。未提供任务标识时记录可能来自同名目录。手动调用也能留下记录。若 execution 或 trust 为 unknown，尚无法确认宿主会拦截。升级后应复查 Hook 内容和信任状态。

建议在隔离环境用合成数据验证：先确认普通工具参数正常送达，再核对含手机号或邮箱的参数已改写、原值未送达，而且审批仍由宿主处理。不要用真实敏感数据测试。没有真实宿主和接收端两侧证据时，结论仅是本地回放通过，不是线上拦截已生效。

同一任务在各命令中使用相同的 SC_TASK_ID。先通过 craft-ctx search 查找候选，实际使用时执行 use。专项验证传入 craft-verify --ctx-use-id，随后用 feedback --from-verify --task 结算。通用验证不自动给召回内容加分。团队或全局晋升须确认共享范围。三端事件回放不代表用户环境已加载插件。

网页交互优先 ego-browser，回归用 Playwright，桌面控制需授权后使用 cua-driver。GitHub、文档和监控分别优先已有 gh、Context7 和 Sentry 能力。目录推荐不会自动安装或授权。

## 构建、验证与回退

在市场仓库中执行。先检查来源，确认后才用 --apply 同步。三宿主及各插件版本必须一致；默认拒绝降版与同版本不同内容。确需同版本重建或回退，应另获授权后分别使用 `--allow-same-version`、`--allow-downgrade`。验证失败时保留上次可用包。升级前备份项目和个人 Context，先在副本试迁移。回退前保留新增事件和遗忘标记，不要恢复用户已要求遗忘的内容。

```sh
node scripts/sync-from-capability.mjs ../craft-capability/dist/plugins
node scripts/sync-from-capability.mjs ../craft-capability/dist/plugins --apply
node scripts/check-self-evolution-runtime.mjs
node scripts/token-budget-check.mjs plugins
node scripts/token-budget-check.mjs plugins --all
node --test tests/*.test.mjs
```

核心三包前置元数据按每 3 个字符约 1 token 估算，上限 2,000。--all 报告六包估计。实际会话用量另通过 Usage 查看。Git 推送前检查见 [pre-push-check](scripts/pre-push-check.mjs)。如需核验生成文件，由构建端在干净源码中运行 `node scripts/build-cli-plugins.mjs --print-build-pin`，将输出的独立摘要传给市场覆盖率检查的 `--marketplace-build`。摘要绑定两个源码提交与六个插件。

## 插件聚合与 Host 优先级

本仓库同时是插件聚合市场：把 Craft 自有插件与业界常见插件列到目录里，由用户自行安装；Craft 内核不实现这些外部插件，也不默认执行安装命令。

- `catalog/host-priority.json` 定义固定解析顺序：`codex` → `claude` → `antigravity` → `dsh` → `pi`。一个插件若同时支持多种 Host，按第一个实际存在清单的 Host 解析，避免重复注册 Hook/MCP。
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

内核生命周期登记与宿主插件安装分别管理。可用的六个插件及其职责见本文开头。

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

### 0.32 任务接续

Super Code 可通过 craft-worktree recent、resume、checkpoint、recover 和 history 接续任务。Context 以待确认草稿接收归档决策。快照保存在本机 Git 公共目录，未加密，敏感仓库可用 SC_SNAPSHOT=off 禁用自动文件快照。详见插件内 references/cli-tools.md。

### 实测联系方式拦截

在 macOS 市场仓根目录运行 `node scripts/probe-datasec.mjs`，也可追加 `claude` 或 `codex` 单独检查。脚本从本地市场安装到临时 HOME，使用 sandbox-exec 限制写入和网络，仅允许连接本机模拟端点。环境不支持隔离时不继续发起宿主测试。默认检查合成手机号、邮箱，以及普通文本和非联系方式两项对照。未启用图片、OCR、PDF 或 Word 检查。

退出码 0 表示两种联系方式均有明确拦截证据且对照正常送达，1 表示发现漏拦或误拦，2 表示未能确认。当前隔离安装实测 Claude Code 通过，Codex 两种联系方式均到达端点。插件安装成功或协议回放通过均不能证明宿主实际拦截。探针不修改日常信任设置，也不验证工具输出或附件。

### Codex 只读提示预检

在目标 Git 仓库中运行 `node /path/to/craft-marketplace/scripts/codex-guard.mjs < prompt.txt`。此可选入口只接受标准输入，先在本机调用市场包里的 DataSec flow input。手机号和邮箱始终参与此次预检，即使日常环境关闭了某条规则。其他已启用规则继续适用。脚本不修改配置，不会自行启用附件解析。

只有检查器正常退出且明确报告零命中，才把同一份输入通过管道交给 `codex exec --ephemeral --sandbox read-only -`。命中、空文本、无效 UTF-8、超过 8 MiB 或检查失败时，入口在启动宿主前退出并返回 2。启动后沿用宿主退出码。放行意味着会按当前 Codex 配置把提示提交给模型。该入口只检查这一份输入，不能覆盖交互会话、项目上下文、工具返回或后续请求，也不会改变宿主原生 Hook 的状态。

### 验证 Codex 托管提示入口

在本仓运行 `node scripts/probe-datasec.mjs codex-guard`。该模式复用 codex-guard.mjs 的提示扫描，检测到联系方式时不会启动模型请求。合成对照继续经隔离 Codex CLI 发往本地模拟端点。扫描异常时不授予通过。结果的 scope 为 isolated-guard。原生默认安装使用单独的 `node scripts/probe-datasec.mjs codex` 对照。两种结果不能混用。

使用时将纯文本提示通过标准输入传给 `node scripts/codex-guard.mjs`，仅接受只读临时会话。入口只保护当前输入，不保证后续工具输出、附件或其他会话受到保护。没有修改用户信任或接管常规 Codex 客户端。

### 验证 Codex 原生提示 Hook

先用 `node scripts/probe-datasec.mjs codex` 检查临时安装。trust 来自该目录下 Codex 的 hooks/list，只描述 DataSec 的同步 UserPromptSubmit。untrusted 表示宿主尚未信任这条 Hook。默认安装实测两类合成联系方式均送达本地模拟端点。

在支持 sandbox-exec 的 macOS 终端运行 `node scripts/probe-datasec.mjs codex-review` 可做单独对照。探针隔离主目录及配置，只允许连接本次本地端点。确认路径是新建的 craft-probe 临时目录后，进入 Review hooks 或 /hooks，核对 UserPromptSubmit 的来源、命令和同步模式。仅在确认可信后选择该项并按 t 信任。退出菜单并用 Ctrl-D 退出 Codex，无需输入提示。交互限时三分钟，脚本不会自动信任或跳过审查。临时状态随测试目录清除。

脚本读取该项的信任状态，逐条检查本次提交新产生的拦截回执和端点收件情况。仅在两条合成联系方式都被阻断、两条对照均送达时返回 pass。无终端、未确认信任或缺少拦截证据时不能通过。结果标为 isolated-reviewed，与默认安装和托管入口分别统计，不证明日常会话、工具返回或附件已获保护。Codex 的信任机制见[官方 Hook 说明](https://developers.openai.com/codex/hooks)。
