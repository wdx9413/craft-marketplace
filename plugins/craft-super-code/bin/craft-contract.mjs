#!/usr/bin/env node

// craft-super-code/scripts/craft-contract.mjs
import fs6 from "node:fs";
import path7 from "node:path";
import { spawnSync as spawnSync2 } from "node:child_process";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs5 from "node:fs";
import path6 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash2 } from "node:crypto";
import path2 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
function read(file, limit) {
  if (!path.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
}
function applyEventToBucket(bucket, event) {
  const m = event.metrics ?? {};
  const bump = (role, metric, n) => {
    if (typeof n !== "number" || !valid(n))
      return;
    const map = bucket[role] ?? {};
    const next = (map[metric] ?? 0) + n;
    if (!valid(next)) {
      bucket.incomplete = true;
      return;
    }
    map[metric] = next;
    bucket[role] = map;
  };
  switch (event.plugin) {
    case "craft-context":
      if (event.cmd === "hook-recall")
        bump("recall", "displayed", m.displayed_count);
      if (event.cmd === "use")
        bump("recall", "adoptions", Number(m.adopted === true));
      break;
    case "craft-codebase":
      if (event.cmd === "impact") {
        bump("impact", "callers", m.callers);
        bump("impact", "truncated", Number(m.truncated === true));
      }
      break;
    case "craft-slim":
      if (event.cmd === "expand") {
        bump("compression", "expansions", 1);
        if (!bucket.unknownExpansionCost) {
          const map = bucket.compression;
          const amount = m.expanded_chars;
          if (typeof amount === "number" && valid(amount) && valid((map.expandedChars ?? 0) + amount)) {
            bump("compression", "expandedChars", amount);
          } else {
            bucket.unknownExpansionCost = true;
            delete map.expandedChars;
          }
        }
      }
      bump("compression", "rawChars", m.raw_chars);
      bump("compression", "savedChars", m.saved_chars);
      break;
    case "craft-datasec":
      bump("protection", "denials", Number(event.outcome === "denied"));
      bump("protection", "stopRequests", Number(m.decision === "stop_requested"));
      bump("protection", "redactions", Number(m.decision === "redacted"));
      break;
    case "craft-super-code":
      if (event.cmd === "verify")
        bump("verification", event.outcome === "ok" ? "passes" : "failures", 1);
      break;
  }
}
function updateDailySummary(dir, dayStr, jsonlPath, event, appendedBytes) {
  const th = typeof event.metrics?.task_hash === "string" ? event.metrics.task_hash : "";
  const summaryPath = path.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs.existsSync(summaryPath)) {
    try {
      const parsed = JSON.parse(read(summaryPath, MAX_SUMMARY_BYTES));
      if (parsed.schema === DAILY_SUMMARY_SCHEMA && parsed.day === dayStr && parsed.tasks && typeof parsed.tasks === "object" && jsonlStat.size === parsed.jsonlBytes + appendedBytes) {
        data = parsed;
      } else {
        invalidate();
        return;
      }
    } catch {
      invalidate();
      return;
    }
  } else {
    if (jsonlStat.size !== appendedBytes)
      return;
    data = { schema: DAILY_SUMMARY_SCHEMA, day: dayStr, jsonlBytes: 0, tasks: {} };
  }
  const atMs = event.at ? Date.parse(event.at) : NaN;
  if (Number.isFinite(atMs)) {
    data.minAtMs = data.minAtMs === void 0 ? atMs : Math.min(data.minAtMs, atMs);
    data.maxAtMs = data.maxAtMs === void 0 ? atMs : Math.max(data.maxAtMs, atMs);
  }
  if (th) {
    const bucket = data.tasks[th] ?? {};
    applyEventToBucket(bucket, event);
    if (Object.keys(bucket).length > 0)
      data.tasks[th] = bucket;
  }
  data.jsonlBytes = jsonlStat.size;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > MAX_SUMMARY_BYTES) {
    invalidate();
    return;
  }
  const tmp = `${summaryPath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash2("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path2.resolve(root)).slice(0, 24);
  const session = input.sessionId || env.SC_SESSION_ID || host === "codex" && env.CODEX_THREAD_ID;
  const sessionKey = session && scope ? opaque("session", scope, host, session).slice(0, 24) : void 0;
  const mismatch = host === "codex" && env.CODEX_THREAD_ID && session !== env.CODEX_THREAD_ID;
  const conflict = Boolean(mismatch || input.sessionId && env.SC_SESSION_ID && input.sessionId !== env.SC_SESSION_ID);
  const explicit = input.taskId === null ? void 0 : input.taskId || env.SC_TASK_ID;
  const local = root && explicit ? taskHash(root, explicit) : void 0;
  const existing = metrics.task_hash;
  if (input.taskId === null || conflict)
    delete metrics.task_hash;
  else if (local && (!id(existing, 24) || existing === local || input.taskId))
    metrics.task_hash = taskHash(root, explicit, env.CRAFT_TASK_GROUP);
  const task = id(metrics.task_hash, 24) ? metrics.task_hash : void 0;
  const run = task && env.CRAFT_RUN_ID ? opaque("run", task, env.CRAFT_RUN_ID).slice(0, 24) : void 0;
  const parent = env.CRAFT_TRACEPARENT?.match(/^00-((?!0{32})[a-f0-9]{32})-((?!0{16})[a-f0-9]{16})-[a-f0-9]{2}$/u);
  const linked = task && !conflict && (!env.SC_TASK_ID || !root || task === taskHash(root, env.SC_TASK_ID, env.CRAFT_TASK_GROUP));
  const link = {
    scope,
    session: sessionKey,
    run: linked ? run : void 0,
    traceId: linked && parent ? parent[1] : opaque("trace", task, linked && run || event).slice(0, 32),
    spanId: opaque("span", event).slice(0, 16),
    parentSpanId: linked && parent ? parent[2] : void 0,
    goal: linked && env.CRAFT_GOAL_ID ? opaque("goal", env.CRAFT_GOAL_ID).slice(0, 24) : void 0,
    environment: linked && id(env.CRAFT_ENV_DIGEST, 64) ? env.CRAFT_ENV_DIGEST : void 0,
    binding: conflict ? "conflict" : task ? "task" : sessionKey ? "session" : "unbound"
  };
  for (const key of Object.keys(link)) {
    if (link[key] === void 0)
      Reflect.deleteProperty(link, key);
  }
  return { metrics, link };
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import fs2 from "node:fs";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path3.join(env.CRAFT_DATA_DIR?.trim() || path3.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path3.resolve(/^~[\\/]/u.test(rawPrimary) ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path3.resolve(options.repoRoot);
  const scope = createHash3("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path3.resolve(os.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative = path3.relative(repo, fallbackDir);
  const outside = path3.isAbsolute(relative) || relative.split(path3.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path3.join(dir, name), { force: true });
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
    const target = path3.join(dir, filename);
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
  const eventId = randomUUID2();
  const host = input.host ?? detectTraceHost(env);
  const event = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path3.basename(path3.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    ...linkEvent(input, env, repoRoot, host, eventId)
  };
  const day = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const appendedBytes = Buffer.byteLength(`${line}
`, "utf8");
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten) {
    try {
      updateDailySummary(primaryDir, day, primaryWritten, event, appendedBytes);
    } catch {
    }
    return { written: true, path: primaryWritten, event };
  }
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten) {
      try {
        updateDailySummary(fallbackDir, day, fallbackWritten, event, appendedBytes);
      } catch {
      }
      return { written: true, path: fallbackWritten, event };
    }
  }
  return { written: false, path: null, event };
}

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs4 from "node:fs";
import path5 from "node:path";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
var EPHEMERAL_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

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
    root = fs5.realpathSync(values.root || root);
    const git = (...args) => execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref) => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
    result = await handler({ root, git, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  if (name === "delivery" && result?.recorded === true && (result.runId || result.observation || result.decisionId)) return;
  recordTrace({
    plugin: "craft-super-code",
    cmd: name,
    outcome: process.exitCode ? "error" : "ok",
    repoRoot: root,
    durationMs: performance.now() - start,
    metrics: {
      exit_code: process.exitCode,
      ...result?.analysis?.performed ? { local_analyses: result.analysis.performed } : {}
    }
  });
}
function safePath(root, file) {
  const full = path6.resolve(root, file);
  const rel = path6.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path6.isAbsolute(rel) && !rel.split(path6.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path6.sep)) {
    cursor = path6.join(cursor, part);
    requireInput(!fs5.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/craft-contract.mjs
function signatures(text) {
  const entries = /* @__PURE__ */ new Map();
  for (const m of text.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(function|class|interface|type|const)\s+(\w+)\s*(?:\(([^)]*)\))?/gm)) {
    const required = (m[3] ?? "").split(",").filter((p) => p.trim() && !/[?=]|\.\.\./.test(p));
    entries.set(m[2], { kind: m[1], required: required.length });
  }
  return entries;
}
runTool("contract", ["base"], ["strict", "allow-commands"], ({ root, opts, git, resolveRef }) => {
  if (opts.help) return { text: "craft-contract [--base target] [--strict] [--allow-commands]" };
  const base = git("merge-base", resolveRef(opts.base ?? "HEAD"), "HEAD");
  const files = git("diff", "--name-only", "--no-renames", "-z", base, "--").split("\0").filter(Boolean);
  const warnings = [], checks = [];
  for (const file of files.filter((f) => /\.[cm]?[jt]sx?$/.test(f))) {
    const full = safePath(root, file);
    if (!git("ls-tree", base, "--", file)) continue;
    const old = signatures(git("show", base + ":" + file));
    const next = signatures(fs6.existsSync(full) ? fs6.readFileSync(full, "utf8") : "");
    for (const [name, prev] of old) {
      const item = next.get(name);
      if (!item || item.kind !== prev.kind || item.required > prev.required)
        warnings.push({ rule: "breaking_export", file, name, reason: item ? "signature changed" : "removed" });
    }
  }
  for (const name of ["ddl-check", "contract-check", "docs-drift"]) {
    const args = ["--root", root, "--json"];
    if (name === "ddl-check") args.push("--base", base);
    if (name === "contract-check") {
      const file = safePath(root, ".super-code/contract.json");
      if (!fs6.existsSync(file)) {
        checks.push({ name, status: "not_applicable" });
        continue;
      }
      if (!opts["allow-commands"] && JSON.parse(fs6.readFileSync(file, "utf8")).requires?.some((r2) => r2.command)) {
        checks.push({ name, status: "unverified", reason: "command execution requires --allow-commands" });
        continue;
      }
    }
    const tool = path7.join(path7.dirname(fileURLToPath(import.meta.url)), name + ".mjs");
    if (!fs6.existsSync(tool)) throw new Error("missing checker: " + name);
    const r = spawnSync2(process.execPath, [tool, ...args], { cwd: root, encoding: "utf8", timeout: 9e4 });
    const status = r.status === 0 ? "pass" : r.status === 1 ? "fail" : "unverified";
    checks.push({ name, status, detail: (r.stdout || r.stderr || r.error?.message || "").slice(0, 2e3) });
  }
  const code = checks.some((c) => c.status === "unverified") ? 3 : checks.some((c) => c.status === "fail") || opts.strict && warnings.length ? 1 : 0;
  requireInput(!opts.base || opts.base.trim(), "empty base");
  return { code, base, checks, warnings, api: "heuristic only" };
});
