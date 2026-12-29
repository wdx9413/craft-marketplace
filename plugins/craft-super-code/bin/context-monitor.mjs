#!/usr/bin/env node
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
if (process.stdin.isTTY) { process.stdout.write("{}\n"); process.exit(0); }
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let input;
try { input = JSON.parse(raw.trim() || "{}"); } catch { process.stdout.write("{}\n"); process.exit(0); }
const env = process.env;
const session = input?.session_id || input?.conversationId || env.SC_SESSION_ID || env.CODEX_THREAD_ID || "";
if (!session || env.SC_CONTEXT_MONITOR === "off" || input?.agent_id) { process.stdout.write("{}\n"); process.exit(0); }
if (input?.hook_event_name === "PostToolUse") {
  const interesting = (input?.tool_response?.exit_code > 0)
    || (Number.isFinite(input.context_usage_pct) && input.context_usage_pct >= 60)
    || /^(?:Edit|Write|MultiEdit|apply_patch)$/iu.test(String(input?.tool_name || ""))
    || /^git\s+(?:checkout|switch)\s/u.test(String(input?.tool_input?.command || ""));
  if (!interesting) {
    const dir = path.join(env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"), "craft", "rollover");
    const file = path.join(dir, createHash("sha256").update(String(session)).digest("hex") + ".json");
    let pending = false;
    try { if (fs.existsSync(file)) pending = Boolean(JSON.parse(fs.readFileSync(file, "utf8")).pending); } catch {}
    if (!pending) {
      const { turnCheckpoint } = await import("./turn-checkpoint.mjs");
      process.stdout.write(JSON.stringify(turnCheckpoint(input, session, env)) + "\n"); process.exit(0); }
  }
}
const { processRawContextMonitor } = await import("./context-monitor-core.mjs");
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
process.stdout.write(JSON.stringify(processRawContextMonitor(raw, host ? { host } : {})) + "\n");
