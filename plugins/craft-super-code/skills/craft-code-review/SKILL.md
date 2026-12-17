---
name: craft-code-review
description: Isolated read-only subagent incremental code review on git diff (Spec, Standards, Security, Coverage). 手动或自动子代理增量代码评审。
---

# craft-code-review

Run an **isolated read-only subagent** code review on the current incremental diff (manual trigger or automatic post-verify gate in AI-native workflow).

## Workflow
1. Identify the incremental diff scope (`git status -s`, `git diff HEAD`, `--staged`, or `--base <ref>`). Never review unchanged legacy files.
2. **Launch an isolated read-only subagent** (Antigravity: `invoke_subagent(TypeName="research", Role="Incremental Code Reviewer")`; Claude Code: `Agent(subagent_type="Explore")`; Codex: isolated subagent or `node "<plugin_root>/bin/craft-review.mjs" --backend auto --json --req "<3-5 lines>"`).
   - Reviewer subagent MUST stay strictly read-only (no edits) and audit:
     1) **Spec alignment**: matches requested behavior, edge cases, and non-goals.
     2) **High-risk bugs**: null/boundary, unclosed resources, concurrency/races, swallowed errors, breaking API contracts.
     3) **Standards & coverage**: redlines, tests, and 100% incremental line/branch coverage.
   - Output concise findings (`CRITICAL / HIGH / MEDIUM`, `file:line`, concrete fix) or exact `LGTM`.
3. Persist the diff-hash-bound review receipt so `stop-gate` verifies it:
```bash
node "<plugin_root>/bin/craft-review.mjs" --root . --record-verdict LGTM --model subagent --summary "<1-line summary>"
# Or if issues remain: --record-verdict FINDINGS --summary "<top finding>"
```
4. If findings exist, fix them in the main agent, rerun `craft-verify.mjs`, and re-review until `LGTM`.
