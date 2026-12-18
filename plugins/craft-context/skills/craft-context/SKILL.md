---
name: craft-context
description: Cross-session memory, knowledge, experience, and device/repo notes via craft-ctx. Recall top 2-3 notes at task start; upsert only verified non-static lessons after real troubleshooting.
---

# craft-context

Invoke the bundled CLI directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/craft-ctx.mjs`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/craft-ctx.mjs`; on Codex `${PLUGIN_ROOT}/bin/craft-ctx.mjs`):

```bash
node "<plugin_root>/bin/craft-ctx.mjs" <search|show|upsert|note|use|feedback|check|maintain|distill|promote|history|revoke|forget|migrate> ...
```

## Commands
- Record actual adoption via use --id ID --task TASK --action ACTION. Settle each use with feedback --use-id ID --outcome hit|misleading|unknown --evidence-id REF. Task success alone does not prove usefulness.
- Inspect distill --task TASK. Promote stable IDs only with independent evidence. Explicit consent required before --confirm-share. Use history ID, revoke --id ID --event EVENT, forget --id ID (preview, then --apply on request).
- Task start: `search "<keywords>" [--path <dir>] [--error <sig>] [--all-projects]` — zero-LLM weighted recall (strictly isolates foreign `project/*` scopes by default; auto-surfaces `--always-top` memory, error-fingerprint experience, and directory notes).
- After verified troubleshooting: `upsert --member <memory|knowledge|experience|notes> --kind <fact|rule|decision|term|preference|procedure> --scope <global|team|local> --scope-tag <tag> --tags <a,b> --summary <...> --conclusion <...> --boundary <...> --verify <...> [--path <file>] [--scenario KEY] [--always-top] --verified` (when `SIMILAR` includes an `active` or `stale` note, re-run with `--action update|supersede --target <id>`).
- Device/dir/file notes: `note --subject <device|directory|file> --path <p> --scope <global|team|local> --summary <...> --conclusion <...> --boundary <...> --verify <...> --verified`.
- Self-evolution feedback & distillation: `feedback --from-verify [--ids <a,b>]` / `feedback --from-session --outcome <hit|fail>`; `distill` (extracts candidate lessons from verify drafts & handoff decisions without auto-writing); `maintain [--stale-days 180] [--apply]`; `check`; `migrate --from ~/.craft_data --scope global`.
