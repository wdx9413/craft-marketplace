---
name: craft-rollover
description: 准备交接、换会话、在新会话继续。Prepare a same-workspace continuation command on user request without starting or archiving a session.
---

# craft-rollover

可随时输入「准备交接」。Codex 用 $craft-rollover，Claude Code 用 /craft-super-code:craft-rollover，Antigravity 可直接说「使用 craft-rollover 准备交接」。

Only act on an explicit user request. Use the current task worktree as root. Read the private brief first. For a different requirement suggest a blank chat without the old snapshot. Replace HOST with codex, claude or antigravity. Pass the current session ID via --from-session when available. Fill the JSON from actual progress including approvals, remaining checks and risks. Never include secrets.

    node "<plugin_root>/bin/craft-handoff.mjs" rollover --root . --host HOST --json --data '{"goal":"...","done":["..."],"constraints":["..."],"decided":["..."],"verified":["..."],"next":["..."],"watch_out":["..."]}'

Show the returned command in a copyable code block for a new terminal. Explain that running it checkpoints and releases a managed lease before starting the interactive CLI. Ignoring it keeps the current session. Never run it, invoke create_thread, archive, release a lease, or use --launch just to prepare. Only start when the user explicitly requests immediate launch. Keep the exact snapshot path. Do not clear unrelated workspace handoffs.
