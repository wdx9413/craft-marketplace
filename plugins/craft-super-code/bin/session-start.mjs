#!/usr/bin/env node

// craft-super-code/hooks/session-start.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// ../craft-common/craft-common-base/dist/trace.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var CRAFT_TRACE_SCHEMA = "craft.trace.v1";
var DEFAULT_TRACE_RETENTION_DAYS = 30;
function detectTraceHost(env = process.env) {
  const explicit = String(env.CRAFT_TRACE_HOST ?? "").trim().toLowerCase();
  if (explicit === "claude" || explicit === "codex" || explicit === "antigravity" || explicit === "cli") {
    return explicit;
  }
  if (env.CLAUDE_PLUGIN_ROOT || env.CLAUDECODE)
    return "claude";
  if (env.CODEX_SANDBOX || env.CODEX_THREAD_ID)
    return "codex";
  if (env.ANTIGRAVITY_DATA_DIR || env.PLUGIN_DATA)
    return "antigravity";
  return "cli";
}
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path.join(os.homedir(), ".craft-traces");
  const primaryDir = path.resolve(rawPrimary.startsWith("~/") ? path.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path.join(path.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs.rmSync(path.join(dir, name), { force: true });
        removed += 1;
      }
    }
  } catch {
    return removed;
  }
  return removed;
}
function appendJsonl(dir, filename, line, retentionDays, nowMs) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path.join(dir, filename);
    const isNewFile = !fs.existsSync(target);
    fs.appendFileSync(target, `${line}
`, { encoding: "utf8", mode: 384 });
    if (isNewFile)
      pruneOldTraces(dir, retentionDays, nowMs);
    return target;
  } catch {
    return null;
  }
}
function recordTrace(input, options = {}) {
  const env = options.env ?? process.env;
  if (String(env.CRAFT_TRACE ?? "").trim().toLowerCase() === "off") {
    return { written: false, path: null, event: null };
  }
  const now = input.now ?? /* @__PURE__ */ new Date();
  const repoRoot = input.repoRoot ?? options.repoRoot;
  const event = {
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path.basename(path.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: input.metrics ?? {}
  };
  const day = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event };
  }
  return { written: false, path: null, event };
}

// craft-super-code/hooks/session-start.mjs
var FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_SUMMARY_CHARS = 600;
function readJsonSafe(filePath) {
  if (!fs2.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs2.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function resolveWorkspaceRoot(payload) {
  if (typeof payload?.cwd === "string" && payload.cwd.trim()) return path2.resolve(payload.cwd);
  if (Array.isArray(payload?.workspacePaths) && typeof payload.workspacePaths[0] === "string" && payload.workspacePaths[0].trim()) {
    return path2.resolve(payload.workspacePaths[0]);
  }
  return process.cwd();
}
function buildRecoverySummary(root, nowMs = Date.now()) {
  const lines = [];
  const handoffIdx = readJsonSafe(path2.join(root, ".super-code", "handoff-index.json"));
  if (handoffIdx && handoffIdx.status === "active" && typeof handoffIdx.path === "string") {
    const absHandoff = path2.resolve(root, handoffIdx.path);
    const ts = Date.parse(String(handoffIdx.generated_at));
    if (fs2.existsSync(absHandoff) && Number.isFinite(ts) && nowMs - ts >= 0 && nowMs - ts <= FRESHNESS_MS) {
      lines.push(`Handoff active: read ${handoffIdx.path} before restarting work.`);
    }
  }
  const loopState = readJsonSafe(path2.join(root, ".super-code", "loop", "state.json"));
  if (loopState && loopState.status === "running") {
    const pending = Array.isArray(loopState.features) ? loopState.features.filter((f) => !f.done).map((f) => f.id) : [];
    const pendingInfo = pending.length > 0 ? ` pending=[${pending.join(",")}]` : "";
    lines.push(`Loop running: iter=${loopState.iteration}/${loopState.maxIterations}${pendingInfo} (run craft-loop status).`);
  }
  const draftsPath = path2.join(root, ".craft", "tmp", "ctx-drafts.jsonl");
  if (fs2.existsSync(draftsPath)) {
    const count = fs2.readFileSync(draftsPath, "utf8").split(/\r?\n/u).filter((l) => l.trim()).length;
    if (count > 0) {
      lines.push(`Context drafts: ${count} recovered failure(s) pending (run craft-ctx maintain to review/upsert).`);
    }
  }
  return lines.length > 0 ? lines.join("\n").slice(0, MAX_SUMMARY_CHARS) : "";
}
function processRawSessionStart(raw, hostHint) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
    return handleSessionStart(payload, hostHint);
  } catch {
    return {};
  }
}
function handleSessionStart(payload, hostHint, nowMs = Date.now()) {
  const started = performance.now();
  const root = resolveWorkspaceRoot(payload);
  const isAntigravity = hostHint === "antigravity" || payload?.hookEventName === "SessionStart" || Array.isArray(payload?.workspacePaths);
  const summary = buildRecoverySummary(root, nowMs);
  recordTrace({
    plugin: "craft-super-code",
    cmd: "session-start",
    host: isAntigravity ? "antigravity" : void 0,
    outcome: summary ? "ok" : "skipped",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: { output_chars: summary.length }
  });
  if (!summary) return {};
  if (isAntigravity) {
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: `[craft-super-code]
${summary}`
          }
        }
      ]
    };
  }
  return {
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: summary
    }
  };
}
async function runSessionStartCli({ stdin = process.stdin, stdout = process.stdout, hostHint } = {}) {
  if (stdin.isTTY) {
    stdout.write("{}\n");
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawSessionStart(raw, hostHint))}
`);
}
var invokedDirectly = fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const hostHint = process.argv[2] === "antigravity" ? "antigravity" : void 0;
  await runSessionStartCli({ hostHint });
}
export {
  buildRecoverySummary,
  handleSessionStart,
  processRawSessionStart,
  runSessionStartCli
};
