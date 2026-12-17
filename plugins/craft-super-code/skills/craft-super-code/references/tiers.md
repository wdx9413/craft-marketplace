# L1 / L2 / L3 Detailed Engineering Protocol (On-Demand)

## L1 Fast Lane (<=2 files, no public signature/state/concurrency change)
1. Locate via `craft-cb.mjs` (symbols/slices) or native `rg` (literals).
2. After the plan gate, apply the minimal edit. A short inline plan suffices.
3. Run `node "<plugin_root>/bin/craft-verify.mjs"` -> pass the result to the acceptance gate.

## L2 Standard Lane (3-8 files or new independent API)
1. Output <=15-line plan: changed files, key boundaries, verification command.
2. Check caller blast radius via the separate craft-codebase plugin (`craft-cb.mjs impact <symbol>`) or native search; if callers > 5, pause and escalate to L3.
3. Implement cleanly and run `craft-verify.mjs`.

## L3 Heavy Lane (>8 files or core state machine / concurrency / schema change)
1. Output concise design memo: boundary conditions, backward compatibility, rollback plan.
2. Implement incrementally and run full `craft-verify.mjs --anti-gaming`.
3. Confirm the review endpoint is authorized for the diff. Select a model with `--model ID` when multiple local models exist. Default diff covers unstaged tracked edits only. Use `--staged` for staged changes and `--base REF` for commits. Account separately for untracked files. Never count empty, truncated or unavailable reviews as complete.
4. Mandatory isolated diff review: `node "<plugin_root>/bin/craft-review.mjs" --req "<3-5 sentence requirement>"`. Fix any of the 5 high-risk defect findings until LGTM.

## 3-Strike Circuit Breaker
If `craft-verify.mjs` exits with code 3 (same error hash 3 times), STOP editing and output:
1. Summary of the 3 attempted fixes
2. Root-cause hypothesis
3. Decision branch for human approval
