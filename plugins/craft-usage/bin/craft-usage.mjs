#!/usr/bin/env node

// shared/browser-observation.mts
var routes = /* @__PURE__ */ new Map([
  ["ego-cli", ["default"]],
  ["ego-mcp", ["launch", "connection", "sandbox", "script-input", "cli-missing"]],
  ["specified", ["user", "project"]],
  ["project-e2e", ["project"]]
]);
function browserObservation(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { route, reason, login, action, readback } = data;
  if (typeof route !== "string" || typeof reason !== "string" || typeof login !== "string" || typeof action !== "string" || typeof readback !== "string") return null;
  if (!routes.get(route)?.includes(reason) || !["open", "reload", "interact", "write"].includes(action) || !["unknown", "required", "reused", "verified", "not-needed"].includes(login)) return null;
  if (readback === "tool-blocked") {
    if (login !== "unknown") return null;
  } else if (login === "required") {
    if (readback !== "login-required") return null;
  } else if (readback === "matched" || readback === "mismatch") {
    if (login === "unknown") return null;
  } else if (readback !== "page-unavailable" && readback !== "unconfirmed") return null;
  return { route, reason, login, action, readback };
}
function browserOutcome(report) {
  return report.readback === "matched" ? "ok" : report.readback === "mismatch" ? "fail" : "skipped";
}

// craft-usage/timeline.ts
import { createHash as createHash4 } from "node:crypto";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash2 } from "node:crypto";
import path2 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
var fields = {
  recall: ["displayed", "adoptions"],
  impact: ["callers", "truncated"],
  compression: ["rawChars", "savedChars", "expansions", "expandedChars"],
  protection: ["denials", "stopRequests", "redactions"],
  verification: ["passes", "failures"],
  usage: ["matched", "inputTokens", "outputTokens", "reworkInputTokens"]
};
var day = 864e5;
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
var STREAM_CHUNK_BYTES = 65536;
function read(file, limit) {
  if (!path.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
}
function forEachJsonlLine(file, onLine) {
  if (!path.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_STREAM_TRACE_BYTES)
    throw new Error("Unsupported file");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8");
    let carry = "";
    let offset = 0;
    while (offset < stat.size) {
      const toRead = Math.min(STREAM_CHUNK_BYTES, stat.size - offset);
      const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0)
        break;
      offset += bytesRead;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      const lines = chunk.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) {
        if (line)
          onLine(line);
      }
    }
    carry += decoder.end();
    if (carry)
      onLine(carry);
  } finally {
    fs.closeSync(fd);
  }
}
function tryReadDailySummary(dir, date, jsonlFile, task, now, windowMs) {
  const summaryFile = path.join(dir, `summary-${date}.json`);
  if (!fs.existsSync(summaryFile) || !fs.existsSync(jsonlFile))
    return null;
  try {
    const parsed = JSON.parse(read(summaryFile, MAX_SUMMARY_BYTES));
    if (parsed.schema !== DAILY_SUMMARY_SCHEMA || parsed.day !== date || !parsed.tasks || typeof parsed.tasks !== "object")
      return null;
    const stat = fs.lstatSync(jsonlFile);
    if (!stat.isFile() || stat.size !== parsed.jsonlBytes)
      return null;
    if (parsed.minAtMs !== void 0 && parsed.maxAtMs !== void 0) {
      if (now - parsed.maxAtMs < 0 || now - parsed.minAtMs > windowMs)
        return null;
    }
    return parsed.tasks[task] ?? {};
  } catch {
    return null;
  }
}
function replacement(file, role, task, now) {
  if (file === false)
    return { source: "disabled" };
  try {
    if (typeof file !== "string")
      throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now - Date.parse(data.at);
    if (data.schema !== "craft.observation.v1" || data.role !== role || data.task_hash !== task || !(age >= 0 && age <= day) || !data.counts || typeof data.counts !== "object")
      throw new Error("Invalid snapshot");
    const entries = Object.entries(data.counts);
    if (!entries.length || entries.some(([key, n]) => !fields[role].includes(key) || !valid(n)))
      throw new Error("Invalid counts");
    return { source: "external", counts: Object.fromEntries(entries) };
  } catch {
    return { source: "unavailable" };
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage, group, recentExpansionsOnly = false) {
  const task = taskHash(root, taskId, group);
  const seen = /* @__PURE__ */ new Map();
  const signals = {};
  const summary = { task_hash: task, advisory: true, windowDays: recentExpansionsOnly ? 1 : 7, incomplete: false, signals };
  let config;
  try {
    config = JSON.parse(providers);
    if (!config || typeof config !== "object" || Array.isArray(config))
      throw new Error("Invalid selection");
  } catch {
    config = Object.fromEntries(Object.keys(fields).map((key) => [key, null]));
    summary.incomplete = true;
  }
  for (const role of Object.keys(fields)) {
    if (recentExpansionsOnly && Object.hasOwn(config, role)) {
      signals[role] = { source: "disabled" };
      continue;
    }
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task, now) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage && valid(usage.matched) && usage.matched > 0) {
    const values = {
      matched: usage.matched,
      inputTokens: usage.tokens?.input_tokens,
      outputTokens: usage.tokens?.output_tokens,
      reworkInputTokens: usage.reworkTokens?.input_tokens
    };
    const counts2 = Object.fromEntries(Object.entries(values).filter(([, n]) => typeof n === "number" && valid(n)));
    signals.usage = { source: "local", counts: counts2 };
  }
  let unknownExpansionCost = false;
  function add(role, metric, n) {
    if (Object.hasOwn(config, role) || !valid(n))
      return;
    const counts2 = signals[role].counts ?? {};
    const next = (counts2[metric] ?? 0) + n;
    if (!valid(next))
      throw new Error("Overflow");
    counts2[metric] = next;
    signals[role] = { source: "trace", counts: counts2 };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= summary.windowDays; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!recentExpansionsOnly) {
        const fastBucket = tryReadDailySummary(dir, date, file, task, now, summary.windowDays * day);
        if (fastBucket !== null) {
          if (fastBucket.incomplete)
            summary.incomplete = true;
          if (fastBucket.unknownExpansionCost) {
            unknownExpansionCost = true;
            if (!Object.hasOwn(config, "compression"))
              summary.incomplete = true;
          }
          for (const role of ["recall", "impact", "compression", "protection", "verification"]) {
            const entries = fastBucket[role];
            if (!entries)
              continue;
            for (const [metric, n] of Object.entries(entries)) {
              if (role === "compression" && metric === "expandedChars" && unknownExpansionCost)
                continue;
              try {
                add(role, metric, n);
              } catch {
                if (role === "compression" && metric === "expandedChars") {
                  unknownExpansionCost = true;
                  summary.incomplete = true;
                  if (signals.compression.counts)
                    delete signals.compression.counts.expandedChars;
                } else {
                  summary.incomplete = true;
                }
              }
            }
          }
          if (unknownExpansionCost && signals.compression.counts)
            delete signals.compression.counts.expandedChars;
          continue;
        }
      }
      if (!fs.existsSync(file))
        continue;
      try {
        forEachJsonlLine(file, (line) => {
          if (!line)
            return;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= summary.windowDays * day))
              return;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line)
                  summary.incomplete = true;
                return;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0)
                return;
            }
            switch (event.plugin) {
              case "craft-context":
                if (event.cmd === "hook-recall")
                  add("recall", "displayed", m.displayed_count);
                if (event.cmd === "use")
                  add("recall", "adoptions", Number(m.adopted === true));
                break;
              case "craft-codebase":
                if (event.cmd === "impact") {
                  add("impact", "callers", m.callers);
                  add("impact", "truncated", Number(m.truncated === true));
                }
                break;
              case "craft-slim":
                if (event.cmd === "expand") {
                  add("compression", "expansions", 1);
                  if (!Object.hasOwn(config, "compression") && !unknownExpansionCost) {
                    const counts2 = signals.compression.counts;
                    const amount = m.expanded_chars;
                    if (valid(amount) && valid((counts2.expandedChars ?? 0) + amount)) {
                      add("compression", "expandedChars", amount);
                    } else {
                      unknownExpansionCost = true;
                      summary.incomplete = true;
                      delete counts2.expandedChars;
                    }
                  }
                }
                add("compression", "rawChars", m.raw_chars);
                add("compression", "savedChars", m.saved_chars);
                break;
              case "craft-datasec":
                add("protection", "denials", Number(event.outcome === "denied"));
                add("protection", "stopRequests", Number(m.decision === "stop_requested"));
                add("protection", "redactions", Number(m.decision === "redacted"));
                break;
              case "craft-super-code":
                if (event.cmd === "verify")
                  add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
                break;
            }
          } catch {
            summary.incomplete = true;
          }
        });
      } catch {
        summary.incomplete = true;
      }
    }
  }
  if (Object.values(signals).some((signal) => signal.source === "unavailable"))
    summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path3 from "node:path";
var CRAFT_TRACE_SCHEMA = "craft.trace.v1";
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path3.join(env.CRAFT_DATA_DIR?.trim() || path3.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path3.resolve(/^~[\\/]/u.test(rawPrimary) ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path3.resolve(options.repoRoot);
  const scope = createHash3("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path3.resolve(os.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative2 = path3.relative(repo, fallbackDir);
  const outside = path3.isAbsolute(relative2) || relative2.split(path3.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function resolveTraceReadDirs(options) {
  const { primaryDir, fallbackDir } = resolveTraceDirs(options);
  const dirs = [primaryDir];
  if (fallbackDir)
    dirs.push(fallbackDir);
  if (options.repoRoot)
    dirs.push(path3.resolve(options.repoRoot, ".craft", "tmp"));
  return dirs;
}
function readTraces(options = {}) {
  const days = Math.max(1, options.days ?? 7);
  const nowMs = options.nowMs ?? Date.now();
  const sinceIso = new Date(nowMs - days * 864e5).toISOString();
  const diagnostics = options.diagnostics;
  const dirs = new Set(resolveTraceReadDirs(options));
  const events = [];
  const seen = /* @__PURE__ */ new Set();
  for (const dir of dirs) {
    let files;
    try {
      files = fs2.readdirSync(dir).filter((name) => /^(?:events|trace)-\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name)).sort();
    } catch (err) {
      if (diagnostics && err.code !== "ENOENT")
        diagnostics.unavailable++;
      continue;
    }
    for (const file of files) {
      let raw;
      try {
        const source = path3.join(dir, file);
        if (!fs2.lstatSync(source).isFile())
          throw Error("Not a file");
        raw = fs2.readFileSync(source, "utf8");
      } catch {
        if (diagnostics)
          diagnostics.unavailable++;
        continue;
      }
      for (const line of raw.split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (!trimmed)
          continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.schema !== CRAFT_TRACE_SCHEMA)
            continue;
          if (!parsed.metrics || typeof parsed.metrics !== "object" || typeof parsed.at !== "string" || !Number.isFinite(Date.parse(parsed.at)) || !Number.isFinite(parsed.duration_ms) || parsed.duration_ms < 0)
            throw Error("Invalid trace");
          if (parsed.at < sinceIso || Date.parse(parsed.at) > nowMs)
            continue;
          if (options.plugin && options.plugin !== "all" && parsed.plugin !== options.plugin)
            continue;
          if (typeof parsed.eventId === "string") {
            const key = JSON.stringify([parsed.plugin, parsed.eventId]);
            if (seen.has(key)) {
              if (diagnostics)
                diagnostics.duplicates++;
              continue;
            }
            seen.add(key);
          }
          events.push(parsed);
        } catch {
          if (diagnostics)
            diagnostics.malformed++;
        }
      }
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return events;
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : resolveTraceReadDirs({ ...options, repoRoot: root });
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-usage/timeline.ts
var hash = (data) => createHash4("sha256").update(JSON.stringify(data)).digest("hex");
var hex = (s, n = 64) => typeof s === "string" && s.length === n && /^[a-f0-9]+$/u.test(s) ? s : null;
var tag = (s, list) => typeof s === "string" && list.includes(s) ? s : null;
var choices = ["reuse", "extend", "create", "simplify", "guard", "ask", "defer"];
var stages = ["deployment", "runtime", "reproduction", "followUp"];
var commands = [
  "browser",
  "trace-start",
  "trace-end",
  "classify",
  "decision",
  "verify",
  "review",
  "map",
  "qa",
  "observe",
  "retire",
  "use",
  "feedback",
  "hook-recall",
  "search",
  "slim",
  "expand",
  "compress",
  "impact",
  "outline",
  "read",
  "bash-guard",
  "stop-gate",
  "write-guard",
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "SessionEnd",
  "PreInvocation",
  "session-start",
  "measure"
];
var plugins = ["craft-context", "craft-codebase", "craft-slim", "craft-super-code", "craft-datasec", "craft-usage"];
function project(e) {
  const m = e.metrics, l = e.link;
  const cmd = tag(e.cmd, commands) ?? "other";
  const decision = cmd === "decision" ? {
    selected: tag(m.selected, choices),
    reason: tag(m.reason, ["existing", "missing", "scope", "risk", "authorization", "regression", "cost", "correction"]),
    alternatives: choices.filter((c) => Array.isArray(m.alternatives) && m.alternatives.includes(c))
  } : null;
  const browser = cmd === "browser" && e.plugin === "craft-super-code" ? browserObservation(m) : null;
  return {
    browser,
    candidate: null,
    at: new Date(e.at).toISOString(),
    plugin: tag(e.plugin, plugins),
    cmd,
    host: tag(e.host, ["cli", "claude", "codex", "antigravity"]),
    outcome: tag(e.outcome, ["ok", "fail", "error", "denied", "stale", "skipped", "duplicate", "tripped", "asked"]),
    ms: browser ? null : e.duration_ms,
    session: hex(l?.session, 24),
    traceId: hex(l?.traceId, 32),
    spanId: hex(l?.spanId, 16),
    parentSpanId: hex(l?.parentSpanId, 16),
    environment: hex(l?.environment),
    goal: hex(l?.goal, 24),
    artifact: hex(m.artifact_ref),
    evidence: hex(m.evidence_ref),
    shown: [m.displayed_count, m.host_hit_count].some((n) => typeof n === "number" && n > 0),
    recall: hex(m.recall_ref),
    use: hex(m.use_ref),
    decision,
    stage: tag(m.stage, [...stages, "configuration", "migration", "merge", "push"]),
    target: hex(m.target_ref),
    result: tag(m.result, ["pass", "fail", "blocked", "unknown", "paused", "not-run"]),
    fromVerify: m.from_verify === true,
    feedback: tag(m.feedback_outcome, ["hit", "fail", "misleading", "unknown"]),
    cost: typeof m.cost_usd === "number" && Number.isFinite(m.cost_usd) && m.cost_usd >= 0 ? m.cost_usd : null,
    tokens: typeof m.measured_tokens === "number" && Number.isSafeInteger(m.measured_tokens) && m.measured_tokens >= 0 ? m.measured_tokens : null
  };
}
function learningCounts(rows) {
  const displayed = /* @__PURE__ */ new Set(), adopted = /* @__PURE__ */ new Set(), verified = /* @__PURE__ */ new Set();
  const feedback = /* @__PURE__ */ new Set(), settled = /* @__PURE__ */ new Set(), misleading = /* @__PURE__ */ new Set();
  for (const row of rows) {
    const ok = row.outcome === "ok", context = row.plugin === "craft-context";
    if (context && ok && (row.cmd === "hook-recall" || row.cmd === "search") && row.shown && row.recall)
      displayed.add(row.recall);
    if (!row.use) continue;
    if (context && ok && row.cmd === "use" && row.recall && displayed.has(row.recall)) adopted.add(row.use);
    if (!adopted.has(row.use)) continue;
    if (row.plugin === "craft-super-code" && row.cmd === "verify" && ok) verified.add(row.use);
    if (context && row.cmd === "feedback" && row.feedback && (ok || row.outcome === "stale")) {
      feedback.add(row.use);
      if (row.feedback === "misleading") misleading.add(row.use);
      if (ok && row.fromVerify && row.feedback === "hit" && verified.has(row.use)) settled.add(row.use);
    }
  }
  return {
    displayed: displayed.size,
    adopted: adopted.size,
    verified: verified.size,
    feedback: feedback.size,
    settled: settled.size,
    misleading: misleading.size
  };
}
function summarize(task, run, rows) {
  const observed2 = /* @__PURE__ */ new Map();
  let accepted = null;
  let tested = null;
  for (const row of rows) {
    const ok = row.outcome === "ok";
    if (row.plugin !== "craft-super-code") continue;
    if (row.cmd === "verify") {
      tested = ok ? row.artifact : null;
    }
    if (["map", "retire", "classify"].includes(row.cmd)) tested = null;
    if (["map", "verify", "retire", "classify", "qa"].includes(row.cmd)) {
      accepted = row.cmd === "qa" && ok && tested === row.artifact ? row.artifact : null;
      observed2.clear();
    }
    if (row.cmd === "observe" && row.stage) {
      const index = stages.indexOf(row.stage);
      for (const key of stages.slice(Math.max(index, 0))) observed2.delete(key);
      if (index >= 0 && row.artifact === accepted && row.target && row.evidence && ok && row.result === "pass" && stages.slice(0, index).every((key) => observed2.get(key)?.target === row.target)) observed2.set(row.stage, row);
    }
  }
  const environments = new Set(rows.filter((r) => r.cmd !== "trace-end").map((r) => r.environment));
  const stable = Boolean(run && environments.size === 1 && !environments.has(null));
  const { displayed, adopted, verified, feedback } = learningCounts(rows);
  const funnel = run ? { displayed, adopted, verified, feedback } : null;
  const metered = rows.filter((r) => r.cmd === "measure" && r.plugin === "craft-super-code");
  return {
    task,
    run,
    stable,
    funnel,
    plugins: new Set(rows.map((r) => r.plugin).filter(Boolean)).size,
    costUsd: run && metered.length === 1 ? metered[0].cost : null,
    measuredTokens: run && metered.length === 1 ? metered[0].tokens : null,
    chainObserved: stable && !!accepted && observed2.size === stages.length,
    rows
  };
}
function timeline(hours, env, nowMs = Date.now()) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) throw Error("Invalid window");
  const diagnostics = { duplicates: 0, unavailable: 0, malformed: 0 };
  const from = nowMs - hours * 36e5;
  const events = readTraces({ days: hours / 24, repoRoot: process.cwd(), env, nowMs, diagnostics }).filter((e) => Date.parse(e.at) >= from);
  const closed = /* @__PURE__ */ new Set();
  const intervals = /* @__PURE__ */ new Map();
  const groups = /* @__PURE__ */ new Map();
  const work = /* @__PURE__ */ new Map();
  const uses = /* @__PURE__ */ new Set();
  const cases = /* @__PURE__ */ new Map();
  let attributed = 0, bound = 0, conflicts = 0, withRun = 0, sessionOnly = 0;
  for (const e of events) {
    let task = hex(e.metrics.task_hash, 24), run = hex(e.link?.run, 24);
    if (e.link?.binding === "conflict" || run && closed.has(run)) {
      conflicts++;
      continue;
    }
    const row = project(e);
    const scope = hex(e.link?.scope, 24);
    const keyScope = scope && row.session && row.host && scope + row.session + row.host;
    if (keyScope) {
      const time = Date.parse(e.at);
      const active = intervals.get(keyScope);
      const opening = row.plugin === "craft-super-code" && row.cmd === "trace-start";
      const closing = row.plugin === "craft-super-code" && row.cmd === "trace-end";
      if (active && time >= active.until) intervals.delete(keyScope);
      if (active && time < active.until) {
        if (task && task !== active.task || run && run !== active.run || row.environment && row.environment !== active.environment) {
          conflicts++;
          intervals.delete(keyScope);
          continue;
        }
        if (run === active.run && !row.environment) row.environment = active.environment;
        if (!run && !closing) {
          task = active.task;
          run = active.run;
          row.environment = active.environment;
          row.traceId = active.traceId;
          attributed++;
        }
      }
      if (opening && task && run && row.environment && row.traceId)
        intervals.set(keyScope, { task, run, environment: row.environment, traceId: row.traceId, until: time + 72e5 });
      if (closing && run) {
        closed.add(run);
        intervals.delete(keyScope);
      }
    }
    if (run && closed.has(run) && row.cmd !== "trace-end") {
      conflicts++;
      continue;
    }
    if (row.cmd === "browser" && (!row.browser || browserOutcome(row.browser) !== row.outcome)) {
      diagnostics.malformed++;
      continue;
    }
    if (!task) {
      if (e.link?.session) sessionOnly++;
      continue;
    }
    const key = task + (run ?? "");
    const rows = groups.get(key) ?? [];
    if (run && rows.length && rows[0].goal !== row.goal) {
      conflicts++;
      continue;
    }
    bound++;
    if (run) withRun++;
    rows.push(row);
    groups.set(key, rows);
    const identity = task + (row.goal ? "goal" + row.goal : "run" + run);
    if (run) {
      const item = work.get(identity) ?? { task, goal: row.goal, runs: /* @__PURE__ */ new Set(), rows: [] };
      item.runs.add(run);
      item.rows.push(row);
      work.set(identity, item);
    }
    if (run && row.plugin === "craft-context" && row.cmd === "use" && row.outcome === "ok" && row.use) uses.add(identity + row.use);
    const misleading = row.plugin === "craft-context" && row.cmd === "feedback" && row.feedback === "misleading" && (row.outcome === "ok" || row.outcome === "stale") && row.use && uses.has(identity + row.use);
    const delivery = row.plugin === "craft-super-code";
    const mismatch = row.browser?.readback === "mismatch" && row.outcome === "fail";
    const reason = mismatch ? "browser-mismatch" : misleading ? "misleading" : delivery && row.decision?.reason === "correction" && row.outcome === "ok" ? "correction" : delivery && ["verify", "qa", "observe"].includes(row.cmd) && row.outcome === "fail" ? row.cmd : null;
    if (reason && run && e.eventId) {
      const source = hash([task, run, e.eventId, reason]);
      row.candidate = source;
      cases.set(source, { source, kind: reason === "misleading" ? "counterexample" : "regression", reason });
    }
  }
  const runs = Array.from(groups, ([key, rows]) => summarize(key.slice(0, 24), key.slice(24) || null, rows));
  const measured = runs.filter((r) => r.run);
  const observations = runs.flatMap((r) => r.rows.flatMap((row) => row.browser ? [row.browser] : []));
  const browser = {
    observed: observations.length,
    fallback: observations.filter((o) => o.route === "ego-mcp").length,
    reused: observations.filter((o) => o.login === "reused").length,
    toolBlocked: observations.filter((o) => o.readback === "tool-blocked").length,
    loginRequired: observations.filter((o) => o.login === "required").length,
    mismatch: observations.filter((o) => o.readback === "mismatch").length,
    pageUnavailable: observations.filter((o) => o.readback === "page-unavailable").length,
    unconfirmed: observations.filter((o) => o.readback === "unconfirmed").length,
    matched: observations.filter((o) => o.readback === "matched").length
  };
  const learning = learningCounts([]);
  const goals = [];
  for (const { task, goal, runs: runs2, rows } of work.values()) {
    const counts2 = learningCounts(rows);
    for (const key of Object.keys(counts2)) learning[key] += counts2[key];
    if (goal) goals.push({ goal, task, runs: runs2.size, ...counts2 });
  }
  const quality = {
    learning,
    browser,
    runs: measured.length,
    stable: measured.filter((r) => r.stable).length,
    billed: measured.filter((r) => r.costUsd !== null).length,
    metered: measured.filter((r) => r.measuredTokens !== null).length,
    ...diagnostics,
    total: events.length,
    bound,
    attributed,
    withRun,
    sessionOnly,
    conflicts,
    multiPlugin: runs.filter((r) => r.run && r.plugins > 1).length,
    chains: runs.filter((r) => r.chainObserved).length
  };
  return {
    format: "craft.timeline",
    from,
    to: nowMs,
    quality,
    runs,
    goals,
    cases: [...cases.values()],
    events: { truncatedLog: Boolean(conflicts || diagnostics.malformed || diagnostics.unavailable) },
    advisory: true
  };
}
function traceExport(report, mode) {
  if (!mode) return report;
  const { from, to, quality, events, advisory } = report;
  if (mode === "quality") return { format: "craft.quality", from, to, quality, advisory };
  if (mode === "cases") return { from, to, events, cases: report.cases, advisory };
  if (mode !== "otel") throw Error("Unknown export");
  const spans = [];
  for (const group of report.runs) for (const row of group.rows) {
    if (!row.traceId || !row.spanId) continue;
    const end = BigInt(Date.parse(row.at)) * 1000000n;
    const attributes = Object.entries({
      "craft.task": group.task,
      "craft.run": group.run,
      "craft.outcome": row.outcome,
      "craft.timing": row.ms === null ? "observation" : null,
      "craft.browser.route": row.browser?.route ?? null,
      "craft.browser.reason": row.browser?.reason ?? null,
      "craft.browser.login": row.browser?.login ?? null,
      "craft.browser.action": row.browser?.action ?? null,
      "craft.browser.readback": row.browser?.readback ?? null,
      "craft.host": row.host,
      "craft.plugin": row.plugin,
      "craft.environment": row.environment
    }).filter(([, value]) => value !== null).map(([key, stringValue]) => ({ key, value: { stringValue } }));
    spans.push({
      traceId: row.traceId,
      spanId: row.spanId,
      ...row.parentSpanId && { parentSpanId: row.parentSpanId },
      name: row.cmd,
      kind: 1,
      startTimeUnixNano: String(end - BigInt(Math.round((row.ms ?? 0) * 1e6))),
      endTimeUnixNano: String(end),
      attributes
    });
  }
  return { resourceSpans: [{
    resource: { attributes: [{ key: "service.name", value: { stringValue: "craft-plugins" } }] },
    scopeSpans: [{ scope: { name: "craft-usage" }, spans }]
  }] };
}

// craft-usage/behavior.ts
import path4 from "node:path";
import fs3 from "node:fs";
import { createHash as createHash5 } from "node:crypto";
import { createInterface } from "node:readline";
var counts = () => ({
  sessions: 0,
  users: 0,
  progress: 0,
  answers: 0,
  errors: 0,
  assistantApiErrors: 0,
  systemApiErrors: 0,
  codexErrorEvents: 0,
  antigravityErrorMessages: 0,
  retryDelayEvents: 0,
  retryInMs: 0,
  correction: 0,
  scopeChange: 0,
  status: 0,
  boundary: 0,
  explanation: 0,
  complexity: 0,
  repeatedQuestions: 0,
  other: 0
});
function automatedRow(row) {
  return row.isMeta || row.isSidechain || row.isCompactSummary || row.isVisibleInTranscriptOnly || row.sourceToolAssistantUUID != null || row.toolUseResult != null;
}
function claudeUserText(text2) {
  const body = text2.replace(/^(?:<(system-reminder|task-notification)>[\s\S]*?<\/\1>\s*)+/u, "");
  if (/^<(?:command-(?:message|name|args)|local-command-(?:caveat|stdout|stderr)|teammate-message)\b/u.test(body) || /^Base directory for this skill:|^This session is being continued from a previous conversation\b/u.test(body) || /^\[Request interrupted by user(?: for tool use)?\]$/u.test(body)) return "";
  return body;
}
function intent(text2) {
  if (/我说的是|理解错了|你搞错|并没有|不是这个意思/u.test(text2)) return "correction";
  if (/再增加|再加一个|另外再|顺便加/u.test(text2)) return "scopeChange";
  if (/做完了|还没做完|进展如何|进度怎么样/u.test(text2)) return "status";
  if (/在哪.*改|什么分支|切.*worktree|什么环境/iu.test(text2)) return "boundary";
  if (/有必要|这么复杂|太复杂|为什么要这个/u.test(text2)) return "complexity";
  if (/为什么|什么原因|干什么|什么意思/u.test(text2)) return "explanation";
  return "other";
}
async function reviewSessions(hours, files, now = Date.now()) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 744 || !files.length || files.length > 512) throw Error();
  const hosts = { codex: counts(), claude: counts(), antigravity: counts() };
  let malformed = 0, excludedAgents = 0, missingTime = 0, remaining = 512 * 1024 * 1024;
  const seen = /* @__PURE__ */ new Set();
  files = files.map((file) => path4.resolve(file).split(path4.sep).join("/"));
  const children = /* @__PURE__ */ new Set();
  for (const file of files) {
    if (!file.endsWith(".jsonl") || fs3.lstatSync(file).isSymbolicLink()) throw Error();
    if (file.includes("/subagents/")) children.add(file);
    if (file.includes("/.system_generated/logs/")) {
      const base = file.split("/.system_generated/logs/")[0];
      const folder = base + "/.system_generated/subagents";
      if (fs3.existsSync(folder) && fs3.lstatSync(folder).isDirectory()) {
        for (const name of fs3.readdirSync(folder)) if (/^[a-f0-9-]+\.json$/iu.test(name))
          children.add(base.slice(0, base.lastIndexOf("/")) + "/" + name.slice(0, -5));
      }
    }
  }
  for (const file of new Set(files)) {
    const info = fs3.statSync(file, { bigint: true });
    const key = /\/\.system_generated\/logs\/transcript(?:_full)?\.jsonl$/u.test(file) ? path4.dirname(file) : info.dev + ":" + info.ino;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!info.isFile()) throw Error();
    if (children.has(file) || children.has(file.split("/.system_generated/logs/")[0])) {
      excludedAgents++;
      continue;
    }
    if (!info.size) continue;
    const local = counts();
    let host;
    const questions = /* @__PURE__ */ new Set();
    const size = Number(info.size);
    const bytes = size > remaining ? 64 * 1024 : size;
    const stream = fs3.createReadStream(file, { encoding: "utf8", end: bytes - 1 });
    let first = true;
    try {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          malformed++;
        }
        if (row?.type === "session_meta" && row.payload?.source?.subagent) {
          excludedAgents++;
          host = void 0;
          break;
        }
        if (first) {
          if ((remaining -= size) < 0) throw Error();
          first = false;
        }
        if (!row || automatedRow(row)) continue;
        const p = row.payload;
        const codexError = row.type === "event_msg" && p?.type === "error";
        const systemError = row.type === "system" && row.subtype === "api_error";
        const assistantError = row.type === "assistant" && row.isApiErrorMessage === true;
        const codex = codexError || row.type === "response_item" && p?.type === "message";
        const claude = systemError || assistantError || ["user", "assistant"].includes(row.type) && row.message;
        const agy = ["USER_INPUT", "PLANNER_RESPONSE", "ERROR_MESSAGE"].includes(row.type);
        if (!codex && !claude && !agy) continue;
        const at = Date.parse(row.timestamp ?? row.created_at);
        if (!Number.isFinite(at)) {
          missingTime++;
          continue;
        }
        if (at < now - hours * 36e5 || at > now) continue;
        if (codex && !codexError && !["user", "assistant"].includes(p.role)) continue;
        const current = codex ? "codex" : claude ? "claude" : "antigravity";
        if (host && current !== host) throw Error();
        if (systemError || assistantError || codexError || row.type === "ERROR_MESSAGE") {
          host = current;
          local.errors++;
          if (systemError) {
            local.systemApiErrors++;
            if (Number.isFinite(row.retryInMs) && row.retryInMs >= 0 && row.retryInMs <= Number.MAX_SAFE_INTEGER) {
              local.retryDelayEvents++;
              local.retryInMs += row.retryInMs;
            }
          } else if (assistantError) local.assistantApiErrors++;
          else if (codexError) local.codexErrorEvents++;
          else local.antigravityErrorMessages++;
          continue;
        }
        const role = codex ? p.role : claude ? row.type : row.type === "USER_INPUT" ? "user" : "assistant";
        const value = codex ? p.content : claude ? row.message.content : row.content;
        const raw = Array.isArray(value) ? value.map((i) => i?.type !== "tool_result" && typeof i?.text === "string" ? i.text : "").join(" ") : value;
        const body = typeof raw === "string" ? raw.split("</USER_REQUEST>")[0].replace(/^<USER_REQUEST>/u, "").trim() : "";
        const text2 = claude && role === "user" ? claudeUserText(body) : body;
        if (row.type === "USER_INPUT" && text2.startsWith("<CONTEXT_SUMMARY>")) continue;
        if (!text2 || /^# AGENTS\.md|^<(?:skill|environment_context|subagent|turn_aborted|request_user_input)/u.test(text2)) continue;
        host = current;
        if (role === "user") {
          local.users++;
          local[intent(text2)]++;
        } else {
          if (p?.phase === "commentary") local.progress++;
          else local.answers++;
          if (/[?？]$/u.test(text2)) {
            const hash2 = createHash5("sha256").update(text2).digest("hex");
            if (questions.has(hash2)) local.repeatedQuestions++;
            questions.add(hash2);
          }
        }
      }
    } finally {
      stream.destroy();
    }
    if (!host) continue;
    local.sessions++;
    for (const name of Object.keys(local)) hosts[host][name] += local[name];
  }
  return { hosts, hours, from: now - hours * 36e5, to: now, malformed, missingTime, excludedAgents, interruptions: null, missedAlerts: null, advisory: true };
}

// craft-usage/metering.ts
function count(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function sum(...parts) {
  let total = 0;
  for (const part of parts) {
    if (part === null) return null;
    total += part;
    if (!Number.isSafeInteger(total)) throw new RangeError("Unsafe token total");
  }
  return total;
}
function observed(...parts) {
  const values = parts.filter((n) => n !== null);
  return values.length ? sum(...values) : null;
}
function rawTokens(usage) {
  return {
    input_tokens: count(usage.input_tokens),
    output_tokens: count(usage.output_tokens),
    cache_read_tokens: count(usage.cache_read_tokens),
    cache_write_tokens: count(usage.cache_write_tokens),
    reasoning_tokens: count(usage.reasoning_tokens)
  };
}
function normalizeTokens(record) {
  const {
    input_tokens: input,
    output_tokens: output,
    cache_read_tokens: read2,
    cache_write_tokens: write,
    reasoning_tokens: reasoning
  } = rawTokens(record.usage);
  const separateCache = record.host === "claude" || record.inputKind === "separate";
  const totalInput = separateCache ? sum(input, read2, write) : input;
  const cached = write === null ? read2 : sum(read2, write);
  const uncached = separateCache ? input : input === null || cached === null ? null : count(input - cached);
  const visibleOnly = record.outputKind === "visible";
  const totalOutput = visibleOnly ? sum(output, reasoning) : output;
  const visible = visibleOnly ? output : output === null || reasoning === null ? null : count(output - reasoning);
  return {
    total_input_tokens: totalInput,
    uncached_input_tokens: uncached,
    cache_read_tokens: read2,
    cache_write_tokens: write,
    total_output_tokens: totalOutput,
    reasoning_tokens: reasoning,
    visible_output_tokens: visible,
    total_tokens: sum(totalInput, totalOutput)
  };
}
var dimensions = Object.keys(normalizeTokens({ host: "codex", usage: {} }));
function summarizeMetering(records, missing = 0) {
  const result = {};
  for (const key of dimensions) {
    result[key] = { state: "unknown", known: 0, unknown: missing, observed: null, value: null };
  }
  for (const row of records) {
    const tokens = normalizeTokens(row);
    const input = tokens.total_input_tokens ?? observed(tokens.uncached_input_tokens, tokens.cache_read_tokens, tokens.cache_write_tokens);
    const output = tokens.total_output_tokens ?? observed(tokens.visible_output_tokens, tokens.reasoning_tokens);
    const lowerBounds = { ...tokens, total_input_tokens: input, total_output_tokens: output, total_tokens: observed(input, output) };
    for (const key of dimensions) {
      const m = result[key];
      if (tokens[key] === null) m.unknown++;
      else m.known++;
      const value = lowerBounds[key];
      if (value !== null) m.observed = m.observed === null ? value : sum(m.observed, value);
    }
  }
  for (const m of Object.values(result)) {
    if (m.observed === null) continue;
    m.state = m.unknown ? "partial" : "known";
    if (!m.unknown) m.value = m.observed;
  }
  return result;
}

// craft-usage/pressure.ts
var largeInput = 15e4;
var longTurn = 50;
function summarizePressure(records) {
  const sessions = /* @__PURE__ */ new Map();
  const hosts = /* @__PURE__ */ new Map();
  const turns = /* @__PURE__ */ new Map();
  const associations = /* @__PURE__ */ new Map();
  let incompleteLargeInputs = 0;
  let largeInputs = 0;
  let measuredInputs = 0;
  let measuredTurnRequests = 0;
  for (const row of records) {
    const tokens = normalizeTokens(row);
    const input = tokens.total_input_tokens;
    if (input === null && (tokens.uncached_input_tokens ?? 0) + (tokens.cache_read_tokens ?? 0) + (tokens.cache_write_tokens ?? 0) >= largeInput) incompleteLargeInputs++;
    if (input !== null) {
      measuredInputs++;
      if (input >= largeInput) largeInputs++;
    }
    const group = hosts.get(row.host) ?? [];
    group.push(row);
    hosts.set(row.host, group);
    for (const name of row.plugins ?? (row.plugin ? [row.plugin] : [])) {
      if (["craft-codebase", "craft-super-code", "craft-context"].includes(name)) {
        associations.set(name, (associations.get(name) ?? 0) + 1);
      }
    }
    if (!row.sessionKey) continue;
    const key = row.host + "/" + row.sessionKey;
    const session = sessions.get(key) ?? [];
    session.push(row);
    sessions.set(key, session);
    if (row.host === "codex" && row.turnKey) {
      const turn = key + "/" + row.turnKey;
      turns.set(turn, (turns.get(turn) ?? 0) + 1);
      measuredTurnRequests++;
    }
  }
  const byRole = (rows) => Object.fromEntries([...Map.groupBy(rows, (row) => row.logRole ?? "unknown")].map(([role, group]) => {
    const m = summarizeMetering(group);
    return [role, {
      requests: group.length,
      measuredInputs: m.total_input_tokens.known,
      largeInputs: group.filter((row) => (normalizeTokens(row).total_input_tokens ?? 0) >= largeInput).length,
      uncached: m.uncached_input_tokens.value,
      output: m.total_output_tokens.value
    }];
  }));
  const heavy = [...turns.values()].filter((n) => n >= longTurn);
  const ranked = [...sessions].map(([key, rows]) => {
    const m = summarizeMetering(rows);
    return {
      key,
      requests: rows.length,
      input: m.total_input_tokens.observed,
      uncached: m.uncached_input_tokens.observed,
      output: m.total_output_tokens.observed,
      state: m.total_tokens.state,
      first: rows.map((r) => r.at).sort()[0]
    };
  });
  return {
    measuredInputs,
    largeInputs,
    incompleteInputs: records.length - measuredInputs,
    incompleteLargeInputs,
    measuredTurnRequests,
    longTurns: heavy.length,
    longTurnRequests: heavy.reduce((sum2, n) => sum2 + n, 0),
    associatedRequests: Object.fromEntries(associations),
    hosts: Object.fromEntries([...hosts].map(([host, rows]) => [host, {
      requests: rows.length,
      metering: summarizeMetering(rows),
      ...host === "claude" && { byRole: byRole(rows) }
    }])),
    sessions: ranked.sort((a, b) => (b.input ?? -1) - (a.input ?? -1)).slice(0, 10)
  };
}

// craft-usage/outcomes.ts
import fs4 from "node:fs";
import path5 from "node:path";
function forecast(tokens, progress, limit) {
  const pct = Number(progress);
  if (progress !== void 0 && !(pct > 0 && pct <= 100)) throw Error("Expected progress in (0,100]");
  const projectedTokens = tokens === null || !pct ? null : Math.ceil(tokens * 100 / pct);
  return { projectedTokens, warning: limit !== void 0 && projectedTokens !== null && projectedTokens >= limit };
}
function empty() {
  return {
    tasks: 0,
    passed: 0,
    firstPass: 0,
    rework: 0,
    unknownRework: 0,
    observedTokens: 0,
    measured: 0,
    billedTasks: 0,
    billedMicros: 0,
    duplicateRequests: 0,
    requests: /* @__PURE__ */ new Map(),
    legacy: 0,
    disputed: false,
    firstPassTotal: 0,
    reworkedTotal: 0,
    firstPasses: 0,
    reworkedPasses: 0
  };
}
function checkedCharges(raw, count2, micros) {
  if (!Array.isArray(raw) || !raw.length || raw.length !== count2) return null;
  const seen = /* @__PURE__ */ new Set();
  let sum2 = 0;
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [key, amount] = pair;
    if (typeof key !== "string" || !/^[a-f0-9]{64}$/u.test(key) || seen.has(key) || !Number.isSafeInteger(amount) || amount < 0) return null;
    seen.add(key);
    sum2 += amount;
  }
  return sum2 === micros ? raw : null;
}
function summarize2(bucket, incomplete) {
  const { tasks, passed, measured, observedTokens } = bucket;
  const complete = !incomplete && measured === tasks;
  const { requests, disputed, legacy, ...counts2 } = bucket;
  const reliable = !disputed && !(legacy && bucket.billedTasks > 1) && Number.isSafeInteger(bucket.billedMicros);
  return {
    ...counts2,
    uniqueRequests: legacy || disputed ? null : requests.size,
    billedMicros: reliable ? bucket.billedMicros : null,
    actualUsdPerPass: reliable && !incomplete && passed && bucket.billedTasks === tasks ? bucket.billedMicros / 1e6 / passed : null,
    firstPassTokens: complete && bucket.firstPasses ? bucket.firstPassTotal / bucket.firstPasses : null,
    reworkedPassTokens: complete && bucket.reworkedPasses ? bucket.reworkedTotal / bucket.reworkedPasses : null,
    firstPassRate: tasks ? bucket.firstPass / tasks : null,
    reworkRate: tasks && !bucket.unknownRework ? bucket.rework / tasks : null,
    tokensPerPass: complete && passed ? observedTokens / passed : null
  };
}
function outcomes(directories) {
  const roots = new Set(directories.map((dir) => fs4.realpathSync(dir)));
  const total = empty();
  let copiedTasks = 0;
  const copies = /* @__PURE__ */ new Set();
  const months = /* @__PURE__ */ new Map();
  let undated = 0;
  const groups = /* @__PURE__ */ new Map();
  let remainingBytes = 16 * 1024 * 1024;
  let remainingFiles = 4096;
  let incomplete = false;
  for (const root of roots) {
    const dir = path5.join(root, ".craft/tmp/tasks");
    if (!fs4.existsSync(dir)) continue;
    if (fs4.realpathSync(dir) !== dir) throw Error("Unexpected link");
    for (const entry of fs4.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        incomplete = true;
        continue;
      }
      const file = path5.join(dir, entry.name, "outcomes.json");
      if (!fs4.existsSync(file)) continue;
      const stat = fs4.lstatSync(file);
      remainingBytes -= stat.size;
      if (!stat.isFile() || --remainingFiles < 0 || remainingBytes < 0) throw Error("Unsafe or oversized history");
      const plans = JSON.parse(fs4.readFileSync(file, "utf8"));
      for (const [plan, row] of Object.entries(plans)) {
        if (!Number.isSafeInteger(row?.attempts) || row.attempts < 1 || !Array.isArray(row.uses) || typeof row.passed !== "boolean" || typeof row.firstPass !== "boolean") {
          incomplete = true;
          continue;
        }
        const usd = row.usage?.billing?.actualUsd;
        const micros = Math.round(usd * 1e6);
        const billed = row.usage?.coverage === "complete" && Number.isFinite(usd) && usd >= 0 && Number.isSafeInteger(micros);
        const items = billed ? checkedCharges(row.usage.charges, row.usage.matched, micros) : null;
        if (items) {
          const copy = JSON.stringify([entry.name, plan, row]);
          if (copies.has(copy)) {
            copiedTasks++;
            continue;
          }
          copies.add(copy);
        }
        const mode = ["manual", "auto"].includes(row.mode) ? row.mode : "unknown";
        const key = mode + (row.uses.length ? "/used" : "/unrecorded");
        const group = groups.get(key) ?? empty();
        groups.set(key, group);
        const usage = row.usage?.tokens;
        const parts = [usage?.input_tokens, usage?.output_tokens];
        const tokens = row.tokens ?? (parts.every((n) => Number.isSafeInteger(n) && n >= 0) ? parts[0] + parts[1] : null);
        const buckets = [total, group];
        const at = row.verifiedAt;
        if (typeof at === "string" && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at) {
          const month = at.slice(0, 7);
          const period = months.get(month) ?? empty();
          months.set(month, period);
          buckets.push(period);
        } else {
          undated++;
        }
        for (const bucket of buckets) {
          if (billed) {
            bucket.billedTasks++;
            if (items) {
              for (const [id, amount] of items) {
                const known = bucket.requests.get(id);
                if (known === void 0) {
                  bucket.requests.set(id, amount);
                  bucket.billedMicros += amount;
                } else if (known !== amount) bucket.disputed = true;
                else bucket.duplicateRequests++;
              }
            } else if (row.usage.charges === void 0) {
              bucket.legacy++;
              bucket.billedMicros += micros;
            } else bucket.disputed = true;
          }
          bucket.tasks++;
          bucket.passed += Number(row.passed);
          bucket.firstPass += Number(row.firstPass);
          const terminal = Number(!row.passed);
          if (Number.isSafeInteger(row.failures) && row.failures >= terminal && row.failures <= row.attempts - Number(row.passed)) {
            bucket.rework += Number(row.failures > terminal);
          } else {
            bucket.unknownRework++;
          }
          if (Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(bucket.observedTokens + tokens)) {
            bucket.observedTokens += tokens;
            bucket.measured++;
            if (row.passed && row.failures === 0 && row.firstPass) {
              bucket.firstPasses++;
              bucket.firstPassTotal += tokens;
            } else if (row.passed && Number.isSafeInteger(row.failures) && row.failures > 0 && row.failures < row.attempts) {
              bucket.reworkedPasses++;
              bucket.reworkedTotal += tokens;
            }
          }
        }
        if (row.usage && row.usage.coverage !== "complete") incomplete = true;
      }
    }
  }
  return {
    advisory: true,
    incomplete,
    copiedTasks,
    disputed: total.disputed,
    ...summarize2(total, incomplete),
    undated,
    trend: [...months.keys()].sort().map((month) => ({ month, ...summarize2(months.get(month), incomplete) })),
    groups: [...groups].map(([cohort, values]) => ({ cohort, ...summarize2(values, incomplete) }))
  };
}
function billing(report) {
  const { tasks, billedTasks, uniqueRequests, duplicateRequests } = report;
  const { billedMicros, copiedTasks, disputed } = report;
  const complete = !report.incomplete && tasks > 0 && billedTasks === tasks && uniqueRequests !== null && billedMicros !== null;
  return {
    complete,
    copiedTasks,
    disputed,
    uniqueRequests: complete ? uniqueRequests : null,
    duplicateRequests: complete ? duplicateRequests : null,
    actualUsd: complete ? billedMicros / 1e6 : null
  };
}

// craft-usage/task.ts
import { createHash as createHash8 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash7 } from "node:crypto";

// craft-usage/request-metadata.ts
import { createHash as createHash6 } from "node:crypto";
function isIsoTimestamp(value) {
  return /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/u.test(value) && Number.isFinite(Date.parse(value)) && new Date(value.slice(0, 10)).toISOString().startsWith(value.slice(0, 10));
}
function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function hex2(value, length) {
  return typeof value === "string" && value.length === length && /^[a-f\d]+$/iu.test(value) && !/^0+$/u.test(value) ? value.toLowerCase() : void 0;
}
function privateKey(value) {
  return createHash6("sha256").update(value).digest("hex").slice(0, 16);
}
function requestMetadata(row) {
  const a = row.attribution;
  const fields2 = a && typeof a === "object" ? a : row;
  const task = text(row.craft_task_id) ?? text(row.task_id) ?? text(a && fields2.task);
  const retry = count(fields2.retry ?? fields2.retry_count);
  const provider = text(row.provider ?? row.provider_name ?? row.model_provider);
  const traceId = hex2(row.traceId ?? row.trace_id, 32);
  const spanId = hex2(row.spanId ?? row.span_id, 16);
  const parentSpanId = hex2(row.parentSpanId ?? row.parent_span_id, 16);
  const startedAt = text(row.startedAt ?? row.started_at);
  const endedAt = text(row.endedAt ?? row.ended_at);
  const durationMs = count(row.durationMs ?? row.duration_ms);
  return {
    ...hex2(row.sessionKey, 16) && { sessionKey: hex2(row.sessionKey, 16) },
    ...hex2(row.turnKey, 16) && { turnKey: hex2(row.turnKey, 16) },
    ...task && { attribution: {
      task,
      stage: text(fields2.stage) ?? "unknown",
      agent: text(fields2.agent_id ?? fields2.agent) ?? "unknown",
      ...retry !== null && { retry }
    } },
    ...provider && /^[a-z][a-z\d._-]{0,63}$/iu.test(provider) && { provider: provider.toLowerCase() },
    ...traceId && { traceId, ...spanId && { spanId }, ...parentSpanId && parentSpanId !== spanId && { parentSpanId } },
    ...startedAt && isIsoTimestamp(startedAt) && { startedAt },
    ...endedAt && isIsoTimestamp(endedAt) && { endedAt },
    ...durationMs !== null && { durationMs }
  };
}
function requestTiming(row) {
  const at = Date.parse(row.at);
  const duration = count(row.durationMs);
  const start = row.startedAt ? Date.parse(row.startedAt) : null;
  const end = row.endedAt ? Date.parse(row.endedAt) : null;
  const to = end ?? (start !== null && duration !== null ? start + duration : at);
  const from = start ?? (duration === null ? NaN : to - duration);
  if ((duration !== null || end !== null) && from >= 0 && to >= from && Number.isSafeInteger(to) && (duration === null || to - from === duration)) {
    return { kind: "measured", startMs: from, endMs: to, durationMs: to - from };
  }
  const timestamp = count(at);
  return { kind: "snapshot", startMs: timestamp, endMs: timestamp, durationMs: null };
}
function providerEvidence(row) {
  if (row.provider) return { provider: row.provider, providerSource: "explicit" };
  const model = row.model.toLowerCase();
  const families = [
    ["anthropic", /^(?:anthropic\/|claude-)/u],
    ["openai", /^(?:openai\/|gpt-|o[134](?:$|-))/u],
    ["google", /^(?:google\/|gemini-)/u],
    ["deepseek", /^deepseek[-/]/u]
  ];
  for (const [provider, pattern] of families) {
    if (pattern.test(model)) return { provider, providerSource: "model" };
  }
  return { provider: null, providerSource: "unknown" };
}

// craft-usage/pricing.ts
import fs5 from "node:fs";
import os2 from "node:os";
import path6 from "node:path";

// craft-usage/transcripts.ts
import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
var CRAFT_CONTEXT = "craft-context";
var CRAFT_CODEBASE = "craft-codebase";
var CRAFT_SUPER_CODE = "craft-super-code";
function resolveHostLogRoots(env = process.env) {
  const claudeBase = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const codexBase = env.CODEX_HOME || join(homedir(), ".codex");
  return {
    claude: [join(claudeBase, "projects")],
    codex: [join(codexBase, "sessions"), ...[join(codexBase, "archived_sessions")].filter((f) => existsSync(f))]
  };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value) {
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function asNumber(value) {
  return count(value) ?? void 0;
}
function normalizeModel(model) {
  return model.replace(/\[[^\[\]]*\]/gu, "").trim();
}
function claudeRequestId(obj, message) {
  return asString(obj.requestRef) ?? asString(message.id) ?? asString(obj.requestId) ?? asString(obj.requestID) ?? asString(obj.uuid);
}
function claudeUsage(raw) {
  if (!isRecord(raw)) return void 0;
  const details = isRecord(raw.output_tokens_details) ? raw.output_tokens_details : {};
  return {
    input_tokens: asNumber(raw.input_tokens),
    output_tokens: asNumber(raw.output_tokens),
    cache_read_tokens: asNumber(raw.cache_read_input_tokens),
    cache_write_tokens: asNumber(raw.cache_creation_input_tokens),
    reasoning_tokens: asNumber(details.thinking_tokens)
  };
}
function codexUsage(raw) {
  if (!isRecord(raw)) return void 0;
  return {
    input_tokens: asNumber(raw.input_tokens),
    output_tokens: asNumber(raw.output_tokens),
    cache_read_tokens: asNumber(raw.cached_input_tokens),
    cache_write_tokens: asNumber(raw.cache_write_input_tokens),
    reasoning_tokens: asNumber(raw.reasoning_output_tokens)
  };
}
function parseJsonLine(line) {
  if (line.trim().length === 0) return void 0;
  try {
    const value = JSON.parse(line);
    return isRecord(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function isCraftContextServer(server) {
  return server === CRAFT_CONTEXT || server.startsWith(`plugin:${CRAFT_CONTEXT}:`) || server.includes(CRAFT_CONTEXT);
}
function isCraftCodebaseServer(server) {
  return server === CRAFT_CODEBASE || server.startsWith(`plugin:${CRAFT_CODEBASE}:`);
}
function detectCraftCliBuckets(commandText) {
  const buckets = [];
  if (/\bcraft-cb(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_CODEBASE);
  if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff|ddl-check|loop|git|contract|diagnose|tools)(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_SUPER_CODE);
  if (/\bcraft-ctx(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_CONTEXT);
  return buckets;
}
function contentChars(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (const item of content) {
    if (typeof item === "string") chars += item.length;
    else if (isRecord(item)) {
      if (typeof item.text === "string") chars += item.text.length;
      else if (typeof item.content === "string") chars += item.content.length;
    }
  }
  return chars;
}
function injectionFromCraftContext(attachment) {
  if (!Array.isArray(attachment.content)) return false;
  for (const item of attachment.content) {
    if (typeof item !== "string") continue;
    const source = /"source"\s*:\s*"([^"]+)"/.exec(item);
    if (source) return source[1] === CRAFT_CONTEXT;
    if (item.includes(CRAFT_CONTEXT)) return true;
  }
  return false;
}
function parseClaudeLine(line) {
  const obj = parseJsonLine(line);
  if (!obj) return void 0;
  if (obj.type === "assistant") {
    const message = isRecord(obj.message) ? obj.message : {};
    const model = asString(message.model);
    if (!model || model === "<synthetic>") return void 0;
    const usage = claudeUsage(message.usage);
    if (!usage) return void 0;
    const id = claudeRequestId(obj, message);
    const at2 = asString(obj.timestamp);
    if (!id || !at2) return void 0;
    const plugin = asString(obj.attributionPlugin);
    const attributionSkill = asString(obj.attributionSkill);
    const craftToolCallIds = [];
    const craftCodebaseToolCallIds = [];
    const cliBuckets = /* @__PURE__ */ new Set();
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isRecord(block) || block.type !== "tool_use") continue;
        const name = asString(block.name) ?? "";
        const callId = asString(block.id);
        if (!callId) continue;
        if (name.includes(CRAFT_CONTEXT)) craftToolCallIds.push(callId);
        if (name.startsWith(`mcp__plugin_${CRAFT_CODEBASE}_${CRAFT_CODEBASE}__`)) craftCodebaseToolCallIds.push(callId);
        if (/^(?:Bash|PowerShell|shell|run_command)$/iu.test(name) && block.input !== void 0) {
          for (const b of detectCraftCliBuckets(JSON.stringify(block.input))) {
            cliBuckets.add(b);
            if (b === CRAFT_CONTEXT) craftToolCallIds.push(callId);
            if (b === CRAFT_CODEBASE) craftCodebaseToolCallIds.push(callId);
          }
        }
      }
    }
    const craftBuckets = [];
    if (craftToolCallIds.length > 0 || cliBuckets.has(CRAFT_CONTEXT)) craftBuckets.push(CRAFT_CONTEXT);
    if (craftCodebaseToolCallIds.length > 0 || cliBuckets.has(CRAFT_CODEBASE)) craftBuckets.push(CRAFT_CODEBASE);
    if (plugin === CRAFT_SUPER_CODE || attributionSkill && attributionSkill.startsWith("craft-super-code") || cliBuckets.has(CRAFT_SUPER_CODE)) {
      craftBuckets.push(CRAFT_SUPER_CODE);
    }
    const result = {
      id,
      at: at2,
      model: normalizeModel(model),
      usage,
      ...requestMetadata(obj),
      craftToolCallIds,
      craftCodebaseToolCallIds,
      craftBuckets
    };
    if (plugin) result.plugin = plugin;
    return { kind: "usage", block: result };
  }
  if (obj.type === "user") {
    const message = isRecord(obj.message) ? obj.message : {};
    const at2 = asString(obj.timestamp);
    if (!at2 || !Array.isArray(message.content)) return void 0;
    const results = [];
    for (const block of message.content) {
      if (!isRecord(block) || block.type !== "tool_result") continue;
      const toolUseId = asString(block.tool_use_id);
      if (!toolUseId) continue;
      results.push({ toolUseId, at: at2, chars: contentChars(block.content) });
    }
    return results.length > 0 ? { kind: "tool_results", results } : void 0;
  }
  if (obj.type !== "attachment" || !isRecord(obj.attachment)) return void 0;
  const attachment = obj.attachment;
  const at = asString(obj.timestamp);
  if (!at) return void 0;
  if (attachment.type === "hook_additional_context") {
    if (!injectionFromCraftContext(attachment)) return void 0;
    return { kind: "context", event: { host: "claude", at, kind: "injection", chars: contentChars(attachment.content) } };
  }
  if (attachment.type === "instructions" && Array.isArray(attachment.files)) {
    const parsed = [];
    for (const raw of attachment.files) {
      if (!isRecord(raw)) continue;
      const path12 = asString(raw.path);
      if (!path12) continue;
      parsed.push({
        host: "claude",
        at,
        path: path12,
        kind: asString(raw.type) ?? "Unknown",
        chars: typeof raw.content === "string" ? raw.content.length : 0
      });
    }
    if (parsed.length === 0) return void 0;
    const rest = parsed.slice(1);
    return rest.length > 0 ? { kind: "instructions", instructions: parsed[0], extra: rest } : { kind: "instructions", instructions: parsed[0] };
  }
  return void 0;
}
function claudeTranscript() {
  const usage = [];
  const contextCosts = [];
  const toolResults = [];
  const instructions = [];
  function add(line) {
    const event = parseClaudeLine(line);
    if (!event) return;
    if (event.kind === "usage") usage.push(event.block);
    else if (event.kind === "context") contextCosts.push(event.event);
    else if (event.kind === "tool_results") toolResults.push(...event.results);
    else {
      instructions.push(event.instructions);
      for (const extra of event.extra ?? []) instructions.push(extra);
    }
  }
  return { add, parsed: { usage, contextCosts, toolResults, instructions } };
}
function parseClaudeLines(lines) {
  const { add, parsed } = claudeTranscript();
  for (const line of lines) add(line);
  return parsed;
}
function messageText(payload) {
  if (!Array.isArray(payload.content)) return "";
  const parts = [];
  for (const item of payload.content) {
    if (isRecord(item) && typeof item.text === "string") parts.push(item.text);
  }
  return parts.join("\n");
}
function turnIdOf(payload) {
  const meta = isRecord(payload.internal_chat_message_metadata_passthrough) ? payload.internal_chat_message_metadata_passthrough : {};
  return asString(meta.turn_id);
}
function parseCodexLines(lines, sessionKey = "") {
  const records = [];
  const turnModels = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    records.push(obj);
    if (obj.type === "turn_context" && isRecord(obj.payload)) {
      const turnId = asString(obj.payload.turn_id);
      const model = asString(obj.payload.model);
      if (turnId && model) turnModels.set(turnId, model);
    }
  }
  const usage = [];
  const instructions = [];
  const craftTurns = /* @__PURE__ */ new Set();
  const craftContextTurns = /* @__PURE__ */ new Set();
  const craftCodebaseTurns = /* @__PURE__ */ new Set();
  const craftSuperCodeTurns = /* @__PURE__ */ new Set();
  const hasTokenUsageRecord = records.some(
    (obj) => obj.type === "token_usage_record" && isRecord(obj.payload) && codexUsage(obj.payload.usage) !== void 0
  );
  const seenTokenCountSnapshots = /* @__PURE__ */ new Set();
  let currentTurn = "";
  for (const obj of records) {
    if (obj.type === "turn_context" && isRecord(obj.payload)) {
      currentTurn = asString(obj.payload.turn_id) ?? currentTurn;
      continue;
    }
    if (obj.type === "session_meta" && isRecord(obj.payload)) {
      const base = isRecord(obj.payload.base_instructions) ? obj.payload.base_instructions : {};
      const text2 = typeof base.text === "string" ? base.text : "";
      if (text2.length > 0) {
        instructions.push({
          host: "codex",
          at: asString(obj.timestamp) ?? "",
          path: "(base_instructions)",
          kind: "System",
          chars: text2.length
        });
      }
      continue;
    }
    if (obj.type === "token_usage_record" && isRecord(obj.payload)) {
      const payload2 = obj.payload;
      const usageRaw = codexUsage(payload2.usage);
      const id = asString(payload2.response_id);
      const at = asString(obj.timestamp);
      if (!usageRaw || !id || !at) continue;
      const turnId = asString(payload2.turn_id) ?? currentTurn;
      const rawModel = asString(payload2.model) ?? turnModels.get(turnId);
      usage.push({
        id,
        at,
        turnId,
        model: rawModel === void 0 ? "(unknown)" : normalizeModel(rawModel),
        usage: usageRaw,
        ...requestMetadata(payload2),
        craftTurn: false,
        craftCodebaseTurn: false,
        craftBuckets: []
      });
      continue;
    }
    if (!hasTokenUsageRecord && obj.type === "event_msg" && isRecord(obj.payload) && obj.payload.type === "token_count" && isRecord(obj.payload.info)) {
      const lastUsage = codexUsage(obj.payload.info.last_token_usage);
      const at = asString(obj.timestamp);
      if (!lastUsage || !at) continue;
      const turnId = asString(obj.payload.turn_id) ?? currentTurn;
      const snapshotSig = obj.payload.info.total_token_usage ? JSON.stringify(obj.payload.info.total_token_usage) : `${turnId}:${JSON.stringify(lastUsage)}`;
      if (seenTokenCountSnapshots.has(snapshotSig)) continue;
      seenTokenCountSnapshots.add(snapshotSig);
      const rawModel = asString(obj.payload.model) ?? turnModels.get(turnId);
      const id = asString(obj.payload.response_id) ?? `codex-tc-${turnId || "turn"}-${seenTokenCountSnapshots.size}${sessionKey ? "-" + sessionKey : ""}`;
      usage.push({
        id,
        at,
        turnId,
        model: rawModel === void 0 ? "(unknown)" : normalizeModel(rawModel),
        usage: lastUsage,
        ...requestMetadata(obj.payload),
        craftTurn: false,
        craftCodebaseTurn: false,
        craftBuckets: []
      });
      continue;
    }
    if (obj.type === "event_msg" && isRecord(obj.payload) && obj.payload.type === "item_completed") {
      const item = isRecord(obj.payload.item) ? obj.payload.item : {};
      const server = asString(item.server) ?? "";
      const contextCall = isCraftContextServer(server);
      const codebaseCall = isCraftCodebaseServer(server);
      if (item.type !== "McpToolCall" || !contextCall && !codebaseCall) continue;
      const turnId = asString(obj.payload.turn_id) ?? currentTurn;
      if (turnId.length > 0) {
        craftTurns.add(turnId);
        if (contextCall) craftContextTurns.add(turnId);
        if (codebaseCall) craftCodebaseTurns.add(turnId);
      }
      const result = isRecord(item.result) ? item.result : {};
      const text2 = Array.isArray(result.content) ? result.content.map((part) => isRecord(part) && typeof part.text === "string" ? part.text : "").join("\n") : "";
      const at = asString(obj.timestamp);
      if (text2.length > 0 && at) {
        instructions.push({
          host: "codex",
          at,
          path: codebaseCall ? "(craft-codebase tool_result)" : "(craft-context tool_result)",
          kind: "ToolResult",
          chars: text2.length
        });
      }
      continue;
    }
    if (obj.type !== "response_item" || !isRecord(obj.payload)) continue;
    const payload = obj.payload;
    if (payload.type === "function_call" || payload.type === "custom_tool_call") {
      const name = asString(payload.name) ?? "";
      const turnId = turnIdOf(payload) ?? currentTurn;
      if (name.startsWith("craft_")) {
        if (turnId.length > 0) {
          craftTurns.add(turnId);
          if (name.startsWith("craft_codebase_")) craftCodebaseTurns.add(turnId);
          else craftContextTurns.add(turnId);
        }
      } else if (turnId.length > 0) {
        const rawArgs = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input : JSON.stringify(payload.arguments ?? payload.input ?? "");
        const detected = detectCraftCliBuckets(rawArgs);
        if (detected.length > 0) {
          craftTurns.add(turnId);
          for (const b of detected) {
            if (b === CRAFT_CONTEXT) craftContextTurns.add(turnId);
            if (b === CRAFT_CODEBASE) craftCodebaseTurns.add(turnId);
            if (b === CRAFT_SUPER_CODE) craftSuperCodeTurns.add(turnId);
          }
        }
      }
      continue;
    }
    if (payload.type === "message") {
      const text2 = messageText(payload);
      const at = asString(obj.timestamp) ?? "";
      if (payload.role === "developer") {
        if (text2.includes("context_resolution_")) {
          instructions.push({
            host: "codex",
            at,
            path: "(craft-context receipt)",
            kind: "Injection",
            chars: text2.length
          });
        }
        if (text2.includes("<skills_instructions>")) {
          instructions.push({
            host: "codex",
            at,
            path: "(skills_instructions)",
            kind: "Skills",
            chars: text2.length
          });
        }
      } else if (payload.role === "user" && text2.startsWith("# AGENTS.md instructions")) {
        const header = text2.slice(0, text2.indexOf("\n") === -1 ? text2.length : text2.indexOf("\n"));
        const match = /^# AGENTS\.md instructions(?: for (.+))?$/.exec(header);
        instructions.push({
          host: "codex",
          at,
          path: match?.[1] ?? "(AGENTS.md)",
          kind: "Project",
          chars: text2.length
        });
      }
    }
  }
  return {
    usage: usage.map((block) => {
      const hasContext = craftContextTurns.has(block.turnId);
      const hasCodebase = craftCodebaseTurns.has(block.turnId);
      const hasSuperCode = craftSuperCodeTurns.has(block.turnId);
      const craftBuckets = [];
      if (hasContext) craftBuckets.push(CRAFT_CONTEXT);
      if (hasCodebase) craftBuckets.push(CRAFT_CODEBASE);
      if (hasSuperCode) craftBuckets.push(CRAFT_SUPER_CODE);
      return {
        ...block,
        craftTurn: craftTurns.has(block.turnId),
        craftCodebaseTurn: hasCodebase,
        craftBuckets
      };
    }),
    instructions
  };
}
async function collectJsonlFiles(root, unavailable, host) {
  const found = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    unavailable.push({ host, path: root, reason: `unreadable: ${error.message}` });
    return found;
  }
  for (const entry of entries) {
    const path12 = join(root, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".jsonl")) {
        found.push(path12);
        continue;
      }
      found.push(...await collectJsonlFiles(path12, unavailable, host));
    } else if (entry.name.endsWith(".jsonl")) {
      found.push(path12);
    } else if (entry.name.endsWith(".jsonl.zst")) {
      unavailable.push({ host, path: path12, reason: "compressed rollout (.jsonl.zst) is not read" });
    }
  }
  return found;
}
async function readTranscript(path12, unavailable, host, fromMs, read2) {
  try {
    const st = await lstat(path12);
    if (!st.isFile() || st.nlink !== 1) throw Error("Expected a single regular transcript");
    if (fromMs !== void 0 && st.mtimeMs < fromMs - 864e5) return;
    return await read2(st.size);
  } catch (error) {
    unavailable.push({ host, path: path12, reason: `unreadable: ${error.message}` });
    return void 0;
  }
}
async function readClaude(path12, size) {
  if (size < 1024 * 1024) return parseClaudeLines((await readFile(path12, "utf8")).split("\n"));
  const { add, parsed } = claudeTranscript();
  const stream = createReadStream(path12, { encoding: "utf8", highWaterMark: 256 * 1024, end: size - 1 });
  let remaining = "";
  for await (const chunk of stream) {
    const lines = chunk.split("\n");
    if (lines.length === 1) {
      remaining += chunk;
      continue;
    }
    add(remaining + lines[0]);
    for (let i = 1; i < lines.length - 1; i++) add(lines[i]);
    remaining = lines[lines.length - 1];
  }
  add(remaining);
  return parsed;
}
function rangeBound(value, field) {
  if (value === void 0) return void 0;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new RangeError(`usage range ${field} must be an ISO timestamp`);
  return ms;
}
function inRange(at, fromMs, toMs) {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return false;
  if (fromMs !== void 0 && ms < fromMs) return false;
  if (toMs !== void 0 && ms > toMs) return false;
  return true;
}
async function readHostLogs(roots, range) {
  const fromMs = rangeBound(range?.from, "from");
  const toMs = rangeBound(range?.to, "to");
  const unavailable = [];
  const claudeUsage2 = [];
  const earlierClaudeIds = /* @__PURE__ */ new Set();
  const claudeContext = [];
  const claudeInstructions = [];
  const claudeToolResults = [];
  const craftToolIds = /* @__PURE__ */ new Set();
  const craftCodebaseToolIds = /* @__PURE__ */ new Set();
  for (const root of roots.claude) {
    for (const path12 of await collectJsonlFiles(root, unavailable, "claude")) {
      const parsed = await readTranscript(path12, unavailable, "claude", fromMs, (size) => readClaude(path12, size));
      if (!parsed) continue;
      const sessionKey = privateKey(path12);
      const logRole = relative(root, path12).split(sep).includes("subagents") ? "subagent" : "main";
      for (const block of parsed.usage) {
        for (const callId of block.craftToolCallIds) craftToolIds.add(callId);
        for (const callId of block.craftCodebaseToolCallIds) craftCodebaseToolIds.add(callId);
        if (inRange(block.at, fromMs, toMs)) claudeUsage2.push({ ...block, sessionKey, logRole });
        else if (fromMs !== void 0 && Date.parse(block.at) < fromMs) earlierClaudeIds.add(block.id);
      }
      for (const event of parsed.contextCosts) if (inRange(event.at, fromMs, toMs)) claudeContext.push(event);
      for (const result of parsed.toolResults) claudeToolResults.push(result);
      for (const instruction of parsed.instructions) {
        if (inRange(instruction.at, fromMs, toMs)) claudeInstructions.push(instruction);
      }
    }
  }
  for (const result of claudeToolResults) {
    if (craftCodebaseToolIds.has(result.toolUseId) && inRange(result.at, fromMs, toMs)) {
      claudeContext.push({
        host: "claude",
        at: result.at,
        kind: "tool_result",
        chars: result.chars,
        plugin: CRAFT_CODEBASE
      });
    } else if (craftToolIds.has(result.toolUseId) && inRange(result.at, fromMs, toMs)) {
      claudeContext.push({ host: "claude", at: result.at, kind: "tool_result", chars: result.chars });
    }
  }
  const codexUsage2 = [];
  const seenResponses = /* @__PURE__ */ new Set();
  const activeCopies = /* @__PURE__ */ new Set();
  const codexInstructions = [];
  for (const root of roots.codex) {
    for (const path12 of await collectJsonlFiles(root, unavailable, "codex")) {
      const lines = await readTranscript(path12, unavailable, "codex", fromMs, async () => (await readFile(path12, "utf8")).split("\n"));
      if (!lines) continue;
      let nativeId;
      for (const line of lines.slice(0, 4)) {
        try {
          const meta = JSON.parse(line);
          if (meta?.type === "session_meta" && asString(meta.payload?.id)) {
            nativeId = meta.payload.id;
            break;
          }
        } catch {
        }
      }
      const sessionKey = privateKey(nativeId || path12);
      if (!nativeId && roots.codex.length > 1) {
        const copy = privateKey(lines.join("\n"));
        if (root === roots.codex[0]) activeCopies.add(copy);
        else if (activeCopies.has(copy)) continue;
      }
      const parsed = parseCodexLines(lines, sessionKey);
      for (const block of parsed.usage) if (inRange(block.at, fromMs, toMs)) {
        const identity = JSON.stringify([block.id, block.at]);
        if (seenResponses.has(identity)) continue;
        seenResponses.add(identity);
        codexUsage2.push({ ...block, sessionKey, turnKey: block.turnId && privateKey(block.turnId) });
      }
      for (const instruction of parsed.instructions) {
        if (inRange(instruction.at, fromMs, toMs)) codexInstructions.push(instruction);
      }
    }
  }
  return {
    claude: {
      usage: claudeUsage2.filter((block) => !earlierClaudeIds.has(block.id)),
      contextCosts: claudeContext,
      toolResults: claudeToolResults,
      instructions: claudeInstructions
    },
    codex: { usage: codexUsage2, instructions: codexInstructions },
    unavailable
  };
}

// craft-usage/pricing.ts
var ANTHROPIC_PRICING = "https://claude.com/pricing#api";
var DEFAULT_PRICING_TABLE = {
  // Claude 5.5 / 5.6 / Fable 5.2 reference list prices.
  "claude-opus-5-6": { input: 4, output: 20, cache_read: 0.2, cache_write: 5, source: ANTHROPIC_PRICING },
  "claude-opus-5-5": { input: 4, output: 20, cache_read: 0.2, cache_write: 5, source: ANTHROPIC_PRICING },
  "claude-sonnet-5-6": { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5, source: ANTHROPIC_PRICING },
  "claude-sonnet-5-5": { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5, source: ANTHROPIC_PRICING },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125, source: ANTHROPIC_PRICING },
  "claude-fable-5-2": { input: 8, output: 40, cache_read: 0.2, cache_write: 10, source: ANTHROPIC_PRICING },
  // Claude 5 / 4 / 3 legacy reference tiers.
  "claude-sonnet-5": { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5, source: ANTHROPIC_PRICING },
  "claude-opus-5": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, source: ANTHROPIC_PRICING },
  "claude-fable-5": { input: 10, output: 50, cache_read: 1, cache_write: 12.5, source: ANTHROPIC_PRICING },
  "claude-opus-4-8": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, source: ANTHROPIC_PRICING },
  "claude-opus-4-7": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, source: ANTHROPIC_PRICING },
  "claude-opus-4-6": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, source: ANTHROPIC_PRICING },
  "claude-opus-4-5": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25, source: ANTHROPIC_PRICING },
  "claude-opus-4": { input: 15, output: 75, cache_read: 1.5, cache_write: 18.75 },
  "claude-sonnet-4-6": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75, source: ANTHROPIC_PRICING },
  "claude-sonnet-4-5": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75, source: ANTHROPIC_PRICING },
  "claude-sonnet-4": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-7-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-5-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-haiku-4-5": { input: 1, output: 5, cache_read: 0.1, cache_write: 1.25, source: ANTHROPIC_PRICING },
  "claude-haiku-4": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  "claude-3-5-haiku": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  // OpenAI / DeepSeek / Gemini reference tiers. Unverified newer families are left unpriced.
  "gpt-5-mini": { input: 0.25, output: 2, cache_read: 0.025 },
  "gpt-5-nano": { input: 0.05, output: 0.4, cache_read: 5e-3 },
  "gpt-5": { input: 1.25, output: 10, cache_read: 0.125 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6, cache_read: 0.1 },
  "gpt-4.1": { input: 2, output: 8, cache_read: 0.5 },
  "o3-mini": { input: 1.1, output: 4.4, cache_read: 0.55 },
  "o3": { input: 2, output: 8, cache_read: 0.5 },
  "o4-mini": { input: 1.1, output: 4.4, cache_read: 0.275 },
  "gemini-2.5-pro": { input: 1.25, output: 10, cache_read: 0.3125 },
  "gemini-2.5-flash": { input: 0.15, output: 0.6, cache_read: 0.0375 },
  "deepseek-reasoner": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-r1": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-chat": { input: 0.27, output: 1.1, cache_read: 0.07 },
  "deepseek-v3": { input: 0.27, output: 1.1, cache_read: 0.07 }
};
var PRICING_NOTE = "Costs are reference list-price estimates (USD), not authoritative provider bills. Unverified models remain unpriced (usd: null); override rates via CRAFT_PRICING_FILE or ~/.craft/pricing.json.";
function nonNegativeRate(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
}
function readPricing(env) {
  const builtIn = { table: DEFAULT_PRICING_TABLE, info: { source: "built-in", path: null, note: PRICING_NOTE } };
  const customPath = env.CRAFT_PRICING_FILE || path6.join(os2.homedir(), ".craft", "pricing.json");
  try {
    if (!fs5.existsSync(customPath)) return builtIn;
    const raw = JSON.parse(fs5.readFileSync(customPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return builtIn;
    const custom = /* @__PURE__ */ Object.create(null);
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const rec = v;
      const input = nonNegativeRate(rec.input);
      const output = nonNegativeRate(rec.output);
      if (input === void 0 || output === void 0) continue;
      if (["cache_read", "cache_write", "reasoning"].some((key) => key in rec && nonNegativeRate(rec[key]) === void 0)) continue;
      const cacheRead = nonNegativeRate(rec.cache_read);
      const cacheWrite = nonNegativeRate(rec.cache_write);
      const reasoning = nonNegativeRate(rec.reasoning);
      custom[k.trim().toLowerCase()] = {
        input,
        output,
        ...cacheRead !== void 0 ? { cache_read: cacheRead } : {},
        ...cacheWrite !== void 0 ? { cache_write: cacheWrite } : {},
        ...reasoning !== void 0 ? { reasoning } : {},
        ...typeof rec.effective_from === "string" ? { effective_from: rec.effective_from } : {},
        ...typeof rec.source === "string" ? { source: rec.source } : {}
      };
    }
    const entries = Object.values(custom);
    if (!entries.length) return builtIn;
    const [effective_from] = entries.map((entry) => entry.effective_from).filter(Boolean).sort();
    return {
      table: { ...DEFAULT_PRICING_TABLE, ...custom },
      info: { source: "custom-file", path: customPath, note: PRICING_NOTE, ...effective_from ? { effective_from } : {} }
    };
  } catch {
    return builtIn;
  }
}
function isVersionSuffix(key, suffix) {
  if (/^-v\d+(?:\.\d+)*$/u.test(suffix)) return true;
  if (/^\.\d+$/u.test(suffix)) return !/^(?:gpt|gemini)-/u.test(key);
  const date = suffix.replace(/^-(\d{4})(\d{2})(\d{2})$/u, "-$1-$2-$3");
  if (!/^-\d{4}-\d{2}(?:-\d{2})?$/u.test(date)) return false;
  const parsed = new Date(date.slice(1));
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date.slice(1));
}
function matchModelPrice(model, table) {
  const normalized = normalizeModel(model).toLowerCase().replace(/^(?:anthropic|openai|google)\//u, "");
  if (!normalized || normalized === "(unknown)") return null;
  if (Object.hasOwn(table, normalized)) return { key: normalized, price: table[normalized] };
  let bestKey = null;
  for (const key of Object.keys(table)) {
    const k = key.toLowerCase();
    if (!normalized.startsWith(k) || !isVersionSuffix(k, normalized.slice(k.length))) continue;
    if (!bestKey || k.length > bestKey.length) bestKey = key;
  }
  return bestKey ? { key: bestKey, price: table[bestKey] } : null;
}
function estimateRequest(row, table) {
  const normalized = normalizeTokens(row);
  const hit = matchModelPrice(row.model, table);
  const unknown = { normalized, estimatedUsd: null, matched: hit?.key ?? null, estimateState: "unknown" };
  if (!hit) return unknown;
  const p = hit.price;
  const t = normalized;
  let micros = null;
  function charge(tokens, rate) {
    if (tokens !== null) micros = (micros ?? 0) + tokens * rate;
  }
  const inclusive = row.host !== "claude" && row.inputKind !== "separate" && t.total_input_tokens !== null;
  let remaining = inclusive ? t.total_input_tokens : Infinity;
  for (const [tokens, rate] of [
    [t.cache_read_tokens, p.cache_read ?? p.input * 0.25],
    [t.cache_write_tokens, p.cache_write ?? p.input * 1.25]
  ]) {
    if (tokens === null) continue;
    const billed = Math.min(tokens, remaining);
    charge(billed, rate);
    remaining -= billed;
  }
  charge(inclusive ? remaining : t.uncached_input_tokens, p.input);
  const output = t.total_output_tokens;
  const reasoning = t.reasoning_tokens === null ? null : Math.min(output ?? Infinity, t.reasoning_tokens);
  charge(reasoning, p.reasoning ?? p.output);
  charge(output === null ? t.visible_output_tokens : reasoning === null ? output : output - reasoning, p.output);
  if (micros === null || !Number.isFinite(micros)) return unknown;
  const estimateState = t.total_tokens === null || t.uncached_input_tokens === null || p.reasoning !== void 0 && t.visible_output_tokens === null ? "partial" : "known";
  return { normalized, matched: hit.key, estimatedUsd: micros / 1e6, estimateState };
}
function requestCostEvidence(row, table = DEFAULT_PRICING_TABLE) {
  const requestHash = createHash7("sha256").update(JSON.stringify([row.host, row.id])).digest("hex");
  return {
    requestHash,
    host: row.host,
    model: row.model,
    at: row.at,
    raw: rawTokens(row.usage),
    ...providerEvidence(row),
    timing: requestTiming(row),
    attribution: row.attribution ?? null,
    ...estimateRequest(row, table)
  };
}

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";
function loadPriceHistory(file) {
  if (!file) return [];
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 1048576) throw new Error("Invalid pricing archive");
  const history = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(history) || !history.length || history.length > 512) throw new Error("Expected 1..512 snapshots");
  let previous = "";
  const allowed = /* @__PURE__ */ new Set(["input", "output", "cache_read", "cache_write", "reasoning"]);
  return history.map(({ effective, rates }) => {
    if (new Date(effective).toISOString() !== effective || effective <= previous) throw new Error("Expected increasing UTC instants");
    previous = effective;
    if (!rates || typeof rates !== "object" || Array.isArray(rates)) throw new Error("Invalid rates");
    for (const [key, value] of Object.entries(rates)) {
      if (!/^[a-z0-9][a-z0-9._-]*$/u.test(key) || !Object.hasOwn(value, "input") || !Object.hasOwn(value, "output")) {
        throw new Error("Invalid model price");
      }
      for (const [metric, price] of Object.entries(value)) {
        if (metric === "effective_from" || metric === "source") {
          if (typeof price !== "string") throw new Error("Invalid rate metadata");
          continue;
        }
        if (!allowed.has(metric) || typeof price !== "number" || !Number.isFinite(price) || price < 0) throw new Error("Invalid rate");
      }
    }
    return { effective, rates };
  });
}

// craft-usage/aggregate.ts
var CRAFT_CONTEXT2 = "craft-context";
var CRAFT_CODEBASE2 = "craft-codebase";
var CRAFT_SUPER_CODE2 = "craft-super-code";
function attributedTo(record, identity) {
  if (record.plugins) return record.plugins.includes(identity);
  return record.plugin === identity;
}
var METRIC_KEYS = [
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "reasoning_tokens"
];
function emptyTotals() {
  return {
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    reasoning_tokens: null
  };
}
function addUsage(totals, usage) {
  for (const key of METRIC_KEYS) {
    const value = usage[key];
    if (value === void 0) continue;
    totals[key] = (totals[key] ?? 0) + value;
  }
  return totals;
}
function mergeClaudeUsage(group) {
  const usage = { ...group[0].usage };
  if (group.length > 1) for (const key of METRIC_KEYS) {
    const values = new Set(group.map((block) => block.usage[key]).filter((v) => v !== void 0));
    if (values.size === 1) usage[key] = values.values().next().value;
    else if (values.size > 1) delete usage[key];
  }
  return usage;
}
function dedupeClaude(blocks) {
  const groups = /* @__PURE__ */ new Map();
  for (const block of blocks) {
    const group = groups.get(block.id);
    if (group) group.push(block);
    else groups.set(block.id, [block]);
  }
  const records = [];
  for (const [id, group] of groups) {
    let first = group[0];
    for (const block of group) if (Date.parse(block.at) < Date.parse(first.at)) first = block;
    const plugin = group.find((block) => block.plugin)?.plugin;
    const buckets = /* @__PURE__ */ new Set();
    for (const block of group) for (const bucket of block.craftBuckets ?? []) buckets.add(bucket);
    if (plugin === CRAFT_CONTEXT2 || plugin === CRAFT_CODEBASE2 || plugin === CRAFT_SUPER_CODE2) buckets.add(plugin);
    if (buckets.size === 0 && plugin) buckets.add(plugin);
    const record = {
      host: "claude",
      id,
      at: first.at,
      model: first.model,
      usage: mergeClaudeUsage(group),
      ...attributionFor(group)
    };
    if (first.logRole && group.every((b) => b.logRole === first.logRole)) record.logRole = first.logRole;
    if (plugin) record.plugin = plugin;
    if (buckets.size > 0) record.plugins = [...buckets];
    records.push(record);
  }
  return records;
}
function attributionFor(group) {
  const fields2 = /* @__PURE__ */ new Map();
  for (const block of group) {
    for (const [key, value] of Object.entries(requestMetadata({ ...block }))) {
      const values = fields2.get(key) ?? /* @__PURE__ */ new Set();
      values.add(JSON.stringify(value));
      fields2.set(key, values);
    }
  }
  const result = {};
  for (const [key, values] of fields2) if (values.size === 1) result[key] = JSON.parse([...values][0]);
  return requestMetadata(result);
}
function dedupeCodex(blocks) {
  const seen = /* @__PURE__ */ new Map();
  for (const block of blocks) {
    const group = seen.get(block.id) ?? [];
    group.push(block);
    seen.set(block.id, group);
  }
  const records = [];
  for (const [id, group] of seen) {
    const block = group[0];
    const record = {
      host: "codex",
      id,
      at: block.at,
      model: block.model,
      usage: block.usage,
      ...attributionFor(group)
    };
    const typedBuckets = block.craftBuckets ?? [];
    const buckets = new Set(typedBuckets);
    if (buckets.size === 0) {
      if (block.craftCodebaseTurn) buckets.add(CRAFT_CODEBASE2);
      if (block.craftTurn) buckets.add(CRAFT_CONTEXT2);
    }
    if (buckets.size > 0) record.plugins = [...buckets];
    if (buckets.has(CRAFT_CONTEXT2)) record.plugin = CRAFT_CONTEXT2;
    else if (buckets.has(CRAFT_CODEBASE2)) record.plugin = CRAFT_CODEBASE2;
    records.push(record);
  }
  return records;
}
function bucketKey(iso, tzOffsetMinutes, granularity) {
  const local = new Date(Date.parse(iso) - tzOffsetMinutes * 6e4).toISOString();
  return granularity === "day" ? local.slice(0, 10) : `${local.slice(0, 10)}T${local.slice(11, 13)}`;
}
function addToTokenRow(rows, bucket, model, usage) {
  const existing = rows.find((row) => row.bucket === bucket && row.model === model);
  if (existing) {
    addUsage(existing.tokens, usage);
    existing.requests += 1;
    return;
  }
  rows.push({ bucket, model, requests: 1, tokens: addUsage(emptyTotals(), usage) });
}
function aggregateOverview(records, options) {
  const rows = [];
  for (const record of records) {
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftContext(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_CONTEXT2)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftCodebase(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_CODEBASE2)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftSuperCode(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_SUPER_CODE2)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}

// craft-usage/task.ts
function deliveryBudget(env) {
  if (env.SC_TOKEN_LIMIT === void 0) return void 0;
  const tokenLimit = Number(env.SC_TOKEN_LIMIT);
  if (!Number.isSafeInteger(tokenLimit) || tokenLimit <= 0) throw Error("Invalid SC_TOKEN_LIMIT");
  const used = Number(env.SC_TOKEN_USED);
  if (!env.SC_TOKEN_USED?.trim() || !Number.isSafeInteger(used) || used < 0) return { tokenLimit, used: null, state: "unknown" };
  return { tokenLimit, used, state: used >= tokenLimit ? "reached" : "within" };
}
function reconcileTask(task, records, links, pricing = DEFAULT_PRICING_TABLE, historyFile, tokenLimit) {
  if (tokenLimit !== void 0 && (!Number.isSafeInteger(tokenLimit) || tokenLimit <= 0)) throw Error("Invalid token limit");
  const history = loadPriceHistory(historyFile);
  const ledger = !Array.isArray(links) && links ? links : void 0;
  if (ledger) {
    if (ledger.schema !== "craft.requests.v1" || ledger.task !== task || ledger.closed !== true || !Array.isArray(ledger.requests) || !ledger.requests.length) throw Error("Expected closed request list");
    links = ledger.requests;
  }
  if (!task || !Array.isArray(links)) throw new Error("Expected task ID and request links");
  const key = (host, id) => JSON.stringify([host, id]);
  const index = /* @__PURE__ */ new Map();
  for (const row of records) {
    const id = key(row.host, row.id);
    const prior = index.get(id);
    if (prior && (prior.model !== row.model || history.length && prior.at !== row.at || JSON.stringify(prior.usage) !== JSON.stringify(row.usage))) {
      throw new Error("Conflicting request usage");
    }
    index.set(id, row);
  }
  const declared = /* @__PURE__ */ new Map();
  let billed = 0;
  if (ledger) {
    for (const item of links) {
      const id = key(item.host, item.id);
      if (item.task !== task || declared.has(id) || !Number.isSafeInteger(item.usdMicros) || item.usdMicros < 0 || !Number.isSafeInteger(billed + item.usdMicros)) throw Error("Invalid request bill");
      billed += item.usdMicros;
      declared.set(id, item.usdMicros);
    }
  }
  const hosts = /* @__PURE__ */ new Map();
  let priced = 0;
  let estimate = 0;
  const versions = /* @__PURE__ */ new Map();
  const unassignedTokens = emptyTotals();
  const reworkTokens = emptyTotals();
  const assignments = /* @__PURE__ */ new Map();
  const selected = [];
  const requests = [];
  const automatic = records.filter((row) => row.attribution).map((row) => ({ id: row.id, host: row.host, ...row.attribution }));
  for (const link of [...automatic, ...links]) {
    if (!link || !["codex", "claude", "antigravity"].includes(link.host) || ![link.task, link.id, link.stage, link.agent].every((s) => typeof s === "string" && s.trim())) {
      throw new Error("Invalid request link");
    }
    const id = key(link.host, link.id);
    const previous = assignments.get(id);
    if (link.retry !== void 0 && count(link.retry) === null) throw Error("Invalid retry");
    const retry = link.retry ?? previous?.retry;
    const value = { task: link.task, stage: link.stage, agent: link.agent, ...retry !== void 0 && { retry } };
    if (previous && (previous.task !== link.task || previous.stage !== link.stage || previous.agent !== link.agent || previous.retry !== void 0 && previous.retry !== retry)) {
      throw new Error("Conflicting request attribution");
    }
    assignments.set(id, value);
  }
  for (const [id, row] of index) if (!assignments.has(id)) addUsage(unassignedTokens, row.usage);
  const tokens = emptyTotals();
  const models = /* @__PURE__ */ new Map();
  const stages2 = /* @__PURE__ */ new Map();
  const agents = /* @__PURE__ */ new Map();
  let complete = Boolean(ledger);
  let matched = 0;
  let missing = 0;
  for (const [id, link] of assignments) {
    if (link.task !== task) continue;
    const row = index.get(id);
    if (!row) {
      missing++;
      continue;
    }
    if (!declared.has(id) || ![row.usage.input_tokens, row.usage.output_tokens].every((n) => Number.isSafeInteger(n) && n >= 0)) complete = false;
    matched++;
    const snapshot = history.findLast((item) => Date.parse(item.effective) <= Date.parse(row.at));
    const version = snapshot?.effective ?? (history.length ? "unknown" : "current");
    const rates = snapshot?.rates ?? (history.length ? {} : pricing);
    const group = versions.get(version) ?? { requests: 0, priced: 0, rates: /* @__PURE__ */ new Map() };
    versions.set(version, group);
    group.requests++;
    selected.push(row);
    const cost = requestCostEvidence({ ...row, attribution: link }, rates);
    const micros = declared.get(id);
    requests.push({ ...cost, priceVersion: version, usdMicros: micros ?? null, actualUsd: micros === void 0 ? null : micros / 1e6 });
    if (cost.matched !== null) group.rates.set(cost.matched, rates[cost.matched]);
    if (link.stage === "rework") addUsage(reworkTokens, row.usage);
    if (cost.estimatedUsd !== null) {
      group.priced++;
      estimate += cost.estimatedUsd;
      priced++;
    }
    models.set(row.model, addUsage(models.get(row.model) ?? emptyTotals(), row.usage));
    hosts.set(row.host, addUsage(hosts.get(row.host) ?? emptyTotals(), row.usage));
    addUsage(tokens, row.usage);
    stages2.set(link.stage, addUsage(stages2.get(link.stage) ?? emptyTotals(), row.usage));
    agents.set(link.agent, addUsage(agents.get(link.agent) ?? emptyTotals(), row.usage));
  }
  const observedCoverage = matched ? "partial" : "unknown";
  const metering = summarizeMetering(selected, missing);
  const { value: normalizedTotal, observed: observedLowerBound } = metering.total_tokens;
  const inputOutput = matched && selected.every((r) => count(r.usage.input_tokens) !== null && count(r.usage.output_tokens) !== null) ? tokens.input_tokens + tokens.output_tokens : null;
  const withCacheRead = inputOutput !== null && selected.every((r) => count(r.usage.cache_read_tokens) !== null) ? inputOutput + tokens.cache_read_tokens : null;
  const budgetTokens = { inputOutput, withCacheRead };
  let state = "unknown";
  if (tokenLimit === void 0) state = "disabled";
  else if (observedLowerBound !== null && observedLowerBound >= tokenLimit) state = "reached";
  else if (complete && normalizedTotal !== null) state = "within";
  const closed = complete && !missing;
  const rework = requests.filter((r) => r.attribution.stage === "rework");
  const retries = requests.filter((r) => r.attribution.retry !== void 0 && r.attribution.retry > 0);
  function costs(rows) {
    const estimates = rows.flatMap((r) => r.estimatedUsd === null ? [] : [r.estimatedUsd]);
    return {
      requests: rows.length,
      estimatedUsd: estimates.length ? estimates.reduce((a, b) => a + b) : null,
      estimateState: !estimates.length ? "unknown" : rows.every((r) => r.estimateState === "known") ? "known" : "partial",
      actualUsd: closed && rows.length ? rows.reduce((n, r) => n + r.usdMicros, 0) / 1e6 : null
    };
  }
  function breakdown(key2) {
    const groups = Map.groupBy(requests, (r) => r.attribution[key2] ?? "unknown");
    return Object.fromEntries([...groups].map(([label, rows]) => [label, costs(rows)]));
  }
  const diagnostics = {
    advisory: true,
    byStage: breakdown("stage"),
    byAgent: breakdown("agent"),
    byRetry: breakdown("retry"),
    rework: costs(rework),
    retries: costs(retries),
    reworkOrRetry: costs([.../* @__PURE__ */ new Set([...rework, ...retries])]),
    unknownRetries: requests.filter((r) => r.attribution.retry === void 0).length,
    unknownStage: requests.filter((r) => r.attribution.stage === "unknown").length,
    measuredDurations: requests.filter((r) => r.timing.kind === "measured").length
  };
  return {
    task,
    metering,
    requests,
    diagnostics,
    models: Object.fromEntries(models),
    budget: {
      state,
      advisory: true,
      enforced: false,
      tokenLimit,
      basis: "total_input_tokens+total_output_tokens",
      normalizedTotal,
      observedLowerBound,
      observedInputOutput: closed ? normalizedTotal : null,
      cache_read_tokens: tokens.cache_read_tokens,
      budgetTokens
    },
    matched,
    missing,
    tokens,
    hosts: Object.fromEntries(hosts),
    billing: {
      source: "local-api-pricing",
      rates: Object.fromEntries(versions.get("current")?.rates ?? []),
      versions: [...versions].map(([effective, group]) => ({
        effective,
        requests: group.requests,
        priced: group.priced,
        rates: Object.fromEntries(group.rates)
      })),
      tableDigest: createHash8("sha256").update(JSON.stringify(history.length ? history : pricing)).digest("hex"),
      estimateState: costs(requests).estimateState,
      estimatedUsd: priced ? Number(estimate.toFixed(12)) : null,
      actualUsd: complete && !missing ? billed / 1e6 : null,
      billSource: ledger ? "user-supplied-request-list" : null,
      billDigest: ledger ? createHash8("sha256").update(JSON.stringify(ledger)).digest("hex") : null,
      unpriced: matched - priced
    },
    stages: Object.fromEntries(stages2),
    agents: Object.fromEntries(agents),
    unassignedTokens,
    reworkTokens,
    unattributed: [...index.keys()].filter((id) => !assignments.has(id)).length,
    coverageScope: ledger ? "declared-requests" : "observed-logs",
    coverage: complete && !missing ? "complete" : observedCoverage
  };
}

// craft-usage/latest.ts
import fs6 from "node:fs";
import path7 from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, lstat as lstat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
function resolveAntigravityLogRoots(env = process.env) {
  if (env.ANTIGRAVITY_DATA_DIR) {
    return [join2(env.ANTIGRAVITY_DATA_DIR, "brain")];
  }
  const gemini = join2(homedir2(), ".gemini");
  return [
    join2(gemini, "antigravity-cli", "brain"),
    join2(gemini, "antigravity", "brain"),
    join2(gemini, "antigravity-ide", "brain")
  ];
}
function detectPluginBucket(obj) {
  const structuredParts = [];
  for (const key of ["tool_name", "toolName", "name", "plugin", "skill", "server", "command", "cmd", "path"]) {
    const val = obj[key];
    if (typeof val === "string" && val) structuredParts.push(val);
  }
  for (const nestedKey of ["tool_call", "toolCall", "tool_input", "args", "metadata"]) {
    const nested = obj[nestedKey];
    if (nested && typeof nested === "object") structuredParts.push(JSON.stringify(nested));
  }
  const structured = structuredParts.join(" ");
  if (/\bcraft-cb(?:\.mjs)?\b|craft_codebase|craft-codebase/iu.test(structured)) return "craft-codebase";
  if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff|clarify)(?:\.mjs)?\b|craft-super-code/iu.test(structured)) return "craft-super-code";
  if (/\bcraft-ctx(?:\.mjs)?\b|craft_context|craft-context/iu.test(structured)) return "craft-context";
  const content = typeof obj.content === "string" ? obj.content : "";
  if (content) {
    if (/\bcraft-cb(?:\.mjs)?\b/iu.test(content)) return "craft-codebase";
    if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff)(?:\.mjs)?\b/iu.test(content)) return "craft-super-code";
    if (/\bcraft-ctx(?:\.mjs)?\b/iu.test(content)) return "craft-context";
  }
  return null;
}
function asNum(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : void 0;
}
function extractUsage(raw) {
  const nested = raw.usage && typeof raw.usage === "object" ? raw.usage : raw.usageMetadata;
  const src = nested && typeof nested === "object" ? nested : raw;
  const inputTokens = asNum(src.input_tokens ?? src.promptTokenCount);
  const outputTokens = asNum(src.output_tokens ?? src.candidatesTokenCount);
  const cacheReadTokens = asNum(src.cache_read_tokens ?? src.cachedContentTokenCount ?? src.cache_read_input_tokens);
  const cacheWriteTokens = asNum(src.cache_write_tokens ?? src.cache_creation_input_tokens);
  const reasoningTokens = asNum(src.reasoning_tokens ?? src.thoughtsTokenCount);
  const usage = {
    ...inputTokens !== void 0 ? { input_tokens: inputTokens } : {},
    ...outputTokens !== void 0 ? { output_tokens: outputTokens } : {},
    ...cacheReadTokens !== void 0 ? { cache_read_tokens: cacheReadTokens } : {},
    ...cacheWriteTokens !== void 0 ? { cache_write_tokens: cacheWriteTokens } : {},
    ...reasoningTokens !== void 0 ? { reasoning_tokens: reasoningTokens } : {}
  };
  if (!Object.keys(usage).length) return null;
  if (src === raw && (raw.type === "PLANNER_RESPONSE" || raw.type === "CHECKPOINT") && raw.input_tokens != null) {
    return { usage, inputKind: "separate" };
  }
  return src.output_tokens == null && src.candidatesTokenCount != null ? { usage, outputKind: "visible" } : { usage };
}
function parseAntigravityLines(lines, conversationId = "", fallbackAt = (/* @__PURE__ */ new Date(0)).toISOString()) {
  const usageById = /* @__PURE__ */ new Map();
  const contextCosts = [];
  const instructions = [];
  const idPrefix = conversationId ? `agy-${conversationId}` : "agy";
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]?.trim();
    if (!rawLine) continue;
    let obj;
    try {
      const parsed = JSON.parse(rawLine);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      obj = parsed;
    } catch {
      continue;
    }
    const at = typeof obj.created_at === "string" ? obj.created_at : typeof obj.timestamp === "string" ? obj.timestamp : typeof obj.at === "string" ? obj.at : fallbackAt;
    const bucket = detectPluginBucket(obj);
    if (obj.type === "instruction" && typeof obj.path === "string") {
      const chars = asNum(obj.chars) ?? (typeof obj.content === "string" ? obj.content.length : 0);
      instructions.push({
        host: "antigravity",
        at,
        path: obj.path,
        kind: typeof obj.kind === "string" ? obj.kind : "Skills",
        chars
      });
      continue;
    }
    if ((obj.type === "tool_result" || obj.type === "command_result" || obj.type === "GENERIC") && bucket && !extractUsage(obj)) {
      const output = typeof obj.output === "string" ? obj.output : typeof obj.content === "string" ? obj.content : "";
      const chars = asNum(obj.chars) ?? output.length;
      if (chars > 0) {
        contextCosts.push({ host: "antigravity", at, kind: "tool_result", chars, plugin: bucket });
      }
      continue;
    }
    const usage = extractUsage(obj);
    if (usage) {
      const stepIdx = typeof obj.step_index === "number" ? obj.step_index : i;
      const id = typeof obj.id === "string" ? obj.id : typeof obj.response_id === "string" ? obj.response_id : `${idPrefix}-${stepIdx}`;
      const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : "(unknown)";
      if (!usageById.has(id)) {
        usageById.set(id, {
          host: "antigravity",
          id,
          at,
          model,
          ...usage,
          ...requestMetadata(obj),
          ...conversationId && { sessionKey: privateKey(conversationId) },
          ...bucket ? { plugin: bucket, plugins: [bucket] } : {}
        });
      }
    }
  }
  return {
    usage: [...usageById.values()],
    contextCosts,
    instructions
  };
}
async function readAntigravityLogs(roots, range) {
  const fromMs = range?.from ? Date.parse(range.from) : void 0;
  const allUsage = [];
  const allCosts = [];
  const allInstructions = [];
  const unavailable = [];
  for (const root of roots) {
    let entries;
    try {
      entries = await readdir2(root, { withFileTypes: true });
    } catch (error) {
      unavailable.push({ host: "antigravity", path: root, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const convId = entry.name;
      const generated = join2(root, convId, ".system_generated");
      const logs = join2(generated, "logs");
      const logPath = join2(logs, "transcript.jsonl");
      try {
        if (!(await lstat2(generated)).isDirectory() || !(await lstat2(logs)).isDirectory()) throw Error("Invalid log directory");
        const st = await lstat2(logPath);
        if (!st.isFile() || st.nlink !== 1) throw Error("Invalid transcript");
        if (fromMs !== void 0 && st.mtimeMs < fromMs - 864e5) continue;
        const content = await readFile2(logPath, "utf8");
        const parsed = parseAntigravityLines(content.split(/\r?\n/u), convId, new Date(st.mtimeMs).toISOString());
        allUsage.push(...parsed.usage);
        allCosts.push(...parsed.contextCosts);
        allInstructions.push(...parsed.instructions);
      } catch (error) {
        if (error.code !== "ENOENT") {
          unavailable.push({ host: "antigravity", path: logPath, reason: String(error) });
        }
      }
    }
  }
  return {
    parsed: { usage: allUsage, contextCosts: allCosts, instructions: allInstructions },
    unavailable
  };
}

// craft-usage/latest.ts
function inspect(file, project2) {
  const fd = fs6.openSync(file, "r");
  try {
    const { size, mtimeMs } = fs6.fstatSync(fd);
    const chunk = 65536;
    const offsets = size > chunk ? [0, Math.max(chunk, size - chunk)] : [0];
    let valid2 = false, matched = !project2, time = 0;
    for (const pos of offsets) {
      const buf = Buffer.alloc(chunk);
      const lines = buf.toString("utf8", 0, fs6.readSync(fd, buf, 0, chunk, pos)).split("\n");
      for (const line of lines) {
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (!obj || !(obj.type || obj.message || obj.stepType)) continue;
        valid2 = true;
        const cwd = obj.cwd ?? obj.payload?.cwd;
        if (project2 && typeof cwd === "string" && path7.resolve(project2) === path7.resolve(cwd)) matched = true;
        const timestamp = obj.timestamp ?? obj.createdAt;
        const t = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
        if (Number.isFinite(t)) time = Math.max(time, t);
      }
    }
    if (valid2 && matched) return { file, time: time || mtimeMs, source: time ? "event" : "mtime" };
  } finally {
    fs6.closeSync(fd);
  }
}
function findLatestSessionFile(host, env = process.env, project2) {
  const roots = { ...resolveHostLogRoots(env), antigravity: resolveAntigravityLogRoots(env) };
  let latest;
  for (const [name, dirs] of Object.entries(roots)) {
    if (host !== "all" && host !== name) continue;
    const stack = [...dirs];
    while (stack.length) {
      const dir = stack.pop();
      if (!fs6.existsSync(dir)) continue;
      for (const item of fs6.readdirSync(dir, { withFileTypes: true })) {
        const file = path7.join(dir, item.name);
        if (item.isDirectory()) stack.push(file);
        if (!item.isFile() || !item.name.endsWith(".jsonl") || name === "antigravity" && item.name !== "transcript.jsonl") continue;
        const candidate = inspect(file, project2);
        if (candidate && (!latest || candidate.time > latest.time)) latest = candidate;
      }
    }
  }
  return latest;
}

// craft-usage/cli.ts
import fs10 from "node:fs";
import path11 from "node:path";
import { fileURLToPath } from "node:url";

// craft-usage/session-audit.ts
import { createHash as createHash9 } from "node:crypto";
import fs7 from "node:fs";
import path8 from "node:path";
var SUBAGENT_TOOL_RE = /\b(?:spawn_agent|invoke_subagent|agent|task)\b/iu;
var TRUNCATED_RE = /Warning: truncated output|output was truncated|\[diff truncated/iu;
var HOOK_SIGNAL_RE = /\[craft-context\]|Super Code (?:stop-gate|write-guard|bash-guard)|\[craft-slim\]|PreInvocation hook|Stop hook blocked/u;
function toNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}
function toStr(val) {
  return typeof val === "string" ? val : "";
}
function auditSessionContent(raw, fileLabel = "(memory)") {
  const lines = raw.split(/\r?\n/u).filter((l) => l.trim().length > 0);
  let host = "unknown";
  let toolCalls = 0;
  let repeatedInjections = 0;
  let repeatedCalls = 0;
  let repeatedDelegations = 0;
  let expansionRequests = 0;
  let repeatedReads = 0;
  let readRequests = 0;
  const readCalls = /* @__PURE__ */ new Map();
  let repeatedSearches = 0;
  let repeatedOutputs = 0;
  let repeatedChars = 0;
  let failedOutputs = 0;
  const fingerprints = /* @__PURE__ */ new Set();
  const repeated = (category, item) => {
    const key = createHash9("sha256").update(JSON.stringify([category, item])).digest("hex");
    if (fingerprints.has(key)) return true;
    fingerprints.add(key);
    return false;
  };
  const calls = /* @__PURE__ */ new Map();
  let repeatedFailures = 0;
  let unattributedFailures = 0;
  const track = (name, input, id, agent) => {
    const reading = /^(read|read_file|readfile)$/iu.test(name);
    if (reading) readRequests++;
    if (id) {
      const fingerprint = name && input ? createHash9("sha256").update(JSON.stringify([name, input])).digest("hex") : "";
      if (calls.has(id)) readCalls.delete(id);
      else if (reading && fingerprint) readCalls.set(id, { key: fingerprint });
      unattributedFailures += calls.get(id)?.matchedFailures ?? 0;
      calls.set(id, calls.has(id) ? null : { fingerprint, agent, matchedFailures: 0 });
    }
    if (/^(?:exec_command|bash|shell|run_command)$/iu.test(name) && /\bcraft-slim(?:\.mjs)?\s+[^\n]{0,256}--expand\b/u.test(JSON.stringify(input))) expansionRequests++;
    if (name && input && repeated("call", [name, input])) {
      repeatedCalls++;
      if (agent) repeatedDelegations++;
      if (reading) repeatedReads++;
      if (/^(grep|search|glob|web_search|search_file)$/i.test(name)) repeatedSearches++;
    }
  };
  const output = (value, id, result) => {
    const call = calls.get(id);
    if (call?.agent && typeof result.adopted === "boolean") {
      if (call.decision === void 0) call.decision = result.adopted;
      else if (call.decision !== result.adopted) call.decision = null;
    }
    if (value.length > 2e3 && repeated("output", value)) {
      repeatedOutputs++;
      repeatedChars += value.length;
    }
    const failed = result.is_error === true || /^(?:error:|exit code [1-9]|fatal:)/im.test(value);
    const reading = readCalls.get(id);
    if (reading) {
      if (reading.digest || failed || !value || TRUNCATED_RE.test(value)) readCalls.delete(id);
      else {
        reading.bytes = Buffer.byteLength(value);
        reading.digest = createHash9("sha256").update(value).digest("hex");
      }
    }
    if (failed) {
      failedOutputs++;
      if (!call?.fingerprint || !value) unattributedFailures++;
      else {
        call.matchedFailures++;
        if (!call.failure) call.failure = createHash9("sha256").update(value).digest("hex");
      }
    }
  };
  let subagentCalls = 0;
  let compactions = 0;
  let truncatedOutputs = 0, unmarked = 0;
  let hookEvents = 0;
  let peakTokens = 0;
  let contextWindow = 2e5;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalAllTokens = 0;
  let turnIndex = 0;
  let prevTurnHitRate = null;
  const cacheBreaks = [];
  const promptBuckets = [];
  const subagentTypes = /* @__PURE__ */ Object.create(null);
  const currentPrompt = () => {
    if (!promptBuckets.length) promptBuckets.push({ promptIndex: 1, preview: "(initial turn)", totalTokens: 0 });
    return promptBuckets[promptBuckets.length - 1];
  };
  const claudeTurns = /* @__PURE__ */ new Map();
  let completeCache = true;
  const recordTurnUsage = (uncachedInput, cachedInput, totalTurnTokens, prompt = currentPrompt(), measured2 = true) => {
    totalInput += uncachedInput;
    totalCacheRead += cachedInput;
    peakTokens = Math.max(peakTokens, totalTurnTokens);
    turnIndex += 1;
    totalAllTokens += totalTurnTokens;
    const denom = uncachedInput + cachedInput;
    if (!measured2) {
      completeCache = false;
      prevTurnHitRate = null;
    } else if (denom >= 2e3) {
      const hitPct = Number((cachedInput / denom * 100).toFixed(1));
      if (prevTurnHitRate !== null && prevTurnHitRate >= 70 && hitPct < prevTurnHitRate - 25) {
        cacheBreaks.push({
          turnIndex,
          hitRatePct: hitPct,
          previousHitRatePct: prevTurnHitRate,
          uncachedInputTokens: uncachedInput
        });
      }
      prevTurnHitRate = hitPct;
    }
    prompt.totalTokens += totalTurnTokens;
  };
  const trackSubagentType = (rawName, extra) => {
    const name = extra || rawName;
    const key = /^[\w.-]{1,60}$/u.test(name) ? name : "subagent";
    subagentTypes[key] = { calls: (subagentTypes[key]?.calls ?? 0) + 1, tokens: null };
  };
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== "object") continue;
    const injection = toStr(obj.additionalContext) || toStr(obj.hookSpecificOutput?.additionalContext);
    if (injection && repeated("injection", injection)) repeatedInjections++;
    const type = toStr(obj.type);
    const payload = obj.payload && typeof obj.payload === "object" ? obj.payload : null;
    const payloadType = toStr(payload?.type);
    if (host === "unknown") {
      if (type === "session_meta" || type === "token_usage_record" || payloadType === "token_count") host = "codex";
      else if (type === "PLANNER_RESPONSE" || type === "USER_INPUT") host = "antigravity";
      else if (obj.message && typeof obj.message === "object") host = "claude";
    }
    const message = obj.message;
    if ((type === "USER_INPUT" || type === "user" || message?.role === "user") && !automatedRow(obj)) {
      const content = obj.text ?? obj.content ?? message?.content;
      const text2 = Array.isArray(content) ? content.filter((b) => b?.type === "text").map((b) => toStr(b.text)).join(" ") : toStr(content);
      const userText = type === "USER_INPUT" ? text2 : claudeUserText(text2.trim());
      if (userText.trim() && !userText.startsWith("<CONTEXT_SUMMARY>")) {
        promptBuckets.push({
          promptIndex: promptBuckets.length + 1,
          preview: "[prompt " + userText.length + " chars]",
          totalTokens: 0
        });
      }
    }
    if (type === "compacted" || type === "system" && obj.subtype === "compact_boundary" || toStr(obj.content).includes("<CONTEXT_SUMMARY>")) {
      compactions += 1;
    }
    if (payloadType === "token_count" && payload?.info && typeof payload.info === "object") {
      const info = payload.info;
      const last = info.last_token_usage && typeof info.last_token_usage === "object" ? info.last_token_usage : {};
      const tot = toNum(last.total_tokens);
      const inp = toNum(last.input_tokens);
      const cached = toNum(last.cached_input_tokens);
      const win = toNum(info.model_context_window);
      if (win > 0) contextWindow = win;
      if (info.last_token_usage) recordTurnUsage(
        Math.max(0, inp - cached),
        cached,
        tot,
        currentPrompt(),
        Number.isSafeInteger(last.input_tokens) && Number.isSafeInteger(last.cached_input_tokens) && cached >= 0 && inp >= cached
      );
    } else if (typeof obj.input_tokens === "number" || typeof obj.cache_read_tokens === "number") {
      const inp = toNum(obj.input_tokens) + toNum(obj.cache_write_tokens);
      const cached = toNum(obj.cache_read_tokens);
      recordTurnUsage(
        inp,
        cached,
        inp + cached + toNum(obj.output_tokens),
        currentPrompt(),
        Number.isSafeInteger(obj.input_tokens) && Number.isSafeInteger(obj.cache_read_tokens) && cached >= 0 && inp >= 0
      );
    } else if (message && message.model !== "<synthetic>") {
      const usage = claudeUsage(message.usage);
      if (usage) {
        const key = claudeRequestId(obj, message) ?? claudeTurns.size;
        const turn = claudeTurns.get(key);
        if (turn) turn.blocks.push({ usage });
        else claudeTurns.set(key, { prompt: currentPrompt(), blocks: [{ usage }] });
      }
    }
    if (payloadType === "function_call" || payloadType === "custom_tool_call") {
      toolCalls += 1;
      const toolName = toStr(payload?.name);
      const bodyStr = toStr(payload?.input) || toStr(payload?.arguments);
      const agent = SUBAGENT_TOOL_RE.test(toolName) || /spawn_agent\(/u.test(bodyStr);
      track(toolName, bodyStr, toStr(payload.call_id), agent);
      if (agent) {
        subagentCalls += 1;
        trackSubagentType(toolName);
      }
    } else if (Array.isArray(obj.tool_calls)) {
      for (const tc of obj.tool_calls) {
        toolCalls += 1;
        const name = toStr(tc?.name);
        track(name, tc?.args, toStr(tc?.id), SUBAGENT_TOOL_RE.test(name));
        if (SUBAGENT_TOOL_RE.test(name)) {
          subagentCalls += 1;
          const args = tc?.args && typeof tc.args === "object" ? tc.args : null;
          trackSubagentType(name, toStr(args?.TypeName) || toStr(args?.subagent_type));
        }
      }
    } else if (obj.message && typeof obj.message === "object") {
      const content = obj.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === "tool_result") output(toStr(block.content), toStr(block.tool_use_id), block);
          if (block?.type === "tool_use") {
            toolCalls += 1;
            const name = toStr(block.name);
            track(name, block.input, toStr(block.id), SUBAGENT_TOOL_RE.test(name));
            if (SUBAGENT_TOOL_RE.test(name)) {
              subagentCalls += 1;
              const inp = block.input && typeof block.input === "object" ? block.input : null;
              trackSubagentType(name, toStr(inp?.subagent_type) || toStr(inp?.TypeName));
            }
          }
        }
      }
    }
    const rawText = toStr(obj.content) || (payloadType.endsWith("_output") ? toStr(payload?.output) : "");
    if (payloadType.endsWith("_output")) output(rawText, toStr(payload.call_id), payload);
    else if (type === "TOOL_RESULT") output(rawText, toStr(obj.tool_call_id), obj);
    if (rawText) {
      if (TRUNCATED_RE.test(rawText)) {
        truncatedOutputs++;
        if (!rawText.includes("[craft-slim]")) unmarked++;
      }
      if (HOOK_SIGNAL_RE.test(rawText)) hookEvents += 1;
    }
  }
  for (const { prompt, blocks } of claudeTurns.values()) {
    const usage = mergeClaudeUsage(blocks);
    const input = toNum(usage.input_tokens) + toNum(usage.cache_write_tokens);
    const cached = toNum(usage.cache_read_tokens);
    recordTurnUsage(
      input,
      cached,
      input + cached + toNum(usage.output_tokens),
      prompt,
      usage.input_tokens !== void 0 && usage.cache_write_tokens !== void 0 && usage.cache_read_tokens !== void 0
    );
  }
  const peakUsagePct = Math.round(peakTokens / contextWindow * 100);
  const cacheDenom = totalInput + totalCacheRead;
  const cacheHitRatePct = completeCache && cacheDenom > 0 ? Number((totalCacheRead / cacheDenom * 100).toFixed(1)) : null;
  let subagentVerdict = "BALANCED";
  if (subagentCalls === 0 && (toolCalls >= 60 || compactions > 0 || peakUsagePct >= 75)) {
    subagentVerdict = "UNDERUSED";
  } else if (subagentCalls >= 4 && toolCalls <= 15) {
    subagentVerdict = "OVERUSED";
  }
  const topPrompts = promptBuckets.filter((b) => b.totalTokens > 0).map((b) => ({
    promptIndex: b.promptIndex,
    preview: b.preview,
    totalTokens: b.totalTokens,
    pctOfSession: totalAllTokens > 0 ? Number((b.totalTokens / totalAllTokens * 100).toFixed(1)) : 0
  })).sort((a, b) => b.totalTokens - a.totalTokens).slice(0, 10);
  const subagentResults = { adopted: 0, unused: 0, unknown: subagentCalls };
  for (const call of calls.values()) {
    if (call?.failure && repeated("failure", [call.fingerprint, call.failure])) repeatedFailures++;
    if (typeof call?.decision === "boolean") {
      subagentResults[call.decision ? "adopted" : "unused"]++;
      subagentResults.unknown--;
    }
  }
  const lastRead = /* @__PURE__ */ new Map();
  let measured = 0;
  let bytes = 0;
  let unchangedBytes = 0;
  for (const read2 of readCalls.values()) {
    if (!read2.digest) continue;
    measured++;
    bytes += read2.bytes;
    if (lastRead.get(read2.key) === read2.digest) unchangedBytes += read2.bytes;
    lastRead.set(read2.key, read2.digest);
  }
  const readEvidence = {
    requests: readRequests,
    measured,
    bytes,
    unchangedBytes,
    rate: measured === readRequests && bytes > 0 ? unchangedBytes / bytes : null
  };
  const recommendations = [];
  if (repeatedDelegations) recommendations.push(`${repeatedDelegations} repeated delegation requests. Compare the earlier agent evidence before dispatch.`);
  if (expansionRequests > 1) recommendations.push(`${expansionRequests} Slim expansion requests. Check omitted evidence and widen the initial selection.`);
  if (repeatedFailures) recommendations.push(repeatedFailures + " identical failed retries. Check prerequisites before retrying.");
  if (subagentResults.unused) recommendations.push(subagentResults.unused + " explicitly unused agent results. Review delegation scope.");
  if (repeatedInjections) recommendations.push(repeatedInjections + " repeated context injections. Check duplicate hooks.");
  if (repeatedCalls) recommendations.push(repeatedCalls + " identical requests including " + repeatedReads + " reads and " + repeatedSearches + " searches. Check changes before repeating.");
  if (repeatedOutputs) recommendations.push(repeatedChars + " repeated output characters. Reuse the earlier evidence or expand only changed lines.");
  if (failedOutputs > 1) recommendations.push(failedOutputs + " possible failures. Compare failure signatures before retrying.");
  if (unmarked) recommendations.push(`${unmarked} truncated outputs without [craft-slim] marker. Check hook activity.`);
  if (cacheHitRatePct !== null && cacheHitRatePct < 20) recommendations.push("Cache hit rate below 20%. Check prompt stability.");
  if (peakUsagePct >= 75 || compactions > 0) {
    recommendations.push(`Context peaked at ${peakUsagePct}% (${compactions} compactions): trigger craft-handoff.mjs rollover at 75% to avoid compaction dilution.`);
  }
  if (cacheDenom >= 5e3 && cacheHitRatePct !== null && cacheHitRatePct < 85) {
    recommendations.push(`Low prompt cache hit rate (${cacheHitRatePct}%, ${cacheBreaks.length} cache breaks): avoid mutating historical turns or prefix prompts mid-session.`);
  }
  if (subagentVerdict === "UNDERUSED") {
    recommendations.push("Subagents UNDERUSED signal: no calls observed in a long session. Delegate only independent work with a defined result.");
  } else if (subagentVerdict === "OVERUSED") {
    recommendations.push("Subagents OVERUSED signal: check repeated assignments and whether the results were used.");
  }
  if (truncatedOutputs >= 5) {
    recommendations.push(`${truncatedOutputs} truncated tool outputs detected: enable craft-slim and prefer craft-cb outline/read for large files.`);
  }
  if (host === "codex" && hookEvents === 0 && toolCalls >= 10) {
    recommendations.push("0 Craft hook signals detected in Codex: run /hooks inside Codex to trust installed plugin hooks.");
  }
  return {
    file: fileLabel,
    host,
    lines: lines.length,
    toolCalls,
    repeatedInjections,
    repeatedCalls,
    repeatedReads,
    readEvidence,
    repeatedDelegations,
    expansionRequests,
    repeatedSearches,
    repeatedOutputs,
    repeatedChars,
    failedOutputs,
    repeatedFailures,
    unattributedFailures,
    subagentResults,
    subagentCalls,
    compactions,
    truncatedOutputs,
    hookEvents,
    peakTokens,
    contextWindow,
    peakUsagePct,
    cacheHitRatePct,
    cacheBreaks: cacheBreaks.slice(0, 100),
    topPrompts,
    subagentTypes,
    subagentVerdict,
    recommendations
  };
}
function auditSessionFile(filePath) {
  const abs = path8.resolve(filePath);
  const raw = fs7.readFileSync(abs, "utf8");
  return auditSessionContent(raw, abs);
}
function formatSessionAudit(report) {
  const out = [
    `SESSION AUDIT | host=${report.host} | lines=${report.lines} | tools=${report.toolCalls} | subagents=${report.subagentCalls} (${report.subagentVerdict})`,
    `READS | measured=${report.readEvidence.measured}/${report.readEvidence.requests} unchanged_bytes=${report.readEvidence.unchangedBytes} bytes=${report.readEvidence.bytes} rate=${report.readEvidence.rate ?? "unknown"}`,
    `RESULTS | repeated_failures=${report.repeatedFailures} unattributed_failures=${report.unattributedFailures} agents_adopted=${report.subagentResults.adopted} agents_unused=${report.subagentResults.unused} agents_unknown=${report.subagentResults.unknown}`,
    `CONTEXT | peak=${report.peakTokens}/${report.contextWindow} (${report.peakUsagePct}%) | compactions=${report.compactions} | cache_hit=${report.cacheHitRatePct === null ? "unknown" : report.cacheHitRatePct + "%"} | cache_breaks=${report.cacheBreaks.length} | truncated=${report.truncatedOutputs} | hooks=${report.hookEvents}`
  ];
  if (report.topPrompts.length > 0) {
    const top = report.topPrompts[0];
    out.push(`TOP_PROMPT | #${top.promptIndex} ${top.pctOfSession}% (${top.totalTokens} tok): ${top.preview}`);
  }
  for (const rec of report.recommendations) out.push(`  REC | ${rec}`);
  if (report.recommendations.length === 0) out.push("  REC | no warning from observed signals");
  return out.join("\n");
}

// craft-usage/report.ts
function recordsFromLogs(logs) {
  return [...dedupeClaude(logs.claude.usage), ...dedupeCodex(logs.codex.usage)];
}
function totalTokens(rows) {
  const totals = emptyTotals();
  for (const row of rows) {
    for (const metric of METRIC_KEYS) {
      const value = row.tokens[metric];
      if (value === null) continue;
      totals[metric] = (totals[metric] ?? 0) + value;
    }
  }
  return totals;
}

// craft-usage/otel.ts
import { createHash as createHash10 } from "node:crypto";
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function parseOtelRecords(input) {
  const rows = isObject(input) ? input.records : input;
  if (!Array.isArray(rows)) throw new Error("Expected usage records");
  const records = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (!isObject(row)) throw new Error("Invalid usage record");
    const { host, id, at, model, usage, prompt } = row;
    if (host !== "claude" && host !== "codex" && host !== "antigravity" || typeof id !== "string" || !id.trim() || typeof model !== "string" || !model.trim() || typeof at !== "string" || !isIsoTimestamp(at) || !isObject(usage) || prompt !== void 0 && typeof prompt !== "string") throw new Error("Invalid usage record");
    const tokens = {};
    for (const metric of METRIC_KEYS) {
      const value = usage[metric];
      if (value == null) continue;
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid token count");
      tokens[metric] = value;
    }
    const metadata = requestMetadata(row);
    for (const name of ["provider", "traceId", "spanId", "parentSpanId", "durationMs", "startedAt", "endedAt", "attribution"]) {
      if (row[name] !== void 0 && metadata[name] === void 0) throw new Error("Invalid request metadata");
    }
    if (isObject(row.attribution) && row.attribution.retry !== void 0 && metadata.attribution?.retry === void 0) {
      throw new Error("Invalid retry");
    }
    if (row.outputKind !== void 0 && (host !== "antigravity" || row.outputKind !== "visible")) throw new Error("Invalid output kind");
    if (row.inputKind !== void 0 && (host !== "antigravity" || row.inputKind !== "separate")) throw new Error("Invalid input kind");
    const record = {
      host,
      id,
      at,
      model,
      usage: tokens,
      prompt,
      ...metadata,
      ...row.inputKind === "separate" && { inputKind: "separate" },
      ...row.outputKind === "visible" && { outputKind: "visible" }
    };
    if ((metadata.durationMs !== void 0 || metadata.startedAt || metadata.endedAt) && requestTiming(record).kind !== "measured") {
      throw new Error("Invalid request interval");
    }
    const key = `${host}|${id}`;
    const prior = records.get(key);
    if (prior && (prior.model !== model || prior.inputKind !== record.inputKind || prior.outputKind !== record.outputKind || JSON.stringify(requestMetadata({ ...prior })) !== JSON.stringify(metadata) || METRIC_KEYS.some((metric) => prior.usage[metric] !== tokens[metric]))) {
      throw new Error("Conflicting usage records");
    }
    if (!prior || Date.parse(at) < Date.parse(prior.at)) records.set(key, record);
  }
  return [...records.values()];
}
function stringAttr(key, value) {
  return { key, value: { stringValue: value } };
}
function intAttr(key, value) {
  return { key, value: { intValue: value } };
}
function hashHex(input, length) {
  return createHash10("sha256").update(input).digest("hex").slice(0, length);
}
function nanos(ms) {
  return String(BigInt(ms ?? 0) * 1000000n);
}
function serializeOtel(records, options) {
  return JSON.stringify(buildGenAiOtlpPayload(records, options), (key, value) => key === "intValue" ? String(value) : value, 2);
}
function buildGenAiOtlpPayload(records, options = {}) {
  const resourceAttributes = [
    stringAttr("service.name", "craft-usage"),
    ...Object.entries(options.resourceAttributes ?? {}).map(([key, value]) => stringAttr(key, value))
  ];
  const spans = records.map((record) => {
    const seed = `${record.host}|${record.id}`;
    const context = requestMetadata({ ...record });
    const traceId = context.traceId ?? hashHex(seed, 32);
    const spanId = context.spanId ?? hashHex(`${seed}|span`, 16);
    const timing = requestTiming({ at: record.at, ...context });
    const measured = timing.kind === "measured";
    const { provider, providerSource } = providerEvidence({ ...context, model: record.model });
    const attributes = [
      stringAttr("gen_ai.operation.name", "chat"),
      stringAttr("gen_ai.request.model", record.model),
      stringAttr("craft.timing", timing.kind),
      stringAttr("craft.provider.source", providerSource)
    ];
    if (provider) attributes.push(stringAttr("gen_ai.provider.name", provider));
    if (measured) attributes.push(intAttr("craft.duration_ms", timing.durationMs));
    const a = context.attribution;
    if (a) {
      for (const key of ["task", "stage", "agent"]) {
        if (a[key] !== "unknown") attributes.push(stringAttr(`craft.${key}.hash`, hashHex(a[key], 24)));
      }
      if (a.retry !== void 0) attributes.push(intAttr("craft.retry", a.retry));
    }
    if (options.includePrompt && record.prompt) {
      const messages = [{ role: "user", parts: [{ type: "text", content: record.prompt }] }];
      attributes.push(stringAttr("gen_ai.input.messages", JSON.stringify(messages)));
    }
    const t = normalizeTokens(record);
    const counters = {
      "gen_ai.usage.input_tokens": t.total_input_tokens,
      "gen_ai.usage.output_tokens": t.total_output_tokens,
      "gen_ai.usage.cache_read.input_tokens": t.cache_read_tokens,
      "gen_ai.usage.cache_creation.input_tokens": t.cache_write_tokens,
      "gen_ai.usage.reasoning.output_tokens": t.reasoning_tokens,
      "craft.usage.uncached_input_tokens": t.uncached_input_tokens,
      "craft.usage.visible_output_tokens": t.visible_output_tokens
    };
    for (const [key, value] of Object.entries(rawTokens(record.usage))) counters[`craft.usage.raw.${key}`] = value;
    for (const [key, value] of Object.entries(counters)) if (value !== null) attributes.push(intAttr(key, value));
    if (record.id) attributes.push(stringAttr("gen_ai.response.id", record.id));
    attributes.push(stringAttr("craft.host", record.host));
    return {
      traceId,
      spanId,
      ...context.parentSpanId && context.parentSpanId !== spanId && { parentSpanId: context.parentSpanId },
      name: measured ? "gen_ai.chat" : "gen_ai.usage.snapshot",
      kind: measured ? 3 : 1,
      // Only measured requests are CLIENT spans.
      startTimeUnixNano: nanos(timing.startMs),
      endTimeUnixNano: nanos(timing.endMs),
      attributes
    };
  });
  return {
    resourceSpans: [{
      resource: { attributes: resourceAttributes },
      scopeSpans: [{
        scope: { name: "craft-usage", version: "0.28.0" },
        spans
      }]
    }]
  };
}

// craft-usage/trace-report.ts
function percentile(sorted, pct) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(pct / 100 * sorted.length) - 1));
  return sorted[idx];
}
function numMetric(e, key) {
  const v = e.metrics[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function boolMetric(e, key) {
  return e.metrics[key] === true;
}
function commandHighlights(events, commands2) {
  const result = {};
  for (const cmd of commands2) {
    const calls = events.filter((e) => e.cmd === cmd);
    if (!calls.length) continue;
    const key = cmd.replaceAll("-", "_").replace(/([a-z])([A-Z])/gu, "$1_$2").toLowerCase();
    result[`${key}_calls`] = calls.length;
    const timed = cmd === "verify" ? calls.filter((e) => e.outcome !== "tripped" || e.duration_ms > 0 || typeof e.metrics.compression_pct === "number") : calls;
    if (timed.length !== calls.length) result.verify_measured_calls = timed.length;
    if (!timed.length) continue;
    const durations = timed.map((e) => e.duration_ms).sort((a, b) => a - b);
    result[`${key}_sum_ms`] = durations.reduce((sum2, ms) => sum2 + ms, 0);
    result[`${key}_p95_ms`] = percentile(durations, 95);
  }
  return result;
}
function summarizeHighlights(plugin, events) {
  if (plugin === "craft-slim") {
    const raw = events.reduce((n, e) => n + numMetric(e, "raw_chars"), 0);
    const saved = raw - events.reduce((n, e) => n + numMetric(e, "slim_chars") + numMetric(e, "expanded_chars"), 0);
    return {
      ...commandHighlights(events, ["slim", "compress", "expand"]),
      total_raw_chars: raw,
      total_saved_chars: saved,
      expansions: events.filter((e) => e.cmd === "expand").length,
      expanded_chars: events.reduce((n, e) => n + numMetric(e, "expanded_chars"), 0),
      est_saved_tokens: Math.trunc(saved / 3),
      avg_saved_pct: raw ? Number((saved * 100 / raw).toFixed(2)) : 0
    };
  }
  if (plugin === "craft-codebase") {
    const truncated = events.filter((e) => boolMetric(e, "truncated")).length;
    const escalated = events.filter((e) => boolMetric(e, "escalated_gt5")).length;
    const lspUsed = events.filter((e) => boolMetric(e, "lsp_used")).length;
    const lspFallback = events.filter((e) => boolMetric(e, "lsp_fallback")).length;
    const totalLines = events.reduce((acc, e) => acc + numMetric(e, "output_lines"), 0);
    return {
      ...commandHighlights(events, ["outline", "symbol", "read", "impact", "deps", "diff-impact", "hotspots"]),
      avg_output_lines: events.length ? Number((totalLines / events.length).toFixed(1)) : 0,
      truncated,
      escalated_gt5: escalated,
      lsp_used: lspUsed,
      lsp_fallback: lspFallback
    };
  }
  if (plugin === "craft-super-code") {
    const verifies = events.filter((e) => e.cmd === "verify");
    const verifyPass = verifies.filter((e) => e.outcome === "ok").length;
    const failVerifies = verifies.filter((e) => e.outcome === "fail" || e.outcome === "tripped");
    const avgComp = failVerifies.length ? Math.round(failVerifies.reduce((acc, e) => acc + numMetric(e, "compression_pct"), 0) / failVerifies.length) : 0;
    const breakerTrips = verifies.filter((e) => boolMetric(e, "breaker_tripped")).length;
    const guardDenies = events.filter((e) => e.cmd === "bash-guard" && (e.outcome === "denied" || e.outcome === "asked")).length;
    const reviewFindings = events.filter((e) => e.cmd === "review" && e.outcome === "fail").length;
    const deliveryExits = {};
    for (const event of events) {
      if (event.cmd !== "delivery") continue;
      const code = event.metrics.exit_code;
      const exit = typeof code === "number" && Number.isInteger(code) && code >= 0 && code <= 255 ? code : "unknown";
      const key = `delivery_exit_${exit}`;
      deliveryExits[key] = (deliveryExits[key] ?? 0) + 1;
    }
    return {
      ...commandHighlights(events, ["write-guard", "bash-guard", "stop-gate", "verify", "delivery"]),
      ...deliveryExits,
      verify_calls: verifies.length,
      verify_pass_rate: verifies.length ? `${Math.round(verifyPass / verifies.length * 100)}%` : "n/a",
      avg_dehydrate_pct: `${avgComp}%`,
      breaker_trips: breakerTrips,
      bash_guard_blocks: guardDenies,
      review_findings: reviewFindings
    };
  }
  if (plugin === "craft-context") {
    const recalls = events.filter((e) => e.cmd === "search" || e.cmd === "hook-recall");
    const hooks = recalls.filter((e) => e.cmd === "hook-recall");
    const measured = hooks.filter((e) => typeof e.metrics.displayed_count === "number");
    const recallHits = recalls.filter((e) => numMetric(e, "hit_count") > 0).length;
    const feedbacks = events.filter((e) => e.cmd === "feedback" && e.outcome !== "skipped");
    const staleDemotions = feedbacks.reduce((acc, e) => acc + numMetric(e, "demoted_stale"), 0);
    const upserts = events.filter((e) => e.cmd === "upsert" || e.cmd === "note");
    const redlineRejects = upserts.filter((e) => e.outcome === "denied").length;
    const dupBlocks = upserts.filter((e) => e.outcome === "duplicate").length;
    const conflicts = upserts.reduce((acc, e) => acc + numMetric(e, "conflict_count"), 0);
    return {
      ...commandHighlights(events, ["hook-recall", "search"]),
      recalls: recalls.length,
      automatic: hooks.length,
      measured_hooks: measured.length,
      shown_hooks: measured.filter((e) => numMetric(e, "displayed_count") > 0 || numMetric(e, "host_hit_count") > 0).length,
      store_shown_hooks: measured.filter((e) => numMetric(e, "displayed_count") > 0).length,
      host_shown_hooks: measured.filter((e) => numMetric(e, "host_hit_count") > 0).length,
      bound_hooks: hooks.filter((e) => e.metrics.task_bound === true).length,
      unknown_binding: hooks.filter((e) => typeof e.metrics.task_bound !== "boolean").length,
      ...Object.fromEntries(["no_active", "out_of_scope", "needs_review", "seen", "no_match", "filtered", "unavailable"].map((stage) => ["miss_" + stage, hooks.filter((e) => e.metrics.recall_stage === stage).length])),
      adoptions: events.filter((e) => e.cmd === "use" && e.outcome === "ok").length,
      effective: feedbacks.filter((e) => e.metrics.feedback_outcome === "hit" && e.outcome === "ok").length,
      misleading: feedbacks.filter((e) => e.metrics.feedback_outcome === "misleading").length,
      unknown: feedbacks.filter((e) => e.metrics.feedback_outcome === "unknown").length,
      recall_hit_rate: recalls.length ? `${Math.round(recallHits / recalls.length * 100)}%` : "n/a",
      feedbacks: feedbacks.length,
      // Unlinked event counts cannot establish a conversion rate. Use craft-ctx quality for bound evidence.
      feedback_closure_rate: "n/a",
      stale_demotions: staleDemotions,
      redline_rejects: redlineRejects,
      dup_blocks: dupBlocks,
      conflict_warnings: conflicts
    };
  }
  if (plugin === "craft-datasec") {
    const denied = events.filter((e) => e.outcome === "denied").length;
    const asked = events.filter((e) => e.outcome === "asked").length;
    const redacted = events.filter((e) => e.metrics.decision === "redacted").length;
    const allowed = events.filter((e) => e.outcome === "ok" && e.metrics.decision === "allow").length;
    const errors = events.filter((e) => e.outcome === "error");
    return {
      ...commandHighlights(events, ["PreToolUse", "PostToolUse", "PostToolUseFailure", "PreInvocation", "UserPromptSubmit", "SessionEnd", "Stop"]),
      denied,
      asked,
      redacted,
      allowed,
      errors: errors.length,
      error_allow: errors.filter((e) => e.metrics.decision === "allow").length
    };
  }
  return {};
}
function expansionAdvice(expansions, expandedChars) {
  if (expansions === void 0 || expansions < 2) return void 0;
  return { advisory: true, strategy: "retain_more_context", expansions, expandedChars: expandedChars ?? null };
}
function summarizeTasks(events) {
  const groups = /* @__PURE__ */ new Map();
  for (const event of events) {
    const key = event.metrics.task_hash;
    if (typeof key !== "string" || !/^[a-f0-9]{24}$/.test(key)) continue;
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return Array.from(groups, ([task_hash, group]) => {
    const slim = group.filter((e) => String(e.plugin) === "craft-slim");
    const sum2 = (key, rows = group) => rows.length && rows.every((e) => Number.isFinite(e.metrics[key]) && numMetric(e, key) >= 0) ? rows.reduce((n, e) => n + numMetric(e, key), 0) : null;
    const sumPresent = (key, rows = group) => {
      const matched = rows.filter((e) => e.metrics[key] !== void 0);
      return matched.length && matched.every((e) => Number.isFinite(e.metrics[key]) && numMetric(e, key) >= 0) ? matched.reduce((n, e) => n + numMetric(e, key), 0) : null;
    };
    const compressed = slim.filter((e) => e.cmd !== "expand");
    const expanded = slim.filter((e) => e.cmd === "expand");
    const raw = sum2("raw_chars", compressed);
    const output = sum2("slim_chars", compressed);
    const reread = expanded.length ? sum2("expanded_chars", expanded) : 0;
    const saved = raw === null || output === null || reread === null ? null : raw - output - reread;
    return {
      optimization: expansionAdvice(expanded.length, reread),
      task_hash,
      calls: group.length,
      duration_ms: group.reduce((n, e) => n + e.duration_ms, 0),
      net_saved_chars: saved,
      estimated_saved_tokens: saved === null ? null : Math.trunc(saved / 3),
      measured_tokens: sumPresent("measured_tokens"),
      retries: sumPresent("retries"),
      cost_usd: sumPresent("cost_usd")
    };
  });
}
function buildTraceHealthReport(options = {}) {
  const days = Math.max(1, options.days ?? 7);
  const rawEvents = readTraces({
    days,
    plugin: options.plugin === "craft-slim" ? "all" : options.plugin ?? "all",
    repoRoot: options.repoRoot,
    traceDir: options.traceDir,
    nowMs: options.nowMs
  });
  const events = rawEvents.filter((e) => (options.plugin !== "craft-slim" || String(e.plugin) === "craft-slim") && (!options.repoName || options.repoName === e.repo) && (!options.host || options.host === "all" || options.host === e.host));
  const byPlugin = /* @__PURE__ */ new Map();
  for (const e of events) {
    const list = byPlugin.get(e.plugin) ?? [];
    list.push(e);
    byPlugin.set(e.plugin, list);
  }
  const plugins2 = [];
  for (const [plugin, list] of [...byPlugin.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const durations = list.map((e) => e.duration_ms).sort((a, b) => a - b);
    const outcomes2 = {};
    for (const e of list) outcomes2[e.outcome] = (outcomes2[e.outcome] ?? 0) + 1;
    plugins2.push({
      plugin,
      calls: list.length,
      p50_ms: percentile(durations, 50),
      p95_ms: percentile(durations, 95),
      outcomes: outcomes2,
      highlights: summarizeHighlights(plugin, list)
    });
  }
  return { days, total_events: events.length, plugins: plugins2, tasks: summarizeTasks(events) };
}
function formatTraceHealthReport(report) {
  const lines = [`craft-usage trace (${report.days}d, events=${report.total_events})`];
  if (report.plugins.length === 0) {
    lines.push("(no trace events recorded yet)");
    return lines.join("\n");
  }
  for (const p of report.plugins) {
    const hl = Object.entries(p.highlights).map(([k, v]) => `${k}=${v}`).join(" ");
    lines.push(`${p.plugin} | calls=${p.calls} p50=${p.p50_ms}ms p95=${p.p95_ms}ms | ${hl}`);
  }
  for (const task of report.tasks) {
    lines.push(Object.entries(task).map(([k, v]) => k + "=" + (v ?? "unknown")).join(" "));
  }
  return lines.join("\n");
}

// craft-usage/git-receipt.ts
import { spawnSync } from "node:child_process";
import fs8 from "node:fs";
import path9 from "node:path";
function runGit(repoRoot, args) {
  const res = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 5e3,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  });
  return {
    ok: !res.error && res.status === 0,
    stdout: res.stdout || "",
    stderr: res.stderr || res.error?.message || ""
  };
}
function sanitizeRepoLabel(rawPath) {
  const base = path9.basename(path9.resolve(rawPath)) || "workspace";
  return base.replace(/[\r\n\t<>`]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 80) || "workspace";
}
function collectGitReceipt(repoRoot, options) {
  const absRoot = path9.resolve(repoRoot);
  const repoLabel = sanitizeRepoLabel(absRoot);
  const footnotes = [
    "commitsWithOurWork \u6309\u63D0\u4EA4 SHA \u53BB\u91CD\uFF1B\u8DE8 worktree \u6216\u8DE8\u9879\u76EE\u7684 session/activeDays \u4E0D\u53EF\u76F4\u63A5\u9010\u884C\u76F8\u52A0\u3002",
    "\u4EC5\u7EDF\u8BA1\u672C\u5730 git \u5386\u53F2\uFF08\u96F6\u7F51\u7EDC\u8BF7\u6C42\uFF09\uFF1BgitUnavailable=true \u65F6\u4EE5 `?` \u8868\u793A\u672A\u77E5\u800C\u975E 0\u3002"
  ];
  if (!fs8.existsSync(absRoot)) {
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: false,
      gitUnavailable: true,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const probe = runGit(absRoot, ["rev-parse", "--is-inside-work-tree"]);
  if (!probe.ok) {
    const notRepo = /not a git repository/iu.test(probe.stderr);
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: false,
      gitUnavailable: !notRepo,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const author = options.author || runGit(absRoot, ["config", "user.email"]).stdout.trim() || runGit(absRoot, ["config", "user.name"]).stdout.trim();
  const sinceArg = `--since=${Math.max(1, options.days)} days ago`;
  const logArgs = ["log", sinceArg, "--name-only", "--format=@@COMMIT@@%H|%ad", "--date=short"];
  if (author) logArgs.push(`--author=${author}`);
  const logRes = runGit(absRoot, logArgs);
  if (!logRes.ok) {
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: true,
      gitUnavailable: true,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const touchedSet = options.touchedFiles && options.touchedFiles.length > 0 ? new Set(options.touchedFiles.map((f) => f.replace(/\\/gu, "/").replace(/^\.\//u, ""))) : null;
  const activeDateSet = options.activeDates && options.activeDates.length > 0 ? new Set(options.activeDates) : null;
  const seenAuthorShas = /* @__PURE__ */ new Set();
  const matchedShas = /* @__PURE__ */ new Set();
  const matchedDates = /* @__PURE__ */ new Set();
  let curSha = "";
  let curDate = "";
  let curFiles = [];
  const flush = () => {
    if (!curSha) return;
    seenAuthorShas.add(curSha);
    const hit = !touchedSet || curFiles.some((f) => touchedSet.has(f));
    if (hit) {
      matchedShas.add(curSha);
      if (curDate) matchedDates.add(curDate);
    }
    curSha = "";
    curDate = "";
    curFiles = [];
  };
  for (const rawLine of logRes.stdout.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("@@COMMIT@@")) {
      flush();
      const [sha, date] = line.slice("@@COMMIT@@".length).split("|");
      curSha = (sha || "").trim();
      curDate = (date || "").trim();
    } else {
      curFiles.push(line.replace(/\\/gu, "/"));
    }
  }
  flush();
  const overlap = activeDateSet ? [...matchedDates].filter((d) => activeDateSet.has(d)).length : matchedDates.size;
  return {
    repoRoot: absRoot,
    repoLabel,
    isRepo: true,
    gitUnavailable: false,
    commitsWithOurWork: matchedShas.size,
    totalAuthorCommits: seenAuthorShas.size,
    gitActiveDayOverlap: overlap,
    activeDaysInWindow: matchedDates.size,
    matchedCommitShas: [...matchedShas],
    footnotes
  };
}

// craft-usage/html-report.ts
import fs9 from "node:fs";
import path10 from "node:path";
function escapeHtml(text2) {
  return String(text2 || "").replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
}
function safeJsonForScript(data) {
  return JSON.stringify(data).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e");
}
function renderUsageHtmlReport(options) {
  const findings = options.findings ?? [];
  const csvText = (options.csvRows ?? []).map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/gu, '""')}"`).join(",")).join("\n");
  const findingsHtml = findings.length === 0 ? '<div class="take info"><div class="fig">OK</div><div class="txt">No significant anomalies detected in this window.</div></div>' : findings.map(
    (f) => `<div class="take ${escapeHtml(f.kind)}"><div class="fig">${escapeHtml(f.figure)}</div><div class="txt">${escapeHtml(f.text)}</div></div>`
  ).join("\n");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(options.title)}</title>
<style>
  :root { --bg:#0f172a; --card:#1e293b; --fg:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; --bad:#ef4444; --good:#22c55e; --border:#334155; }
  body { margin:0; padding:24px; font:14px/1.5 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif; background:var(--bg); color:var(--fg); }
  .wrap { max-width:1080px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:22px; }
  .sub { color:var(--muted); margin-bottom:20px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-bottom:20px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px; }
  .take { display:flex; align-items:center; gap:12px; padding:10px 12px; border-radius:8px; margin-bottom:8px; border-left:4px solid var(--accent); background:var(--card); }
  .take.bad { border-left-color:var(--bad); }
  .take.good { border-left-color:var(--good); }
  .fig { font-weight:700; min-width:68px; font-size:15px; }
  table { width:100%; border-collapse:collapse; margin-top:12px; background:var(--card); border-radius:8px; overflow:hidden; }
  th, td { padding:8px 10px; border-bottom:1px solid var(--border); text-align:left; font-size:13px; }
  th { color:var(--muted); font-weight:600; }
  pre { background:#020617; padding:12px; border-radius:8px; overflow:auto; max-height:360px; font-size:12px; }
  button { background:var(--accent); color:#0f172a; border:none; border-radius:6px; padding:7px 12px; font-weight:600; cursor:pointer; }
  .toolbar { display:flex; justify-content:space-between; align-items:center; margin:16px 0 8px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${escapeHtml(options.title)}</h1>
  <div class="sub">${escapeHtml(options.subtitle)}</div>
  <section id="findings">
    ${findingsHtml}
  </section>
  <div class="toolbar">
    <strong>Structured Report Data</strong>
    ${csvText ? '<button id="export-csv" type="button">Export CSV</button>' : ""}
  </div>
  <div id="tables"></div>
  <details style="margin-top:16px"><summary>Raw JSON Payload</summary><pre id="raw-json"></pre></details>
</div>
<script id="report-data" type="application/json">${safeJsonForScript(options.data)}</script>
<script id="report-csv" type="text/plain">${escapeHtml(csvText)}</script>
<script>
(() => {
  const data = JSON.parse(document.getElementById("report-data").textContent || "{}");
  document.getElementById("raw-json").textContent = JSON.stringify(data, null, 2);
  const host = document.getElementById("tables");
  if (Array.isArray(data.by_model) && data.by_model.length > 0) {
    const tbl = document.createElement("table");
    const thead = document.createElement("thead");
    const hrow = document.createElement("tr");
    for (const label of ["Host", "Model", "Requests", "Input", "Output", "Cache Read", "Est USD"]) {
      const th = document.createElement("th");
      th.textContent = label;
      hrow.appendChild(th);
    }
    thead.appendChild(hrow);
    tbl.appendChild(thead);
    const tb = document.createElement("tbody");
    tbl.appendChild(tb);
    for (const r of data.by_model) {
      const tr = document.createElement("tr");
      const t = r.tokens || {};
      const cells = [r.host, r.model, r.requests, t.input_tokens ?? 0, t.output_tokens ?? 0, t.cache_read_tokens ?? 0, r.est_usd === null ? "unpriced" : "$" + Number(r.est_usd).toFixed(4)];
      for (const c of cells) { const td = document.createElement("td"); td.textContent = String(c); tr.appendChild(td); }
      tb.appendChild(tr);
    }
    host.appendChild(tbl);
  }
  const btn = document.getElementById("export-csv");
  if (btn) {
    btn.addEventListener("click", () => {
      const csv = document.getElementById("report-csv").textContent || "";
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "craft-usage-report.csv";
      a.click();
    });
  }
})();
</script>
</body>
</html>
`;
}
function writeUsageHtmlReport(outPath, html) {
  const abs = path10.resolve(outPath);
  fs9.mkdirSync(path10.dirname(abs), { recursive: true });
  fs9.writeFileSync(abs, html, "utf8");
  return abs;
}

// craft-usage/cli.ts
function summarizeByModel(records, pricing) {
  const grouped = Map.groupBy(records, (row) => `${row.host}|${row.model}`);
  return [...grouped.values()].map((rows) => {
    const { host, model } = rows[0];
    const tokens = emptyTotals();
    let estimated = null;
    let complete = true;
    for (const row of rows) {
      addUsage(tokens, row.usage);
      const cost = estimateRequest(row, pricing);
      if (cost.estimatedUsd !== null) estimated = (estimated ?? 0) + cost.estimatedUsd;
      if (cost.estimateState !== "known") complete = false;
    }
    return {
      host,
      model,
      requests: rows.length,
      tokens,
      metering: summarizeMetering(rows),
      est_usd: estimated,
      estimate_state: estimated === null ? "unknown" : complete ? "known" : "partial"
    };
  }).sort((a, b) => (b.est_usd ?? -1) - (a.est_usd ?? -1) || (b.tokens.input_tokens ?? 0) - (a.tokens.input_tokens ?? 0));
}
function sumEstimatedUsd(rows) {
  let sum2 = null;
  const unpriced = /* @__PURE__ */ new Set();
  for (const r of rows) {
    if (r.est_usd === null) unpriced.add(r.model);
    else sum2 = (sum2 ?? 0) + r.est_usd;
  }
  return { total_est_usd: sum2 === null ? null : Number(sum2.toFixed(12)), unpriced_models: [...unpriced] };
}
function fmtMetric(value) {
  return value?.toString() ?? "n/a";
}
function fmtTokens(t) {
  const parts = [
    `in=${fmtMetric(t.input_tokens)}`,
    `out=${fmtMetric(t.output_tokens)}`,
    `cache_r=${fmtMetric(t.cache_read_tokens)}`
  ];
  if (t.cache_write_tokens !== null) parts.push(`cache_w=${t.cache_write_tokens}`);
  if (t.reasoning_tokens !== null) parts.push(`reason=${t.reasoning_tokens}`);
  return parts.join(" ");
}
async function runCraftUsage(argv, env = process.env) {
  if (argv[0] === "timeline") {
    try {
      if (argv.length < 2 || argv.length > 3) throw Error();
      return { exitCode: 0, output: JSON.stringify(traceExport(timeline(Number(argv[1]), env), argv[2])) };
    } catch {
      return { exitCode: 2, output: "Expected timeline HOURS (1\u2013720) [quality|cases|otel]" };
    }
  }
  if (argv[0] === "review") {
    try {
      return { exitCode: 0, output: JSON.stringify(await reviewSessions(Number(argv[1]), argv.slice(2))) };
    } catch {
      return { exitCode: 2, output: "Expected review HOURS SESSION.jsonl [...] within file and size limits" };
    }
  }
  if (argv[0] === "outcomes" || argv[0] === "billing") {
    try {
      const report = outcomes(argv.length > 1 ? argv.slice(1) : [process.cwd()]);
      return { exitCode: 0, output: JSON.stringify(argv[0] === "billing" ? billing(report) : report) };
    } catch {
      return { exitCode: 2, output: "Cannot inspect selected delivery histories" };
    }
  }
  const task = argv[0] === "task" ? argv[1] : void 0;
  if (argv[0] === "task" && (!task || task.startsWith("-"))) return { exitCode: 2, output: "Usage: task ID [--links FILE] [--enforce-budget]" };
  const periodReport = argv[0] === "report" || argv[0] === "efficiency";
  const otelExport = argv[0] === "otel";
  if (task) argv = argv.slice(2);
  else if (periodReport || otelExport) argv = argv.slice(1);
  let links;
  let inputFile;
  let includePrompt = false;
  let period = "day";
  let start = "";
  let end = "";
  if (argv[0] === "diagnose") argv = ["audit", ...argv.slice(1)];
  let subcmd = "summary";
  let auditFile = "";
  let latest = false;
  let days = 7;
  let explicitDays = false;
  let host = "all";
  let plugin = "all";
  let root;
  let traceDir;
  let htmlPath;
  let focus = false;
  let withGit = false;
  let enforceBudget = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return {
        exitCode: 0,
        output: "Usage: craft-usage [summary|timeline HOURS|trace [--focus]|outcomes [DIR ...]|task ID [--links FILE] [--enforce-budget]|efficiency|report [--period day|week|month --from DATE --to DATE]|otel [--input FILE | --latest] [--include-prompt] [--from ISO] [--to ISO] [--days N]|diagnose|audit <session.jsonl|--latest>] [--days N] [--host all|claude|codex|antigravity] [--plugin all|craft-codebase|craft-super-code|craft-context|craft-datasec|craft-slim|craft-usage] [--root DIR] [--with-git] [--html FILE] [--json]"
      };
    } else if (!task && !periodReport && !otelExport && (arg === "summary" || arg === "trace" || arg === "audit")) {
      subcmd = arg;
    } else if (arg === "--latest" && (subcmd === "audit" || otelExport)) {
      latest = true;
    } else if (arg === "--input" && otelExport && !inputFile) {
      inputFile = argv[++i];
      if (!inputFile || inputFile.startsWith("-")) return { exitCode: 2, output: "otel --input requires a records file" };
    } else if (arg === "--include-prompt" && otelExport) {
      includePrompt = true;
    } else if (arg === "--links" && task && !links) {
      links = argv[++i];
      if (!links || links.startsWith("-")) return { exitCode: 2, output: "task --links requires a file" };
    } else if (arg === "--enforce-budget" && task) {
      enforceBudget = true;
    } else if (periodReport && arg === "--period") {
      period = argv[++i] ?? "";
    } else if ((periodReport || otelExport) && arg === "--from") {
      start = argv[++i] || "invalid";
    } else if ((periodReport || otelExport) && arg === "--to") {
      end = argv[++i] || "invalid";
    } else if (arg === "--days") {
      explicitDays = true;
      days = Number(argv[++i]);
      if (!Number.isSafeInteger(days) || days < 1 || !Number.isFinite(new Date(Date.now() - days * 864e5).getTime())) {
        return { exitCode: 2, output: "craft-usage: --days requires a positive integer within the date range" };
      }
    } else if (arg === "--host") {
      const h = argv[++i];
      if (h !== "all" && h !== "claude" && h !== "codex" && h !== "antigravity") {
        return { exitCode: 2, output: "craft-usage: expected --host all|claude|codex|antigravity" };
      }
      host = h;
    } else if (arg === "--plugin") {
      const value = argv[++i];
      const supported = ["all", "craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"];
      if (!supported.includes(value)) return { exitCode: 2, output: "craft-usage: invalid --plugin" };
      plugin = value;
    } else if (arg === "--root") {
      root = argv[++i] ?? "";
    } else if (arg === "--focus" && subcmd === "trace") {
      focus = true;
    } else if (arg === "--trace-dir") {
      traceDir = argv[++i] ?? "";
    } else if (arg === "--with-git") {
      withGit = true;
    } else if (arg === "--html") {
      htmlPath = argv[++i] ?? "";
      if (!htmlPath) return { exitCode: 2, output: "craft-usage: --html requires an output path" };
    } else if (arg === "--json") {
      json = true;
    } else if (subcmd === "audit" && !arg.startsWith("-") && !auditFile) {
      auditFile = arg;
    } else {
      return { exitCode: 2, output: `craft-usage: unknown option ${arg}` };
    }
  }
  if (subcmd === "audit") {
    if (latest && auditFile) return { exitCode: 2, output: "choose --latest or a session file" };
    const selected = latest ? findLatestSessionFile(host, env, root) : void 0;
    if (selected) auditFile = selected.file;
    if (!auditFile || !fs10.existsSync(path11.resolve(auditFile))) {
      return { exitCode: 2, output: `craft-usage audit: session file not found: ${auditFile || "(missing)"}` };
    }
    const report = { ...auditSessionFile(auditFile), ...selected ? { selectedBy: selected.source } : {} };
    if (htmlPath) {
      const cache = report.cacheHitRatePct === null ? "unknown" : `${report.cacheHitRatePct}%`;
      const findings = report.recommendations.map((rec) => ({
        kind: rec.includes("healthy") ? "good" : "bad",
        figure: cache,
        text: rec
      }));
      writeUsageHtmlReport(
        htmlPath,
        renderUsageHtmlReport({
          title: `Craft Session Audit \u2014 ${path11.basename(report.file)}`,
          subtitle: `host=${report.host} | peak=${report.peakUsagePct}% | cache_hit=${cache} | cache_breaks=${report.cacheBreaks.length}`,
          data: report,
          findings
        })
      );
    }
    return { exitCode: 0, output: json ? JSON.stringify(report, null, 2) : formatSessionAudit(report) + (selected ? "\nSelected by " + selected.source : "") };
  }
  if (subcmd === "trace") {
    const repoRoot = path11.resolve(root || process.cwd());
    const report = buildTraceHealthReport({
      days,
      plugin,
      repoRoot,
      traceDir,
      host,
      repoName: focus ? path11.basename(repoRoot) : void 0
    });
    if (focus) {
      const names = ["craft-context", "craft-super-code", "craft-codebase", "craft-datasec", "craft-slim", "craft-usage"];
      const rows = names.filter((name) => plugin === "all" || name === plugin).map((name) => {
        const row = report.plugins.find((p) => p.plugin === name);
        return {
          plugin: name,
          observed: Boolean(row),
          calls: row?.calls ?? null,
          errors: row?.outcomes.error ?? (row ? 0 : null),
          p95_ms: row?.p95_ms ?? null,
          highlights: row?.highlights ?? null
        };
      });
      const ctx = rows.find((r) => r.plugin === "craft-context")?.highlights;
      const notices = rows.filter((r) => r.errors).map((r) => r.plugin + " \u6709 " + r.errors + " \u6B21\u5F02\u5E38\uFF0C\u8BF7\u5148\u6838\u5BF9\u5931\u8D25\u8BB0\u5F55");
      if (ctx && Number(ctx.measured_hooks) > 0 && !ctx.shown_hooks)
        notices.push("\u81EA\u52A8\u53EC\u56DE\u672A\u5C55\u793A\u6761\u76EE\u3002\u5148\u7528 craft-ctx pipeline --json \u6838\u5BF9\u6765\u6E90\u548C\u8303\u56F4\uFF0C\u518D\u7528 recall-check \u56DE\u653E\u3002");
      if (ctx && Number(ctx.store_shown_hooks) > 0 && !ctx.adoptions)
        notices.push("\u6709\u5C55\u793A\u4F46\u672A\u89C2\u5BDF\u5230\u91C7\u7528\u3002\u53EA\u5728\u5B9E\u9645\u4F7F\u7528\u65F6\u7ED1\u5B9A\u4EFB\u52A1\u548C useId\u3002");
      const summary2 = { scope: "repository_basename", host, days, observedEvents: report.total_events, plugins: rows, attention: notices.slice(0, 3) };
      return { exitCode: 0, output: json ? JSON.stringify(summary2, null, 2) : [
        "\u6309\u76EE\u5F55\u540D\u6C47\u603B\uFF0C\u53EF\u80FD\u5305\u542B\u540C\u540D\u4ED3\u5E93\u3002\u65E0\u8BB0\u5F55\u4E0D\u4EE3\u8868\u672A\u542F\u7528\u3002",
        ...summary2.attention,
        ...rows.map((r) => r.plugin + " \xB7 " + (r.observed ? r.calls + " \u6B21 \xB7 P95 " + r.p95_ms + " ms" : "\u672A\u89C2\u6D4B"))
      ].join("\n") };
    }
    return { exitCode: 0, output: json ? JSON.stringify(report, null, 2) : formatTraceHealthReport(report) };
  }
  const date = (s) => /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  if (periodReport && (!["day", "week", "month"].includes(period) || (start || end) && (!date(start) || !date(end) || start >= end))) {
    return { exitCode: 2, output: "Expected --period day|week|month and paired UTC --from YYYY-MM-DD --to YYYY-MM-DD (exclusive)" };
  }
  const now = Date.now();
  const fromMs = start ? Date.parse(start) : now - days * 864e5;
  const toMs = end ? Date.parse(end) : now;
  if (otelExport) {
    if (inputFile && latest || includePrompt && !inputFile) {
      return { exitCode: 2, output: "Use otel --input FILE [--include-prompt] or --latest" };
    }
    const lower = inputFile && !start && !explicitDays ? -Infinity : fromMs;
    const upper = inputFile && !end && !explicitDays ? Infinity : toMs;
    if (start && !isIsoTimestamp(start) || end && !isIsoTimestamp(end) || lower >= upper) {
      return { exitCode: 2, output: "Expected ISO --from before --to (exclusive), with a timezone for timestamps" };
    }
    if (inputFile) {
      try {
        if (!fs10.lstatSync(inputFile).isFile()) throw new Error("Expected a file");
        const records2 = parseOtelRecords(JSON.parse(fs10.readFileSync(inputFile, "utf8"))).filter((row) => (host === "all" || row.host === host) && Date.parse(row.at) >= lower && Date.parse(row.at) < upper);
        return { exitCode: 0, output: serializeOtel(records2, { includePrompt }) };
      } catch {
        return { exitCode: 2, output: "craft-usage otel: invalid or unreadable --input records file" };
      }
    }
  }
  const from = new Date(fromMs).toISOString();
  const to = new Date(toMs).toISOString();
  const tzOffsetMinutes = (/* @__PURE__ */ new Date()).getTimezoneOffset();
  const roots = resolveHostLogRoots(env);
  const logs = await readHostLogs({
    claude: host === "all" || host === "claude" ? roots.claude : [],
    codex: host === "all" || host === "codex" ? roots.codex : []
  }, { from, to });
  const agyRoots = resolveAntigravityLogRoots(env);
  const agy = host === "claude" || host === "codex" ? { parsed: { usage: [], contextCosts: [], instructions: [] }, unavailable: [] } : await readAntigravityLogs(agyRoots, { from });
  const agyUsage = agy.parsed.usage.filter((row) => Date.parse(row.at) >= fromMs && Date.parse(row.at) <= toMs);
  const allCcRecords = recordsFromLogs(logs);
  if (periodReport || otelExport) {
    const records2 = [...allCcRecords, ...agyUsage].filter((row) => (host === "all" || row.host === host) && Date.parse(row.at) < toMs);
    if (otelExport) return { exitCode: 0, output: serializeOtel(records2) };
    const groups = /* @__PURE__ */ new Map();
    for (const row of records2) {
      const local = new Date(Date.parse(row.at) - tzOffsetMinutes * 6e4);
      if (period === "week") local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
      const key = local.toISOString().slice(0, period === "month" ? 7 : 10);
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    const buckets = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, rows]) => {
      const tasks = /* @__PURE__ */ new Set();
      const tokens = emptyTotals();
      const rework = emptyTotals();
      const byHost = /* @__PURE__ */ new Map();
      let unassigned = 0;
      for (const row of rows) {
        addUsage(tokens, row.usage);
        byHost.set(row.host, (byHost.get(row.host) ?? 0) + 1);
        if (!row.attribution) unassigned++;
        else {
          tasks.add(row.attribution.task);
          if (row.attribution.stage === "rework") addUsage(rework, row.usage);
        }
      }
      return {
        bucket,
        metering: summarizeMetering(rows),
        requests: rows.length,
        hosts: Object.fromEntries(byHost),
        tasks: tasks.size,
        unassigned,
        tokens,
        rework,
        attributedPct: 100 * (rows.length - unassigned) / rows.length
      };
    });
    const unavailable = logs.unavailable.length + agy.unavailable.length;
    return {
      exitCode: 0,
      output: JSON.stringify({
        from,
        to,
        period,
        host,
        unavailable,
        coverage: records2.length ? "partial" : "unknown",
        tz_offset_minutes: tzOffsetMinutes,
        buckets
      }, null, 2)
    };
  }
  const { table: pricing, info: pricingSource } = readPricing(env);
  if (task) {
    const enforced = enforceBudget || env.CRAFT_TASK_TOKEN_ENFORCE === "1";
    try {
      const records2 = [...allCcRecords, ...agyUsage].filter((row) => host === "all" || row.host === host);
      const result = reconcileTask(
        task,
        records2,
        links ? JSON.parse(fs10.readFileSync(links, "utf8")) : [],
        pricing,
        env.CRAFT_PRICING_HISTORY,
        env.CRAFT_TASK_TOKEN_LIMIT === void 0 ? void 0 : Number(env.CRAFT_TASK_TOKEN_LIMIT)
      );
      const collaboration = taskSignals(root ?? process.cwd(), task, { env, traceDir }, result);
      const delivery = enforced ? deliveryBudget(env) : void 0;
      const budget = { ...result.budget, advisory: !enforced, enforced, delivery };
      const stop = enforced && (budget.state === "reached" || delivery && delivery.state !== "within");
      return {
        exitCode: stop ? 1 : 0,
        output: JSON.stringify({
          ...result,
          budget,
          advisory: budget.advisory,
          enforced,
          collaboration,
          forecast: forecast(budget.observedInputOutput, env.CRAFT_TASK_PROGRESS_PCT, budget.tokenLimit)
        }, null, 2)
      };
    } catch {
      return { exitCode: 2, output: "Invalid, missing or conflicting request links, budget or pricing history" };
    }
  }
  const totals = (rows) => {
    const opts = { tzOffsetMinutes, granularity: "day", charsPerToken: 3.5 };
    return {
      total: totalTokens(aggregateOverview(rows, opts)),
      craft_context: totalTokens(aggregateCraftContext(rows, opts)),
      craft_codebase: totalTokens(aggregateCraftCodebase(rows, opts)),
      craft_super_code: totalTokens(aggregateCraftSuperCode(rows, opts))
    };
  };
  const records = [...allCcRecords, ...agyUsage];
  const byModel = summarizeByModel(records, pricing);
  const costTotals = sumEstimatedUsd(byModel);
  const estimateState = costTotals.total_est_usd === null ? "unknown" : byModel.every((m) => m.estimate_state === "known") ? "known" : "partial";
  const estimateLabel = costTotals.total_est_usd === null ? "unpriced" : `$${costTotals.total_est_usd.toFixed(4)}${estimateState === "partial" ? " (partial)" : ""}`;
  const failures = [...logs.unavailable, ...agy.unavailable];
  const pressure = summarizePressure(records);
  const sources = Object.fromEntries(Object.entries({ ...roots, antigravity: agyRoots }).filter(([name]) => host === "all" || host === name).map(([name, dirs]) => {
    const issues = failures.filter((issue) => issue.host === name);
    const absent = issues.filter((issue) => dirs.includes(issue.path) && /\bENOENT\b/u.test(issue.reason)).length;
    const unavailable = issues.filter((issue) => dirs.includes(issue.path)).length === dirs.length;
    const unreadable = issues.length - (unavailable ? 0 : absent);
    const requests = pressure.hosts[name]?.requests ?? null;
    const state = unavailable ? "unavailable" : unreadable ? "partial" : requests ? "observed" : "no_samples";
    return [name, { state, requests, unreadable }];
  }));
  const gitReceipt = withGit ? collectGitReceipt(root ?? process.cwd(), { days }) : null;
  const summary = {
    days,
    host,
    metering: summarizeMetering(records),
    pressure,
    sources,
    estimate_state: estimateState,
    estimated_usd_total: costTotals.total_est_usd,
    unpriced_models: costTotals.unpriced_models,
    pricing_source: pricingSource,
    pricing_note: PRICING_NOTE,
    by_model: byModel,
    claude_codex: totals(allCcRecords),
    antigravity: { responses: agyUsage.length, ...totals(agyUsage) },
    ...gitReceipt ? { git_receipt: gitReceipt } : {},
    ...failures.some((issue) => /EACCES|EPERM|permission denied|operation not permitted/iu.test(issue.reason)) && { permission_denied: true }
  };
  if (htmlPath) {
    const csvRows = [
      ["host", "model", "requests", "input_tokens", "output_tokens", "cache_read_tokens", "est_usd"],
      ...byModel.map((m) => [
        m.host,
        m.model,
        String(m.requests),
        fmtMetric(m.tokens.input_tokens),
        fmtMetric(m.tokens.output_tokens),
        fmtMetric(m.tokens.cache_read_tokens),
        m.est_usd === null ? "unpriced" : m.est_usd.toFixed(4)
      ])
    ];
    const htmlFindings = [];
    if (gitReceipt) {
      const commitLabel = gitReceipt.gitUnavailable ? "?" : gitReceipt.commitsWithOurWork === null ? "\u2013" : String(gitReceipt.commitsWithOurWork);
      htmlFindings.push({
        kind: gitReceipt.gitUnavailable ? "bad" : "good",
        figure: commitLabel,
        text: `Git receipt for ${gitReceipt.repoLabel}: ${commitLabel} commits in ${days}d window (${gitReceipt.gitActiveDayOverlap ?? "?"} active commit days).`
      });
    }
    writeUsageHtmlReport(
      htmlPath,
      renderUsageHtmlReport({
        title: `Craft Usage Report (${days}d, host=${host})`,
        subtitle: `Models=${byModel.length} | Est USD=${estimateLabel} | Self-contained local report (zero network calls)`,
        data: summary,
        findings: htmlFindings,
        csvRows
      })
    );
  }
  if (json) return { exitCode: 0, output: JSON.stringify(summary, null, 2) };
  const lines = [
    `craft-usage (${days}d, host=${host}, est_usd=${estimateLabel})`,
    "sources | " + Object.entries(sources).map(([name, s]) => `${name}: ${s.state} (req=${fmtMetric(s.requests)}, unreadable=${s.unreadable})`).join(" | "),
    ...Object.entries(pressure.hosts.claude?.byRole ?? {}).map(([role, row]) => `claude ${role} | req=${row.requests} uncached=${fmtMetric(row.uncached)} out=${fmtMetric(row.output)} large=${row.largeInputs}/${row.measuredInputs}`),
    `normalized input | observed=${fmtMetric(summary.metering.total_input_tokens.observed)} (${summary.metering.total_input_tokens.state}) | uncached=${fmtMetric(summary.metering.uncached_input_tokens.observed)} | cache read=${fmtMetric(summary.metering.cache_read_tokens.observed)}`,
    `pressure | large inputs \u2265150k: ${summary.pressure.largeInputs} (complete), ${summary.pressure.incompleteLargeInputs} (lower bound) | Codex turns \u226550 requests: ${summary.pressure.longTurns} (${summary.pressure.longTurnRequests} requests)`,
    ...allCcRecords.length ? [`claude+codex | total: ${fmtTokens(summary.claude_codex.total)} | ctx: in=${fmtMetric(summary.claude_codex.craft_context.input_tokens)} cb: in=${fmtMetric(summary.claude_codex.craft_codebase.input_tokens)} sc: in=${fmtMetric(summary.claude_codex.craft_super_code.input_tokens)}`] : [],
    ...agyUsage.length ? [`antigravity  | responses=${summary.antigravity.responses} | total: ${fmtTokens(summary.antigravity.total)} | ctx: in=${fmtMetric(summary.antigravity.craft_context.input_tokens)} cb: in=${fmtMetric(summary.antigravity.craft_codebase.input_tokens)} sc: in=${fmtMetric(summary.antigravity.craft_super_code.input_tokens)}`] : []
  ];
  if (gitReceipt) {
    const commitDisplay = gitReceipt.gitUnavailable ? "?" : gitReceipt.commitsWithOurWork === null ? "\u2013" : String(gitReceipt.commitsWithOurWork);
    lines.push(`git_receipt  | repo=${gitReceipt.repoLabel} | commits=${commitDisplay} | active_commit_days=${gitReceipt.gitActiveDayOverlap ?? (gitReceipt.gitUnavailable ? "?" : "\u2013")}`);
  }
  if (htmlPath) {
    lines.push(`html_report  | ${path11.resolve(htmlPath)}`);
  }
  if (byModel.length > 0) {
    lines.push("by_model:");
    for (const m of byModel.slice(0, 12)) {
      const priceLabel = m.est_usd === null ? "unpriced" : `$${m.est_usd.toFixed(4)}`;
      lines.push(`  ${m.host} | ${m.model} (req=${m.requests}) | ${fmtTokens(m.tokens)} | est=${priceLabel}`);
    }
  }
  if (summary.permission_denied) lines.push("note: log roots blocked by sandbox/permissions");
  return { exitCode: 0, output: lines.join("\n") };
}
var invokedDirectly = Boolean(process.argv[1]) && fs10.existsSync(process.argv[1]) && fs10.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const res = await runCraftUsage(process.argv.slice(2));
  process.stdout.write(`${res.output}
`);
  process.exitCode = res.exitCode;
}
export {
  runCraftUsage
};
