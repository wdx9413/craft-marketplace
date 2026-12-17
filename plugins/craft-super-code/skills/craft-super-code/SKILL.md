---
name: craft-super-code
description: L1/L2/L3 engineering flow, dehydrated verification (craft-verify), 3-strike breaker, and L3 isolated diff review (craft-review). Trigger for code changes, fixes, refactors, or verification.
---

# craft-super-code

## Drive the task
- Establish scope and acceptance criteria. Keep analysis-only requests read-only.
- Before edits, check each target repository's branch, status, diff and worktree list. Honor a user-specified branch or path. Otherwise prefer an isolated Git worktree for development, reusing a matching one when available. Respect permissions and preserve unrelated changes. Never force a checkout.
- Run classification, implementation, project checks and tier-required review in each selected worktree. Verify actual commands. Auto-detection may run tests only. Report changed files, actual checks and remaining gaps. Commit, push or deploy only as authorized.

Invoke the bundled CLIs directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/`; on Codex `${PLUGIN_ROOT}/bin/`):

```bash
node "<plugin_root>/bin/craft-classify.mjs" --files a.ts,b.ts --callers 6
node "<plugin_root>/bin/craft-verify.mjs" [--anti-gaming]
node "<plugin_root>/bin/craft-review.mjs" --req "<3-5 lines>"
```

## Complexity Routing (Details in `references/tiers.md` when L2/L3)
- **L1** (<=2 files, no public signature/state/concurrency change): edit -> `craft-verify.mjs` -> done.
- **L2** (3-8 files or new independent API): <=15-line plan -> edit -> `craft-verify.mjs`.
- **L3** (>8 files or core state/concurrency/schema): concise design + rollback -> stepped edit -> `craft-verify.mjs --anti-gaming` -> mandatory `craft-review.mjs`.
- **Dynamic Escalation**: if `craft-cb.mjs impact` reports >5 callers, pause and escalate one tier.
