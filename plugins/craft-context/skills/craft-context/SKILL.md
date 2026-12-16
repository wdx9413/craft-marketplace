---
name: craft-context
description: Cross-session memory, knowledge, experience, and device/repo notes via craft-ctx. Recall top 2-3 notes at task start; upsert only verified non-static lessons after real troubleshooting.
---

# craft-context

Invoke the bundled CLI directly from this plugin's root (`<plugin_root>` is two directories above this `SKILL.md`, i.e. `../../bin/craft-ctx.mjs`; on Claude Code `${CLAUDE_PLUGIN_ROOT}/bin/craft-ctx.mjs`; on Codex `${PLUGIN_ROOT}/bin/craft-ctx.mjs`):

```bash
node "<plugin_root>/bin/craft-ctx.mjs" <search|upsert|note|feedback|check|migrate> ...
```

## Commands
- Task start: `search "<keywords>" [--path <dir>]` — zero-LLM BM25 + scope/path/scenario weighted recall (Top 2–3 active notes; auto-mounted via hook on Claude/Codex).
- After verified troubleshooting: `upsert --member <memory|knowledge|experience|notes> --kind <fact|rule|decision|term|preference|procedure> --scope <global|team|local> --scope-tag <tag> --tags <a,b> --summary <...> --conclusion <...> --boundary <...> --verify <...> [--scenario KEY] --verified` (when `SIMILAR` includes an `active` or `stale` note, re-run with `--action update|supersede --target <id>`).
- Device/dir/file notes: `note --subject <device|directory|file> --path <p> --scope <global|team|local> --summary <...> --conclusion <...> --boundary <...> --verify <...> --verified`.
- Self-evolution feedback & check: after `craft-verify` passes or fails when `ctx_session` notes were injected, run `feedback --from-session --outcome <hit|fail>` (or `--id <id>`; 2 consecutive fails auto-demote to `stale`); `check` (ontology conflict check); `migrate --from ~/.craft_data --scope global`.
