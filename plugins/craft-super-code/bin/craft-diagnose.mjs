#!/usr/bin/env node

// craft-super-code/scripts/lib/local-probe.mjs
import http from "node:http";
import net from "node:net";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";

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
    root = fs3.realpathSync(values.root || root);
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
  const full = path3.resolve(root, file);
  const rel = path3.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path3.isAbsolute(rel) && !rel.split(path3.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path3.sep)) {
    cursor = path3.join(cursor, part);
    requireInput(!fs3.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/local-probe.mjs
var networkErrors = /* @__PURE__ */ new Map([
  ["ECONNREFUSED", "closed"],
  ["ENOENT", "missing"],
  ["EACCES", "denied"],
  ["EPERM", "denied"],
  ["ETIMEDOUT", "timeout"],
  ["HPE_HEADER_OVERFLOW", "truncated"]
]);
var unavailable = (status) => ({ code: 3, status });
var containerStates = /* @__PURE__ */ new Set(["created", "running", "paused", "restarting", "removing", "exited", "dead"]);
async function inspect(response) {
  const pieces = [];
  let total = 0;
  for await (const chunk of response) {
    total += chunk.length;
    if (total > 1024 * 1024) return unavailable("truncated");
    pieces.push(chunk);
  }
  const state = JSON.parse(Buffer.concat(pieces).toString()).State?.Status;
  return containerStates.has(state) ? { status: "observed", state } : unavailable("invalid");
}
async function responseSummary(response, action, expected) {
  const httpStatus = response.statusCode;
  const observed = response.headers["x-revision"];
  let revision = "unknown";
  if (expected && observed) revision = observed === expected ? "match" : "different";
  if (httpStatus < 200 || httpStatus >= 300) {
    const status = (/* @__PURE__ */ new Map([[401, "denied"], [403, "denied"], [404, "missing"]])).get(httpStatus) ?? "unhealthy";
    return { ...unavailable(status), httpStatus, revision };
  }
  if (action === "container") return inspect(response);
  return { status: "observed", revision, httpStatus };
}
async function probe(action, opts, dockerSocket = "/var/run/docker.sock") {
  const timeout = Number(opts["timeout-ms"] ?? 2e3);
  requireInput(Number.isInteger(timeout) && timeout >= 100 && timeout <= 5e3, "Expected 100\u20135000 ms");
  let target;
  if (action === "container") {
    requireInput(/^[a-f0-9]{12,64}$/u.test(opts.container), "Expected a container ID");
    target = { socketPath: dockerSocket, path: `/containers/${opts.container}/json` };
  } else {
    const port = Number(opts.port);
    requireInput(Number.isInteger(port) && port >= 1 && port <= 65535, "Expected a single local port");
    const path7 = opts.path ?? "/health";
    requireInput(["/health", "/healthz", "/ready", "/readyz", "/livez"].includes(path7), "Unsupported health endpoint");
    target = { host: "127.0.0.1", port };
    if (action === "http") target.path = path7;
  }
  const start = performance.now();
  let request;
  let timer;
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      if (action === "port") request = net.connect(target, () => resolve({ status: "open" }));
      else {
        request = http.get({ ...target, agent: false, maxHeaderSize: 16384 }, (response) => {
          resolve(responseSummary(response, action, opts.revision));
        });
      }
      request.on("error", reject);
      timer = setTimeout(() => request.destroy(Object.assign(new Error(), { code: "ETIMEDOUT" })), timeout);
    });
  } catch (error) {
    result = unavailable(networkErrors.get(error.code) ?? "failed");
  }
  clearTimeout(timer);
  request?.destroy();
  return { ...result, durationMs: Math.round(performance.now() - start) };
}
async function replayHealth(opts) {
  const revision = opts["before-revision"];
  const port = opts["before-port"];
  requireInput(
    revision?.trim() && opts.revision?.trim() && revision !== opts.revision && Number.isInteger(Number(port)) && Number.isInteger(Number(opts.port)) && Number(port) !== Number(opts.port) && Number(opts.port) >= 1 && Number(opts.port) <= 65535,
    "Expected two distinct ports and revisions"
  );
  const before = await probe("http", { ...opts, port, revision });
  const current = await probe("http", opts);
  const reproduced = before.revision === "match" && before.httpStatus >= 500 && before.httpStatus <= 599 && current.revision === "match" && current.status === "observed";
  return { before, current, reproduced, source: "loopback-health", code: reproduced ? 0 : 3 };
}

// craft-super-code/scripts/lib/metric-links.mjs
var durations = /* @__PURE__ */ new Set([
  "http.server.request.duration",
  "http.client.request.duration",
  "rpc.server.duration",
  "rpc.client.duration",
  "db.client.operation.duration",
  "http.server.duration",
  "http.client.duration"
]);
function deployment(attributes) {
  const tags = attributes.filter((attr) => ["deployment.environment.name", "deployment.environment"].includes(attr.key));
  const names = new Set(tags.map((attr) => attr.value.stringValue));
  if (names.size > 1 || tags.some(({ value }) => typeof value.stringValue !== "string" || !value.stringValue.trim())) {
    throw new Error("Invalid deployment environment");
  }
  return tags[0]?.value.stringValue;
}
function resourceIdentity({ attributes }) {
  function tag(key) {
    const matches = attributes.filter((attr) => attr.key === key);
    if (matches.length > 1) throw new Error("Duplicate resource identity");
    if (!matches.length) return void 0;
    const value = matches[0].value.stringValue;
    if (typeof value !== "string" || !value || value.trim() !== value) throw new Error("Invalid resource tag");
    return value;
  }
  const service = tag("service.name");
  const revision = tag("service.version");
  if (!service) throw new Error("Missing service");
  return { service, revision, environment: deployment(attributes) };
}
function logLinks(input, lookup) {
  if (input.status) return { status: input.status };
  const logs = { linked: 0, unmatched: 0, invalid: 0, links: [] };
  try {
    for (const group of JSON.parse(input.text).resourceLogs) {
      const identity = resourceIdentity(group.resource);
      for (const scope of group.scopeLogs) {
        for (const event of scope.logRecords) {
          const { traceId, spanId, timeUnixNano, severityNumber } = event;
          if (typeof timeUnixNano !== "string" || !/^\d{1,20}$/u.test(timeUnixNano)) {
            logs.invalid++;
            continue;
          }
          const link = lookup(traceId, spanId, identity, BigInt(timeUnixNano));
          if (!link) {
            logs.unmatched++;
            continue;
          }
          logs.linked++;
          const valid = Number.isInteger(severityNumber) && severityNumber >= 1 && severityNumber <= 24;
          const severity = valid ? severityNumber : null;
          if (logs.links.length < 50) logs.links.push({ ...link, severity });
        }
      }
    }
  } catch {
    return { status: "invalid" };
  }
  let status = logs.linked ? "observed" : "no-match";
  if (logs.invalid || logs.unmatched) status = "partial";
  return { ...logs, status };
}
function metricLinks(input, lookup) {
  if (input.status) return { status: input.status };
  const result = { linked: 0, unmatched: 0, unsupported: 0, invalid: 0, duplicates: 0, links: [] };
  const seen = /* @__PURE__ */ new Set();
  function collect(metric, identity) {
    const series = metric.histogram ?? metric.exponentialHistogram ?? metric.gauge;
    if (!durations.has(metric.name) || !["s", "ms"].includes(metric.unit) || !Array.isArray(series?.dataPoints)) {
      result.unsupported++;
      return;
    }
    for (const point of series.dataPoints) {
      for (const sample2 of point.exemplars ?? []) {
        const { traceId, spanId, timeUnixNano } = sample2;
        const integer = Object.hasOwn(sample2, "asInt");
        const value = integer ? Number(sample2.asInt) : sample2.asDouble;
        if (integer === Object.hasOwn(sample2, "asDouble") || !Number.isFinite(value) || integer && (!Number.isSafeInteger(value) || !/^\d{1,20}$/u.test(sample2.asInt))) {
          result.invalid++;
          continue;
        }
        const durationMs = value * (metric.unit === "s" ? 1e3 : 1);
        if (![traceId, spanId].every((id) => typeof id === "string" && id.trim()) || typeof timeUnixNano !== "string" || !/^\d{1,20}$/u.test(timeUnixNano) || !Number.isFinite(durationMs) || durationMs < 0) {
          result.invalid++;
          continue;
        }
        const link = lookup(traceId, spanId, identity, BigInt(timeUnixNano));
        if (!link) {
          result.unmatched++;
          continue;
        }
        const key = JSON.stringify([link.span, metric.name, timeUnixNano, durationMs]);
        if (seen.has(key)) {
          result.duplicates++;
          continue;
        }
        seen.add(key);
        result.linked++;
        if (result.links.length < 50) result.links.push({ ...link, name: metric.name, durationMs });
      }
    }
  }
  try {
    for (const group of JSON.parse(input.text).resourceMetrics) {
      const identity = resourceIdentity(group.resource);
      for (const scope of group.scopeMetrics) {
        for (const metric of scope.metrics) collect(metric, identity);
      }
    }
  } catch {
    return { status: "invalid" };
  }
  let status = result.linked ? "observed" : "no-match";
  if (result.invalid || result.unsupported || result.unmatched) status = "partial";
  return { ...result, status };
}

// craft-super-code/scripts/lib/span-summary.mjs
import { createHash as createHash2 } from "node:crypto";
function reference(...values) {
  return createHash2("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 24);
}
function scopedTrace(traceId, environment2) {
  return environment2 === void 0 ? traceId : [environment2, traceId];
}
function sourceLocation(attributes = []) {
  const paths = attributes.filter((attr) => attr.key === "code.file.path");
  const lines = attributes.filter((attr) => attr.key === "code.line.number");
  const file = paths[0]?.value.stringValue;
  const line = lines[0]?.value.intValue;
  if (paths.length !== 1 || lines.length !== 1 || typeof file !== "string" || typeof line !== "string" || !/^[1-9]\d{0,6}$/u.test(line)) return null;
  return { path: reference(file), line: Number(line) };
}
function span({ service, revision, environment: environment2 }, raw) {
  const { traceId, spanId, parentSpanId, startTimeUnixNano, endTimeUnixNano } = raw;
  if (![traceId, spanId].every((id) => typeof id === "string" && id.trim()) || ![startTimeUnixNano, endTimeUnixNano].every((n) => typeof n === "string" && /^\d{1,20}$/u.test(n))) return null;
  const scope = scopedTrace(traceId, environment2);
  const duration = BigInt(endTimeUnixNano) - BigInt(startTimeUnixNano);
  if (duration < 0n || parentSpanId === spanId) return null;
  const status = /* @__PURE__ */ new Map([[1, "success"], [2, "failure"], ["STATUS_CODE_OK", "success"], ["STATUS_CODE_ERROR", "failure"]]);
  return {
    trace: reference(scope),
    span: reference(scope, spanId),
    parent: parentSpanId ? reference(scope, parentSpanId) : null,
    service: reference(service),
    environment: environment2 && reference(environment2),
    revision: revision && reference(revision),
    source: sourceLocation(raw.attributes),
    startMs: Number(BigInt(startTimeUnixNano) / 1000000n),
    durationMs: Number(duration) / 1e6,
    outcome: status.get(raw.status?.code) ?? "unknown"
  };
}
function spans(input, evidence, records) {
  if (input.status) return { status: input.status, code: 3 };
  const index = /* @__PURE__ */ new Map();
  const windows = /* @__PURE__ */ new Map();
  const variants = /* @__PURE__ */ new Set();
  let duplicates = 0;
  let conflicts = 0;
  let invalid = 0;
  let seen = 0;
  try {
    for (const resource of JSON.parse(input.text).resourceSpans) {
      const identity = resourceIdentity(resource.resource);
      for (const scope of resource.scopeSpans) {
        for (const raw of scope.spans) {
          if (++seen > 5e3) return { status: "truncated", code: 3 };
          const item = span(identity, raw);
          if (!item) {
            invalid++;
            continue;
          }
          const start = BigInt(raw.startTimeUnixNano);
          const end = BigInt(raw.endTimeUnixNano);
          const variant = reference(item, String(start), String(end));
          if (variants.has(variant)) {
            duplicates++;
            continue;
          }
          variants.add(variant);
          if (index.has(item.span)) {
            index.set(item.span, null);
            conflicts++;
          } else {
            index.set(item.span, item);
            windows.set(item.span, [start, end]);
          }
        }
      }
    }
  } catch {
    return { status: "invalid", code: 3 };
  }
  const ordered = [...index.values()].filter(Boolean).sort((a, b) => a.startMs - b.startMs);
  const durations2 = ordered.map((s) => s.durationMs).sort((a, b) => a - b);
  const orphans = ordered.filter((s) => s.parent && !index.get(s.parent)).length;
  const failures = ordered.filter((s) => s.outcome === "failure").length;
  const unknown = ordered.filter((s) => s.outcome === "unknown").length;
  let status = seen ? "observed" : "no-match";
  if (conflicts || invalid || orphans || unknown) status = "partial";
  function lookup(traceId, spanId, { service, revision, environment: environment2 }, time) {
    if (typeof traceId !== "string" || typeof spanId !== "string") return null;
    const entry = index.get(reference(scopedTrace(traceId, environment2), spanId));
    const build = revision && reference(revision);
    if (!entry || entry.service !== reference(service) || entry.revision !== build) return null;
    const [start, end] = windows.get(entry.span);
    if (time < start || time > end) return null;
    return { trace: entry.trace, span: entry.span, service: entry.service };
  }
  const metrics = evidence && metricLinks(evidence, lookup);
  const logs = records && logLinks(records, lookup);
  let code;
  for (const signal of [metrics, logs].filter(Boolean)) {
    if (signal.status !== "observed") status = "partial";
    if (["invalid", "truncated"].includes(signal.status)) code = 3;
  }
  return {
    status,
    metrics,
    logs,
    code,
    spans: ordered.length,
    failures,
    unknown,
    invalid,
    orphans,
    conflicts,
    duplicates,
    p95Ms: durations2[Math.ceil(durations2.length * 0.95) - 1] ?? null,
    timeline: ordered.slice(0, 50),
    omitted: Math.max(0, ordered.length - 50)
  };
}

// craft-super-code/scripts/lib/runtime.mjs
import fs4 from "node:fs";
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
var limit = 1024 * 1024;
var causes = /* @__PURE__ */ new Set(["timeout", "connection", "permission", "validation", "exception", "configuration", "inconsistency", "backlog", "retry", "dependency"]);
var fingerprint = (text) => createHash3("sha256").update(text).digest("hex").slice(0, 16);
function decode(data) {
  return isUtf8(data) ? { text: data.toString("utf8") } : { status: "invalid" };
}
function validRevision(value) {
  return value === void 0 || typeof value === "string" && value.length > 0 && value.trim() === value;
}
function read(root, file) {
  if (file === void 0) {
    const result = spawnSync(
      process.execPath,
      ["-e", "process.stdin.pipe(process.stdout)"],
      { stdio: ["inherit", "pipe", "ignore"], timeout: 3e3, maxBuffer: limit }
    );
    if (result.status !== 0) return { status: result.error?.code === "ENOBUFS" ? "truncated" : "failed" };
    return decode(result.stdout);
  }
  const target = safePath(root, file);
  requireInput(fs4.lstatSync(target, { throwIfNoEntry: false })?.isFile() !== false, "Expected a regular file");
  const fd = fs4.openSync(target, fs4.constants.O_RDONLY | fs4.constants.O_NOFOLLOW | fs4.constants.O_NONBLOCK);
  try {
    const data = Buffer.alloc(limit + 1);
    let size = 0;
    while (size <= limit) {
      const n = fs4.readSync(fd, data, size, data.length - size);
      if (!n) break;
      size += n;
    }
    return size > limit ? { status: "truncated" } : decode(data.subarray(0, size));
  } finally {
    fs4.closeSync(fd);
  }
}
function location(root, row, scrub2) {
  if (!Number.isSafeInteger(row.line) || row.line < 1 || typeof row.file !== "string" || !/^[\w-]+(?:\/[\w-]+)*\.(?:[mc]?[jt]sx?|java|go|py)$/u.test(row.file) || row.file.length > 180) return null;
  if (!fs4.existsSync(safePath(root, row.file))) return null;
  return `${scrub2.text(row.file)}:${row.line}`;
}
function sample(root, file, opts, scrub2) {
  const input = read(root, file);
  if (input.status) return { status: input.status };
  const rows = /* @__PURE__ */ new Map();
  const metadata = ["inputDigest", "configDigest", "dependencyDigest"];
  let duplicates = 0;
  let invalid = 0;
  for (const line of input.text.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      invalid++;
      continue;
    }
    if (typeof row?.id !== "string" || !row.id.trim() || row.durationMs !== void 0 && (!Number.isFinite(row.durationMs) || row.durationMs < 0 || row.durationMs > Number.MAX_SAFE_INTEGER) || !metadata.every((key2) => validRevision(row[key2])) || !validRevision(row.revision) || Object.hasOwn(row, "environment") && (typeof row.environment !== "string" || !row.environment.trim()) || !["success", "failure", "unknown"].includes(row.outcome)) {
      invalid++;
      continue;
    }
    const value = {
      ...Object.fromEntries(metadata.filter((key2) => row[key2]).map((key2) => [key2, fingerprint(row[key2])])),
      durationMs: row.durationMs,
      outcome: row.outcome,
      cause: row.outcome === "failure" && causes.has(row.cause) ? row.cause : "unknown",
      environment: row.environment ? fingerprint(row.environment) : null,
      service: typeof row.service === "string" && row.service.trim() ? fingerprint(row.service) : null,
      revision: row.revision ? fingerprint(row.revision) : null,
      location: location(root, row, scrub2)
    };
    const key = JSON.stringify([opts.crossEnvironment ? null : value.environment, value.service, row.id]);
    if (rows.has(key)) {
      duplicates++;
      if (JSON.stringify(rows.get(key)) !== JSON.stringify(value)) rows.set(key, { outcome: "unknown", cause: "conflict" });
    } else rows.set(key, value);
    if (rows.size > 5e3) return { status: "truncated" };
  }
  const total = Number(opts.total ?? rows.size);
  requireInput(Number.isSafeInteger(total) && total >= rows.size, "Invalid population size");
  const counts = /* @__PURE__ */ new Map();
  const outcomes = { success: 0, failure: 0, unknown: 0 };
  const revisions = /* @__PURE__ */ new Set();
  for (const value of rows.values()) {
    outcomes[value.outcome]++;
    revisions.add(value.revision);
    const group = { ...value };
    delete group.durationMs;
    const key = JSON.stringify(group);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([key, count]) => ({ ...JSON.parse(key), count }));
  let status = invalid || outcomes.unknown || total > rows.size ? "partial" : "observed";
  if (!rows.size) status = invalid ? "invalid" : "no-match";
  let revision = "unknown";
  if (opts.revision && rows.size && !revisions.has(null) && !revisions.has(void 0)) {
    revision = revisions.has(fingerprint(opts.revision)) ? "match" : "different";
    if (revisions.size > 1) revision = "mixed";
  }
  return {
    status,
    rows,
    revision,
    outcomes,
    total,
    successRate: total ? outcomes.success / total : null,
    failureRate: total ? outcomes.failure / total : null,
    missing: total - rows.size,
    duplicates,
    invalid,
    groups,
    omittedGroups: counts.size - groups.length
  };
}
function local(root, opts) {
  const result = { node: process.version, process: "not-requested", scripts: [] };
  if (opts.pid !== void 0) {
    const pid = Number(opts.pid);
    requireInput(Number.isInteger(pid) && pid > 0 && pid <= 2147483647, "Invalid process id");
    try {
      process.kill(pid, 0);
      result.process = "present";
    } catch (error) {
      result.process = error.code === "ESRCH" ? "absent" : "unknown";
    }
  }
  if (!fs4.existsSync(safePath(root, "package.json"))) return { ...result, manifest: "missing" };
  const input = read(root, "package.json");
  if (input.status) return { ...result, manifest: input.status };
  let manifest;
  try {
    manifest = JSON.parse(input.text);
  } catch {
    return { ...result, manifest: "invalid" };
  }
  const names = Object.keys(manifest?.scripts ?? {});
  result.scripts = ["build", "test", "typecheck", "lint", "start", "dev", "debug"].filter((key) => names.includes(key));
  return { ...result, manifest: "observed" };
}
function runtime(root, action, opts, scrub2) {
  requireInput(process.env.SC_RUNTIME !== "off", "Runtime disabled");
  requireInput(validRevision(opts.revision) && validRevision(opts["before-revision"]), "Invalid revision");
  if (action === "replay") return replayHealth(opts);
  if (["http", "container", "port"].includes(action)) return probe(action, opts);
  requireInput(action === "trace" || action === "local" || action === "observe" || ["compare", "environments"].includes(action) && opts.before && opts.log, "Expected local, observe or compare --before FILE --log FILE");
  try {
    if (action === "trace") {
      const evidence = opts.evidence && read(root, opts.evidence);
      return spans(read(root, opts.log), evidence, opts.logs && read(root, opts.logs));
    }
    if (action === "local") return local(root, opts);
    const crossEnvironment = action === "environments";
    opts = { ...opts, crossEnvironment };
    const { rows, ...current } = sample(root, opts.log, opts, scrub2);
    if (!rows) return { ...current, code: 3 };
    if (action === "observe") return current;
    const { rows: previous, ...before } = sample(root, opts.before, { ...opts, revision: opts["before-revision"] }, scrub2);
    if (!previous) return { before, current, code: 3 };
    const changed = { revision: 0, configDigest: 0, dependencyDigest: 0 };
    let timed = 0;
    let durationDelta = 0;
    let paired = 0;
    let recovered = 0;
    let regressed = 0;
    for (const [id, row] of rows) {
      const prior = previous.get(id);
      if (!prior || prior.service !== row.service || prior.outcome === "unknown" || row.outcome === "unknown") continue;
      if (crossEnvironment && (!row.environment || !prior.environment || row.environment === prior.environment || !row.service || !row.inputDigest)) continue;
      if (row.inputDigest !== prior.inputDigest) continue;
      for (const key of Object.keys(changed)) {
        if (row[key] && prior[key] && row[key] !== prior[key]) changed[key]++;
      }
      if (row.durationMs !== void 0 && prior.durationMs !== void 0) {
        durationDelta += row.durationMs - prior.durationMs;
        timed++;
      }
      paired++;
      if (row.outcome !== prior.outcome) {
        if (row.outcome === "success") recovered++;
        else regressed++;
      }
    }
    const comparable = before.status === "observed" && current.status === "observed" && paired === rows.size && paired === previous.size;
    const verifiedRecovery = !crossEnvironment && comparable && recovered > 0 && !current.outcomes.failure && before.revision === "match" && current.revision === "match" && opts["before-revision"] !== opts.revision && [...rows.values()].every((row) => row.environment && row.service);
    return {
      before,
      current,
      paired,
      recovered,
      regressed,
      comparable,
      verifiedRecovery,
      unpairedBefore: previous.size - paired,
      unpairedCurrent: rows.size - paired,
      changed,
      timed,
      meanDurationDeltaMs: timed ? durationDelta / timed : null
    };
  } catch (error) {
    if (error.exitCode) throw error;
    const status = error.code === "EACCES" ? "denied" : "failed";
    return { code: 3, status: error.code === "ENOENT" ? "missing" : status };
  }
}

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var DEFAULT_RULES = [
  { name: "phone", pattern: PHONE },
  { name: "identity", pattern: String.raw`(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`, enabled: false },
  { name: "email", pattern: EMAIL, flags: "i" },
  { name: "ipv4", pattern: String.raw`(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?![\d.])`, enabled: false },
  { name: "bank", pattern: String.raw`(?<!\d)(?:62|4|5[1-5])\d{14,17}(?!\d)`, enabled: false },
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1 },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1 },
  { name: "provider_key", pattern: String.raw`\b(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16})\b` },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` },
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
function enabledBuiltinRules(names) {
  if (names === void 0)
    return DEFAULT_RULES;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  if (!requested.length || requested.some((name) => !DEFAULT_RULES.some((rule) => rule.name === name)))
    throw new Error("Unknown or empty built-in rule selection");
  return DEFAULT_RULES.map((rule) => requested.includes(rule.name) ? { ...rule, enabled: true } : rule);
}
var FULLWIDTH = /[０-９＠]/;
function fold(text) {
  return text.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
}
var TOKEN_PATTERN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");
var Sanitizer = class {
  rules;
  token;
  isProtected;
  bypass;
  count = 0;
  names = /* @__PURE__ */ new Set();
  /** Every replaced span, in order. Ask mode uses it to record per-value review digests. */
  values = [];
  constructor(rules, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active = rules.filter((rule) => rule.enabled !== false);
    for (const rule of DEFAULT_RULES) {
      if ((rule.name === "password" || rule.name === "api_key") && active.some((item) => item.name === rule.name)) {
        const prefix = rule.pattern.split(String.raw`\s*[:=]`)[0];
        active.push({ ...rule, pattern: prefix + String.raw`\s*[:=]\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`, group: 2 });
      }
    }
    this.rules = active.map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0)
        throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length)
      throw new Error("No rules enabled");
  }
  text(text) {
    if (text.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text)) {
      let decoded = text;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded)
          break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded))
        throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous)
        return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text) ? fold(text) : text;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt)
        continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1])
          matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start))
        continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name !== "email" && this.bypass?.(match.name, value))
        continue;
      const replacement = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text.slice(end, match.start) + replacement;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text.slice(end);
  }
  field(key, value, depth) {
    if (typeof value === "string" && /^(?:password|passwd|pwd|api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)$/i.test(key)) {
      const name = /^(?:password|passwd|pwd)$/i.test(key) ? "password" : "api_key";
      if (value && this.rules.some((rule) => rule.name === name)) {
        if (this.bypass?.(name, value))
          return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64)
      throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string")
      return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value))
      return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-super-code/scripts/craft-diagnose.mjs
import fs7 from "node:fs";
import path6 from "node:path";
import { randomUUID as randomUUID2 } from "node:crypto";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
function stripInlineComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && i + 1 < raw.length) {
        i += 1;
        continue;
      }
      if (ch === quote)
        quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/u.test(raw[i - 1])))
      return raw.slice(0, i).trimEnd();
  }
  return raw.trimEnd();
}
function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "~")
    return null;
  if (trimmed === "true")
    return true;
  if (trimmed === "false")
    return false;
  if (/^-?\d+(?:\.\d+)?$/u.test(trimmed))
    return Number(trimmed);
  if (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const inner = trimmed.slice(1, -1);
    return trimmed.startsWith('"') ? inner.replace(/\\(["\\])/gu, "$1") : inner;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const body = trimmed.slice(1, -1).trim();
    if (!body)
      return [];
    const parts = [];
    let current = "";
    let quote = null;
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i];
      if (quote) {
        current += ch;
        if (ch === quote && body[i - 1] !== "\\")
          quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === ",") {
        parts.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    parts.push(current);
    return parts.map(parseScalar);
  }
  return trimmed;
}
function parseSimpleYaml(text) {
  const lines = text.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
  const root = {};
  const stack = [
    { indent: -1, container: root }
  ];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent)
      stack.pop();
    const top = stack[stack.length - 1];
    if (trimmed.startsWith("- ")) {
      if (!Array.isArray(top.container))
        throw new Error(`unexpected YAML list item at line ${idx + 1}`);
      top.container.push(parseScalar(trimmed.slice(2)));
      continue;
    }
    const colon = trimmed.indexOf(":");
    if (colon <= 0)
      throw new Error(`invalid YAML entry at line ${idx + 1}: ${trimmed}`);
    const key = trimmed.slice(0, colon).trim();
    const rest = trimmed.slice(colon + 1).trim();
    if (Array.isArray(top.container))
      throw new Error(`unexpected YAML mapping inside list at line ${idx + 1}`);
    if (rest.length > 0) {
      top.container[key] = parseScalar(rest);
    } else {
      const next = lines[idx + 1];
      const nextTrimmed = next ? next.trim() : "";
      const nextIndent = next ? next.length - next.trimStart().length : -1;
      if (next && nextIndent > indent && nextTrimmed.startsWith("- ")) {
        const arr = [];
        top.container[key] = arr;
        stack.push({ indent, container: arr, parentObj: top.container, key });
      } else {
        const child = {};
        top.container[key] = child;
        stack.push({ indent, container: child, parentObj: top.container, key });
      }
    }
  }
  return root;
}
function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function asPositiveInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
function asBoolean(value) {
  return typeof value === "boolean" ? value : void 0;
}
function asStringArray(value) {
  if (!Array.isArray(value))
    return void 0;
  const items = value.filter((item) => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  return items.length > 0 ? items : void 0;
}
function parseLspConfig(raw) {
  const obj = asObject(raw);
  const out = {};
  for (const [lang, entry] of Object.entries(obj)) {
    const rec = asObject(entry);
    const command = asString(rec.command);
    if (!command)
      continue;
    const args = asStringArray(rec.args);
    const idleTimeoutMs = asPositiveInt(rec.idleTimeoutMs ?? rec.idle_timeout_ms);
    const queryTimeoutMs = asPositiveInt(rec.queryTimeoutMs ?? rec.query_timeout_ms);
    out[lang.toLowerCase()] = {
      command,
      ...args ? { args } : {},
      ...idleTimeoutMs ? { idleTimeoutMs } : {},
      ...queryTimeoutMs ? { queryTimeoutMs } : {}
    };
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function normalizeConfig(raw, sourcePath) {
  const v = asObject(raw.verify);
  const cb = asObject(raw.codebase);
  const ctx = asObject(raw.context);
  const rev = asObject(raw.review);
  const protocolRaw = asString(rev.protocol);
  const protocol = protocolRaw === "anthropic" || protocolRaw === "openai-compatible" ? protocolRaw : void 0;
  return {
    sourcePath,
    verify: {
      ...asString(v.build) ? { build: asString(v.build) } : {},
      ...asString(v.lint) ? { lint: asString(v.lint) } : {},
      ...asString(v.typecheck) ? { typecheck: asString(v.typecheck) } : {},
      ...asString(v.test) ? { test: asString(v.test) } : {},
      ...asStringArray(v.all) ? { all: asStringArray(v.all) } : {},
      ...asPositiveInt(v.timeoutMs ?? v.timeout_ms) ? { timeoutMs: asPositiveInt(v.timeoutMs ?? v.timeout_ms) } : {},
      ...asPositiveInt(v.maxLogLines ?? v.max_log_lines) ? { maxLogLines: asPositiveInt(v.maxLogLines ?? v.max_log_lines) } : {},
      ...asBoolean(v.antiGaming ?? v.anti_gaming) !== void 0 ? { antiGaming: asBoolean(v.antiGaming ?? v.anti_gaming) } : {},
      ...asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) ? { circuitBreakerLimit: asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) } : {}
    },
    codebase: {
      ...asStringArray(cb.exclude) ? { exclude: asStringArray(cb.exclude) } : {},
      ...asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) ? { maxImpactItems: asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) } : {},
      ...parseLspConfig(cb.lsp) ? { lsp: parseLspConfig(cb.lsp) } : {}
    },
    context: {
      ...asPositiveInt(ctx.maxItems ?? ctx.max_items) ? { maxItems: asPositiveInt(ctx.maxItems ?? ctx.max_items) } : {},
      ...asPositiveInt(ctx.maxChars ?? ctx.max_chars) ? { maxChars: asPositiveInt(ctx.maxChars ?? ctx.max_chars) } : {},
      ...asString(ctx.globalDir ?? ctx.global_dir) ? { globalDir: asString(ctx.globalDir ?? ctx.global_dir) } : {},
      ...asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) ? { staleFailThreshold: asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) } : {}
    },
    review: {
      ...asString(rev.provider) ? { provider: asString(rev.provider) } : {},
      ...asString(rev.model) ? { model: asString(rev.model) } : {},
      ...asString(rev.baseUrl ?? rev.base_url) ? { baseUrl: asString(rev.baseUrl ?? rev.base_url) } : {},
      ...asString(rev.apiKeyEnv ?? rev.api_key_env) ? { apiKeyEnv: asString(rev.apiKeyEnv ?? rev.api_key_env) } : {},
      ...protocol ? { protocol } : {},
      ...asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) ? { maxDiffBytes: asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) } : {}
    }
  };
}
var CONFIG_CANDIDATES = [".craft/config.yaml", ".craft/config.yml", ".craft/config.json"];
function loadCraftConfig(repoRoot) {
  for (const rel of CONFIG_CANDIDATES) {
    const full = join(repoRoot, rel);
    if (!existsSync(full))
      continue;
    const rawText = readFileSync(full, "utf8");
    const parsed = rel.endsWith(".json") ? JSON.parse(rawText) : parseSimpleYaml(rawText);
    return normalizeConfig(asObject(parsed), full);
  }
  return normalizeConfig({}, null);
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import fs6 from "node:fs";
import path5 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs5 from "node:fs";
import path4 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs6.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs6.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id)) throw new Error("invalid task id");
  return id;
}
function getCurrentBranch(root) {
  const res = spawnSync3("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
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
    cursor = path5.join(cursor, part);
    if (fs6.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path5.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path5.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path5.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(path5.join(tmpDir, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path5.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path5.join(tmpDir, "task-gate.json"));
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

// craft-super-code/scripts/craft-diagnose.mjs
var scrub = new Sanitizer(enabledBuiltinRules("phone,email,api_key,password,jwt,private_key"), () => "[REDACTED]");
function analyze(root, text) {
  const events = [];
  let event, pythonFrames = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.includes("Traceback (most recent call last)")) {
      pythonFrames = [];
      event = null;
    }
    const py = line.match(/File "([^"]+)", line (\d+)/);
    if (py) {
      pythonFrames.unshift([py[1], py[2]]);
      continue;
    }
    const error = line.match(/\b(TS\d{3,6}|[\w.]*?(?:Exception|Error|Failure)|panic|FAIL|error|fatal)\b/);
    if (error) {
      const type = error[1].split(".").pop();
      const lang = pythonFrames.length ? "py" : type.startsWith("TS") ? "ts" : type === "panic" ? "go" : /Exception|\.java/.test(line) ? "java" : "js";
      event = { type: lang + ":" + type, frames: pythonFrames };
      events.push(event);
      pythonFrames = [];
    }
    const frame = line.match(/([\w./@-]+\.(?:[cm]?[jt]sx?|java|go|py))[:(](\d+)/);
    if (frame && !event) {
      event = { type: "build:error", frames: [] };
      events.push(event);
    }
    if (frame) event.frames.push([frame[1], frame[2]]);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const item of events) {
    const frames = [];
    for (const [name, line] of item.frames) {
      const rel = path6.relative(root, path6.resolve(root, name));
      if (rel.startsWith("..") || rel.includes("node_modules/") || !fs7.existsSync(path6.join(root, rel))) continue;
      frames.push({ file: rel, line: Number(line) });
    }
    const errorSig = item.type + (frames.length ? ":" + frames[0].file : "");
    const group = groups.get(errorSig) ?? { errorSig, count: 0, locations: [], search: ["craft-ctx", "search", "--error", errorSig] };
    group.count++;
    for (const f of frames) {
      if (group.locations.length >= 5 || group.locations.some((l) => l.file === f.file && l.line === f.line)) continue;
      group.locations.push({ ...f, read: ["craft-cb", "read", f.file + ":" + Math.max(1, f.line - 3) + "-" + (f.line + 3)] });
    }
    groups.set(errorSig, group);
  }
  return { groups: [...groups.values()].sort((a, b) => b.count - a.count) };
}
function environment(root) {
  const toggles = {};
  for (const key of ["CRAFT_SLIM", "CRAFT_DATASEC_MODE", "SC_STOP_GATE", "SC_WRITE_GUARD", "SC_BASH_GUARD"]) {
    toggles[key] = /^(on|off|silent|block|warn|0|1)$/i.test(process.env[key]) ? process.env[key] : process.env[key] ? "configured" : "default";
  }
  const lsp = {};
  for (const [lang, spec] of Object.entries(loadCraftConfig(root).codebase.lsp ?? {})) {
    lsp[lang] = process.env.PATH.split(path6.delimiter).some((dir2) => {
      try {
        fs7.accessSync(path6.resolve(dir2, spec.command), fs7.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }
  const dir = safePath(root, ".craft/tmp");
  let tmpBytes = 0;
  if (fs7.existsSync(dir)) for (const d of fs7.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (d.isFile()) tmpBytes += fs7.statSync(path6.join(d.parentPath, d.name)).size;
  }
  return {
    node: process.version,
    code: Number(process.versions.node.split(".")[0]) >= 23 ? 0 : 3,
    toggles,
    lsp,
    tmpBytes,
    hookTrust: "unknown: verify Codex /hooks and observe a real invocation"
  };
}
runTool("diagnose", ["log", "logs", "pid", "before-port", "before-revision", "port", "path", "container", "timeout-ms", "before", "total", "revision", "text", "id", "evidence", "error"], [], ({ root, args, opts }) => {
  const [cmd, action] = args;
  if (opts.help) return { text: "craft-diagnose env | runtime local [--pid PID] | runtime observe [--log FILE] [--revision SHA] [--total N] | runtime environments --before FILE --log FILE | runtime compare --before FILE --log FILE [--before-revision OLD --revision NEW] | runtime replay --before-port A --before-revision OLD --port B --revision NEW | runtime trace [--log FILE] [--evidence METRICS] [--logs LOGS] | runtime http|port --port N [--path /health] | runtime container --container ID | analyze [--log FILE] | hypothesis add|list|confirm|reject|clear --task-id ID" };
  if (cmd === "env") return environment(root);
  if (cmd === "runtime") return runtime(root, action, opts, scrub);
  const taskId = opts["task-id"] || readTaskState(root).taskId;
  const dir = taskId && safePath(root, getTaskDir(root, taskId));
  if (cmd === "analyze") {
    if (opts.log) return analyze(root, fs7.readFileSync(path6.resolve(root, opts.log), "utf8"));
    const input = process.stdin.isTTY ? "" : fs7.readFileSync(0, "utf8");
    if (input.trim()) return analyze(root, input);
    const logs = dir && fs7.existsSync(dir) ? fs7.readdirSync(dir).filter((f) => /^verify-.*\.log$/.test(f)).sort() : [];
    requireInput(logs.length, "no task log, supply --log or stdin");
    return analyze(root, fs7.readFileSync(safePath(dir, logs.at(-1)), "utf8"));
  }
  requireInput(cmd === "hypothesis" && dir && /^[\w-][\w.-]*$/.test(taskId), "hypothesis requires task");
  const file = safePath(dir, "diagnose-ledger.json");
  fs7.mkdirSync(dir, { recursive: true, mode: 448 });
  const lock = file + ".lock";
  fs7.mkdirSync(lock);
  try {
    const hypotheses = fs7.existsSync(file) ? JSON.parse(fs7.readFileSync(file, "utf8")).hypotheses : [];
    if (action === "list") return { hypotheses };
    if (action === "add") {
      requireInput(opts.text?.trim(), "--text required");
      hypotheses.push({ taskId, id: randomUUID2(), text: scrub.text(opts.text), errorSig: scrub.text(opts.error ?? "diagnose"), status: "open" });
    } else if (action === "clear") hypotheses.length = 0;
    else {
      const row = hypotheses.find((h) => h.id === opts.id);
      requireInput(row && ["confirm", "reject"].includes(action) && opts.evidence?.trim(), "valid id and evidence required");
      row.status = action === "confirm" ? "confirmed" : "rejected";
      row.evidence = scrub.text(opts.evidence);
    }
    const tmp = file + "." + randomUUID2();
    fs7.writeFileSync(tmp, JSON.stringify({ hypotheses }), { mode: 384, flag: "wx" });
    fs7.renameSync(tmp, file);
    return { hypotheses };
  } finally {
    fs7.rmdirSync(lock);
  }
});
