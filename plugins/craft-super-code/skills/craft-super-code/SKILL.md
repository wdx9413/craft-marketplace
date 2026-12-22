---
name: craft-super-code
description: AI-native engineering workflow with auto mode by default or explicit manual gates, pre-plan craft-clarify, risk-based checks, hard SQLi & security auto-fix write guard, log-dehydrating verify, configurable diff coverage, loop ledger, and isolated diff review. Use for implementing features, fixing bugs, refactoring, verifying code, security checks, or git worktree delivery. 默认全自动研发、按需人工门禁、前置澄清、SQL注入硬拦截自动修复、分级验证与审查。
---

# craft-super-code

AI-native local workflow: **default `auto` mode** (explicit `manual` gates on request), pre-plan `craft-clarify`, risk-based checks, security/DDL write guards, dehydrated verify, diff coverage, and isolated review.

## Single Golden Path
向用户展示**需求说明、技术方案、实施计划和验收结果**。两种模式（**自动完成 `auto`（默认）** / **手动确认 `manual`**）共用同一套证据与质量标准：

1. **Pre-Plan Clarify (`craft-clarify`, see `references/clarify.md`)**:
   - Inspect `craft-classify.mjs --json` read-only, scoped rules, docs, code/contracts, Context, and Codebase impact first.
   - **Clear**: continue without interrupting the user; carry verified facts and assumptions into plan and `requirements`.
   - **Ambiguous** (vague goal/acceptance, counterexample divergence, term conflict, or hard-to-reverse trade-off): pause in BOTH `auto` and `manual` modes and ask all independent design-frontier questions in one round with recommended answers.
2. **Isolate & Plan Gate**:
   - Before edits, run `craft-worktree.mjs resolve --type <feature|bugfix|hotfix|docs> --topic "<task>"` (honor a user-specified branch, reuse an active Git worktree, or create `feat/csc-<YYYYMMDD>-<topic>` / `fix/csc-...`; see `references/branch-roles.md`).
   - Run `craft-classify.mjs --gate plan --json --files ... --acceptance ...` (default to auto; pass `--mode manual` for human plan/acceptance gates; pass `--strict-lifecycle` only for mandatory 15-stage pre-edit locks; thresholds default 100 each).
   - `manual` `WAIT_PLAN`: present a concise decision-only plan and wait for approval before `--approve-plan`. `auto` `IMPLEMENT`: execute within scope, stopping on ambiguity, missing authorization, or user pause.
3. **Implement, Verify & Cover**:
   - Follow `references/standards.md` (TDD, redlines, SQLi/DDL hard auto-fix via `write-guard`).
   - Run `craft-verify.mjs --anti-gaming` (3-strike circuit breaker) and `craft-coverage.mjs --coverage <file> --base HEAD --include-untracked`.
   - For multi-outcome delivery, use `craft-delivery.mjs drive` (`auto`) / `run` (`manual`), plus `map` / `stage` / `status` (`references/lifecycle.md`).
4. **Independent Review, QA & Acceptance**:
   - Run isolated read-only `craft-code-review` on the incremental diff until `LGTM`; collect independent `craft-product-qa` for behavior changes and run `docs-drift`.
   - Run `craft-classify.mjs --gate acceptance --json` with the same task ID, files, acceptance items, `--verify-exit`, and `--review-verdict` (`WAIT_ACCEPTANCE` / `READY`; `stop-gate` guards unverified/unreviewed edits).
5. **Git Delivery & Continuity**:
   - Stage only approved task files, never force-push, and **ask the user before pushing to remote** target branches.
   - Refresh progress via `craft-handoff.mjs brief`; use `craft-rollover` for rollover offers, `准备交接`, and `换个会话继续`. Close self-evolution via `craft-ctx feedback --from-verify`.

## CLIs (`<plugin_root>/bin/`) & Companions
```bash
node "<plugin_root>/bin/craft-classify.mjs" [--mode auto|manual] --gate plan|acceptance --json --files a.ts --acceptance "item"
node "<plugin_root>/bin/craft-worktree.mjs" <resolve|topology|recent|start|resume|checkpoint|cleanup|overlays> [--root .] [--json]
node "<plugin_root>/bin/craft-delivery.mjs" <drive|run|advance|stage|map|qa|status|session> --task-id ID --json
node "<plugin_root>/bin/craft-verify.mjs" [--anti-gaming] [--coverage cov.lcov --include-untracked]
node "<plugin_root>/bin/craft-coverage.mjs" --coverage coverage.lcov --base HEAD --include-untracked
node "<plugin_root>/bin/craft-review.mjs" --json --req "<3-5 lines>" [--files a.ts]
node "<plugin_root>/bin/craft-security.mjs" <scan-changes|scan-codebase|verify-finding> [--root .] [--json]
node "<plugin_root>/bin/craft-ddl-check.mjs" [--root .] [--files a.sql] [--json]
node "<plugin_root>/bin/craft-handoff.mjs" <brief|rollover|generate|validate|resume|clear> --root .
```
- Companion skills: `craft-clarify`, `craft-code-review`, `craft-security`, `craft-product-qa`, `craft-rollover`.
- References: `clarify.md`, `standards.md`, `checks.md`, `lifecycle.md`, `cli-tools.md`, `branch-roles.md`, `ecosystem-routing.md`.
- **Codex**: run `/hooks` once after installing or updating plugins to approve hook hashes.

检查插件健康时运行 node ../../bin/craft-doctor.mjs all。配置检查不能证明宿主实际执行。设置 SC_TASK_ID 后从工作区运行同一命令查看任务联动摘要。外部统计仅用于参考，不能批准操作或替代验证。
任务有相关证据时按 references/advice.md 使用 node ../../bin/craft-super-code-advice.mjs，仅读取标准输入，不替代授权与验收。
