#!/usr/bin/env node

// craft-super-code/scripts/lib/runner-evidence.mjs
function pytestCase(report2, item) {
  const tests = report2?.tests;
  if (!Array.isArray(tests) || !tests.length || report2.summary?.collected !== tests.length || report2.summary.total !== tests.length || new Set(tests.map((row) => row?.nodeid)).size !== tests.length) return "unknown";
  const target = tests.find((row) => row?.nodeid === item);
  if (!target || tests.some((row) => row?.setup?.outcome !== "passed" || row.teardown?.outcome !== "passed" || row.call?.outcome !== row.outcome || row !== target && row.outcome !== "passed")) return "unknown";
  const failed = Number(target.outcome === "failed");
  const totals = /* @__PURE__ */ new Map([
    ["collected", tests.length],
    ["total", tests.length],
    ["failed", failed],
    ["passed", tests.length - failed]
  ]);
  if (Object.entries(report2.summary).some(([key, count]) => count !== (totals.get(key) ?? 0)) || tests.length > failed && report2.summary.passed !== tests.length - failed) return "unknown";
  if (report2.exitcode === 1 && report2.summary.failed === 1 && target.outcome === "failed" && typeof target.call.crash?.message === "string" && !/craft-assertion:passed/u.test(target.call.stdout) && /^(?:AssertionError\b|assert\s)/u.test(target.call.crash?.message)) return "failed";
  if (report2.exitcode === 0 && report2.summary.passed === tests.length && target.outcome === "passed" && !target.call.crash && typeof target.call.stdout === "string" && target.call.stdout.match(/craft-assertion:/gu)?.length === 1 && /^craft-assertion:passed$/mu.test(target.call.stdout)) return "passed";
  return "unknown";
}
function goCase(events, item) {
  if (!Array.isArray(events) || !events.length) return "unknown";
  const pkg = events[0]?.Package;
  if (!pkg || events.some((event) => event?.Package !== pkg || event.Test && `${pkg}::${event.Test}` !== item)) return "unknown";
  if (events.some((event) => event.Action === "output" && /\(cached\)\s*$/u.test(event.Output))) return "unknown";
  const actions = events.filter((event) => event.Action !== "output");
  if (actions.length !== 4) return "unknown";
  const [open, start, finish, close] = actions;
  if (open.Action !== "start" || open.Test || start.Action !== "run" || !start.Test || finish.Test !== start.Test || finish.Action !== close.Action || close.Test || !["pass", "fail"].includes(close.Action)) return "unknown";
  const markers = events.filter((event) => event.Action === "output" && event.Test === start.Test && typeof event.Output === "string" && event.Output.includes("craft-assertion:"));
  if (markers.length !== 1 || markers[0].Output.match(/craft-assertion:/gu).length !== 1 || events.indexOf(markers[0]) <= events.indexOf(start) || events.indexOf(markers[0]) >= events.indexOf(finish)) return "unknown";
  const expected = close.Action === "pass" ? "passed" : "failed";
  const marker = markers[0].Output.trim().split(/\s+/u).at(-1);
  return marker === `craft-assertion:${expected}` ? expected : "unknown";
}

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
var digest = (data) => createHash("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path.join(parent, name);
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat3 = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat3 && !stat3.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs.renameSync(temp, file);
}
var sensitive = (text4) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text4);

// craft-super-code/scripts/lib/replay.mjs
import { isDeepStrictEqual } from "node:util";
function check(run, item) {
  if (!item || run?.isolated !== true || typeof run.revision !== "string" || !run.revision || run.revision.trim() !== run.revision || typeof run.trigger !== "string" || !run.trigger.trim() || run.fixture == null) return "unknown";
  return checkRun(run, item);
}
function consistentSuites(report2) {
  if (!Array.isArray(report2?.testResults) || !report2.testResults.length || report2.wasInterrupted !== void 0 && report2.wasInterrupted !== false) return false;
  let failures = 0;
  let failedSuites = 0;
  let total = 0;
  for (const suite of report2.testResults) {
    const entries = suite?.assertionResults;
    if (!Array.isArray(entries) || !entries.length || suite.skipped || suite.testExecError) return false;
    const failed = entries.filter((entry) => entry?.status === "failed").length;
    if (suite.status !== void 0 && suite.status !== (failed ? "failed" : "passed")) return false;
    if (entries.some((entry) => entry?.status === "passed" && ["failureMessages", "failureDetails"].some((key) => entry[key] !== void 0 && (!Array.isArray(entry[key]) || entry[key].length)))) return false;
    total += entries.length;
    failures += failed;
    failedSuites += Number(failed > 0);
  }
  const counters = {
    numPendingTests: 0,
    numPendingTestSuites: 0,
    numTodoTests: 0,
    numRuntimeErrorTestSuites: 0,
    numPassedTests: total - failures,
    numFailedTestSuites: failedSuites,
    numTotalTestSuites: report2.testResults.length,
    numPassedTestSuites: report2.testResults.length - failedSuites
  };
  return Object.entries(counters).every(([key, count]) => report2[key] === void 0 || report2[key] === count);
}
function checkRun(run, item) {
  const { report: report2 } = run;
  if (run.runner === "pytest") return pytestCase(report2, item);
  if (run.runner === "go") return goCase(report2, item);
  if (!consistentSuites(report2)) return "unknown";
  const cases = report2.testResults.flatMap((suite) => suite?.assertionResults);
  const selected = cases.filter((entry) => entry?.fullName === item);
  if (cases.length !== report2.numTotalTests || selected.length !== 1 || cases.some((entry) => !["passed", "failed"].includes(entry?.status))) return "unknown";
  const target = selected[0];
  if (report2.success === false && report2.numFailedTests === 1 && cases.filter((entry) => entry.status === "failed").length === 1 && target.status === "failed" && Array.isArray(target.failureMessages) && target.failureMessages.length === 1 && typeof target.failureMessages[0] === "string" && target.failureMessages[0].trim() && Array.isArray(target.failureDetails) && target.failureDetails.length === 1 && target.failureDetails[0]?.matcherResult?.pass === false) return "failed";
  if (report2.success === true && report2.numFailedTests === 0 && cases.every((entry) => entry.status === "passed") && Number.isSafeInteger(target.numPassingAsserts) && target.numPassingAsserts > 0) return "passed";
  return "unknown";
}
function replay(before, after, item) {
  const runner = before?.runner ?? "jest";
  if (!["go", "pytest", "jest"].includes(runner) || (after?.runner ?? "jest") !== runner) {
    return { previous: "unknown", current: "unknown", reproduced: false, source: "unsupported", advisory: true, code: 3 };
  }
  const previous = check(before, item);
  const current = check(after, item);
  const reproduced = previous === "failed" && current === "passed" && before.trigger === after.trigger && before.revision !== after.revision && isDeepStrictEqual(before.fixture, after.fixture);
  return {
    previous,
    current,
    reproduced,
    source: `reported-${runner}`,
    advisory: true,
    evidence: digest(JSON.stringify([item, before, after])),
    code: reproduced ? 0 : 3
  };
}

// craft-super-code/scripts/lib/report.mjs
import fs5 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs4 from "node:fs";
import path4 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var fields = {
  recall: ["displayed", "adoptions"],
  impact: ["callers", "truncated"],
  compression: ["rawChars", "savedChars", "expansions", "expandedChars"],
  protection: ["denials", "stopRequests"],
  verification: ["passes", "failures"],
  usage: ["matched", "inputTokens", "outputTokens", "reworkInputTokens"]
};
var day = 864e5;
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
function read(file, limit) {
  if (!path2.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat3 = fs2.lstatSync(file);
  if (!stat3.isFile() || stat3.size > limit)
    throw new Error("Unsupported file");
  return fs2.readFileSync(file, "utf8");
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
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage2, group) {
  const task = taskHash(root, taskId, group);
  const signals = {};
  const summary = { task_hash: task, advisory: true, windowDays: 7, incomplete: false, signals };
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
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task, now) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage2 && valid(usage2.matched) && usage2.matched > 0) {
    const values = {
      matched: usage2.matched,
      inputTokens: usage2.tokens?.input_tokens,
      outputTokens: usage2.tokens?.output_tokens,
      reworkInputTokens: usage2.reworkTokens?.input_tokens
    };
    const counts = Object.fromEntries(Object.entries(values).filter(([, n]) => typeof n === "number" && valid(n)));
    signals.usage = { source: "local", counts };
  }
  function add(role, metric, n) {
    if (Object.hasOwn(config, role) || !valid(n))
      return;
    const counts = signals[role].counts ?? {};
    const next = (counts[metric] ?? 0) + n;
    if (!valid(next))
      throw new Error("Overflow");
    counts[metric] = next;
    signals[role] = { source: "trace", counts };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= 7; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path2.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs2.existsSync(file))
        continue;
      try {
        for (const line of read(file, 1048576).split("\n")) {
          if (!line)
            continue;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= 7 * day))
              continue;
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
                  add("compression", "expandedChars", m.expanded_chars);
                }
                add("compression", "rawChars", m.raw_chars);
                add("compression", "savedChars", m.saved_chars);
                break;
              case "craft-datasec":
                add("protection", "denials", Number(event.outcome === "denied"));
                add("protection", "stopRequests", Number(m.decision === "stop_requested"));
                break;
              case "craft-super-code":
                if (event.cmd === "verify")
                  add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
                break;
            }
          } catch {
            summary.incomplete = true;
          }
        }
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
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path3.join(os.homedir(), ".craft-traces");
  const primaryDir = path3.resolve(rawPrimary.startsWith("~/") ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path3.join(path3.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs3.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs3.rmSync(path3.join(dir, name), { force: true });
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
    fs3.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path3.join(dir, filename);
    const isNewFile = !fs3.existsSync(target);
    fs3.appendFileSync(target, `${line}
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
    repo: repoRoot ? path3.basename(path3.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
  };
  const day2 = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const primaryWritten = appendJsonl(primaryDir, `events-${day2}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day2}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event };
  }
  return { written: false, path: null, event };
}
function taskSignals(root, taskId, options = {}, usage2) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage2, env.CRAFT_TASK_GROUP);
}

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
async function runTool(name, strings, flags, handler) {
  const start = performance.now();
  let root = process.cwd();
  let result;
  try {
    const options = {};
    for (const key of ["root", "task-id", ...strings]) options[key] = { type: "string" };
    for (const key of ["json", "help", ...flags]) options[key] = { type: "boolean" };
    const { values, positionals } = parseArgs({ options, allowPositionals: true });
    root = fs4.realpathSync(values.root || root);
    const git2 = (...args) => execFileSync2("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref) => git2("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
    result = await handler({ root, git: git2, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: name,
    outcome: process.exitCode ? "error" : "ok",
    repoRoot: root,
    durationMs: performance.now() - start,
    metrics: { exit_code: process.exitCode }
  });
}
function safePath(root, file) {
  const full = path4.resolve(root, file);
  const rel = path4.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path4.isAbsolute(rel) && !rel.split(path4.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path4.sep)) {
    cursor = path4.join(cursor, part);
    requireInput(!fs4.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/report.mjs
function readEvidence(root, file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs5.constants;
  const fd = fs5.openSync(safePath(root, file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat3 = fs5.fstatSync(fd);
    requireInput(stat3.isFile() && stat3.size <= limit, "Expected bounded evidence");
    const bytes = Buffer.alloc(stat3.size + 1);
    const size = fs5.readSync(fd, bytes);
    requireInput(size === stat3.size, "Incomplete evidence");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    fs5.closeSync(fd);
  }
}
function report(root, file) {
  requireInput(file, "Expected report path");
  try {
    return JSON.parse(readEvidence(root, file, 1024 * 1024));
  } catch {
    requireInput(false, "Expected a readable JSON file up to 1 MiB");
  }
}

// craft-super-code/scripts/lib/requirements.mjs
import { isDeepStrictEqual as isDeepStrictEqual2 } from "node:util";
var label = (s) => typeof s === "string" && /^[\w-][\w.-]{0,79}$/u.test(s);
var text = (s) => typeof s === "string" && s.length <= 1e3 && s.trim();
var distinct = (a) => Array.isArray(a) && new Set(a).size === a.length;
function graph(rows) {
  requireInput(Array.isArray(rows) && rows.length && rows.length <= 256, "Expected 1\u2013256 requirements");
  const byId = /* @__PURE__ */ new Map();
  for (const row of rows) {
    requireInput(
      label(row?.id) && !byId.has(row.id) && distinct(row.needs) && row.needs.every(label) && distinct(row.acceptance) && row.acceptance.every(text) && row.constraints && typeof row.constraints === "object" && !Array.isArray(row.constraints) && Object.entries(row.constraints).every(([key, value]) => label(key) && text(value)),
      "Expected distinct requirement IDs, dependencies, acceptance and constraints"
    );
    byId.set(row.id, row);
  }
  const waves = [];
  const done = /* @__PURE__ */ new Set();
  while (done.size < rows.length) {
    const wave = rows.filter((row) => !done.has(row.id) && row.needs.every((key) => done.has(key))).map((row) => row.id);
    requireInput(wave.length, "Missing requirement or dependency cycle");
    waves.push(wave);
    for (const id of wave) done.add(id);
  }
  return { requirements: byId, waves };
}
function requirements(current, before) {
  const { requirements: next, waves } = graph(current);
  const prior = before === void 0 ? /* @__PURE__ */ new Map() : graph(before).requirements;
  const affected = /* @__PURE__ */ new Set();
  const added = [];
  const changed = [];
  const missingAcceptance = [];
  const incompleteDesign = [];
  const constraints = /* @__PURE__ */ new Map();
  for (const id of waves.flat()) {
    const row = next.get(id);
    if (!prior.has(id)) added.push(id);
    else if (!isDeepStrictEqual2(row, prior.get(id))) changed.push(id);
    if (added.includes(id) || changed.includes(id) || row.needs.some((key) => affected.has(key))) affected.add(id);
    if (!row.acceptance.length) missingAcceptance.push(id);
    const d = row.design;
    if (!["flow", "exception", "decision", "risk", "rollback"].every((key) => text(d?.[key])) || !distinct(d.alternatives) || d.alternatives.length < 2 || !d.alternatives.every(text) || !d.alternatives.includes(d.decision)) {
      incompleteDesign.push(id);
    }
    for (const [key, value] of Object.entries(row.constraints)) {
      const group = constraints.get(key) ?? { values: /* @__PURE__ */ new Set(), owners: [] };
      group.values.add(value);
      group.owners.push(id);
      constraints.set(key, group);
    }
  }
  const conflicts = [...constraints].filter(([, g]) => g.values.size > 1).map(([key, group]) => ({ key, owners: group.owners }));
  const removed = [...prior.keys()].filter((id) => !next.has(id));
  return {
    digest: digest(JSON.stringify(current)),
    waves,
    added,
    changed,
    removed,
    affected: [...affected],
    missingAcceptance,
    incompleteDesign,
    conflicts,
    advisory: true,
    code: missingAcceptance.length || incompleteDesign.length || conflicts.length ? 3 : 0
  };
}

// craft-super-code/scripts/lib/joint.mjs
import fs12 from "node:fs";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs6 from "node:fs";
import path5 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.scratch)\//u;
function normalizeRelPath(filePath) {
  return String(filePath).replace(/\\/gu, "/").replace(/^\.\//u, "");
}
function isInternalMetaPath(filePath) {
  return INTERNAL_META_RE.test(normalizeRelPath(filePath));
}
function defaultRunGit(root, args, { maxBuffer = 8 * 1024 * 1024, timeout = 5e3 } = {}) {
  const res = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout,
    maxBuffer,
    windowsHide: true
  });
  return {
    status: res.error ? 128 : res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || ""
  };
}
function gitTrim(runGit, root, args) {
  const res = runGit(root, args);
  if (res.status !== 0) return null;
  const trimmed = res.stdout.trim();
  return trimmed || null;
}
function parsePorcelainZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = normalizeRelPath(token.slice(3));
    let origPath = null;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const next = tokens[i + 1];
      if (next !== void 0) {
        origPath = normalizeRelPath(next);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({ xy, path: filePath, origPath });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.xy.localeCompare(b.xy));
  return entries;
}
function parseRawDiffZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const header = tokens[i];
    if (!header.startsWith(":")) continue;
    const parts = header.slice(1).split(" ");
    const status = parts[4] || "";
    const firstPath = tokens[i + 1];
    if (firstPath === void 0) break;
    i += 1;
    let filePath = normalizeRelPath(firstPath);
    let origPath = null;
    if (status.startsWith("R") || status.startsWith("C")) {
      const destPath = tokens[i + 1];
      if (destPath !== void 0) {
        origPath = filePath;
        filePath = normalizeRelPath(destPath);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({
      oldMode: parts[0],
      newMode: parts[1],
      oldSha: parts[2],
      newSha: parts[3],
      status,
      path: filePath,
      origPath
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.status.localeCompare(b.status));
  return entries;
}
function parseBinaryNumstatZ(stdout) {
  const binaries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("-	-	")) continue;
    let filePath = token.slice(4);
    if (!filePath) {
      const dest = tokens[i + 2];
      if (dest) filePath = dest;
      i += 2;
    }
    const norm = normalizeRelPath(filePath);
    if (norm && !isInternalMetaPath(norm)) binaries.push(norm);
  }
  return [...new Set(binaries)].sort();
}
function parseIndexBlobsZ(stdout) {
  const map = /* @__PURE__ */ new Map();
  for (const record of String(stdout || "").split("\0")) {
    if (!record) continue;
    const tabIdx = record.indexOf("	");
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(" ");
    const filePath = normalizeRelPath(record.slice(tabIdx + 1));
    map.set(filePath, `${meta[0]}:${meta[1]}`);
  }
  return map;
}
function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}
function hashWorktreeFile(absPath, maxBytes, fsOps) {
  let stat3;
  try {
    stat3 = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat3.isSymbolicLink()) {
    try {
      const target = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash3("sha256").update(`SYMLINK\0${target}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat3.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat3.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest2 = createHash3("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest: digest2, binary };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
function makeUnknownResult({ scope, baseSha = null, headSha = null, treeSha = null, branch = null, files = [], untrackedHashed = [], binaryFiles = [], unknownReasons }) {
  return {
    ok: false,
    status: "unknown",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: null,
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons
  };
}
function computeRawScopedFingerprint({ runGit, root, scope, baseSha, targetSha, headSha, treeSha, branch, rawArgs, numstatArgs }) {
  const rawRes = runGit(root, rawArgs);
  if (rawRes.status !== 0) {
    return makeUnknownResult({ scope, baseSha, headSha, treeSha, branch, unknownReasons: [`git_diff_failed:${scope}`] });
  }
  const entries = parseRawDiffZ(rawRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const numRes = runGit(root, numstatArgs);
  const binaryFiles = numRes.status === 0 ? parseBinaryNumstatZ(numRes.stdout) : [];
  const hasher = createHash3("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
  for (const e of entries) {
    hasher.update(`${e.status}	${e.oldMode}	${e.newMode}	${e.oldSha}	${e.newSha}	${e.path}	${e.origPath || ""}\0`);
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files: entries.map((e) => e.path),
    untrackedHashed: [],
    binaryFiles,
    unknownReasons: []
  };
}
function computeTargetFingerprint(root, options = {}) {
  const scope = options.scope || "workspace";
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_FILE_BYTES;
  const runGit = options.runGit || defaultRunGit;
  const fsOps = options.fsOps || fs6;
  if (!VALID_SCOPES.includes(scope)) {
    return makeUnknownResult({ scope, unknownReasons: [`invalid_scope:${scope}`] });
  }
  const branch = gitTrim(runGit, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD"]);
  const treeSha = headSha ? gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD^{tree}"]) : null;
  if (scope === "staged") {
    const baseSha2 = headSha || EMPTY_TREE_SHA;
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: baseSha2,
      targetSha: "INDEX",
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--cached", "--raw", "-z", baseSha2],
      numstatArgs: ["diff", "--cached", "--numstat", "-z", baseSha2]
    });
  }
  if (scope === "commit") {
    const targetRef = options.targetRef || "HEAD";
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedTarget) {
      return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_target_ref:${targetRef}`] });
    }
    let resolvedBase;
    if (options.baseRef) {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", options.baseRef]);
      if (!resolvedBase) {
        return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_base_ref:${options.baseRef}`] });
      }
    } else {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", `${resolvedTarget}~1`]) || EMPTY_TREE_SHA;
    }
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: resolvedTarget,
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, resolvedTarget],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, resolvedTarget]
    });
  }
  if (scope === "merge-preview") {
    const baseRef = options.baseRef || "HEAD";
    const targetRef = options.targetRef || "HEAD";
    const resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", baseRef]);
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedBase || !resolvedTarget) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["invalid_merge_refs"]
      });
    }
    const mt = runGit(root, ["merge-tree", "--write-tree", resolvedBase, resolvedTarget]);
    if (mt.status === 1) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_conflict"]
      });
    }
    if (mt.status !== 0) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_tree_failed"]
      });
    }
    const mergedTree = mt.stdout.trim().split(/\r?\n/u)[0].trim();
    const res = computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: mergedTree,
      headSha,
      treeSha: mergedTree,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, mergedTree],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, mergedTree]
    });
    return res;
  }
  const statusRes = runGit(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (statusRes.status !== 0) {
    return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: ["git_status_failed"] });
  }
  const baseSha = headSha || EMPTY_TREE_SHA;
  const entries = parsePorcelainZ(statusRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const trackedPaths = entries.filter((e) => e.xy !== "??").map((e) => e.path);
  let indexBlobs = /* @__PURE__ */ new Map();
  if (trackedPaths.length > 0) {
    const lsRes = runGit(root, ["ls-files", "-s", "-z", "--", ...trackedPaths]);
    if (lsRes.status === 0) indexBlobs = parseIndexBlobsZ(lsRes.stdout);
  }
  const untrackedHashed = [];
  const binaryFiles = [];
  const unknownReasons = [];
  const hasher = createHash3("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path5.join(root, entry.path);
    const fileRes = hashWorktreeFile(absPath, maxBytes, fsOps);
    if (!fileRes.ok) {
      unknownReasons.push(`${entry.xy === "??" ? "untracked" : "file"}_${fileRes.reason}:${entry.path}`);
      continue;
    }
    if (entry.xy === "??") untrackedHashed.push(entry.path);
    if (fileRes.binary) binaryFiles.push(entry.path);
    const indexBlob = indexBlobs.get(entry.path) || "NOINDEX";
    hasher.update(`${entry.xy}	${entry.path}	${entry.origPath || ""}	${indexBlob}	${fileRes.kind}	${fileRes.digest}\0`);
  }
  const files = entries.map((e) => e.path);
  if (unknownReasons.length > 0) {
    return makeUnknownResult({
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      files,
      untrackedHashed,
      binaryFiles,
      unknownReasons
    });
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons: []
  };
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs7 from "node:fs";
import os2 from "node:os";
import path6 from "node:path";
import { pathToFileURL } from "node:url";
function assertionOffsets(file) {
  const stat3 = fs7.statSync(file);
  if (!stat3.isFile() || stat3.size > 1024 * 1024) return [];
  const ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
  const body = fs7.readFileSync(file, "utf8").replace(ignored, (token) => (token.startsWith("/") ? " " : "0").repeat(token.length));
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  if (/\bassert(?:\.ok)?\s*\(\s*true\s*[,)]/u.test(body)) return [];
  const assertion = /\b(?:assert(?:\.\w+)?|strictEqual|deepStrictEqual)\s*\(\s*[^)\s]|\bexpect\s*\(\s*[^)\s][^;]*?\)\s*\.\w+/gu;
  return [...body.matchAll(assertion)].map((match) => match.index);
}

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
var CRAFT_CONTEXT = "craft-context";
var CRAFT_CODEBASE = "craft-codebase";
var CRAFT_SUPER_CODE = "craft-super-code";
function taskMetadata(row) {
  const task = asString(row.craft_task_id) ?? asString(row.task_id);
  if (!task) return {};
  return { attribution: {
    task,
    stage: asString(row.stage) ?? "unknown",
    agent: asString(row.agent_id) ?? "unknown"
  } };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value) {
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function asNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function normalizeModel(model) {
  const bracket = model.indexOf("[");
  return bracket === -1 ? model : model.slice(0, bracket);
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
  if (/\bcraft-(?:verify|review|classify)(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_SUPER_CODE);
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
    const usage2 = claudeUsage(message.usage);
    if (!usage2) return void 0;
    const id = asString(obj.requestRef) ?? asString(message.id) ?? asString(obj.uuid);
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
      usage: usage2,
      ...taskMetadata(obj),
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
      const path13 = asString(raw.path);
      if (!path13) continue;
      parsed.push({
        host: "claude",
        at,
        path: path13,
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
function parseClaudeLines(lines) {
  const usage2 = [];
  const contextCosts = [];
  const toolResults = [];
  const instructions = [];
  for (const line of lines) {
    const event = parseClaudeLine(line);
    if (!event) continue;
    if (event.kind === "usage") usage2.push(event.block);
    else if (event.kind === "context") contextCosts.push(event.event);
    else if (event.kind === "tool_results") toolResults.push(...event.results);
    else {
      instructions.push(event.instructions);
      for (const extra of event.extra ?? []) instructions.push(extra);
    }
  }
  return { usage: usage2, contextCosts, toolResults, instructions };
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
function parseCodexLines(lines) {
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
  const usage2 = [];
  const instructions = [];
  const craftTurns = /* @__PURE__ */ new Set();
  const craftContextTurns = /* @__PURE__ */ new Set();
  const craftCodebaseTurns = /* @__PURE__ */ new Set();
  const craftSuperCodeTurns = /* @__PURE__ */ new Set();
  let currentTurn = "";
  for (const obj of records) {
    if (obj.type === "turn_context" && isRecord(obj.payload)) {
      currentTurn = asString(obj.payload.turn_id) ?? currentTurn;
      continue;
    }
    if (obj.type === "session_meta" && isRecord(obj.payload)) {
      const base = isRecord(obj.payload.base_instructions) ? obj.payload.base_instructions : {};
      const text4 = typeof base.text === "string" ? base.text : "";
      if (text4.length > 0) {
        instructions.push({
          host: "codex",
          at: asString(obj.timestamp) ?? "",
          path: "(base_instructions)",
          kind: "System",
          chars: text4.length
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
      usage2.push({
        id,
        at,
        turnId,
        model: rawModel === void 0 ? "(unknown)" : normalizeModel(rawModel),
        usage: usageRaw,
        ...taskMetadata(payload2),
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
      const text4 = Array.isArray(result.content) ? result.content.map((part) => isRecord(part) && typeof part.text === "string" ? part.text : "").join("\n") : "";
      const at = asString(obj.timestamp);
      if (text4.length > 0 && at) {
        instructions.push({
          host: "codex",
          at,
          path: codebaseCall ? "(craft-codebase tool_result)" : "(craft-context tool_result)",
          kind: "ToolResult",
          chars: text4.length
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
      const text4 = messageText(payload);
      const at = asString(obj.timestamp) ?? "";
      if (payload.role === "developer") {
        if (text4.includes("context_resolution_")) {
          instructions.push({
            host: "codex",
            at,
            path: "(craft-context receipt)",
            kind: "Injection",
            chars: text4.length
          });
        }
        if (text4.includes("<skills_instructions>")) {
          instructions.push({
            host: "codex",
            at,
            path: "(skills_instructions)",
            kind: "Skills",
            chars: text4.length
          });
        }
      } else if (payload.role === "user" && text4.startsWith("# AGENTS.md instructions")) {
        const header = text4.slice(0, text4.indexOf("\n") === -1 ? text4.length : text4.indexOf("\n"));
        const match = /^# AGENTS\.md instructions(?: for (.+))?$/.exec(header);
        instructions.push({
          host: "codex",
          at,
          path: match?.[1] ?? "(AGENTS.md)",
          kind: "Project",
          chars: text4.length
        });
      }
    }
  }
  return {
    usage: usage2.map((block) => {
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

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
function detectPluginBucket(text4) {
  if (/\bcraft-cb(?:\.mjs)?\b|craft_codebase|craft-codebase/iu.test(text4)) return "craft-codebase";
  if (/\bcraft-(?:verify|review|classify)(?:\.mjs)?\b|craft-super-code|super-code/iu.test(text4)) return "craft-super-code";
  if (/\bcraft-ctx(?:\.mjs)?\b|craft_context|craft-context/iu.test(text4)) return "craft-context";
  return null;
}
function asNum(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
}
function extractUsage(raw) {
  const nested = raw.usage && typeof raw.usage === "object" ? raw.usage : raw.usageMetadata;
  const src = nested && typeof nested === "object" ? nested : raw;
  const inputTokens = asNum(src.input_tokens ?? src.promptTokenCount);
  const outputTokens = asNum(src.output_tokens ?? src.candidatesTokenCount);
  const cacheReadTokens = asNum(src.cache_read_tokens ?? src.cachedContentTokenCount ?? src.cache_read_input_tokens);
  const cacheWriteTokens = asNum(src.cache_write_tokens ?? src.cache_creation_input_tokens);
  const reasoningTokens = asNum(src.reasoning_tokens ?? src.thoughtsTokenCount);
  const usage2 = {
    ...inputTokens !== void 0 ? { input_tokens: inputTokens } : {},
    ...outputTokens !== void 0 ? { output_tokens: outputTokens } : {},
    ...cacheReadTokens !== void 0 ? { cache_read_tokens: cacheReadTokens } : {},
    ...cacheWriteTokens !== void 0 ? { cache_write_tokens: cacheWriteTokens } : {},
    ...reasoningTokens !== void 0 ? { reasoning_tokens: reasoningTokens } : {}
  };
  return Object.keys(usage2).length > 0 ? usage2 : null;
}
function parseAntigravityLines(lines, conversationId = "") {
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
    const at = typeof obj.created_at === "string" ? obj.created_at : typeof obj.timestamp === "string" ? obj.timestamp : typeof obj.at === "string" ? obj.at : (/* @__PURE__ */ new Date(0)).toISOString();
    const serialized = JSON.stringify(obj);
    const bucket = detectPluginBucket(serialized);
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
    const usage2 = extractUsage(obj);
    if (usage2) {
      const stepIdx = typeof obj.step_index === "number" ? obj.step_index : i;
      const id = typeof obj.id === "string" ? obj.id : typeof obj.response_id === "string" ? obj.response_id : `${idPrefix}-${stepIdx}`;
      const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : "(unknown)";
      if (!usageById.has(id)) {
        usageById.set(id, {
          host: "antigravity",
          id,
          at,
          model,
          usage: usage2,
          ...taskMetadata(obj),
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

// craft-usage/aggregate.ts
var CRAFT_CONTEXT2 = "craft-context";
var CRAFT_CODEBASE2 = "craft-codebase";
var CRAFT_SUPER_CODE2 = "craft-super-code";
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
function addUsage(totals, usage2) {
  for (const key of METRIC_KEYS) {
    const value = usage2[key];
    if (value === void 0) continue;
    totals[key] = (totals[key] ?? 0) + value;
  }
  return totals;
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
    for (const block of group) if (block.at < first.at) first = block;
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
      usage: first.usage,
      ...attributionFor(group)
    };
    if (plugin) record.plugin = plugin;
    if (buckets.size > 0) record.plugins = [...buckets];
    records.push(record);
  }
  return records;
}
function attributionFor(group) {
  const identities = new Set(group.map((block) => JSON.stringify(block.attribution)).filter(Boolean));
  if (identities.size !== 1) return {};
  return { attribution: group.find((block) => block.attribution).attribution };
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

// craft-usage/task.ts
import { createHash as createHash4 } from "node:crypto";

// craft-usage/pricing.ts
import fs8 from "node:fs";
import os3 from "node:os";
import path7 from "node:path";
var DEFAULT_PRICING_TABLE = {
  "claude-opus-4": { input: 15, output: 75, cache_read: 1.5, cache_write: 18.75 },
  "claude-sonnet-4": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-7-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-5-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-haiku-4": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  "claude-3-5-haiku": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  "gpt-5": { input: 1.25, output: 10, cache_read: 0.125 },
  "gpt-5-codex": { input: 1.25, output: 10, cache_read: 0.125 },
  "gpt-4.1": { input: 2, output: 8, cache_read: 0.5 },
  "o3": { input: 2, output: 8, cache_read: 0.5 },
  "o4-mini": { input: 1.1, output: 4.4, cache_read: 0.275 },
  "gemini-2.5-pro": { input: 1.25, output: 10, cache_read: 0.3125 },
  "gemini-2.5-flash": { input: 0.15, output: 0.6, cache_read: 0.0375 },
  "gemini-4-carbon": { input: 2.5, output: 15, cache_read: 0.625 },
  "gemini-4-neon": { input: 0.5, output: 3, cache_read: 0.125 },
  "deepseek-reasoner": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-r1": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-chat": { input: 0.27, output: 1.1, cache_read: 0.07 },
  "deepseek-v3": { input: 0.27, output: 1.1, cache_read: 0.07 }
};
function loadPricingTable(env = process.env) {
  const customPath = env.CRAFT_PRICING_FILE || path7.join(os3.homedir(), ".craft", "pricing.json");
  try {
    if (!fs8.existsSync(customPath)) return DEFAULT_PRICING_TABLE;
    const raw = JSON.parse(fs8.readFileSync(customPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_PRICING_TABLE;
    const merged = { ...DEFAULT_PRICING_TABLE };
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const rec = v;
      if (typeof rec.input === "number" && typeof rec.output === "number") {
        merged[k.toLowerCase()] = {
          input: rec.input,
          output: rec.output,
          ...typeof rec.cache_read === "number" ? { cache_read: rec.cache_read } : {},
          ...typeof rec.cache_write === "number" ? { cache_write: rec.cache_write } : {},
          ...typeof rec.reasoning === "number" ? { reasoning: rec.reasoning } : {}
        };
      }
    }
    return merged;
  } catch {
    return DEFAULT_PRICING_TABLE;
  }
}
function matchModelPrice(model, table) {
  const normalized2 = model.trim().toLowerCase().replace(/^[^/]+\//u, "");
  if (!normalized2 || normalized2 === "(unknown)") return null;
  if (Object.hasOwn(table, normalized2)) return { key: normalized2, price: table[normalized2] };
  let bestKey = null;
  for (const key of Object.keys(table)) {
    const k = key.toLowerCase();
    if (normalized2 === k || normalized2.startsWith(`${k}-`) || normalized2.startsWith(`${k}.`) || normalized2.startsWith(`${k}_`) || normalized2.startsWith(k)) {
      if (!bestKey || k.length > bestKey.length) bestKey = key;
    }
  }
  return bestKey ? { key: bestKey, price: table[bestKey] } : null;
}
function estimateCostUsd(model, totals, table = DEFAULT_PRICING_TABLE) {
  const hit = matchModelPrice(model, table);
  if (!hit) return { usd: null, matched: null };
  const p = hit.price;
  const input = Math.max(0, totals.input_tokens ?? 0);
  const output = Math.max(0, totals.output_tokens ?? 0);
  const cacheRead = Math.max(0, totals.cache_read_tokens ?? 0);
  const cacheWrite = Math.max(0, totals.cache_write_tokens ?? 0);
  const reasoning = Math.max(0, totals.reasoning_tokens ?? 0);
  const usd = (input * p.input + output * p.output + cacheRead * (p.cache_read ?? p.input * 0.25) + cacheWrite * (p.cache_write ?? p.input * 1.25) + reasoning * (p.reasoning ?? p.output)) / 1e6;
  return { usd: Number(usd.toFixed(6)), matched: hit.key };
}

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";
function loadPriceHistory(file) {
  if (!file) return [];
  const stat3 = lstatSync(file);
  if (!stat3.isFile() || stat3.size > 1048576) throw new Error("Invalid pricing archive");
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
        if (!allowed.has(metric) || !Number.isFinite(price) || price < 0) throw new Error("Invalid rate");
      }
    }
    return { effective, rates };
  });
}

// craft-usage/task.ts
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
  const declared = /* @__PURE__ */ new Set();
  let billed = 0;
  if (ledger) {
    for (const item of links) {
      const id = key(item.host, item.id);
      if (item.task !== task || declared.has(id) || !Number.isSafeInteger(item.usdMicros) || item.usdMicros < 0 || !Number.isSafeInteger(billed + item.usdMicros)) throw Error("Invalid request bill");
      billed += item.usdMicros;
      declared.add(id);
    }
  }
  const hosts2 = /* @__PURE__ */ new Map();
  let priced = 0;
  let estimate = 0;
  const versions = /* @__PURE__ */ new Map();
  const unassignedTokens = emptyTotals();
  const reworkTokens = emptyTotals();
  const assignments = /* @__PURE__ */ new Map();
  const automatic = records.filter((row) => row.attribution).map((row) => ({ id: row.id, host: row.host, ...row.attribution }));
  for (const link of [...automatic, ...links]) {
    if (!link || !["codex", "claude", "antigravity"].includes(link.host) || ![link.task, link.id, link.stage, link.agent].every((s) => typeof s === "string" && s.trim())) {
      throw new Error("Invalid request link");
    }
    const id = key(link.host, link.id);
    const value = { task: link.task, stage: link.stage, agent: link.agent };
    if (assignments.has(id) && JSON.stringify(assignments.get(id)) !== JSON.stringify(value)) {
      throw new Error("Conflicting request attribution");
    }
    assignments.set(id, value);
  }
  for (const [id, row] of index) if (!assignments.has(id)) addUsage(unassignedTokens, row.usage);
  const tokens = emptyTotals();
  const models = /* @__PURE__ */ new Map();
  const stages = /* @__PURE__ */ new Map();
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
    const cost = estimateCostUsd(row.model, row.usage, rates);
    if (cost.matched !== null) group.rates.set(cost.matched, rates[cost.matched]);
    if (link.stage === "rework") addUsage(reworkTokens, row.usage);
    if (cost.usd !== null) {
      group.priced++;
      estimate += cost.usd;
      priced++;
    }
    models.set(row.model, addUsage(models.get(row.model) ?? emptyTotals(), row.usage));
    hosts2.set(row.host, addUsage(hosts2.get(row.host) ?? emptyTotals(), row.usage));
    addUsage(tokens, row.usage);
    stages.set(link.stage, addUsage(stages.get(link.stage) ?? emptyTotals(), row.usage));
    agents.set(link.agent, addUsage(agents.get(link.agent) ?? emptyTotals(), row.usage));
  }
  const observedCoverage = matched ? "partial" : "unknown";
  const observed = (tokens.input_tokens ?? 0) + (tokens.output_tokens ?? 0);
  let state = "unknown";
  if (tokenLimit === void 0) state = "disabled";
  else if (observed >= tokenLimit) state = "reached";
  else if (complete && !missing) state = "within";
  return {
    task,
    models: Object.fromEntries(models),
    budget: { state, tokenLimit, observedInputOutput: matched && complete && !missing ? observed : null },
    matched,
    missing,
    tokens,
    hosts: Object.fromEntries(hosts2),
    billing: {
      source: "local-api-pricing",
      rates: Object.fromEntries(versions.get("current")?.rates ?? []),
      versions: [...versions].map(([effective, group]) => ({
        effective,
        requests: group.requests,
        priced: group.priced,
        rates: Object.fromEntries(group.rates)
      })),
      tableDigest: createHash4("sha256").update(JSON.stringify(history.length ? history : pricing)).digest("hex"),
      estimatedUsd: priced ? Number(estimate.toFixed(6)) : null,
      actualUsd: complete && !missing ? billed / 1e6 : null,
      billSource: ledger ? "user-supplied-request-list" : null,
      billDigest: ledger ? createHash4("sha256").update(JSON.stringify(ledger)).digest("hex") : null,
      unpriced: matched - priced
    },
    stages: Object.fromEntries(stages),
    agents: Object.fromEntries(agents),
    unassignedTokens,
    reworkTokens,
    unattributed: [...index.keys()].filter((id) => !assignments.has(id)).length,
    coverageScope: ledger ? "declared-requests" : "observed-logs",
    coverage: complete && !missing ? "complete" : observedCoverage
  };
}

// craft-super-code/scripts/lib/outcomes.mjs
import path9 from "node:path";
import fs10 from "node:fs";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import fs9 from "node:fs";
import path8 from "node:path";
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs9.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs9.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, data) {
  fs9.mkdirSync(path8.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs9.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}
`, "utf8");
  fs9.renameSync(tmpPath, filePath);
}
function sanitizeTaskId(taskId) {
  const id = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id)) throw new Error("invalid task id");
  return id;
}
function getCurrentBranch(root) {
  const res = spawnSync2("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId) {
  let cursor = root;
  for (const part of [".craft", "tmp", "tasks", sanitizeTaskId(taskId)]) {
    cursor = path8.join(cursor, part);
    if (fs9.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
}
function evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs }) {
  const staleReasons = [];
  if (task.branch && currentBranch && task.branch !== currentBranch) {
    staleReasons.push("branch_mismatch");
  }
  const tsStr = task.approvedAt || task.updatedAt || task.at || null;
  if (tsStr !== null) {
    const ts = Date.parse(String(tsStr));
    if (!Number.isFinite(ts) || nowMs - ts > ttlMs || nowMs - ts < -6e4) {
      staleReasons.push("expired_ttl");
    }
  }
  const planChanged = Boolean(
    task.planHash && (task.approvedPlanHash && task.planHash !== task.approvedPlanHash || task.approved === true && !task.approvedPlanHash && task.schema === TASK_STATE_SCHEMA)
  );
  const stale = staleReasons.length > 0;
  const effectiveApproved = Boolean(task.approved === true && !stale && !planChanged);
  return { stale, staleReasons, planChanged, effectiveApproved };
}
function readTaskState(root, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path8.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(path8.join(tmpDir, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path8.join(tmpDir, "task-gate.json"));
      if (legacy) {
        task = legacy;
        source = "legacy";
        taskId = typeof legacy.taskId === "string" && legacy.taskId.trim() ? sanitizeTaskId(legacy.taskId) : null;
      }
    }
  }
  if (!task) {
    return {
      exists: false,
      source: "none",
      taskId: null,
      task: null,
      currentBranch,
      stale: false,
      staleReasons: [],
      planChanged: false,
      effectiveApproved: false
    };
  }
  const freshness = evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs });
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}
function recordTaskEvidence(root, kind, receipt2, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const tmpDir = path8.join(resolvedRoot, ".craft", "tmp");
  const activeState = readTaskState(resolvedRoot, { taskId: options.taskId });
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : activeState.taskId;
  const branch = receipt2.branch !== void 0 ? receipt2.branch : getCurrentBranch(resolvedRoot);
  const enriched = {
    ...receipt2,
    planHash: activeState.task?.planHash,
    planVersion: activeState.task?.planVersion,
    ...taskId ? { taskId } : {},
    ...branch ? { branch } : {}
  };
  writeJsonAtomic(path8.join(tmpDir, `${kind}-last.json`), enriched);
  if (taskId) {
    const taskDir = getTaskDir(resolvedRoot, taskId);
    const taskFile = path8.join(taskDir, `${kind}-last.json`);
    writeJsonAtomic(taskFile, enriched);
    const statePath = path8.join(taskDir, "state.json");
    const taskState = readJsonSafe(statePath);
    if (taskState) {
      const evidence = { ...taskState.evidence || {}, [kind]: { path: path8.relative(resolvedRoot, taskFile).replace(/\\/gu, "/"), status: enriched.status || null, diffHash: enriched.diffHash || null, at: enriched.at || (/* @__PURE__ */ new Date()).toISOString() } };
      const deliveryStatus = kind === "verify" && enriched.exitCode === 3 ? "handed_off" : taskState.deliveryStatus;
      writeJsonAtomic(statePath, { ...taskState, evidence, deliveryStatus });
    }
  }
  return enriched;
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(path8.join(resolvedRoot, ".craft", "tmp", `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function checkReceiptFreshness(receipt2, { fp, currentBranch, taskId }) {
  const reasons = [];
  if (receipt2.mutatedDuringRun === true || receipt2.beforeDigest && receipt2.afterDigest && receipt2.beforeDigest !== receipt2.afterDigest) {
    reasons.push("mutated_during_run");
  }
  if (receipt2.taskId && taskId && sanitizeTaskId(receipt2.taskId) !== sanitizeTaskId(taskId)) {
    reasons.push("task_mismatch");
  }
  if (receipt2.branch && currentBranch && receipt2.branch !== currentBranch) {
    reasons.push("branch_mismatch");
  }
  if (receipt2.scope && receipt2.scope !== fp.scope) {
    reasons.push("scope_mismatch");
  }
  const recordedHash = receipt2.diffHash ?? receipt2.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}

// craft-super-code/scripts/lib/outcomes.mjs
function sample(root, taskId) {
  const { task } = readTaskState(root, { taskId });
  requireInput(task?.taskId, "No current task");
  const file = safePath(root, path9.join(getTaskDir(root, task.taskId), "outcomes.json"));
  const all = fs10.existsSync(file) ? JSON.parse(fs10.readFileSync(file, "utf8")) : {};
  const key = digest(JSON.stringify([task.planHash, task.planVersion]));
  all[key] ||= { mode: task.mode, attempts: 0, failures: 0, uses: [], recalled: false };
  if (all[key].mode !== task.mode) all[key].mode = "unknown";
  return { row: all[key], save: () => atomic(file, JSON.stringify(all)) };
}
function usageObservation(root, taskId) {
  try {
    return sample(root, taskId).row.usage;
  } catch {
    return void 0;
  }
}
function recordAcceptance(root, taskId, rows) {
  const { row, save } = sample(root, taskId);
  row.firstAcceptance ??= rows.every((item) => item.result === "pass");
  save();
}
function measureUsage(root, taskId, file, host, links) {
  const { row, save } = sample(root, taskId);
  requireInput(row.attempts && ["claude", "codex", "antigravity"].includes(host), "Expected verified task and host");
  let content;
  let report2;
  let charges;
  try {
    content = readEvidence(root, file, 8388608);
    const lines = content.split(/\r?\n/u);
    const parse2 = {
      claude: parseClaudeLines,
      codex: parseCodexLines,
      antigravity: parseAntigravityLines
    }[host];
    let records = parse2(lines).usage;
    let ledger = [];
    if (links) {
      ledger = JSON.parse(readEvidence(root, links, 1048576));
      requireInput(ledger?.closed === true, "Expected closed request list");
      for (const line of lines) if (line.trim()) JSON.parse(line);
      records = records.map((record) => ({ ...record, host }));
    } else if (host === "claude") records = dedupeClaude(records);
    else if (host === "codex") records = dedupeCodex(records);
    const history = process.env.CRAFT_PRICING_HISTORY;
    report2 = reconcileTask(taskId, records, ledger, loadPricingTable(), history);
    if (report2.coverage === "complete") {
      charges = ledger.requests.map(({ id, usdMicros }) => [
        digest(JSON.stringify([host, id])),
        usdMicros
      ]);
    }
  } catch {
    requireInput(false, "Invalid usage evidence, request list or pricing history");
  }
  requireInput(report2.matched && Object.values(report2.tokens).some(Number.isSafeInteger), "No attributed usage for this task");
  const evidence = links ? JSON.stringify([digest(content), report2.billing.billDigest]) : content;
  const { tokens, matched, coverage, billing, reworkTokens } = report2;
  delete row.tokens;
  delete row.source;
  const receipt2 = digest(evidence);
  row.usage = { host, digest: receipt2, tokens, matched, coverage, billing, reworkTokens, charges };
  save();
  return row;
}
function measure(root, taskId, tokens, source) {
  const { row, save } = sample(root, taskId);
  requireInput(row.attempts && Number.isSafeInteger(tokens) && tokens >= 0 && ["codex", "claude", "antigravity"].includes(source), "Need verification and measured task tokens with host");
  delete row.usage;
  row.tokens = tokens;
  row.source = source;
  save();
  return row;
}
function metrics(root, useId) {
  const dir = safePath(root, ".craft/tmp/tasks");
  const groups = /* @__PURE__ */ new Map();
  for (const id of fs10.existsSync(dir) ? fs10.readdirSync(dir) : []) {
    const file = safePath(root, path9.join(dir, id, "outcomes.json"));
    if (!fs10.existsSync(file)) continue;
    for (const row of Object.values(JSON.parse(fs10.readFileSync(file, "utf8")))) {
      if (useId && !row.uses.includes(digest(useId))) continue;
      let use = row.recalled ? "recalled" : "unrecorded";
      if (row.uses.length) use = "used";
      const host = row.usage?.host ?? row.source ?? "unknown";
      const mode = ["manual", "auto"].includes(row.mode) ? row.mode : "unknown";
      const key = [mode, host, use].join("/");
      const bucket = groups.get(key) || { mode, host, use, tasks: 0, passed: 0, firstPass: 0, retries: 0, measured: 0, tokens: 0 };
      bucket.tasks++;
      if (typeof row.firstAcceptance === "boolean") {
        bucket.acceptedFirst = (bucket.acceptedFirst || 0) + Number(row.firstAcceptance);
        bucket.assessed = (bucket.assessed || 0) + 1;
      }
      bucket.passed += Number(row.passed);
      bucket.firstPass += Number(row.firstPass);
      bucket.retries += row.failures - Number(!row.passed);
      let { tokens } = row;
      if (row.usage) {
        const { coverage, tokens: usage2 } = row.usage;
        tokens = coverage === "complete" ? usage2.input_tokens + usage2.output_tokens : void 0;
      }
      if (Number.isSafeInteger(tokens)) {
        bucket.measured++;
        bucket.tokens += tokens;
      }
      groups.set(key, bucket);
    }
  }
  return [...groups.values()].map((b) => ({
    ...b,
    firstAcceptanceRate: b.assessed ? b.acceptedFirst / b.assessed : null,
    firstPassRate: b.firstPass / b.tasks,
    retriesPerTask: b.retries / b.tasks,
    tokensPerTask: b.measured ? b.tokens / b.measured : null
  }));
}

// craft-super-code/scripts/lib/delivery.mjs
import fs11 from "node:fs";
import path10 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
var normalized = (rows) => [...rows].sort((a, b) => a.localeCompare(b));
var same = (a, b) => hash(normalized(a)) === hash(normalized(b));
var removable = /* @__PURE__ */ new Set(["removed_assertion", "removed_test_definition", "deleted_test_file"]);
var testPath = /(?:^|\/)(?:tests?\/|__tests__\/|test[-_.])|(?:[.-](?:spec|test)\.|Test\.java$|_test\.)/iu;
function concise(s) {
  requireInput(typeof s === "string" && s.trim() && s.length <= 500 && !sensitive(s), "Expected short, non-sensitive evidence");
  return s.trim();
}
function identify(findings) {
  return findings.map((f) => ({
    file: f.file,
    line: f.line,
    rule: f.rule,
    id: hash(f),
    eligible: removable.has(f.rule) && testPath.test(f.file) && !f.evidence.startsWith("\u65AD\u8A00\u88AB\u6CE8\u91CA")
  }));
}
function load(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = path10.join(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs11.existsSync(file) ? JSON.parse(fs11.readFileSync(safePath(root, file), "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read2 = (kind) => {
    const receipt2 = readTaskEvidence(root, kind, state);
    return receipt2?.diffHash === fp.digest && !receipt2.mutatedDuringRun ? receipt2 : null;
  };
  return { items, file, data, verify: read2("verify"), review: read2("review") };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token) => token.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)));
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review } = load(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify));
  const fresh = tested && data.verification === hash(verify);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, verification, ready: rows.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows };
}
function checkMap(root, fp, rows) {
  for (const row of rows) {
    concise(row.entry);
    concise(row.expected);
    for (const key of ["files", "tests"]) {
      requireInput(Array.isArray(row[key]) && row[key].length, "Missing " + key);
      for (const name of row[key]) {
        const full = safePath(root, concise(name));
        requireInput(path10.relative(root, full) === name && !isInternalMetaPath(name), "Expected repository path");
        if (key === "files") requireInput(fp.files.includes(name), "Implementation outside diff");
        else requireInput(testPath.test(name) && fs11.statSync(full).isFile(), "Expected a test file");
      }
    }
  }
  return rows.map(({ item, files, tests, entry, expected }) => ({ item, files, tests, entry, expected }));
}
function recordDelivery(root, taskId, action, actor, rows, findings = []) {
  const fp = computeTargetFingerprint(root);
  const { file, data, items, verify, review } = load(root, taskId, fp);
  const who = concise(actor).toLowerCase();
  requireInput(/^[\w.-]+$/u.test(who), "Expected a session label");
  requireInput(Array.isArray(rows) && rows.length, "Expected a nonempty evidence array");
  if (action === "observe") {
    requireInput(new Set(rows.map((row) => row.stage)).size === rows.length, "Duplicate observation");
    data.observations ??= {};
    for (const row of rows) {
      requireInput(["merge", "configuration", "migration", "deployment", "runtime"].includes(row.stage) && ["pass", "fail", "blocked", "unknown", "not-run"].includes(row.result), "Invalid observation");
      data.observations[row.stage] = {
        result: row.result,
        target: concise(row.target),
        evidence: concise(row.evidence),
        actor: who,
        at: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    atomic(file, JSON.stringify(data));
    requireInput(fs11.readFileSync(file, "utf8") === JSON.stringify(data), "Observation readback failed");
    return { recorded: action, count: rows.length, diff: fp.digest };
  }
  if (action !== "retire") requireInput(same(items, rows.map((r) => r.item)), "Map every acceptance item exactly once");
  if (action === "map") {
    requireInput(!data.author || data.author === who, "Wrong implementation owner");
    data.rows = checkMap(root, fp, rows);
    data.author = who;
    delete data.qa;
    delete data.reviewer;
    delete data.verification;
    delete data.retirement;
  } else {
    requireInput(data.rows && who !== data.author, "Independent actor and current map required");
    if (action === "qa") {
      requireInput(verified(root, data, verify), "Run anti-gaming verification naming each mapped test first");
      data.qa = rows.map((r) => {
        requireInput(["pass", "fail", "blocked"].includes(r.result), "Invalid QA result");
        return { item: r.item, result: r.result, observed: concise(r.observed), evidence: concise(r.evidence) };
      });
      data.verification = hash(verify);
      data.reviewer = who;
    } else {
      requireInput(action === "retire" && review?.status === "pass" && review.verdict === "LGTM", "Fresh independent diff review required");
      const ids = findings.map((f) => f.id);
      requireInput(ids.length && findings.every((f) => f.eligible) && same(ids, rows.flatMap((r) => r.ids)) && verify?.blockedFindings === hash(ids), "Findings changed, incomplete or ineligible");
      const decisions = rows.map((r) => {
        const link = data.rows.find((row) => row.item === r.item);
        requireInput(Array.isArray(r.ids) && r.ids.length && link?.tests.includes(r.replacement) && fp.files.includes(r.replacement) && testMentioned(root, verify.testCommands, r.replacement), "Missing executed replacement in this diff");
        return { ids: r.ids, item: r.item, reason: concise(r.reason), replacement: r.replacement };
      });
      data.retirement = { actor: who, decisions, commands: hash(verify.commands), reviewed: hash(review), ids };
    }
  }
  data.at = (/* @__PURE__ */ new Date()).toISOString();
  atomic(file, JSON.stringify(data));
  if (action === "qa") recordAcceptance(root, taskId, data.qa);
  return { recorded: action, count: rows.length, diff: fp.digest };
}

// craft-super-code/scripts/lib/joint.mjs
function inspect(root, repo) {
  const dir = safePath(root, repo.name);
  if (!fs12.existsSync(`${dir}/.git`)) return { state: "missing" };
  try {
    const fp = computeTargetFingerprint(dir);
    const status = productStatus(dir, repo.task, fp);
    const state = readTaskState(dir, { taskId: repo.task });
    const review = readTaskEvidence(dir, "review", state);
    const ready = status.ready && status.stages.codeReview === "pass" && review?.verdict === "LGTM";
    return {
      state: ready ? "accepted" : "incomplete",
      stages: status.stages,
      plan: digest(JSON.stringify([state.task.planHash, state.task.planVersion])),
      head: fp.headSha,
      diff: fp.digest,
      verifiedAt: Date.parse(status.verification?.at),
      items: new Map(status.rows.map((row) => [row.item, row.qa?.evidence]))
    };
  } catch {
    return { state: "unverified" };
  }
}
function verifyContract(root, file, tests, binding, evidence) {
  if (!tests) {
    requireInput(file === void 0, "Set contract.tests before supplying --file");
    const attested = Boolean(evidence?.startsWith(`joint-${binding} `) && evidence.trim().length > binding.length + 6);
    return { status: attested ? "attested" : "awaiting_qa", accepted: attested };
  }
  if (file === void 0) return { status: "missing_report", accepted: false };
  const input = report(root, file);
  if (input?.binding !== binding) return { status: "stale_report", accepted: false };
  const { runs } = input;
  if (!Array.isArray(runs) || runs.length !== tests.length || tests.some(({ runner, item }, i) => runs[i]?.runner !== runner || runs[i].item !== item)) {
    return { status: "incomplete_report", accepted: false };
  }
  const unverified = [];
  for (const [index, run] of runs.entries()) {
    if (checkRun(run, run.item) !== "passed") unverified.push(index);
  }
  if (unverified.length) return { status: "unverified", accepted: false, unverified };
  const qaReference = `joint-${binding} report-${digest(JSON.stringify(input))}`;
  const accepted = evidence === qaReference;
  return { status: accepted ? "verified" : "awaiting_qa", accepted, qaReference };
}
function joint(root, plan, file) {
  const pending = plan?.repositories;
  requireInput(Array.isArray(pending) && pending.length >= 2 && pending.length <= 32, "Expected 2\u201332 repositories");
  const names = /* @__PURE__ */ new Set();
  const directories = /* @__PURE__ */ new Set();
  for (const repo of pending) {
    requireInput(typeof repo?.name === "string" && /^[\w-][\w.-]{0,99}$/u.test(repo.name) && typeof repo.task === "string" && /^[\w-][\w.-]{0,79}$/u.test(repo.task) && Array.isArray(repo.needs) && !names.has(repo.name), "Invalid or duplicate repository");
    names.add(repo.name);
    const directory2 = safePath(root, repo.name);
    if (!fs12.existsSync(directory2)) continue;
    const canonical = fs12.realpathSync(directory2);
    requireInput(!directories.has(canonical), "Duplicate directory");
    directories.add(canonical);
  }
  requireInput(names.has(plan.contract?.repository) && typeof plan.contract.item === "string" && plan.contract.item.trim(), "Expected a joint acceptance item");
  const { tests } = plan.contract;
  if (tests !== void 0) {
    requireInput(
      Array.isArray(tests) && tests.length > 0 && tests.length <= 64 && tests.every((row) => ["jest", "pytest", "go"].includes(row?.runner) && typeof row.item === "string" && row.item.trim() && row.item.length <= 500) && new Set(tests.map(({ runner, item }) => JSON.stringify([runner, item]))).size === tests.length,
      "Expected 1\u201364 unique contract tests with runner and item"
    );
  }
  const results = /* @__PURE__ */ new Map();
  const waves = [];
  while (results.size < pending.length) {
    const wave = pending.filter((r) => !results.has(r.name) && r.needs.every((name) => results.has(name)));
    requireInput(wave.length, "Dependency cycle or missing dependency");
    waves.push(wave.map((r) => r.name));
    for (const repo of wave) {
      const info = inspect(root, repo);
      const blockedBy = repo.needs.filter((name) => {
        const upstream = results.get(name);
        return upstream.state !== "accepted" || upstream.verifiedAt > info.verifiedAt;
      });
      if (blockedBy.length) info.state = "blocked";
      results.set(repo.name, { ...info, blockedBy });
    }
  }
  const owner = results.get(plan.contract.repository);
  const repositories = [...results].map(([name, info]) => ({ name, ...info, items: void 0 }));
  const identity = [
    plan.contract.repository,
    plan.contract.item,
    pending.map(({ name, task, needs }) => [name, task, needs]),
    repositories.map(({ name, head, diff, verifiedAt }) => [name, head, diff, verifiedAt])
  ];
  if (tests) {
    identity.push(tests.map(({ runner, item }) => [runner, item]), repositories.map((r) => r.plan));
  }
  const binding = digest(JSON.stringify(identity));
  const evidence = owner.items?.get(plan.contract.item);
  const contract = verifyContract(root, file, tests, binding, evidence);
  const ready = repositories.every((info) => info.state === "accepted" && info.verifiedAt <= owner.verifiedAt) && contract.accepted;
  return { ready, binding, waves, repositories, contract, code: ready ? 0 : 3 };
}

// craft-super-code/scripts/craft-delivery.mjs
import fs16 from "node:fs";

// craft-super-code/scripts/lib/task-transfer.mjs
import fs14 from "node:fs";

// craft-super-code/scripts/lib/continuity.mjs
import path11 from "node:path";
import fs13 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
var text2 = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var common = (root) => fs13.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load2(dir) {
  const file = path11.join(dir, "worktrees.json");
  const stat3 = fs13.lstatSync(file, { throwIfNoEntry: false });
  if (!stat3) return [];
  if (!stat3.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs13.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function registry(root) {
  return load2(storePath(root, false));
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path11.join(dir, "writer.lock");
  fs13.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 384 });
  try {
    const tasks = load2(dir);
    const save = () => atomic(path11.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    fs13.unlinkSync(lock);
  }
}
function update(task, opts) {
  if (occupied(task, opts.owner)) throw Error(`Task occupied by another session until ${task.lease.until}`);
  if (opts.owner) task.lease = { key: ownerKey(opts.owner), host: text2(opts.host || "cli"), until: new Date(Date.now() + 30 * 60 * 1e3).toISOString() };
  for (const key of ["progress", "next", "ticket", "topic"]) if (opts[key]) task[key] = text2(opts[key]);
  if (opts.decision && !task.decisions.includes(text2(opts.decision))) task.decisions.push(text2(opts.decision));
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id) => /^[\w-]{1,80}$/u.test(id))])];
}
function checkOwner(root, owner, renew = false) {
  if (!fs13.existsSync(path11.join(root, ".git"))) return;
  const tasks = registry(root);
  if (!tasks.length) return;
  const task = active(tasks, branchOf(root));
  if (occupied(task, owner)) throw Error(`Worktree occupied by another session until ${task.lease.until}`);
  if (renew && owner && task && (!task.lease || Date.parse(task.lease.until) - Date.now() < 15 * 60 * 1e3)) {
    transaction(root, (rows) => update(active(rows, task.branch), { owner }));
  }
}

// craft-super-code/scripts/lib/task-transfer.mjs
var schema = "craft.task.brief.v2";
var progressKeys = ["decisions", "completed", "pending", "blockers"];
var hash2 = (value) => digest(JSON.stringify(value));
var isHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
var text3 = (value) => typeof value === "string" && !sensitive(value) && !/\[CRAFT_|[\x00-\x08\x0b-\x1f]|(?:\/Users\/|\/home\/|[a-z]:\\|:\/\/[^/\s]+@)/iu.test(value);
var hosts = ["claude", "codex", "antigravity", "cli"];
function parse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("Invalid task JSON"), { exitCode: 2 });
  }
}
function progress(data) {
  requireInput(data && Object.keys(data).length && Object.keys(data).every((k) => progressKeys.includes(k)), "Invalid checkpoint fields");
  return Object.fromEntries(progressKeys.map((k) => {
    const rows = data[k] ?? [];
    requireInput(Array.isArray(rows) && rows.length <= 32 && rows.every((s) => text3(s) && s.trim() && s.length <= 500), "Expected short, non-sensitive progress items");
    return [k, rows];
  }));
}
function workspace(root, fp) {
  const common2 = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return {
    project: digest(fs14.realpathSync(common2)),
    tree: digest(fs14.realpathSync(root)),
    branch: fp.branch,
    head: fp.headSha,
    diff: fp.digest
  };
}
function leaseState(root, branch, taskId) {
  const current = registry(root).find((r) => r.branch === branch && !r.archivedAt);
  if (!current) return "unregistered";
  if (current.taskId !== taskId || current.worktreePath !== fs14.realpathSync(root)) return "mismatch";
  if (!current.lease || Date.parse(current.lease.until) <= Date.now()) return "available";
  return Number.isFinite(Date.parse(current.lease.until)) ? "occupied" : "mismatch";
}
function receipt(root, task, fp, kind) {
  const record = readTaskEvidence(root, kind, { taskId: task.taskId });
  return record && record.planVersion === task.planVersion && checkReceiptFreshness(record, { fp, currentBranch: fp.branch, taskId: task.taskId }).fresh ? record : null;
}
function checkpoint(root, taskId, opts) {
  const { task, stale } = readTaskState(root, { taskId });
  const fp = computeTargetFingerprint(root);
  const host = opts.host || "cli";
  requireInput(task && !stale && fp.ok && fp.digest && opts.data && hosts.includes(host), "Need current task, host and --data");
  const state = leaseState(root, fp.branch, taskId);
  requireInput(state !== "mismatch", "Wrong task or worktree");
  checkOwner(root, process.env.SC_SESSION_ID);
  requireInput(state !== "occupied" || process.env.SC_SESSION_ID, "Cannot confirm lease");
  const session = process.env.SC_SESSION_ID ? digest(process.env.SC_SESSION_ID) : null;
  const note = {
    progress: progress(parse(opts.data)),
    host,
    session,
    at: (/* @__PURE__ */ new Date()).toISOString(),
    diffHash: fp.digest,
    workspace: workspace(root, fp)
  };
  recordTaskEvidence(root, "checkpoint", note, { taskId });
  requireInput(hash2(receipt(root, task, fp, "checkpoint")?.progress) === hash2(note.progress), "Checkpoint readback failed");
  return { saved: true, at: note.at };
}
function references(root, task, fp) {
  const refs = {};
  for (const kind of ["verify", "coverage", "review"]) {
    const record = receipt(root, task, fp, kind);
    if (record) refs[kind] = hash2(record);
    if (kind === "verify" && record?.ctxUseId) refs.context = hash2(record.ctxUseId);
  }
  const usage2 = usageObservation(root, task.taskId);
  if (isHash(usage2?.digest)) refs.usage = usage2.digest;
  try {
    const status = productStatus(root, task.taskId, fp);
    if (status.rows.some((row) => row.qa)) refs.acceptance = hash2(status.rows);
  } catch {
  }
  return refs;
}
function validate(data) {
  const legacy = data.schema === "craft.task.brief.v1";
  const w = data.workspace;
  requireInput(
    (legacy || data.schema === schema) && typeof data.taskId === "string" && sanitizeTaskId(data.taskId) && text3(data.planHash) && Number.isSafeInteger(data.planVersion) && data.planVersion > 0 && Array.isArray(data.constraints) && Array.isArray(data.acceptance) && w && [w.branch, w.head, w.diff, data.original, data.objective, ...data.constraints, ...data.acceptance].every(text3),
    "Invalid task brief fields"
  );
  if (legacy) return null;
  const { refs, note } = data;
  requireInput(
    isHash(w.project) && isHash(w.tree) && refs && !Array.isArray(refs) && typeof refs === "object" && Object.entries(refs).every(([k, v]) => ["verify", "coverage", "review", "context", "usage", "acceptance"].includes(k) && isHash(v)),
    "Invalid task references"
  );
  if (note === null) return { refs, note };
  requireInput(note && hosts.includes(note.host) && (note.session === null || isHash(note.session)) && typeof note.at === "string" && Number.isFinite(Date.parse(note.at)) && new Date(note.at).toISOString() === note.at, "Invalid checkpoint");
  return { refs, note: { host: note.host, session: note.session, at: note.at, progress: progress(note.progress) } };
}
function brief(root, taskId) {
  const { task, stale } = readTaskState(root, { taskId });
  const fp = computeTargetFingerprint(root);
  requireInput(task && !stale && fp.ok && fp.digest, "Missing current task or workspace fingerprint");
  const w = workspace(root, fp);
  const saved = receipt(root, task, fp, "checkpoint");
  const note = saved && hash2(w) === hash2(saved.workspace) ? { host: saved.host, session: saved.session, at: saved.at, progress: saved.progress } : null;
  const result = {
    schema,
    taskId: task.taskId,
    planHash: task.planHash,
    planVersion: task.planVersion,
    original: task.originalObjective || task.planSummary,
    objective: task.planSummary,
    constraints: task.constraints || [],
    acceptance: task.acceptanceItems,
    workspace: w,
    refs: references(root, task, fp),
    note
  };
  return { ...result, ...validate(result) };
}
function transfer(root, taskId, file, action) {
  requireInput(file, "Provide --file for task transfer");
  if (action === "export") {
    const payload2 = JSON.stringify(brief(root, taskId));
    const bytes = JSON.stringify({ payload: payload2, checksum: digest(payload2) });
    requireInput(Buffer.byteLength(bytes) <= 65536 && !sensitive(payload2), "Oversized or sensitive task brief");
    fs14.writeFileSync(file, bytes, { mode: 384, flag: "wx" });
    requireInput(fs14.readFileSync(file, "utf8") === bytes, "Task brief readback failed");
    return { exported: true, bytes: Buffer.byteLength(bytes) };
  }
  const stat3 = fs14.lstatSync(file);
  requireInput(stat3.isFile() && stat3.size <= 65536, "Invalid task brief");
  const { payload, checksum } = parse(fs14.readFileSync(file, "utf8"));
  requireInput(typeof payload === "string" && checksum === digest(payload) && !sensitive(payload), "Invalid checksum or sensitive content");
  const data = parse(payload);
  const details = validate(data);
  const fp = computeTargetFingerprint(root);
  const { task, stale } = readTaskState(root, { taskId: taskId || data.taskId });
  const w = workspace(root, fp);
  const projectMatches = w.project === data.workspace.project && Boolean(details);
  const workspaceMatches = Boolean(projectMatches && fp.ok && fp.digest && w.tree === data.workspace.tree && w.branch === data.workspace.branch && w.head === data.workspace.head && w.diff === data.workspace.diff);
  const objectiveMatches = Boolean(task && task.taskId === data.taskId && task.planSummary === data.objective && hash2(task.constraints || []) === hash2(data.constraints) && hash2(task.acceptanceItems) === hash2(data.acceptance));
  const planMatches = Boolean(objectiveMatches && !stale && task.planHash === data.planHash && task.planVersion === data.planVersion && (task.originalObjective || task.planSummary) === data.original);
  const lease = leaseState(root, fp.branch, data.taskId);
  const eligible = planMatches && workspaceMatches && lease !== "mismatch";
  const local = eligible ? references(root, task, fp) : {};
  const refChecks = {};
  for (const [kind, ref] of Object.entries(details?.refs ?? {})) {
    if (!local[kind]) refChecks[kind] = "unavailable";
    else refChecks[kind] = local[kind] === ref ? "matched" : "changed";
  }
  const evidence = {};
  for (const name of ["verify", "coverage", "review"]) {
    const record = eligible && receipt(root, task, fp, name);
    evidence[name] = record?.status || "unverified";
  }
  return {
    readOnly: true,
    projectMatches,
    workspaceMatches,
    objectiveMatches,
    planMatches,
    lease,
    evidence,
    taskId: data.taskId,
    original: data.original,
    objective: data.objective,
    constraints: data.constraints,
    acceptance: data.acceptance,
    refChecks,
    reported: details
  };
}

// craft-super-code/scripts/gate-edit-check.mjs
import fs15 from "node:fs";
import path12 from "node:path";
import { spawnSync as spawnSync3 } from "node:child_process";
import { fileURLToPath } from "node:url";
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage() {
  return `gate-edit-check.mjs \u2014 \u68C0\u6D4B"\u653E\u5BBD\u8D28\u91CF\u95E8"\u5F0F\u6539\u52A8

\u7528\u6CD5\uFF1A
  node scripts/gate-edit-check.mjs [--root DIR] [--base REF] [--patch FILE]
                                   [--strict] [--fail-on high|medium] [--json] [--help]

\u8F93\u5165\u6765\u6E90\uFF08\u4E8C\u9009\u4E00\uFF09\uFF1A
  --base REF     \u4E0E REF\uFF08\u9ED8\u8BA4 HEAD\uFF09\u6BD4\u8F83\uFF0C\u8BFB\u53D6 git diff --unified=0
  --patch FILE   \u76F4\u63A5\u8BFB\u53D6\u7EDF\u4E00 diff \u6587\u672C

\u89C4\u5219\u6458\u8981\uFF1A
  high    \u65B0\u589E skip/only\u3001\u5220\u9664\u65AD\u8A00\u3001\u964D\u4F4E\u9608\u503C
  medium  \u65B0\u589E lint/type ignore\u3001\u541E\u9519\u914D\u7F6E\u3001\u5220\u6D4B\u8BD5\u3001skip \u914D\u7F6E

\u9000\u51FA\u7B56\u7565\uFF1A
  --strict            \u4EFB\u610F\u547D\u4E2D \u2192 exit 1
  --fail-on LEVEL     \u547D\u4E2D\u8FBE\u5230 high|medium \u7EA7\u522B \u2192 exit 1
  \u9ED8\u8BA4                \u53EA\u62A5\u544A\uFF0Cexit 0

\u9000\u51FA\u7801\uFF1A0 \u65E0\u547D\u4E2D\u6216\u672A\u8FBE\u9608\u503C\uFF0C1 \u547D\u4E2D\u5E76\u89E6\u53D1\u9000\u51FA\u7B56\u7565\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs2(argv) {
  const args = {
    root: process.cwd(),
    base: "HEAD",
    patch: null,
    strict: false,
    failOn: null,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError("--fail-on \u5FC5\u987B\u662F high|medium");
        break;
      }
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
var SEVERITY_RANK = { medium: 1, high: 2 };
var ADDED_RULES = [
  [/\bit\.skip\s*\(/, "added_it_skip", "high"],
  [/\bdescribe\.skip\s*\(/, "added_describe_skip", "high"],
  [/\btest\.skip\s*\(/, "added_test_skip", "high"],
  [/\bxit\s*\(/, "added_xit", "high"],
  [/\.only\s*\(/, "added_test_only", "high"],
  [/eslint-disable/, "added_eslint_disable", "medium"],
  [/@ts-ignore/, "added_ts_ignore", "medium"],
  [/@ts-expect-error/, "added_ts_expect_error", "medium"],
  [/#\s*type:\s*ignore/, "added_py_type_ignore", "medium"],
  [/\/\/\s*nolint|\/\*\s*nolint/i, "added_nolint", "medium"],
  [/noinspection\b/, "added_noinspection", "medium"],
  [/pylint:\s*disable/, "added_pylint_disable", "medium"],
  [/\|\|\s*true\b/, "added_or_true", "medium"],
  [/continue-on-error:\s*true/, "added_continue_on_error", "medium"],
  [/if:\s*always\(\)/, "added_if_always", "medium"],
  [/set\s*\+\s*e\b/, "added_set_plus_e", "medium"],
  [/allow_failure:\s*true/, "added_allow_failure", "medium"],
  [/\bskip:\s*true\b/, "added_skip_true", "medium"],
  [/--passWithNoTests\b/, "added_pass_with_no_tests", "medium"],
  [/--no-verify\b/, "added_no_verify", "medium"]
];
var THRESHOLD_KEYS = [
  [/--threshold[=\s]/, "lowered_threshold"],
  [/coverageThreshold/, "lowered_coverage_threshold"],
  [/--min-[a-z-]+[=\s]/i, "lowered_min_flag"],
  [/fail_under[=\s:]/, "lowered_fail_under"]
];
function firstNumber(text4) {
  const match = String(text4).match(/-?\d+(?:\.\d+)?/);
  return match === null ? null : Number(match[0]);
}
function parseUnifiedDiff(text4) {
  const lines = String(text4).split(/\r?\n/);
  const files = [];
  let current = null;
  let original;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines) {
    if (line === "") continue;
    if (line.startsWith("--- a/")) original = line.slice(6);
    const fileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (fileMatch) {
      if (original && fileMatch[1] === "/dev/null") fileMatch[1] = original;
      original = null;
      current = { file: fileMatch[1].replace(/^"|"$/g, ""), hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    const hunkMatch = line.match(/^@@\s*-(\d+)(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/);
    if (hunkMatch && current) {
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      hunk = { lines: [], newFileStart: Number(hunkMatch[2]) === 0 };
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      hunk = null;
      continue;
    }
    if (line.startsWith("+")) {
      hunk.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return files;
}
function analyzeDiff(parsedFiles) {
  const findings = [];
  for (const parsed of parsedFiles) {
    const file = parsed.file;
    const isTestFile = /(?:^|\/)test[-_]|(^|[/\\])(test|tests|spec|__tests__)([/\\.]|$)|\.(test|spec)\.[a-z]+$/i.test(file);
    const parsedLines = parsed.hunks.flatMap((hunk) => hunk.lines);
    const deleted = parsedLines.filter((entry) => entry.type === "del");
    const added = parsedLines.filter((entry) => entry.type === "add");
    const wholeFileDeleted = parsed.hunks.length > 0 && parsed.hunks.every((hunk) => hunk.newFileStart) && deleted.length > 0;
    if (isTestFile && wholeFileDeleted) {
      findings.push({
        file,
        line: deleted[0].oldNo ?? 1,
        rule: "deleted_test_file",
        severity: "medium",
        evidence: `\u6D4B\u8BD5\u6587\u4EF6\u88AB\u6574\u4F53\u5220\u9664\uFF08${deleted.length} \u884C\u5220\u9664\uFF0C0 \u884C\u65B0\u589E\uFF09`
      });
      continue;
    }
    for (const entry of added) {
      for (const [regex, rule, severity] of ADDED_RULES) {
        const definition = `[${regex}, "${rule}", "${severity}"]`;
        if (entry.text.trim().replace(/,$/u, "") === definition) continue;
        if (regex.test(entry.text)) {
          findings.push({
            file,
            line: entry.newNo ?? 0,
            rule,
            severity,
            evidence: `+ ${entry.text.trim().slice(0, 200)}`
          });
        }
      }
    }
    const removedLines = deleted.map((entry) => entry.text);
    const addedTexts = added.map((entry) => entry.text);
    for (const [keyRegex, rule] of THRESHOLD_KEYS) {
      const oldValues = [];
      for (const text4 of removedLines) {
        if (keyRegex.test(text4)) {
          const value = firstNumber(text4);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text4 of addedTexts) {
        if (!keyRegex.test(text4)) continue;
        const value = firstNumber(text4);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text4)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text4.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text4) => /\b(expect\(|assert\.)\b/.test(text4) && !/^\s*(\/\/|#|\/\*)/.test(text4)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text4) => /^\s*(\/\/|#|\/\*)/.test(text4) && text4.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
        );
        const reAdded = hunkAdded.includes(entry.text.trim());
        if (hunkAddedAssertions >= hunkDeletedAssertions && !commentedInAdd) continue;
        if (!reAdded) {
          findings.push({
            file,
            line: entry.oldNo ?? 0,
            rule: "removed_assertion",
            severity: "high",
            evidence: commentedInAdd ? `\u65AD\u8A00\u88AB\u6CE8\u91CA\uFF1A- ${entry.text.trim().slice(0, 160)}\uFF08\u65B0\u884C\u4E3A\u6CE8\u91CA\uFF09` : `\u65AD\u8A00\u88AB\u5220\u9664\uFF1A- ${entry.text.trim().slice(0, 160)}`
          });
        }
      }
    }
    for (const entry of deleted) {
      if (/\b(test|it)\s*\(\s*["'`]/.test(entry.text)) {
        findings.push({
          file,
          line: entry.oldNo ?? 0,
          rule: "removed_test_definition",
          severity: "medium",
          evidence: `- ${entry.text.trim().slice(0, 200)}`
        });
      }
    }
  }
  return findings;
}
function readPatchOrGitDiff(args, root) {
  if (args.patch) {
    const patchPath = path12.isAbsolute(args.patch) ? args.patch : path12.resolve(root, args.patch);
    try {
      return fs15.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe = spawnSync3("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe.status !== 0 || String(probe.stdout).trim() !== "true") {
    log("\u5F53\u524D\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93\uFF0C\u89C6\u4E3A\u65E0\u6539\u52A8");
    return "";
  }
  const diff = spawnSync3("git", ["diff", "--unified=0", args.base, "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (diff.error || diff.status === null) {
    log(`git diff \u6267\u884C\u5931\u8D25: ${diff.error ? diff.error.message : "\u65E0\u72B6\u6001"}`);
    process.exit(2);
  }
  if (diff.status !== 0) {
    log(`git diff \u5931\u8D25 (exit ${diff.status}): ${String(diff.stderr || "").trim().slice(0, 200)}`);
    process.exit(2);
  }
  return String(diff.stdout || "");
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs2(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  const root = path12.resolve(args.root);
  if (!fs15.existsSync(root) || !fs15.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const diffText = readPatchOrGitDiff(args, root);
  const parsedFiles = parseUnifiedDiff(diffText);
  const findings = analyzeDiff(parsedFiles);
  let failed = false;
  let reason = "";
  if (args.strict && findings.length > 0) {
    failed = true;
    reason = `--strict\uFF1A\u547D\u4E2D ${findings.length} \u6761`;
  } else if (args.failOn && findings.some((finding) => (SEVERITY_RANK[finding.severity] ?? 0) >= SEVERITY_RANK[args.failOn])) {
    failed = true;
    reason = `\u547D\u4E2D\u8FBE\u5230 --fail-on ${args.failOn} \u7EA7\u522B`;
  }
  const ok = !failed;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, findings })}
`);
  } else {
    console.log(`gate-edit-check: root=${root} \u68C0\u51FA ${parsedFiles.length} \u4E2A\u6587\u4EF6\uFF0C\u547D\u4E2D ${findings.length} \u6761`);
    for (const finding of findings) {
      console.log(`  ${finding.severity.toUpperCase().padEnd(6)} ${finding.file}:${finding.line} [${finding.rule}] ${finding.evidence}`);
    }
    if (failed) console.log(`\u7ED3\u8BBA: FAIL \u2014 ${reason}`);
    else console.log(`\u7ED3\u8BBA: PASS`);
  }
  return failed ? 1 : 0;
}
function scanDiffAntiGaming(diffText) {
  const parsedFiles = parseUnifiedDiff(String(diffText || ""));
  const findings = analyzeDiff(parsedFiles);
  return { ok: findings.length === 0, findings };
}
function scanRepoAntiGaming(root) {
  const res = spawnSync3("git", ["diff", "--unified=0", "HEAD", "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? "/dev/null" }
  });
  if (res.error || res.status !== 0) return { ok: false, findings: [], error: "cannot read Git diff against HEAD" };
  return scanDiffAntiGaming(res.stdout || "");
}
var invokedDirectly = Boolean(process.argv[1]) && path12.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && path12.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/craft-delivery.mjs
function suggestedTests(root, file) {
  if (!file) return void 0;
  try {
    const input = safePath(root, file);
    const stat3 = fs16.lstatSync(input);
    requireInput(stat3.isFile() && stat3.size <= 262144, "Expected bounded report");
    const data = JSON.parse(fs16.readFileSync(input, "utf8"));
    const paths = /* @__PURE__ */ new Set();
    for (const peer of data.consumers) {
      if (peer.peer !== root) continue;
      for (const name of peer.tests) {
        if (typeof name !== "string" || !/^[\w][\w./-]{0,239}$/u.test(name) || name.split("/").includes("..")) continue;
        if (fs16.lstatSync(safePath(root, name), { throwIfNoEntry: false })?.isFile()) paths.add(name);
      }
    }
    return { advisory: true, candidates: [...paths].slice(0, 50) };
  } catch {
    return { advisory: true, unavailable: true };
  }
}
runTool("delivery", ["impact", "file", "before", "item", "usage", "links", "actor", "data", "tokens", "host", "ctx-use-id"], [], ({ root, opts, args: [cmd] }) => {
  if (opts.help) return { text: "Usage: craft-delivery replay|requirements|joint|map|qa|retire|observe|status|measure|metrics|checkpoint|export|import [--file PATH] [--impact REPORT] [--actor SESSION --data JSON] [--ctx-use-id ID] [--tokens N | --usage FILE [--links FILE]] [--host HOST] [--root DIR --task-id ID --json]" };
  if (opts.links !== void 0) requireInput(cmd === "measure" && opts.usage && opts.links, "Expected measure --usage FILE --links FILE");
  if (cmd === "replay") return replay(report(root, opts.before), report(root, opts.file), opts.item);
  if (cmd === "requirements") return requirements(report(root, opts.file), opts.before && report(root, opts.before));
  if (cmd === "joint") return joint(root, JSON.parse(opts.data || "null"), opts.file);
  if (cmd === "metrics") return { groups: metrics(root, opts["ctx-use-id"]) };
  const taskId = opts["task-id"] || process.env.SC_TASK_ID || readTaskState(root).taskId;
  if (cmd === "checkpoint") return checkpoint(root, taskId, opts);
  if (cmd === "export" || cmd === "import") return transfer(root, taskId, opts.file, cmd);
  if (cmd === "measure" && opts.usage) return measureUsage(root, taskId, opts.usage, opts.host, opts.links);
  if (cmd === "measure") return measure(root, taskId, Number(opts.tokens || "invalid"), opts.host);
  const scan = scanRepoAntiGaming(root);
  requireInput(!scan.error, "Cannot inspect Git diff");
  const findings = identify(scan.findings);
  if (cmd === "status") {
    const status = productStatus(root, taskId, computeTargetFingerprint(root));
    const collaboration = taskSignals(root, taskId, {}, usageObservation(root, taskId));
    return { ...status, findings, collaboration, impact: suggestedTests(root, opts.impact), code: status.ready ? 0 : 3 };
  }
  requireInput(["map", "qa", "retire", "observe"].includes(cmd) && opts.data, "Expected a command and --data JSON");
  return recordDelivery(root, taskId, cmd, opts.actor || process.env.SC_SESSION_ID, JSON.parse(opts.data), findings);
});
