#!/usr/bin/env node
// ../craft-common/craft-common-base/src/trace-link.ts
import { createHash as createHash2 } from "node:crypto";
import path2 from "node:path";

// ../craft-common/craft-common-base/src/task-signals.ts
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
  if (!path.isAbsolute(file)) throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
}
function forEachJsonlLine(file, onLine) {
  if (!path.isAbsolute(file)) throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_STREAM_TRACE_BYTES) throw new Error("Unsupported file");
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8");
    let carry = "";
    let offset = 0;
    while (offset < stat.size) {
      const toRead = Math.min(STREAM_CHUNK_BYTES, stat.size - offset);
      const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      const lines = chunk.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) {
        if (line) onLine(line);
      }
    }
    carry += decoder.end();
    if (carry) onLine(carry);
  } finally {
    fs.closeSync(fd);
  }
}
function tryReadDailySummary(dir, date, jsonlFile, task2, now, windowMs) {
  const summaryFile = path.join(dir, `summary-${date}.json`);
  if (!fs.existsSync(summaryFile) || !fs.existsSync(jsonlFile)) return null;
  try {
    const parsed = JSON.parse(read(summaryFile, MAX_SUMMARY_BYTES));
    if (parsed.schema !== DAILY_SUMMARY_SCHEMA || parsed.day !== date || !parsed.tasks || typeof parsed.tasks !== "object") return null;
    const stat = fs.lstatSync(jsonlFile);
    if (!stat.isFile() || stat.size !== parsed.jsonlBytes) return null;
    if (parsed.minAtMs !== void 0 && parsed.maxAtMs !== void 0) {
      if (now - parsed.maxAtMs < 0 || now - parsed.minAtMs > windowMs) return null;
    }
    return parsed.tasks[task2] ?? {};
  } catch {
    return null;
  }
}
function replacement(file, role, task2, now) {
  if (file === false) return { source: "disabled" };
  try {
    if (typeof file !== "string") throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now - Date.parse(data.at);
    if (data.schema !== "craft.observation.v1" || data.role !== role || data.task_hash !== task2 || !(age >= 0 && age <= day) || !data.counts || typeof data.counts !== "object") throw new Error("Invalid snapshot");
    const entries = Object.entries(data.counts);
    if (!entries.length || entries.some(([key, n]) => !fields[role].includes(key) || !valid(n))) throw new Error("Invalid counts");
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
  const task2 = taskHash(root, taskId, group);
  const seen = /* @__PURE__ */ new Map();
  const signals = {};
  const summary = { task_hash: task2, advisory: true, windowDays: recentExpansionsOnly ? 1 : 7, incomplete: false, signals };
  let config;
  try {
    config = JSON.parse(providers);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid selection");
  } catch {
    config = Object.fromEntries(Object.keys(fields).map((key) => [key, null]));
    summary.incomplete = true;
  }
  for (const role of Object.keys(fields)) {
    if (recentExpansionsOnly && Object.hasOwn(config, role)) {
      signals[role] = { source: "disabled" };
      continue;
    }
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task2, now) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage && valid(usage.matched) && usage.matched > 0) {
    const values = {
      matched: usage.matched,
      inputTokens: usage.tokens?.input_tokens,
      outputTokens: usage.tokens?.output_tokens,
      reworkInputTokens: usage.reworkTokens?.input_tokens
    };
    const counts = Object.fromEntries(Object.entries(values).filter(([, n]) => typeof n === "number" && valid(n)));
    signals.usage = { source: "local", counts };
  }
  let unknownExpansionCost = false;
  function add(role, metric, n) {
    if (Object.hasOwn(config, role) || !valid(n)) return;
    const counts = signals[role].counts ?? {};
    const next = (counts[metric] ?? 0) + n;
    if (!valid(next)) throw new Error("Overflow");
    counts[metric] = next;
    signals[role] = { source: "trace", counts };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= summary.windowDays; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!recentExpansionsOnly) {
        const fastBucket = tryReadDailySummary(dir, date, file, task2, now, summary.windowDays * day);
        if (fastBucket !== null) {
          if (fastBucket.incomplete) summary.incomplete = true;
          if (fastBucket.unknownExpansionCost) {
            unknownExpansionCost = true;
            if (!Object.hasOwn(config, "compression")) summary.incomplete = true;
          }
          for (const role of ["recall", "impact", "compression", "protection", "verification"]) {
            const entries = fastBucket[role];
            if (!entries) continue;
            for (const [metric, n] of Object.entries(entries)) {
              if (role === "compression" && metric === "expandedChars" && unknownExpansionCost) continue;
              try {
                add(role, metric, n);
              } catch {
                if (role === "compression" && metric === "expandedChars") {
                  unknownExpansionCost = true;
                  summary.incomplete = true;
                  if (signals.compression.counts) delete signals.compression.counts.expandedChars;
                } else {
                  summary.incomplete = true;
                }
              }
            }
          }
          if (unknownExpansionCost && signals.compression.counts) delete signals.compression.counts.expandedChars;
          continue;
        }
      }
      if (!fs.existsSync(file)) continue;
      try {
        forEachJsonlLine(file, (line) => {
          if (!line) return;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task2 || !(age >= 0 && age <= summary.windowDays * day)) return;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line) summary.incomplete = true;
                return;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0) return;
            }
            switch (event.plugin) {
              case "craft-context":
                if (event.cmd === "hook-recall") add("recall", "displayed", m.displayed_count);
                if (event.cmd === "use") add("recall", "adoptions", Number(m.adopted === true));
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
                    const counts = signals.compression.counts;
                    const amount = m.expanded_chars;
                    if (valid(amount) && valid((counts.expandedChars ?? 0) + amount)) {
                      add("compression", "expandedChars", amount);
                    } else {
                      unknownExpansionCost = true;
                      summary.incomplete = true;
                      delete counts.expandedChars;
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
                if (event.cmd === "verify") add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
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
  if (Object.values(signals).some((signal) => signal.source === "unavailable")) summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/src/trace.ts
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path3 from "node:path";
var CRAFT_TRACE_SCHEMA = "craft.trace.v1";
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path3.join(env.CRAFT_DATA_DIR?.trim() || path3.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path3.resolve(/^~[\\/]/u.test(rawPrimary) ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot) return { primaryDir, fallbackDir: null };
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
  if (fallbackDir) dirs.push(fallbackDir);
  if (options.repoRoot) dirs.push(path3.resolve(options.repoRoot, ".craft", "tmp"));
  return dirs;
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : resolveTraceReadDirs({ ...options, repoRoot: root });
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// ../craft-common/craft-common-base/src/workflow.ts
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
function safePath(root, child = ".") {
  const base = realpathSync(resolve(root));
  const candidate = resolve(base, child);
  const relation = relative(base, candidate);
  if (relation.startsWith("..") || isAbsolute(relation)) throw new Error(`Workflow path escapes project root: ${child}`);
  let existing = candidate;
  while (!existsSync(existing)) {
    existing = dirname(existing);
  }
  const actual = realpathSync(existing);
  const actualRelation = relative(base, actual);
  if (actualRelation.startsWith("..") || isAbsolute(actualRelation)) {
    throw new Error(`Workflow path escapes project root through a link: ${child}`);
  }
  return candidate;
}

// ../craft-common/craft-common-base/doctor.mjs
import fs3 from "node:fs";
import path4 from "node:path";
var adapters = {
  claude: [".claude-plugin", "hooks/hooks.json"],
  codex: [".codex-plugin", "hooks/codex-hooks.json"],
  antigravity: [".antigravity-plugin", "hooks.json"]
};
var day2 = 864e5;
var maxTraceBytes = 4 * 1024 * 1024;
var outcomes = /* @__PURE__ */ new Set(["ok", "fail", "error", "skipped", "denied", "asked", "tripped", "duplicate", "stale"]);
function traceTail(file) {
  const fd = fs3.openSync(file, fs3.constants.O_RDONLY | fs3.constants.O_NOFOLLOW | fs3.constants.O_NONBLOCK);
  try {
    const stat = fs3.fstatSync(fd);
    if (!stat.isFile()) throw new Error("Expected regular trace file");
    const start = Math.max(0, stat.size - maxTraceBytes);
    const buffer = Buffer.alloc(stat.size - start);
    const bytes = fs3.readSync(fd, buffer, 0, buffer.length, start);
    const lines = buffer.toString("utf8", 0, bytes).split("\n");
    if (start) lines.shift();
    return { lines, partial: start > 0 || bytes < buffer.length };
  } finally {
    fs3.closeSync(fd);
  }
}
function recentHooks() {
  const rows = [];
  if (String(process.env.CRAFT_TRACE).trim().toLowerCase() === "off") return { rows, disabled: true };
  const repoRoot = process.cwd();
  const dirs = resolveTraceReadDirs({ repoRoot });
  const task2 = process.env.SC_TASK_ID;
  const expected = task2 && taskHash(repoRoot, task2, process.env.CRAFT_TASK_GROUP);
  const now = Date.now();
  let incomplete = false;
  for (const [index, dir] of dirs.entries()) {
    try {
      if (!fs3.statSync(dir).isDirectory()) throw new Error("Expected trace directory");
    } catch (error) {
      if (error.code !== "ENOENT") incomplete = true;
      continue;
    }
    const prefix = index ? "trace" : "events";
    for (const time of [now, now - day2]) {
      const date = new Date(time).toISOString().slice(0, 10);
      const file = path4.join(dir, prefix + "-" + date + ".jsonl");
      try {
        const { lines, partial } = traceTail(file);
        incomplete ||= partial;
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const row = JSON.parse(line);
            if (expected && row.metrics?.task_hash !== expected) continue;
            const at = Date.parse(row.at);
            if (row.schema === CRAFT_TRACE_SCHEMA && row.repo === path4.basename(repoRoot) && at >= now - day2 && at <= now && outcomes.has(row.outcome)) {
              rows.push({ plugin: row.plugin, host: row.host, cmd: row.cmd, outcome: row.outcome, at: new Date(at).toISOString() });
            }
          } catch {
            incomplete = true;
          }
        }
      } catch (error) {
        if (error.code !== "ENOENT") incomplete = true;
      }
    }
  }
  return { rows, incomplete };
}
function runtimeEvidence(host2, name, events, evidence) {
  if (host2 === "antigravity" || !events.length) return;
  const { rows, incomplete, disabled } = evidence();
  const latest = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (row.host !== host2 || row.plugin !== name) continue;
    const event = name === "craft-context" && row.cmd === "hook-recall" ? "UserPromptSubmit" : row.cmd;
    if (!events.includes(event) || latest.get(event)?.at >= row.at) continue;
    latest.set(event, { event, at: row.at, outcome: row.outcome });
  }
  let source = latest.size ? "trace" : "no-match";
  if (incomplete) source = "incomplete";
  if (disabled) source = "disabled";
  const review = host2 === "codex" ? "Codex \u672A\u4FE1\u4EFB\u7684 Hook \u4E0D\u4F1A\u6267\u884C\u3002\u8BF7\u5728 /hooks \u6838\u5BF9\u5F53\u524D\u547D\u4EE4\u3001\u5185\u5BB9\u54C8\u5E0C\u548C\u4FE1\u4EFB\u72B6\u6001\u3002" : "\u8BF7\u5728 Claude Code \u4E2D\u6838\u5BF9\u5DF2\u542F\u7528\u63D2\u4EF6\u548C /hooks \u4E2D\u7684\u5B9E\u9645\u547D\u4EE4\u3002";
  return {
    source,
    latest: [...latest.values()],
    unobserved: events.filter((event) => !latest.has(event)),
    scope: process.env.SC_TASK_ID ? "\u8FD1 24 \u5C0F\u65F6\u540C\u540D\u76EE\u5F55\u4E14\u4EFB\u52A1\u54C8\u5E0C\u4E00\u81F4" : "\u8FD1 24 \u5C0F\u65F6\u4EC5\u6309\u76EE\u5F55\u540D\u5339\u914D\u5DE5\u4F5C\u533A",
    caution: "\u672C\u5730\u8BB0\u5F55\u53EF\u80FD\u6765\u81EA\u624B\u52A8\u8C03\u7528\u6216\u5176\u4ED6\u7248\u672C\uFF0C\u4E0D\u80FD\u8BC1\u660E\u5BBF\u4E3B\u5DF2\u6267\u884C\u6216\u5DF2\u62E6\u622A\u3002",
    limitation: incomplete ? "\u8BB0\u5F55\u4E0D\u5B8C\u6574\u3002\u6BCF\u4EFD\u65E5\u5FD7\u53EA\u8BFB\u53D6\u672B\u5C3E 4 MiB\uFF0C\u8DF3\u8FC7\u65E0\u6CD5\u8BFB\u53D6\u6216\u89E3\u6790\u7684\u8BB0\u5F55\u3002" : void 0,
    nextStep: review + "\u5728\u9694\u79BB\u4F1A\u8BDD\u4F7F\u7528\u65E0\u654F\u611F\u4FE1\u606F\u7684\u6D4B\u8BD5\u63D0\u793A\u548C\u53EA\u8BFB\u547D\u4EE4 pwd\uFF0C\u6838\u5BF9\u5BBF\u4E3B\u4E8B\u4EF6\u548C\u5B9E\u9645\u7ED3\u679C\uFF0C\u518D\u4ECE\u76F8\u540C\u5DE5\u4F5C\u76EE\u5F55\u590D\u67E5\u65F6\u95F4\u3002"
  };
}
function inspect(root, host2, evidence = recentHooks) {
  const adapter = Object.hasOwn(adapters, host2) && adapters[host2];
  if (!adapter) return { host: host2, status: "unsupported" };
  const read2 = (file) => JSON.parse(fs3.readFileSync(safePath(root, file.replaceAll("\\", "/")), "utf8"));
  try {
    const { name, version, hooks: hookFile, cli } = read2(`${adapter[0]}/plugin.json`);
    const hooks = hookFile !== void 0 || fs3.existsSync(path4.join(root, adapter[1])) ? read2(hookFile ?? adapter[1]) : {};
    const events = [...new Set(Object.values(hooks).flatMap((group) => Object.keys(group)))];
    const references = JSON.stringify([hooks, cli]).replaceAll("\\\\", "/").match(/\bbin\/[\w.-]+\.mjs\b/gu);
    const missing = [...new Set(references)].filter((file) => !fs3.existsSync(path4.join(root, file)));
    const prompt = host2 === "antigravity" ? "PreInvocation" : "UserPromptSubmit";
    const required = {
      "craft-datasec": ["PreToolUse", "PostToolUse", prompt, "PostToolUseFailure"],
      "craft-slim": ["PreToolUse"],
      "craft-super-code": ["PreToolUse", "SessionStart"],
      "craft-context": [prompt]
    }[name] ?? [];
    const binaries = fs3.readdirSync(path4.join(root, "bin")).filter((file) => file.endsWith(".mjs"));
    const inaccessible = binaries.filter((file) => {
      try {
        const target = path4.join(root, "bin", file);
        if (!fs3.statSync(target).isFile()) return true;
        fs3.accessSync(target, fs3.constants.R_OK | fs3.constants.X_OK);
        return false;
      } catch {
        return true;
      }
    });
    const gaps = required.filter((event) => !events.includes(event));
    if (name === "craft-datasec" && events.includes("PostToolUseFailure")) gaps.push("failure-output-replacement");
    let status = gaps.length || inaccessible.length ? "degraded" : "configured";
    if (missing.length || !version || !name || binaries.length < 2) status = "failed";
    const runtime = runtimeEvidence(host2, name, events, evidence);
    return { host: host2, name, version, events, missing, gaps, inaccessible, status, execution: "unknown", trust: "unknown", runtime };
  } catch (error) {
    return { host: host2, status: "failed", error: error.code ?? "invalid manifest" };
  }
}
var [requested, ...roots] = process.argv.slice(2);
var fallback = process.env.CLAUDE_PLUGIN_ROOT ? "claude" : "unknown";
var host = requested || (process.env.CODEX_HOME ? "codex" : fallback);
var snapshot;
function sharedEvidence() {
  snapshot ??= recentHooks();
  return snapshot;
}
var reports = (roots.length ? roots : [path4.resolve(import.meta.dirname, "..")]).flatMap((root) => (host === "all" ? Object.keys(adapters) : [host]).map((id) => inspect(root, id, sharedEvidence)));
var conflicts = [];
var sharedEvents = [];
for (const id of Object.keys(adapters)) {
  const group = reports.filter((item) => item.host === id && item.status !== "failed");
  const versions = new Set(group.map((item) => item.version));
  const names = /* @__PURE__ */ new Set();
  const handlers = /* @__PURE__ */ new Map();
  for (const item of group) {
    if (names.has(item.name)) conflicts.push({ host: id, issue: "duplicate-plugin", name: item.name });
    names.add(item.name);
    for (const event of item.events) {
      if (!handlers.has(event)) handlers.set(event, /* @__PURE__ */ new Set());
      handlers.get(event).add(item.name);
    }
  }
  if (versions.size > 1) conflicts.push({ host: id, issue: "mixed-versions", versions: [...versions] });
  for (const [event, plugins] of handlers) {
    if (plugins.size > 1) sharedEvents.push({ host: id, event, plugins: [...plugins], order: "unknown" });
  }
  for (const item of group) {
    if (conflicts.some((c) => c.host === id && (!c.name || c.name === item.name))) {
      item.status = "degraded";
      item.gaps.push("plugin-conflict");
    }
  }
}
var task = process.env.SC_TASK_ID;
var collaboration = task ? taskSignals(process.cwd(), task) : void 0;
var slimRewriteDisabled = process.env.CRAFT_DATASEC_BLOCK_SHELL === "1" || process.env.CRAFT_SHELL_REWRITER !== void 0 && process.env.CRAFT_SHELL_REWRITER !== "craft-slim" || String(process.env.CRAFT_SLIM).trim().toLowerCase() === "off";
console.log(JSON.stringify({ node: process.version, reports, conflicts, sharedEvents, collaboration, slimRewriteDisabled }, null, 2));
if (reports.some((item) => item.status === "failed")) process.exitCode = 1;
export {
  inspect
};
