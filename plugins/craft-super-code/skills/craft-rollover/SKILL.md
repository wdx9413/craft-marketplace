---
name: craft-rollover
description: Start a fresh same-workspace session linked to current session handoff (with tags and optional source archive) across Antigravity, Claude Code, or Codex. 延续当前会话引用开新会话。
---

# craft-rollover

Generate a validated handoff referencing the current session and open (or emit the one-line launch command for) a fresh same-workspace session across Antigravity, Claude Code, or Codex.

```bash
node "<plugin_root>/bin/craft-handoff.mjs" rollover --root . --reason manual --host auto [--tags a,b] [--archive-source] --json \
  --data '{"goal":"...","completed":["..."],"decisions":["..."],"next":["..."]}'
```

## Behavior by Host
- **Antigravity** (`--host auto|antigravity`): writes `.scratch/super-code-handoff/handoff.md` with current session reference, calls local `CreateConversation` RPC (and optionally `UpdateConversation` with `--archive-source`) to open a fresh linked conversation in the same workspace, and returns `conversation://<id>` + `agy -i '...'`.
- **Claude Code** (`--host claude`): writes handoff and prints ready-to-run `claude '...'` command referencing `.scratch/super-code-handoff/handoff.md`.
- **Codex** (`--host codex`): writes handoff and prints ready-to-run `codex '...'` command referencing `.scratch/super-code-handoff/handoff.md`.
- In the new session, `session-start` auto-detects the active handoff; run `craft-handoff.mjs clear --root .` when done.
