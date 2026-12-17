---
name: craft-super-code
description: AI-native development with manual gates by default or explicit auto mode. Use for features, fixes, refactors and verification. 人工门禁、全自动研发、分级验证与审查。
---

# craft-super-code

## Task modes and gates
- Keep analysis-only requests read-only. For development, default to manual (人工门禁). Use auto (全自动) only when explicitly requested by the user for this task. Never infer auto from project files, prior tasks or silence. On resume recover the same task, approvals, scope and evidence, otherwise default to manual.
- Define measurable acceptance criteria, scope, risks and tests. Run the plan gate below per repository before writing. Use recommendedTier or higher. Combine decisions in one short plan.
- Manual: WAIT_PLAN means present the plan and wait for user approval before worktree creation or edits. WAIT_ACCEPTANCE means present evidence and wait for sign-off before closing. Count explicit approvals already covering the same decision. Never approve for the user. Replan on scope or risk increases.
- Auto: IMPLEMENT means execute the plan without routine prompts. READY means report local completion after checking every criterion. Never expand permissions. In either mode stop on missing authorization, material ambiguity or user pause. Publish, push or deploy only within explicit authorization for that target.
- Run the acceptance gate with the same mode and risk inputs, updated files and actual check results for the final diff. Carry the highest tier reached via --min-tier. REPAIR means fix, rerun checks and review. STOP_BREAKER or three unsuccessful repair rounds means stop and hand off. BLOCKED or invalid input means resolve the missing evidence or report the blocker. Never count a preview as review.
- Report acceptance evidence, residual risk, pending decisions and delivery status per repository. Keep mode and approvals task-local. The CLI evaluates decisions, the host Agent enforces pauses and carries out work.

## Drive the task
- Before edits, check each target repository's branch, status, diff and worktree list. Honor a user-specified branch or path. Otherwise prefer an isolated Git worktree for development, reusing a matching one when available. Respect permissions and preserve unrelated changes. Never force a checkout.
- Run classification, implementation, project checks and tier-required review in each selected worktree. Verify actual commands. Auto-detection may run tests only. Report changed files, actual checks and remaining gaps. Commit, push or deploy only as authorized.

Invoke the bundled CLIs directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/`; on Codex `${PLUGIN_ROOT}/bin/`):

```bash
node "<plugin_root>/bin/craft-classify.mjs" --mode "$MODE" --gate plan --json --files a.ts,b.ts --callers 6
node "<plugin_root>/bin/craft-verify.mjs" [--anti-gaming]
node "<plugin_root>/bin/craft-review.mjs" --json --req "<3-5 lines>"
node "<plugin_root>/bin/craft-classify.mjs" --mode "$MODE" --gate acceptance --json --files a.ts,b.ts --callers 6 --verify-exit "$VERIFY_EXIT"
```

These are separate invocations. Set MODE to manual or auto. Replace example files and caller count with actual inputs, including --keywords, --public-api-change or --state-or-concurrency where applicable. Capture VERIFY_EXIT immediately after verification. Append --review-verdict VALUE from review JSON whenever reviewed, mandatory for L3. A gate exit of 1 requires reading action. Exit 2 means invalid input. Never run past a pending gate.

## Complexity Routing (Details in `references/tiers.md` when L2/L3)
- **L1** (<=2 files, no public signature/state/concurrency change): edit -> `craft-verify.mjs` -> acceptance gate.
- **L2** (3-8 files or new independent API): <=15-line plan -> edit -> `craft-verify.mjs`.
- **L3** (>8 files or core state/concurrency/schema): concise design + rollback -> stepped edit -> `craft-verify.mjs --anti-gaming` -> mandatory `craft-review.mjs`.
- **Dynamic Escalation**: if `craft-cb.mjs impact` reports >5 callers, escalate one tier and reassess the plan gate.
