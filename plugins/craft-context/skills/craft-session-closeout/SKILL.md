---
name: craft-session-closeout
description: Review and advance scoped Craft Context governance work before the user archives a Codex session.
---

# Craft Session Closeout

Use this Skill when the user runs `/craft-session-closeout` or asks to review Craft maintenance before ending the current session.

1. Call `craft_session_closeout` with `action: "run"` and the current project root. Pass the exact Host `session_id`, `session_host` and authorized `user_scope_id` when available; never invent an identity. Do not scan or select other projects unless the user names one.
2. Let the tool run its bounded, repeatable checks and any evaluation dispatch allowed by the existing component workflow. Do not directly promote candidates or approve publications.
3. If the result requires conflict resolution, evidence review, confirmation, signoff or publication, present the affected item, reason and available choices. Wait for the user's decision before continuing that item.
4. For a previous run, call `craft_session_closeout` with `action: "get"`, the same project root and its exact `run_id` to inspect it. If any component failed, call `action: "resume"` with that run ID and the same project root. Never invent a run ID.
5. Summarize each component as checked, processed, evaluation queued, waiting for the user, failed, partially complete or no action needed. Include the returned `run_id` when work remains or may need resuming. Do not claim that a candidate is routeable unless the owning component reports it.

This is an explicit, interactive session action. The `SessionEnd` Hook only queues lightweight background maintenance after the session ends. It does not provide a pre-archive button or replace this Skill.
