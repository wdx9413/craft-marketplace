#!/usr/bin/env node
import { resolveRuntimeTmpDir } from "./runtime-paths.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
const allowOut = (isAg) => JSON.stringify(isAg ? {} : { continue: true }) + "\n";
if (process.stdin.isTTY) { process.stdout.write(allowOut(host === "antigravity")); process.exit(0); }
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let input;
try { input = JSON.parse(raw.trim() || "{}"); } catch { process.stdout.write(allowOut(host === "antigravity")); process.exit(0); }
const isAg = host === "antigravity" || input?.hookEventName === "Stop" || typeof input?.terminationReason === "string";
const env = process.env;
if (String(env.SC_STOP_GATE || "").trim().toLowerCase() === "off" || (isAg && input?.terminationReason && input.terminationReason !== "NO_TOOL_CALL")) {
  process.stdout.write(allowOut(isAg));
  process.exit(0);
}
const root = path.resolve(input?.cwd || (Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : "") || process.cwd());
const files = ['task-gate.json', 'active-task.json', 'verify-last.json', 'circuit-breaker.json', 'verify-strikes.json'];
const tmp = resolveRuntimeTmpDir(root);
const hasWorkflow = Boolean(env.SC_TASK_ID)
  || files.some(file => fs.existsSync(path.join(tmp, file)) || fs.existsSync(path.join(root, '.craft', 'tmp', file)))
  || fs.existsSync(path.join(root, '.super-code', 'policy.json'))
  || fs.existsSync(path.join(root, '.super-code', 'loop', 'state.json'))
  || ['loop', 'ralph-loop'].some(dir => fs.existsSync(path.join(tmp, dir, 'state.json')));
if (!hasWorkflow) {
  const session = input?.session_id || input?.conversationId || env.SC_SESSION_ID || env.CODEX_THREAD_ID || "";
  const rDir = path.join(env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"), "craft", "rollover");
  const sHash = session ? createHash("sha256").update(String(session)).digest("hex") : "";
  const rFile = sHash ? path.join(rDir, sHash + ".json") : "";
  const bFile = sHash ? path.join(rDir, "briefs", sHash + ".md") : "";
  let counts = { compact: 0, turns: 0 };
  let needCore = Boolean(bFile && fs.existsSync(bFile)) || /(?:\x60{3}|~~~)/u.test(input?.last_assistant_message ?? input?.lastAssistantMessage ?? '');
  if (!needCore && rFile && fs.existsSync(rFile)) {
    try {
      counts = JSON.parse(fs.readFileSync(rFile, "utf8"));
      const threshold = /^[1-9]\d{0,2}$/u.test(String(env.SC_ROLLOVER_AFTER || "")) ? Number(env.SC_ROLLOVER_AFTER) : 3;
      if (counts.pending || counts.high || counts.signal || counts.compact >= threshold || (counts.compact === 0 && (counts.turns || 0) + 1 >= 40)) {
        needCore = true;
      }
    } catch { needCore = true; }
  }
  if (!needCore && (typeof input?.context_usage_pct === "number" || input?.transcript_path || (counts.turns || 0) >= 5)) {
    needCore = true;
  }
  if (!needCore && (input?.cwd || input?.workspacePaths?.length) && fs.existsSync(path.join(root, ".git"))) {
    const st = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8", timeout: 3000, windowsHide: true });
    if (st.status !== 0 || String(st.stdout || "").trim()) needCore = true;
  }
  if (!needCore) {
    if (session && !input?.agent_id && env.SC_CONTEXT_MONITOR !== "off" && !counts.shown) {
      if (!input?.turn_id || input.turn_id !== counts.lastTurn) {
        counts.lastTurn = input?.turn_id;
        counts.turns = (counts.turns || 0) + 1;
        try {
          fs.mkdirSync(rDir, { recursive: true, mode: 0o700 });
          const tmp = rFile + "." + process.pid + ".tmp";
          fs.writeFileSync(tmp, JSON.stringify(counts), { mode: 0o600 });
          fs.renameSync(tmp, rFile);
        } catch {}
      }
    }
    process.stdout.write(allowOut(isAg));
    process.exit(0);
  }
}
const { processRawStopGate } = await import("./stop-gate-core.mjs");
process.stdout.write(JSON.stringify(processRawStopGate(raw, host ? { host } : {})) + "\n");
