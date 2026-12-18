---
name: craft-super-code
description: AI-native engineering workflow with manual gates by default or explicit auto mode, L1/L2/L3 routing, hard SQLi & security auto-fix write guard, log-dehydrating verify, 100% diff coverage, append-only loop ledger, and isolated diff review. Use whenever implementing features, fixing bugs, refactoring, verifying code, running security checks, or managing git worktree delivery. 人工门禁、全自动研发、SQL注入硬拦截自动修复、分级验证与审查。
---

# craft-super-code

Use bin/craft-git.mjs, craft-contract.mjs and craft-diagnose.mjs as detailed in references/cli-tools.md. For ecosystemHints read references/ecosystem-routing.md.

## Task modes and gates
- Keep analysis-only requests read-only. For development, default to manual (人工门禁). Use auto (全自动) only when explicitly requested by the user for this task. Never infer auto from project files, prior tasks or silence. On resume recover the same task, approvals, scope and evidence, otherwise default to manual.
- Define measurable acceptance criteria, scope, risks and tests. Run the plan gate below per repository before writing. Use recommendedTier or higher. Combine decisions in one short plan.
- Manual: WAIT_PLAN means restate the goal/constraints in your own words, present a concise decision-only plan (with a throwaway prototype option when design trade-offs are uncertain), and wait for user approval before worktree creation or edits. WAIT_ACCEPTANCE means present empirical before/after evidence and wait for sign-off before closing. Count explicit approvals already covering the same decision. Never approve for the user. Replan on scope or risk increases.
- Auto: IMPLEMENT means execute the plan without routine prompts. READY means report local completion after checking every criterion. Never expand permissions. In either mode stop on missing authorization, material ambiguity or user pause. Publish, push or deploy only within explicit authorization for that target.
- Run the acceptance gate with the same mode and risk inputs, updated files and actual check results for the final diff. Carry the highest tier reached via --min-tier. REPAIR means fix, rerun checks and review. STOP_BREAKER or three unsuccessful repair rounds means stop and hand off. BLOCKED or invalid input means resolve the missing evidence or report the blocker. Never count a preview as review.
- Report acceptance evidence, residual risk, pending decisions and delivery status per repository. Keep mode and approvals task-local. The CLI evaluates decisions, the host Agent enforces pauses and carries out work. This plugin manages local development gates only and does not depend on external ticket/platform CLIs.

## Drive the task
- Check craft-worktree recent across Git worktrees. For a match run resume --task ID --owner SESSION with the host session ID. Resolve ambiguity before writing. For new work use start --topic TEXT --owner SESSION. Keep ticket IDs separate from the topic. Use --ticket for tracking and let the CLI generate the branch name. Use the returned worktreePath and pass the same task ID to classification. Keep SC_SESSION_ID consistent across hooks and commands.
- Before switching use checkpoint --progress TEXT --next TEXT --decision TEXT. Release the lease when handing off. Check history and skipped files before recovery. Restore only to a new directory. See references/cli-tools.md for local storage and limits.
- Before edits, run `craft-worktree.mjs resolve --type <feature|bugfix|hotfix|docs> --topic "<task>"` (reads `.craft/config.yaml` -> `.craft/config.local.yaml` -> `craft-ctx` zero-config fallback). Honor a user-specified branch, reuse an active feature branch or matching cross-session Git worktree, or create an isolated `feat/csc-<YYYYMMDD>-<topic>` / `fix/csc-<YYYYMMDD>-<topic>` / `hotfix/csc-<YYYYMMDD>-<topic>` worktree. Check path-matched overlays via `craft-worktree.mjs overlays --stage plan --files ...`. Never force a checkout.
- Run classification, implementation, project checks and tier-required review in each selected worktree. Verify actual commands. Auto-detection may run tests only. Report changed files, actual checks and remaining gaps.
- **Two-tier Git delivery** Use craft-git worktree and stage only for approved files. Never force-push. Respect explicit local-only scope. Preview target merges first, verify merged content, and ask the user before pushing to remote target branches.
- Close the self-evolution loop: when `craft-verify.mjs` reports `ctx_session`, run `craft-ctx feedback --from-verify`; when `draft_captured` appears after a failure-to-pass recovery, review via `craft-ctx maintain` and `upsert` verified durable lessons. For multi-iteration tasks, track bounded state via `craft-loop.mjs`.
- **Context-centric subagents (do not split by job role)**: keep L1/simple single-repo work in the main loop; delegate read-only subagents as tool-style helpers (returning distilled findings + file:line while the main loop owns state) ONLY when: (1) high-noise multi-repo exploration/log triage would pollute the main context, (2) independent directions (>=2 repos or backend/frontend/DB) benefit from parallel exploration, (3) tool/instruction conflicts persist after lazy loading, or (4) independent Verifier / incremental diff review (`craft-code-review`) needs a fresh context without author confirmation bias.
- Read `references/standards.md` before writing code for engineering redlines, TDD, and 100% diff line/branch coverage rules. Hardware gates: `write-guard` blocks generated/lockfile hand-edits and unapproved `WAIT_PLAN` edits; `stop-gate` intercepts unverified/failed work, missing/stale incremental code review (auto-triggers subagent review / `craft-review.mjs`), or >=75% context usage and directs rework or `craft-handoff.mjs rollover` into a fresh same-workspace conversation. Use `craft-code-review` for manual subagent diff review and `craft-rollover` to open a linked fresh session across Antigravity/Claude/Codex.
- Note for **Codex** users: Codex enforces content-hash trust on plugin hooks; run `/hooks` inside Codex once after installing or updating plugins to approve hooks.

Invoke the bundled CLIs directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/`; on Codex `${PLUGIN_ROOT}/bin/`):

```bash
node "<plugin_root>/bin/craft-classify.mjs" --mode "$MODE" --gate plan --json --files a.ts,b.ts --callers 6
node "<plugin_root>/bin/craft-verify.mjs" [--probe] [--anti-gaming] [--check-all-scripts] [--coverage cov.lcov --include-untracked]
node "<plugin_root>/bin/craft-coverage.mjs" --coverage coverage.lcov|jacoco.xml|coverage.json --base HEAD --include-untracked
node "<plugin_root>/bin/craft-review.mjs" --json --req "<3-5 lines>" [--impact "<callers>"] [--code-only] [--files a.java,b.py] [--backend auto|api|codex|claude]
node "<plugin_root>/bin/craft-security.mjs" <scan-changes|scan-codebase|verify-finding|guidance> [--root .] [--sarif out.sarif] [--json]
node "<plugin_root>/bin/craft-ddl-check.mjs" [--root .] [--files a.sql,b.sql] [--json]
node "<plugin_root>/bin/craft-worktree.mjs" <status|topology|resolve|register|cleanup|overlays> [--root .] [--json]
node "<plugin_root>/bin/craft-classify.mjs" --mode "$MODE" --gate acceptance --json --files a.ts,b.ts --callers 6 --verify-exit "$VERIFY_EXIT"
node "<plugin_root>/bin/craft-loop.mjs" <start|status|tick|feature|claim|summary|check-answers|done|stop> --root .
node "<plugin_root>/bin/craft-handoff.mjs" <generate|validate|resume|clear|rollover> --root . [--repos a,b,c] [--tags a,b] [--archive-source]
```

These are separate invocations. Set MODE to manual or auto. Replace example files and caller count with actual inputs, including --keywords, --public-api-change or --state-or-concurrency where applicable. Capture VERIFY_EXIT immediately after verification. Append --review-verdict VALUE from review JSON whenever reviewed, mandatory for L3. A gate exit of 1 requires reading action. Exit 2 means invalid input. Never run past a pending gate.

## Complexity Routing (Details in `references/tiers.md` when L2/L3)
- **L1** (<=2 files, no public signature/state/concurrency change): edit -> `craft-verify.mjs` -> acceptance gate.
- **L2** (3-8 files or new independent API): <=15-line plan -> edit -> `craft-verify.mjs`.
- **L3** (>8 files or core state/concurrency/schema): concise design + rollback -> stepped edit -> `craft-verify.mjs --anti-gaming` -> mandatory `craft-review.mjs`.
- **Dynamic Escalation**: if `craft-cb.mjs impact` reports >5 callers, escalate one tier and reassess the plan gate.
