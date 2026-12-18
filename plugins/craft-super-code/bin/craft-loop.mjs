#!/usr/bin/env node

// craft-super-code/scripts/craft-loop.mjs
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// ../../../craft-common/craft-common-base/dist/trace.js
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

// craft-super-code/scripts/craft-loop.mjs
var DEFAULT_MAX_ITERATIONS = 10;
var HARD_MAX_ITERATIONS = 50;
var LOOP_STATUS = Object.freeze({
  RUNNING: "running",
  DONE: "done",
  STOPPED: "stopped",
  EXHAUSTED: "exhausted"
});
var UsageError = class extends Error {
};
function loopStatePath(root) {
  return path2.join(path2.resolve(root), ".super-code", "loop", "state.json");
}
function readLoopState(root) {
  const file = loopStatePath(root);
  if (!fs2.existsSync(file)) return null;
  try {
    return JSON.parse(fs2.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeLoopState(root, state) {
  const file = loopStatePath(root);
  fs2.mkdirSync(path2.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs2.writeFileSync(temp, `${JSON.stringify(state, null, 2)}
`, "utf8");
  fs2.renameSync(temp, file);
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt).trim();
  if (!cleanPrompt) throw new UsageError("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash("sha256").update(`${path2.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex").slice(0, 16)}`;
  const normalizedFeatures = features.map((text) => String(text).trim()).filter(Boolean).map((title, idx) => ({ id: `F${idx + 1}`, title, done: false }));
  const state = {
    schema: "super-code.loop.v1",
    runId,
    prompt: cleanPrompt,
    iteration: 0,
    maxIterations,
    completionPromise: promise ? String(promise).trim() : null,
    features: normalizedFeatures,
    status: LOOP_STATUS.RUNNING,
    startedAt: nowIso,
    updatedAt: nowIso
  };
  writeLoopState(root, state);
  return state;
}
function tickLoop(root) {
  const state = readLoopState(root);
  if (!state || state.status !== LOOP_STATUS.RUNNING) {
    return { action: "stop", reason: "no active loop", state };
  }
  state.iteration += 1;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (state.iteration >= state.maxIterations) {
    state.status = LOOP_STATUS.EXHAUSTED;
    writeLoopState(root, state);
    return { action: "stop", reason: "max_iterations reached", state };
  }
  writeLoopState(root, state);
  return { action: "continue", reason: "next iteration", state };
}
function markFeatureDone(root, featureId) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const target = state.features.find((f) => f.id === featureId);
  if (!target) return { ok: false, message: `feature not found: ${featureId}` };
  target.done = true;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function completeLoop(root, { force = false } = {}) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const pending = state.features.filter((f) => !f.done);
  if (pending.length > 0 && !force) {
    return {
      ok: false,
      pending: pending.map((f) => f.id),
      message: `cannot mark done with pending features: ${pending.map((f) => f.id).join(", ")}`
    };
  }
  state.status = LOOP_STATUS.DONE;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function stopLoop(root) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  state.status = LOOP_STATUS.STOPPED;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function parseArgs(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return { command: "help" };
  }
  const [command, ...rest] = argv;
  const args = {
    command,
    root: process.cwd(),
    prompt: "",
    max: DEFAULT_MAX_ITERATIONS,
    promise: null,
    features: [],
    featureId: "",
    force: false,
    json: false
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--root") args.root = rest[++i];
    else if (arg === "--prompt") args.prompt = rest[++i];
    else if (arg === "--max") args.max = Number(rest[++i]);
    else if (arg === "--promise") args.promise = rest[++i];
    else if (arg === "--features") args.features = rest[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--feature") args.featureId = rest[++i];
    else if (arg === "--force") args.force = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") return { command: "help" };
    else throw new UsageError(`unknown option: ${arg}`);
  }
  return args;
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
  if (args.command === "help") {
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path2.resolve(args.root);
  try {
    if (args.command === "start") {
      const state = startLoop(root, args);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "start", max: state.maxIterations, features: state.features.length } });
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STARTED | ${state.runId} | max=${state.maxIterations} features=${state.features.length}`}
`);
      return 0;
    }
    if (args.command === "status") {
      const state = readLoopState(root);
      if (!state) {
        process.stdout.write(`${args.json ? "null" : "LOOP_STATUS | none"}
`);
        return 1;
      }
      const doneCount = state.features.filter((f) => f.done).length;
      const totalCount = state.features.length;
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STATUS | ${state.status} | iter=${state.iteration}/${state.maxIterations} features=${doneCount}/${totalCount}`}
`);
      return 0;
    }
    if (args.command === "tick") {
      const res = tickLoop(root);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.action === "continue" ? "ok" : "skipped", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "tick", action: res.action, iteration: res.state ? res.state.iteration : 0 } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_TICK | action=${res.action} | ${res.reason}`}
`);
      return res.action === "continue" ? 0 : 1;
    }
    if (args.command === "feature") {
      const res = markFeatureDone(root, args.featureId);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_FEATURE_DONE | ${args.featureId}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "done") {
      const res = completeLoop(root, { force: args.force });
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.ok ? "ok" : "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "done", forced: args.force } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_DONE | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "stop") {
      const res = stopLoop(root);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_STOPPED | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    process.stderr.write(`craft-loop: unknown command: ${args.command}
`);
    return 2;
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
}
var invokedDirectly = Boolean(process.argv[1]) && fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path2.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}
export {
  DEFAULT_MAX_ITERATIONS,
  HARD_MAX_ITERATIONS,
  completeLoop,
  loopStatePath,
  main,
  markFeatureDone,
  readLoopState,
  startLoop,
  stopLoop,
  tickLoop
};
