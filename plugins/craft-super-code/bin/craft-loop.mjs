#!/usr/bin/env node

// craft-super-code/scripts/craft-loop.mjs
import { createHash as createHash2 } from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path2.join(os.homedir(), ".craft-traces");
  const primaryDir = path2.resolve(rawPrimary.startsWith("~/") ? path2.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path2.join(path2.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path2.join(dir, name), { force: true });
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
    fs2.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path2.join(dir, filename);
    const isNewFile = !fs2.existsSync(target);
    fs2.appendFileSync(target, `${line}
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
    eventId: randomUUID(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path2.basename(path2.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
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
  return path3.join(path3.resolve(root), ".super-code", "loop", "state.json");
}
function loopLedgerPath(root) {
  return path3.join(path3.resolve(root), ".super-code", "loop", "ledger.md");
}
function loopSummaryPath(root) {
  return path3.join(path3.resolve(root), ".super-code", "loop", "summary.md");
}
var VALID_CLAIM_STATUS = /* @__PURE__ */ new Set(["PROVED", "REFUTED", "OPEN", "RETRACT"]);
function appendLedgerClaim(root, { status, text, locator = "", retractId = null }) {
  const normStatus = String(status || "").toUpperCase();
  if (!VALID_CLAIM_STATUS.has(normStatus)) {
    throw new UsageError(`--status must be one of PROVED, REFUTED, OPEN, RETRACT`);
  }
  const cleanText = String(text || "").replace(/\s+/gu, " ").trim();
  if (!cleanText) throw new UsageError("--text is required for ledger claim");
  if (normStatus === "RETRACT" && (!Number.isInteger(Number(retractId)) || Number(retractId) < 1)) {
    throw new UsageError("--retract-id must be a positive integer when --status RETRACT");
  }
  const file = loopLedgerPath(root);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  const existing = fs3.existsSync(file) ? fs3.readFileSync(file, "utf8").split(/\r?\n/u).filter((l) => /^\d+\.\s/u.test(l)) : [];
  const id = existing.length + 1;
  const prefix = normStatus === "RETRACT" ? `${id}. RETRACT ${Number(retractId)}:` : `${id}. ${normStatus}:`;
  const loc = String(locator || "").trim();
  const line = loc ? `${prefix} ${cleanText} \u2014 ${loc}` : `${prefix} ${cleanText}`;
  fs3.appendFileSync(file, `${line}
`, "utf8");
  return { id, status: normStatus, line, path: file };
}
function writeLoopSummary(root, text) {
  const clean = String(text || "").trim();
  if (!clean) throw new UsageError("--text is required for summary");
  const file = loopSummaryPath(root);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  fs3.writeFileSync(file, `${clean}
`, "utf8");
  return { path: file, bytes: Buffer.byteLength(clean, "utf8") };
}
function checkAnswerSentinels(dir, stems, { floor = 0 } = {}) {
  const absDir = path3.resolve(dir);
  const results = [];
  let answered = 0;
  let partial = 0;
  let noAnswer = 0;
  for (const rawStem of stems) {
    const stem = String(rawStem || "").trim();
    if (!stem) continue;
    const answerFile = path3.join(absDir, `${stem}.answer.md`);
    const partialFile = path3.join(absDir, `${stem}.partial.md`);
    const sentinel = `=== END OF ANSWER ${stem} ===`;
    if (fs3.existsSync(answerFile)) {
      const content = fs3.readFileSync(answerFile, "utf8");
      const trimmedEnd = content.trimEnd();
      const lastLine = trimmedEnd.split(/\r?\n/u).at(-1)?.trim() || "";
      if (lastLine === sentinel) {
        answered += 1;
        results.push({ stem, status: "answered", file: answerFile });
        continue;
      }
      if (trimmedEnd.length > 0) {
        if (fs3.existsSync(partialFile)) {
          const prev = fs3.readFileSync(partialFile, "utf8");
          if (content.length >= prev.length) {
            fs3.renameSync(partialFile, path3.join(absDir, `${stem}.partial.prev.md`));
            fs3.renameSync(answerFile, partialFile);
          } else {
            fs3.renameSync(answerFile, path3.join(absDir, `${stem}.partial.prev.md`));
          }
        } else {
          fs3.renameSync(answerFile, partialFile);
        }
        partial += 1;
        results.push({ stem, status: "partial", file: partialFile });
        continue;
      }
      fs3.rmSync(answerFile, { force: true });
    }
    if (fs3.existsSync(partialFile) && fs3.readFileSync(partialFile, "utf8").trim().length > 0) {
      partial += 1;
      results.push({ stem, status: "partial", file: partialFile });
    } else {
      noAnswer += 1;
      results.push({ stem, status: "no_answer", file: null });
    }
  }
  const floorNum = Math.max(0, Number(floor) || 0);
  const floorTripped = floorNum > 0 && answered + partial < floorNum;
  return { total: results.length, answered, partial, noAnswer, floor: floorNum, floorTripped, results };
}
function readLoopState(root) {
  const file = loopStatePath(root);
  if (!fs3.existsSync(file)) return null;
  try {
    return JSON.parse(fs3.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeLoopState(root, state) {
  const file = loopStatePath(root);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs3.writeFileSync(temp, `${JSON.stringify(state, null, 2)}
`, "utf8");
  fs3.renameSync(temp, file);
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt).trim();
  if (!cleanPrompt) throw new UsageError("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash2("sha256").update(`${path3.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex").slice(0, 16)}`;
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
    status: "",
    text: "",
    locator: "",
    retractId: null,
    dir: "",
    stems: [],
    floor: 0,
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
    else if (arg === "--status") args.status = rest[++i];
    else if (arg === "--text") args.text = rest[++i];
    else if (arg === "--locator") args.locator = rest[++i];
    else if (arg === "--retract-id") args.retractId = Number(rest[++i]);
    else if (arg === "--dir") args.dir = rest[++i];
    else if (arg === "--stems") args.stems = String(rest[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--floor") args.floor = Number(rest[++i]);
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
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|claim|summary|check-answers|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--status PROVED|REFUTED|OPEN|RETRACT --text TEXT] [--dir DIR --stems a,b --floor N] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path3.resolve(args.root);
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
    if (args.command === "claim") {
      const res = appendLedgerClaim(root, { status: args.status, text: args.text, locator: args.locator, retractId: args.retractId });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_CLAIM | ${res.line}`}
`);
      return 0;
    }
    if (args.command === "summary") {
      const res = writeLoopSummary(root, args.text);
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_SUMMARY | ${res.bytes}B -> ${res.path}`}
`);
      return 0;
    }
    if (args.command === "check-answers") {
      if (!args.dir || args.stems.length === 0) throw new UsageError("--dir and --stems are required");
      const res = checkAnswerSentinels(args.dir, args.stems, { floor: args.floor });
      process.stdout.write(
        `${args.json ? JSON.stringify(res) : `LOOP_ANSWERS | total=${res.total} answered=${res.answered} partial=${res.partial} no_answer=${res.noAnswer}${res.floorTripped ? " | FLOOR_TRIPPED" : ""}`}
`
      );
      return res.floorTripped ? 3 : 0;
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
var invokedDirectly = Boolean(process.argv[1]) && fs3.existsSync(process.argv[1]) && fs3.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path3.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}
export {
  DEFAULT_MAX_ITERATIONS,
  HARD_MAX_ITERATIONS,
  appendLedgerClaim,
  checkAnswerSentinels,
  completeLoop,
  loopLedgerPath,
  loopStatePath,
  loopSummaryPath,
  main,
  markFeatureDone,
  readLoopState,
  startLoop,
  stopLoop,
  tickLoop,
  writeLoopSummary
};
