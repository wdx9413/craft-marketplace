#!/usr/bin/env node

// craft-super-code/scripts/craft-security.mjs
import { spawnSync } from "node:child_process";
import fs6 from "node:fs";
import path7 from "node:path";
import { fileURLToPath } from "node:url";

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var SSH_SCHEME = /(?:^|[^A-Za-z0-9+.-])(?:git\+)?ssh:\/\/$/i;
var OTHER_SCHEME = /(?::\/\/|mailto:)$/i;
var GIT_SSH_URL_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/;
var GIT_SSH_URL_DOTGIT_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
var GIT_SCP_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:(?:\/[A-Za-z0-9._+-]+)+(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])|\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-]))/i;
var GIT_SCP_DOTGIT_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
function isGitSshAddress(subject, start, end) {
  const local = subject.slice(start, subject.indexOf("@", start)).toLowerCase();
  const prefix = subject.slice(Math.max(0, start - 11), start);
  const after = subject.slice(end, end + 512);
  if (SSH_SCHEME.test(prefix)) {
    return (local === "git" ? GIT_SSH_URL_PATH : GIT_SSH_URL_DOTGIT_PATH).test(after);
  }
  if (OTHER_SCHEME.test(prefix))
    return false;
  return (local === "git" ? GIT_SCP_PATH : GIT_SCP_DOTGIT_PATH).test(after);
}
var EXTENDED_RULES = [
  { name: "phone", pattern: PHONE },
  { name: "identity", pattern: String.raw`(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`, enabled: false },
  { name: "email", pattern: EMAIL, flags: "i" },
  { name: "ipv4", pattern: String.raw`(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?![\d.])`, enabled: false },
  { name: "bank", pattern: String.raw`(?<!\d)(?:62|4|5[1-5])\d{14,17}(?!\d)`, enabled: false },
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1 },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1 },
  { name: "provider_key", pattern: String.raw`\b(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16})\b` },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` },
  // A private key block cannot contain another BEGIN marker. The negative lookahead stops
  // each attempt at the next BEGIN and the body is capped, so repeated BEGIN markers without
  // an END stay linear instead of backtracking quadratically over the whole text.
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S]){0,131072}?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
var DEFAULT_RULES = EXTENDED_RULES.map((rule) => rule.name === "phone" || rule.name === "email" ? rule : { ...rule, enabled: false });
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
    let protectedIndex = 0;
    for (const match of matches) {
      if (match.start < end)
        continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match.start)
        protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match.end > protectedRanges[protectedIndex][0])
        continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end))
        continue;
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

// craft-super-code/scripts/lib/security-patterns.mjs
import fs5 from "node:fs";
import os3 from "node:os";
import path6 from "node:path";

// shared/trust.mjs
import crypto from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
import { parseArgs } from "node:util";
var TRUST_SCHEMA = "craft.trust.v1";
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}
function digestValue(value) {
  const text = typeof value === "string" ? value : canonicalJson(value);
  return "sha256:" + crypto.createHash("sha256").update(text, "utf8").digest("hex");
}
function resolveDataRoot(options = {}) {
  const root = options.dataDir || process.env.CRAFT_DATA_DIR;
  return path4.resolve(root || path4.join(options.homeDir || os2.homedir(), ".craft_data"));
}
function trustStorePath(options = {}) {
  return path4.join(resolveDataRoot(options), "global", "trust.json");
}
function normalizeKind(kind) {
  const value = String(kind || "").trim().toLowerCase();
  if (!TRUST_KINDS.includes(value)) throw new Error(`Invalid trust kind. Choose ${TRUST_KINDS.join(", ")}`);
  return value;
}
function canonicalRoot(root) {
  const abs = path4.resolve(root || process.cwd());
  try {
    return fs3.realpathSync.native ? fs3.realpathSync.native(abs) : fs3.realpathSync(abs);
  } catch {
    return abs;
  }
}
function readTrustStore(options = {}) {
  const file = options.file || trustStorePath(options);
  try {
    const st = fs3.lstatSync(file);
    if (!st.isFile() || fs3.lstatSync(path4.dirname(file)).isSymbolicLink()) return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
    const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || parsed.schema !== TRUST_SCHEMA) {
      return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
    }
    return {
      schema: TRUST_SCHEMA,
      entries: parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
      grants: parsed.grants && typeof parsed.grants === "object" ? parsed.grants : {}
    };
  } catch {
    return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
  }
}
function makeTrustKey(kind, root, digest) {
  return `${normalizeKind(kind)}|${canonicalRoot(root)}|${digest}`;
}
function isTrusted(kind, root, digest, options = {}) {
  if (!digest) return { trusted: false, reason: "missing_digest" };
  const store = readTrustStore(options);
  const key = makeTrustKey(kind, root, digest);
  const entry = store.entries[key];
  if (!entry || entry.digest !== digest || entry.root !== canonicalRoot(root) || entry.kind !== normalizeKind(kind)) {
    return { trusted: false, reason: "not_trusted", key };
  }
  return { trusted: true, reason: "trusted_digest", key, entry };
}
var TRUST_KINDS = Object.freeze([
  "lsp",
  "craft-config",
  "verify-commands",
  "review-endpoint",
  "quality-gate",
  "datasec-custom-rules"
]);

// craft-datasec/custom-rules.ts
import fs4 from "node:fs";
import path5 from "node:path";
import { createHash as createHash4 } from "node:crypto";

// craft-datasec/rules.ts
var TOKEN_PREFIX2 = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX2 = 64;
var MAX_SCAN_CHARS2 = 8 * 1024 * 1024;
var PHONE2 = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL2 = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX2}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var EXTENDED_RULES2 = [
  { name: "phone", pattern: PHONE2 },
  { name: "identity", pattern: String.raw`(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`, enabled: false },
  { name: "email", pattern: EMAIL2, flags: "i" },
  { name: "ipv4", pattern: String.raw`(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?![\d.])`, enabled: false },
  { name: "bank", pattern: String.raw`(?<!\d)(?:62|4|5[1-5])\d{14,17}(?!\d)`, enabled: false },
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1 },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1 },
  { name: "provider_key", pattern: String.raw`\b(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16})\b` },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` },
  // A private key block cannot contain another BEGIN marker. The negative lookahead stops
  // each attempt at the next BEGIN and the body is capped, so repeated BEGIN markers without
  // an END stay linear instead of backtracking quadratically over the whole text.
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S]){0,131072}?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
var DEFAULT_RULES2 = EXTENDED_RULES2.map((rule) => rule.name === "phone" || rule.name === "email" ? rule : { ...rule, enabled: false });
var TOKEN_PATTERN2 = new RegExp(`\\[${TOKEN_PREFIX2}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");

// craft-datasec/custom-rules.ts
var DEFAULT_PAUSE_TTL_MS = 30 * 60 * 1e3;
var MAX_RULE_FILE_BYTES = 64 * 1024;
var MAX_RULE_FILES = 32;
var MAX_CUSTOM_RULES = 50;
var MAX_PATTERN_CHARS = 1024;
function isSafeCustomPattern(pattern) {
  if (typeof pattern !== "string" || !pattern || pattern.length > MAX_PATTERN_CHARS) return false;
  const groups = [];
  let lastGroupVariable = false;
  let closedGroup = false;
  let afterQuantifier = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "\\") {
      if (i + 1 >= pattern.length) return false;
      i += 2;
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j += 1;
      while (j < pattern.length && pattern[j] !== "]") {
        if (pattern[j] === "\\") j += 1;
        j += 1;
      }
      if (j >= pattern.length) return false;
      i = j + 1;
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === "(") {
      groups.push(false);
      i += 1;
      if (pattern[i] === "?") {
        i += 1;
        if (pattern[i] === "<") {
          i += 1;
          if (pattern[i] === "=" || pattern[i] === "!") i += 1;
          else {
            while (i < pattern.length && pattern[i] !== ">") i += 1;
            if (i < pattern.length) i += 1;
          }
        } else if (pattern[i] === ":" || pattern[i] === "=" || pattern[i] === "!") {
          i += 1;
        } else {
          while (i < pattern.length && /[a-z-]/u.test(pattern[i])) i += 1;
          if (pattern[i] === ":") i += 1;
        }
      }
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === ")") {
      const inner = groups.pop();
      if (inner !== void 0 && inner && groups.length > 0) groups[groups.length - 1] = true;
      lastGroupVariable = inner === true;
      closedGroup = inner !== void 0;
      afterQuantifier = false;
      i += 1;
      continue;
    }
    if (ch === "?" && afterQuantifier) {
      afterQuantifier = false;
      i += 1;
      continue;
    }
    if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      let min = 0;
      let max = Infinity;
      let length = 0;
      let variable = true;
      if (ch === "*" || ch === "+") {
        length = 1;
      } else if (ch === "?") {
        max = 1;
        length = 1;
      } else {
        const m = /^\{(\d+)(?:,(\d*))?\}/u.exec(pattern.slice(i));
        if (!m) {
          closedGroup = false;
          afterQuantifier = false;
          i += 1;
          continue;
        }
        min = Number(m[1]);
        if (m[2] === void 0) {
          max = min;
          variable = false;
        } else if (m[2] === "") {
          max = Infinity;
        } else {
          max = Number(m[2]);
          variable = max !== min;
        }
        length = m[0].length;
      }
      if (min > 1e6 || Number.isFinite(max) && max > 1e7) return false;
      if (closedGroup && lastGroupVariable && max > 1) return false;
      if (variable && groups.length > 0) groups[groups.length - 1] = true;
      closedGroup = false;
      afterQuantifier = true;
      i += length;
      continue;
    }
    closedGroup = false;
    afterQuantifier = false;
    i += 1;
  }
  return true;
}

// craft-super-code/scripts/lib/security-patterns.mjs
var JS_EXTS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte"];
var PY_EXTS = [".py", ".pyi"];
var JAVA_EXTS = [".java", ".kt", ".kts"];
var GO_EXTS = [".go"];
var XML_EXTS = [".xml"];
var DOC_EXTS = [".md", ".mdx", ".txt", ".rst", ".json", ".lock", ".yaml", ".yml"];
var TEST_OR_FIXTURE_RE = /(?:^|\/)(?:tests?|__tests__|fixtures?|mocks?|examples?|testdata)\/|(?:^|\/)test-[^/]+$|(?:\.test\.|\.spec\.|_test\.(?:go|py|ts|js)|Test\.(?:java|kt))$/iu;
var INLINE_EXEMPT_RE = /craft-sec-ok\s*:\s*\S.{3,}/iu;
var MAX_GUIDANCE_BYTES = 8 * 1024;
function hasExt(filePath, exts) {
  const lower = String(filePath || "").toLowerCase();
  return exts.some((ext) => lower.endsWith(ext));
}
var SECURITY_RULE_IDS = Object.freeze({
  SQLI_MYBATIS_DOLLAR: 1,
  SQLI_JAVA_CONCAT: 2,
  SQLI_GO_FMT_CONCAT: 3,
  SQLI_PYTHON_INTERP: 4,
  SQLI_JS_TEMPLATE_CONCAT: 5,
  CHILD_PROCESS_EXEC: 6,
  NEW_FUNCTION_INJECTION: 7,
  EVAL_INJECTION: 8,
  OS_SYSTEM_INJECTION: 9,
  PYTHON_SUBPROCESS_SHELL: 10,
  GO_EXEC_SHELL_INJECTION: 11,
  GITHUB_ACTIONS_INJECTION: 12,
  REACT_DANGEROUSLY_SET_HTML: 13,
  DOM_XSS_SINK: 14,
  PICKLE_DESERIALIZATION: 15,
  UNSAFE_YAML_LOAD: 16,
  TORCH_UNSAFE_LOAD: 17,
  XML_UNSAFE_PARSE: 18,
  WEAK_CRYPTO_CIPHER: 19,
  TLS_VERIFICATION_DISABLED: 20,
  DB_OFFLINE_ACCOUNT_OL: 21,
  DB_SET_AUTOCOMMIT_ZERO: 22,
  DB_UNSAFE_REPLACE_INTO: 23
});
var SQL_VERBS = "(?:SELECT|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|WHERE|ORDER\\s+BY|GROUP\\s+BY|HAVING)";
var BUILTIN_SECURITY_PATTERNS = [
  // =========================================================================
  // 1. Multi-language SQL Injection (default action: block -> auto-fix)
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.SQLI_MYBATIS_DOLLAR,
    ruleName: "sqli_mybatis_dollar",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, [...XML_EXTS, ...JAVA_EXTS]),
    // Match MyBatis `${var}` inside SQL context (exclude Spring/Maven placeholders like `${jdbc.url}` or `${env.*}`)
    regex: /<(?:select|insert|update|delete|sql|where|if|foreach)\b[\s\S]{0,600}?\$\{(?!jdbc\.|spring\.|env\.|project\.|basedir\b)[a-zA-Z_][\w.]*\}|@(?:Select|Insert|Update|Delete)\s*\([\s\S]{0,400}?\$\{[a-zA-Z_][\w.]*\}/iu,
    fixHint: "\u5C06 MyBatis `${...}` \u66FF\u6362\u4E3A\u9884\u7F16\u8BD1\u5360\u4F4D\u7B26 `#{...}`\uFF1B\u82E5\u4E3A\u52A8\u6001\u8868\u540D/\u6392\u5E8F\u5217\u540D\uFF0C\u5148\u901A\u8FC7\u679A\u4E3E\u6216\u767D\u540D\u5355 Map \u6821\u9A8C\u6620\u5C04\uFF0C\u5E76\u5728\u6CE8\u91CA\u6807\u6CE8 `craft-sec-ok: <\u767D\u540D\u5355\u4F9D\u636E>`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_JAVA_CONCAT,
    ruleName: "sqli_java_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JAVA_EXTS),
    regex: new RegExp(
      `\\b(?:executeQuery|executeUpdate|execute|prepareStatement|createNativeQuery|queryForObject|queryForList|query|update)\\s*\\(\\s*(?:String\\.format\\s*\\([^)]*${SQL_VERBS}|"[^"]*${SQL_VERBS}[^"]*"\\s*\\+)`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u7528 `+` \u6216 `String.format` \u62FC\u63A5 SQL\u3002\u6539\u7528 `PreparedStatement` / `JdbcTemplate` \u7684 `?` \u6216\u547D\u540D\u53C2\u6570\u7ED1\u5B9A\uFF08`:param`\uFF09\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_GO_FMT_CONCAT,
    ruleName: "sqli_go_fmt_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, GO_EXTS),
    regex: new RegExp(
      `\\.(?:Query|QueryRow|QueryContext|Exec|ExecContext|Raw|Where|Order|Select)\\s*\\(\\s*(?:fmt\\.Sprintf\\s*\\([^)]*${SQL_VERBS}|["\`][^"\`]*${SQL_VERBS}[^"\`]*["\`]\\s*\\+)`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 `db.Query/Exec` \u6216 `gorm.Raw/Where/Order` \u4E2D\u4F7F\u7528 `fmt.Sprintf` \u6216 `+` \u62FC\u63A5 SQL\u3002\u6539\u7528 `?` / `$1` \u53C2\u6570\u5316\u5360\u4F4D\u7B26\uFF0C\u52A8\u6001\u5217\u540D/\u6392\u5E8F\u9700\u8D70\u9759\u6001\u767D\u540D\u5355 Map\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_PYTHON_INTERP,
    ruleName: "sqli_python_interp",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: new RegExp(
      `\\b(?:execute|executemany|raw|extra|RawSQL|text)\\s*\\(\\s*(?:f"[^"\\n]*${SQL_VERBS}[^"\\n]*\\{|f'[^'\\n]*${SQL_VERBS}[^'\\n]*\\{|"[^"\\n]*${SQL_VERBS}[^"\\n]*"\\s*(?:%|\\.format\\s*\\(|\\+)|'[^'\\n]*${SQL_VERBS}[^'\\n]*'\\s*(?:%|\\.format\\s*\\(|\\+))`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 SQL \u6267\u884C\u8C03\u7528\u4E2D\u4F7F\u7528 f-string\u3001`%`\u3001`.format()` \u6216 `+` \u62FC\u63A5\u3002\u6539\u7528\u53C2\u6570\u5316\u67E5\u8BE2 `cursor.execute(sql, (param,))` \u6216 `text(...).bindparams(...)`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_JS_TEMPLATE_CONCAT,
    ruleName: "sqli_js_template_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: new RegExp(
      `(?:\\b(?:query|exec|execute|prepare|run|all|get|\\$queryRawUnsafe|\\$executeRawUnsafe|raw)\\s*\\(\\s*(?:\`[^\`]*${SQL_VERBS}[^\`]*\\$\\{|["'][^"'\\n]*${SQL_VERBS}[^"'\\n]*["']\\s*\\+))`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 SQL \u5B57\u7B26\u4E32\u4E2D\u4F7F\u7528\u6A21\u677F\u63D2\u503C `${...}` \u6216 `+` \u62FC\u63A5\u3002\u6539\u7528\u53C2\u6570\u5360\u4F4D\u7B26 `?`/`$1` \u914D\u5408\u53C2\u6570\u6570\u7EC4\uFF0C\u6216\u4F7F\u7528 `Prisma.sql` tagged template\u3002"
  },
  // =========================================================================
  // 2. Command & Code Injection
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.CHILD_PROCESS_EXEC,
    ruleName: "child_process_exec",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\b(?:child_process\.exec|execSync)\s*\(\s*(?:`[^`]*\$\{|["'][^"'\n]*["']\s*\+|[a-zA-Z_$][\w$.]*\s*[,)])/u,
    fixHint: "\u907F\u514D\u5411 `exec`/`execSync` \u4F20\u5165\u52A8\u6001\u547D\u4EE4\u5B57\u7B26\u4E32\uFF0C\u6539\u7528 `execFile` / `execFileSync` / `spawn` \u53C2\u6570\u6570\u7EC4\u907F\u514D shell \u6CE8\u5165\u3002"
  },
  {
    id: SECURITY_RULE_IDS.NEW_FUNCTION_INJECTION,
    ruleName: "new_function_injection",
    category: "code-injection",
    cwe: "CWE-95",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bnew\s+Function(?:Constructor|Ctor)?(?![\w$])\s*\(/u,
    // craft-sec-ok: security rule fixHint documentation literal
    fixHint: "\u7981\u6B62\u4F7F\u7528 `new Function(...)` \u52A8\u6001\u6267\u884C\u5B57\u7B26\u4E32\u4EE3\u7801\u3002\u6539\u7528\u663E\u5F0F\u6620\u5C04\u8868\u3001\u5C5E\u6027\u67E5\u8868\u6216\u5B89\u5168\u8868\u8FBE\u5F0F\u89E3\u6790\u5668\u3002"
  },
  {
    id: SECURITY_RULE_IDS.EVAL_INJECTION,
    ruleName: "eval_injection",
    category: "code-injection",
    cwe: "CWE-95",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /(?<![a-zA-Z0-9_.$])eval\s*\(/u,
    // craft-sec-ok: security rule fixHint documentation literal
    fixHint: "\u7981\u6B62\u4F7F\u7528 `eval(...)`\u3002\u6570\u636E\u89E3\u6790\u6539\u7528 `JSON.parse()` / `ast.literal_eval()`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.OS_SYSTEM_INJECTION,
    ruleName: "os_system_injection",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\bos\.system\s*\(/u,
    fixHint: "\u7981\u6B62\u4F7F\u7528 `os.system()`\uFF0C\u6539\u7528 `subprocess.run([...], check=True)` \u53C2\u6570\u5217\u8868\u5F62\u5F0F\uFF08\u4E0D\u542F\u7528 shell\uFF09\u3002"
  },
  {
    id: SECURITY_RULE_IDS.PYTHON_SUBPROCESS_SHELL,
    ruleName: "python_subprocess_shell",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\bsubprocess\.(?:run|call|Popen|check_output|check_call)\s*\([^)]*\bshell\s*=\s*True\b/u,
    fixHint: "\u79FB\u9664 `shell=True`\uFF0C\u5C06\u547D\u4EE4\u4E0E\u53C2\u6570\u62C6\u4E3A\u5217\u8868\u4F20\u5165 `subprocess.run([cmd, arg1, ...])`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.GO_EXEC_SHELL_INJECTION,
    ruleName: "go_exec_shell_injection",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, GO_EXTS),
    regex: /\bexec\.Command(?:Context)?\s*\([^)]*"(?:sh|bash|\/bin\/sh|\/bin\/bash)"/u,
    fixHint: '\u7981\u6B62\u901A\u8FC7 `exec.Command("sh", "-c", ...)` \u62FC\u63A5 shell \u547D\u4EE4\uFF0C\u76F4\u63A5\u4F20\u53EF\u6267\u884C\u6587\u4EF6\u4E0E\u72EC\u7ACB\u53C2\u6570\u3002'
  },
  {
    id: SECURITY_RULE_IDS.GITHUB_ACTIONS_INJECTION,
    ruleName: "github_actions_workflow",
    category: "ci-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/iu.test(p),
    regex: /run:\s*[^\n]*\$\{\{\s*github\.event\.(?:issue|pull_request|comment|review|commits|head_commit|client_payload|pages)\b/iu,
    fixHint: '\u4E0D\u8981\u5728 GitHub Actions `run:` \u4E2D\u76F4\u63A5\u63D2\u503C\u4E0D\u53EF\u4FE1\u4E8B\u4EF6\u5B57\u6BB5\uFF0C\u5148\u901A\u8FC7 `env:` \u7ED1\u5B9A\u73AF\u5883\u53D8\u91CF\u518D\u4EE5\u53CC\u5F15\u53F7\u5F15\u7528 `"$VAR"`\u3002'
  },
  // =========================================================================
  // 3. XSS Sinks
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.REACT_DANGEROUSLY_SET_HTML,
    ruleName: "react_dangerously_set_html",
    category: "xss",
    cwe: "CWE-79",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bdangerouslySetInnerHTML\b/u,
    fixHint: "\u907F\u514D `dangerouslySetInnerHTML`\uFF1B\u82E5\u786E\u9700\u6E32\u67D3\u5BCC\u6587\u672C\uFF0C\u5FC5\u987B\u5148\u7ECF DOMPurify \u6E05\u6D17\u5E76\u9644\u5E26 `craft-sec-ok: sanitized via DOMPurify`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DOM_XSS_SINK,
    ruleName: "dom_xss_sink",
    category: "xss",
    cwe: "CWE-79",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bdocument\.write\s*\(|\.(?:innerHTML|outerHTML)\s*=(?!=)|\.insertAdjacentHTML\s*\(/u,
    fixHint: "\u907F\u514D `innerHTML`/`outerHTML`/`document.write`/`insertAdjacentHTML`\uFF0C\u6539\u7528 `textContent`\u3001`createElement` \u6216 DOMPurify \u6E05\u6D17\u540E\u5199\u5165\u3002"
  },
  // =========================================================================
  // 4. Deserialization & XXE
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.PICKLE_DESERIALIZATION,
    ruleName: "pickle_deserialization",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /(?<![a-zA-Z0-9_])(?:pickle|cPickle|cloudpickle|dill|marshal)\.(?:loads?|Unpickler)\b|\bshelve\.open\s*\(|\bjoblib\.load\s*\(|\b(?:pd|pandas)\.read_pickle\s*\(|\b(?:np|numpy)\.load\s*\([^)]*\ballow_pickle\s*=\s*True/u,
    fixHint: "\u7981\u6B62\u53CD\u5E8F\u5217\u5316\u4E0D\u53EF\u4FE1 pickle/marshal/shelve \u6570\u636E\uFF0C\u6539\u7528 JSON / msgspec / pydantic \u6821\u9A8C\u7ED3\u6784\u5316\u6570\u636E\u3002"
  },
  {
    id: SECURITY_RULE_IDS.UNSAFE_YAML_LOAD,
    ruleName: "unsafe_yaml_load",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\byaml\.unsafe_load\s*\(|\byaml\.load\s*\((?![^)\n]{0,120}\bC?SafeLoader\b)/u,
    fixHint: "\u6539\u7528 `yaml.safe_load(...)` \u6216\u663E\u5F0F\u4F20\u5165 `Loader=yaml.SafeLoader`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.TORCH_UNSAFE_LOAD,
    ruleName: "torch_unsafe_load",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\btorch\.load\s*\((?![^)\n]{0,200}\bweights_only\s*=\s*True\b)/u,
    fixHint: "\u8C03\u7528 `torch.load(..., weights_only=True)` \u9632\u6B62\u4EFB\u610F\u4EE3\u7801\u53CD\u5E8F\u5217\u5316\u6267\u884C\u3002"
  },
  {
    id: SECURITY_RULE_IDS.XML_UNSAFE_PARSE,
    ruleName: "xml_unsafe_parse",
    category: "xxe",
    cwe: "CWE-611",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\b(?:xml\.etree\.ElementTree|ElementTree|ET)\.(?:parse|fromstring|XML)\s*\(|\bminidom\.(?:parse|parseString)\s*\(|\bxml\.sax\.(?:parse|make_parser)\s*\(/u,
    fixHint: "Python \u6807\u51C6\u5E93 XML \u89E3\u6790\u5668\u9ED8\u8BA4\u6613\u53D7 XXE \u653B\u51FB\uFF0C\u6539\u7528 `defusedxml.ElementTree`\u3002"
  },
  // =========================================================================
  // 5. Weak Crypto & Disabled TLS Verification
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.WEAK_CRYPTO_CIPHER,
    ruleName: "weak_crypto_cipher",
    category: "weak-crypto",
    cwe: "CWE-327",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bcrypto\.(?:createCipher|createDecipher)\s*\(|\bAES\.MODE_ECB\b|\bmodes\.ECB\s*\(|["']aes-\d+-ecb["']/u,
    fixHint: "\u6539\u7528 `crypto.createCipheriv` \u914D\u5408 AES-256-GCM \u6216 AES-CBC+HMAC\uFF0C\u7981\u6B62\u65E0 IV \u52A0\u5BC6\u548C ECB \u6A21\u5F0F\u3002"
  },
  {
    id: SECURITY_RULE_IDS.TLS_VERIFICATION_DISABLED,
    ruleName: "tls_verification_disabled",
    category: "tls-bypass",
    cwe: "CWE-295",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bverify\s*=\s*False\b|\brejectUnauthorized\s*:\s*false\b|\bInsecureSkipVerify\s*:\s*true\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0\b|\bssl\._create_unverified_context\b|\bcheck_hostname\s*=\s*False\b/u,
    fixHint: "\u7981\u6B62\u5173\u95ED TLS \u8BC1\u4E66\u6821\u9A8C\uFF08\u6613\u53D7 MITM \u653B\u51FB\uFF09\u3002\u6D4B\u8BD5/\u81EA\u7B7E\u8BC1\u4E66\u5E94\u901A\u8FC7\u4FE1\u4EFB CA \u8BC1\u4E66\u5E93\u914D\u7F6E\u3002"
  },
  // =========================================================================
  // 6. RDS / DBProxy Production Redlines
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.DB_OFFLINE_ACCOUNT_OL,
    ruleName: "db_offline_account_ol",
    category: "rds-dbproxy",
    cwe: "CWE-284",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !/\.(?:md|mdx|txt|rst)$/iu.test(p),
    regex: /(?:(?:mysql|jdbc:mysql|postgres|dsn|url|user|username|db_user)\b[^\n]{0,30}[:=\/]\s*["']?ol_[a-z0-9_]{2,})/iu,
    fixHint: "RDS \u89C4\u8303\u7981\u6B62\u7EBF\u4E0A\u670D\u52A1\u4F7F\u7528 `ol_` \u5F00\u5934\u7684\u79BB\u7EBF\u53EA\u8BFB\u5E93\u8D26\u53F7\u3002\u8BF7\u6539\u7528\u7EBF\u4E0A\u96C6\u7FA4\u6B63\u5F0F\u8D26\u53F7\u914D\u7F6E\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DB_SET_AUTOCOMMIT_ZERO,
    ruleName: "db_set_autocommit_zero",
    category: "rds-dbproxy",
    cwe: "CWE-362",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    excludeLineRe: /(?:禁止|forbid|disallow|avoid|prohibit|instead\s+of|fixHint\s*:|message\s*:|`SET\s+autocommit=0`)/iu,
    regex: /\bSET\s+(?:(?:SESSION|GLOBAL|@@)\s*)?autocommit\s*=\s*(?:0|OFF|FALSE)\b/iu,
    fixHint: "DBProxy \u89C4\u8303\u7981\u6B62\u4F7F\u7528 `SET autocommit=0` \u5F00\u542F\u4E8B\u52A1\uFF0C\u8BF7\u6539\u7528 `START TRANSACTION` / `BEGIN` \u914D\u5408 `COMMIT` / `ROLLBACK`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DB_UNSAFE_REPLACE_INTO,
    ruleName: "db_unsafe_replace_into",
    category: "rds-dbproxy",
    cwe: "CWE-662",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bREPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?INTO\s+[`a-zA-Z_]/iu,
    fixHint: "RDS \u89C4\u8303\u7981\u6B62\u4F7F\u7528 `REPLACE INTO`\uFF08\u9501\u7C92\u5EA6\u5927\u4E14\u6613\u5F15\u53D1\u6B7B\u9501/\u4ECE\u5E93\u590D\u5236\u53D8\u6162\uFF09\uFF0C\u8BF7\u6539\u7528 `INSERT ... ON DUPLICATE KEY UPDATE` \u6216\u5148\u67E5\u540E `INSERT`/`UPDATE`\u3002"
  }
];
{
  const expectedIds = new Set(Object.values(SECURITY_RULE_IDS));
  const actualIds = new Set(BUILTIN_SECURITY_PATTERNS.map((p) => p.id));
  if (expectedIds.size !== actualIds.size || [...expectedIds].some((id2) => !actualIds.has(id2))) {
    throw new Error("SECURITY_RULE_IDS out of sync with BUILTIN_SECURITY_PATTERNS");
  }
}
function isRegularNonSymlinkFile(filePath) {
  try {
    const stat = fs5.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function isNonSymlinkDir(dirPath) {
  try {
    const stat = fs5.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function securityRuleSnapshot(repoRoot) {
  const craftDir = path6.join(repoRoot, ".craft");
  if (!isNonSymlinkDir(craftDir)) return null;
  const candidateFiles = [];
  const singleFile = path6.join(craftDir, "security-rules.md");
  if (isRegularNonSymlinkFile(singleFile)) candidateFiles.push(singleFile);
  const rulesDir = path6.join(craftDir, "security-rules");
  if (isNonSymlinkDir(rulesDir)) {
    for (const entry of fs5.readdirSync(rulesDir).sort()) {
      if (!entry.endsWith(".md")) continue;
      const full = path6.join(rulesDir, entry);
      if (isRegularNonSymlinkFile(full)) candidateFiles.push(full);
    }
  }
  if (!candidateFiles.length || candidateFiles.length > MAX_RULE_FILES) return null;
  let budget = MAX_RULE_FILE_BYTES;
  const files = [];
  for (const file of candidateFiles) {
    budget -= fs5.statSync(file).size;
    if (budget < 0) return null;
    files.push({ file, raw: fs5.readFileSync(file, "utf8") });
  }
  return { files, digest: digestValue({ securityRules: files }) };
}
function loadProjectSecurityRules(repoRoot, options = {}) {
  if (!repoRoot) return [];
  const snapshot = securityRuleSnapshot(repoRoot);
  if (!snapshot || !isTrusted("craft-config", repoRoot, snapshot.digest, { dataDir: options.dataDir }).trusted) return [];
  const parsed = [];
  for (const { file, raw } of snapshot.files) {
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
      const m = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/u.exec(block.trim());
      if (!m) continue;
      const fm = m[1];
      const body = m[2].trim();
      const field = (key) => {
        const rx = new RegExp(`^${key}\\s*:\\s*(.+)$`, "mu");
        const hit = rx.exec(fm);
        return hit ? hit[1].trim().replace(/^["']|["']$/gu, "") : "";
      };
      const enabled = field("enabled");
      if (enabled && enabled.toLowerCase() === "false") continue;
      const name = field("name") || path6.basename(file, ".md");
      const pattern = field("pattern");
      const pathPattern = field("path_pattern");
      if (!isSafeCustomPattern(pattern) || pathPattern && !isSafeCustomPattern(pathPattern)) continue;
      if (parsed.length >= MAX_CUSTOM_RULES) return parsed;
      let regex, pathRegex;
      try {
        regex = new RegExp(pattern, "u");
        if (pathPattern) pathRegex = new RegExp(pathPattern, "u");
      } catch {
        continue;
      }
      const action = field("action").toLowerCase() === "warn" ? "warn" : "block";
      const severity = (field("severity") || "HIGH").toUpperCase();
      parsed.push({
        id: 0,
        ruleName: `custom:${name}`,
        category: field("category") || "custom-policy",
        cwe: field("cwe") || "CWE-20",
        severity,
        action,
        pathFilter: pathRegex ? (p) => pathRegex.test(p) : () => true,
        regex,
        fixHint: body || `\u547D\u4E2D\u81EA\u5B9A\u4E49\u5B89\u5168\u89C4\u5219 ${name}\uFF0C\u8BF7\u6309\u9879\u76EE\u5B89\u5168\u89C4\u8303\u4FEE\u590D\u3002`
      });
    }
  }
  return parsed;
}
function loadSecurityGuidance(repoRoot, options = {}) {
  const home = options.homeDir || process.env.HOME || os3.homedir();
  const maxBytes = options.maxBytes ?? MAX_GUIDANCE_BYTES;
  const sources = [];
  const userCraftDir = path6.join(home, ".craft_data");
  const userFile = path6.join(userCraftDir, "security-guidance.md");
  if (isNonSymlinkDir(userCraftDir) && isRegularNonSymlinkFile(userFile)) {
    sources.push({ scope: "user", path: userFile });
  }
  if (repoRoot) {
    const projCraftDir = path6.join(repoRoot, ".craft");
    if (isNonSymlinkDir(projCraftDir)) {
      for (const [scope, name] of [
        ["project", "security-guidance.md"],
        ["local", "security-guidance.local.md"]
      ]) {
        const full = path6.join(projCraftDir, name);
        if (isRegularNonSymlinkFile(full)) sources.push({ scope, path: full });
      }
    }
  }
  const loaded = [];
  let combined = "";
  let truncated = false;
  for (const src of sources) {
    const content = fs5.readFileSync(src.path, "utf8").trim();
    if (!content) continue;
    const section = `[${src.scope}]
${content}
`;
    const next = combined ? `${combined}
${section}` : section;
    if (Buffer.byteLength(next, "utf8") > maxBytes) {
      const remaining = maxBytes - Buffer.byteLength(combined, "utf8");
      if (remaining > 32) {
        const slice = Buffer.from(section, "utf8").subarray(0, remaining).toString("utf8").replace(/\uFFFD$/u, "");
        combined = combined ? `${combined}
${slice}` : slice;
      }
      truncated = true;
      loaded.push({ ...src, truncated: true });
      break;
    }
    combined = next;
    loaded.push({ ...src, truncated: false });
  }
  return { text: combined.trim(), sources: loaded, truncated };
}
function lineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}
function isLineExempt(lines, lineNo) {
  const cur = lines[lineNo - 1] || "";
  const prev = lineNo >= 2 ? lines[lineNo - 2] || "" : "";
  return INLINE_EXEMPT_RE.test(cur) || INLINE_EXEMPT_RE.test(prev);
}
function scanContentForSecurity(relPath, content, options = {}) {
  const normalizedPath = String(relPath || "").replace(/\\/gu, "/");
  if (!normalizedPath || typeof content !== "string" || !content.trim()) return [];
  if (!options.includeTests && TEST_OR_FIXTURE_RE.test(normalizedPath)) return [];
  const customRules = options.customRules ?? loadProjectSecurityRules(options.repoRoot, options);
  const rules = [...BUILTIN_SECURITY_PATTERNS, ...customRules];
  const lines = content.split(/\r?\n/u);
  const findings = [];
  for (const rule of rules) {
    if (rule.pathFilter && !rule.pathFilter(normalizedPath)) continue;
    const globalRe = new RegExp(rule.regex.source, rule.regex.flags.includes("g") ? rule.regex.flags : `${rule.regex.flags}g`);
    let match;
    while ((match = globalRe.exec(content)) !== null) {
      const line = lineNumberAt(content, match.index);
      const rawLine = lines[line - 1] || "";
      if (!isLineExempt(lines, line) && !(rule.excludeLineRe && rule.excludeLineRe.test(rawLine))) {
        findings.push({
          ruleId: rule.id,
          ruleName: rule.ruleName,
          category: rule.category,
          cwe: rule.cwe,
          severity: rule.severity,
          action: rule.action,
          file: normalizedPath,
          line,
          snippet: rawLine.trim().slice(0, 180),
          fixHint: rule.fixHint
        });
      }
      if (match[0].length === 0) globalRe.lastIndex += 1;
    }
  }
  return findings;
}
function scanDiffForSecurity(diffText, options = {}) {
  const findings = [];
  let currentFile = "";
  let currentLine = 0;
  let hunkLines = [];
  let hunkStart = 1;
  const flushHunk = () => {
    if (!currentFile || hunkLines.length === 0) return;
    const joined = hunkLines.map((item) => item.text).join("\n");
    const raw = scanContentForSecurity(currentFile, joined, options);
    for (const f of raw) {
      const mapped = hunkLines[f.line - 1];
      findings.push({ ...f, line: mapped ? mapped.lineNo : hunkStart + f.line - 1 });
    }
    hunkLines = [];
  };
  for (const line of String(diffText || "").split(/\r?\n/u)) {
    if (line.startsWith("diff --git ")) {
      flushHunk();
      const m = /\bb\/(.+)$/u.exec(line);
      currentFile = m ? m[1].trim() : "";
      currentLine = 0;
      continue;
    }
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      continue;
    }
    if (line.startsWith("@@ ")) {
      flushHunk();
      const m = /\+(\d+)/u.exec(line);
      currentLine = m ? Number(m[1]) : 1;
      hunkStart = currentLine;
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      hunkLines.push({ lineNo: currentLine, text: line.slice(1) });
      currentLine += 1;
    } else if (line.startsWith(" ")) {
      currentLine += 1;
    }
  }
  flushHunk();
  return findings;
}
function classifySqliSeverity({
  readOnly = false,
  hasSensitiveTables = false,
  requiresAuth = false,
  exposesOtherUserTokens = false,
  hurdles = 0
} = {}) {
  const extraHurdles = Number(hurdles) || 0;
  if (!requiresAuth && hasSensitiveTables && extraHurdles === 0) return "CRITICAL";
  if (requiresAuth && exposesOtherUserTokens && extraHurdles === 0) return "HIGH";
  if (readOnly && extraHurdles >= 2) return "MEDIUM";
  if (extraHurdles >= 2) return "MEDIUM";
  return "HIGH";
}
function tallyVerifierVotes(finding, votes = []) {
  if (!Array.isArray(votes) || votes.length === 0) {
    return { verdict: "FALSE_POSITIVE", status: "unverified", reason: "no verifier votes supplied", yesVotes: 0, totalVotes: 0 };
  }
  let yesVotes = 0;
  let noVotes = 0;
  let unreadable = 0;
  const normalizedVotes = [];
  for (const vote of votes) {
    if (vote?.verdict === "COULD_NOT_READ") {
      unreadable += 1;
      normalizedVotes.push({ lens: vote.lens || "unknown", accepted: false, verdict: "COULD_NOT_READ" });
      continue;
    }
    const q = vote?.answers || {};
    const allFourYes = q.present === true && q.ships === true && q.reachable === true && q.gain === true;
    const hasCitation = typeof vote?.citation === "string" && /[^:\s]+:\d+/u.test(vote.citation);
    const confirmed2 = allFourYes && hasCitation && vote?.verdict === "TRUE_POSITIVE";
    if (confirmed2) yesVotes += 1;
    else noVotes += 1;
    normalizedVotes.push({
      lens: vote?.lens || "unknown",
      accepted: confirmed2,
      verdict: confirmed2 ? "TRUE_POSITIVE" : "FALSE_POSITIVE",
      missingCitation: allFourYes && !hasCitation
    });
  }
  const decided = yesVotes + noVotes;
  if (decided === 0) {
    return { verdict: "UNVERIFIED", status: "unverified", reason: "all verifiers reported COULD_NOT_READ", yesVotes, totalVotes: votes.length, votes: normalizedVotes };
  }
  const confirmed = yesVotes > noVotes;
  let severity = finding?.severity || "HIGH";
  if (confirmed && finding?.category === "sql-injection" && finding?.sqliContext) {
    severity = classifySqliSeverity(finding.sqliContext);
  }
  return {
    verdict: confirmed ? "TRUE_POSITIVE" : "FALSE_POSITIVE",
    status: unreadable > 0 ? "partial" : "verified",
    severity,
    yesVotes,
    noVotes,
    unreadable,
    totalVotes: votes.length,
    votes: normalizedVotes
  };
}
function toSarif(findings, { toolName = "craft-security", version = "0.31.0" } = {}) {
  const ruleMap = /* @__PURE__ */ new Map();
  for (const f of findings) {
    if (!ruleMap.has(f.ruleName)) {
      ruleMap.set(f.ruleName, {
        id: f.ruleName,
        name: f.ruleName,
        shortDescription: { text: `${f.category} (${f.cwe || "security"})` },
        fullDescription: { text: f.fixHint || f.ruleName },
        properties: { tags: ["security", f.category, ...f.cwe ? [f.cwe] : []] }
      });
    }
  }
  const levelOf = (sev) => sev === "CRITICAL" || sev === "HIGH" ? "error" : sev === "MEDIUM" ? "warning" : "note";
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: toolName,
            version,
            rules: [...ruleMap.values()]
          }
        },
        results: findings.map((f) => ({
          ruleId: f.ruleName,
          level: levelOf(f.severity),
          message: { text: `${f.category} [${f.cwe || "SEC"}]: ${f.fixHint}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file },
                region: { startLine: Math.max(1, Number(f.line) || 1) }
              }
            }
          ],
          properties: {
            severity: f.severity,
            action: f.action,
            cwe: f.cwe || null
          }
        }))
      }
    ]
  };
}

// craft-super-code/scripts/craft-security.mjs
var SKIP_DIRS = /* @__PURE__ */ new Set([".git", "node_modules", "dist", "build", "vendor", ".craft", ".super-code", "coverage", "target"]);
var MAX_SCAN_FILE_BYTES = 512 * 1024;
function redactReportText(text) {
  const sanitizer = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  return { text: sanitizer.text(String(text || "")), count: sanitizer.count };
}
function redactFinding(finding) {
  return {
    ...finding,
    snippet: redactReportText(finding.snippet).text
  };
}
function parseSecurityArgs(argv) {
  const args = {
    cmd: argv[0] && !argv[0].startsWith("-") ? argv[0] : "scan-changes",
    root: process.cwd(),
    base: null,
    staged: false,
    scope: [],
    includeTests: false,
    sarif: null,
    reportDir: null,
    findingJson: null,
    votesJson: null,
    json: false,
    help: false
  };
  const startIdx = argv[0] && !argv[0].startsWith("-") ? 1 : 0;
  for (let i = startIdx; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") args.root = argv[++i] || "";
    else if (arg === "--base") args.base = argv[++i] || "";
    else if (arg === "--staged") args.staged = true;
    else if (arg === "--scope") args.scope = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--include-tests") args.includeTests = true;
    else if (arg === "--sarif") args.sarif = argv[++i] || "";
    else if (arg === "--report-dir") args.reportDir = argv[++i] || "";
    else if (arg === "--finding") args.findingJson = argv[++i] || "";
    else if (arg === "--votes") args.votesJson = argv[++i] || "";
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  if (args.staged && args.base) throw new Error("--base and --staged are mutually exclusive");
  return args;
}
function runGit(repoRoot, gitArgs) {
  return spawnSync("git", gitArgs, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? "/dev/null" }
  });
}
function listUntrackedFiles(repoRoot) {
  const res = runGit(repoRoot, ["ls-files", "--others", "--exclude-standard"]);
  if (res.status !== 0) return [];
  return res.stdout.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean);
}
function scanChanges(repoRoot, options = {}) {
  const gitArgs = ["diff", "--unified=1", "--find-renames"];
  if (options.staged) gitArgs.push("--staged");
  else if (options.base) gitArgs.push(`${options.base}...HEAD`);
  else gitArgs.push("HEAD");
  let diffText = "";
  const diffRes = runGit(repoRoot, gitArgs);
  if (diffRes.status === 0) {
    diffText = diffRes.stdout || "";
  } else if (!options.staged && !options.base) {
    const fallback = runGit(repoRoot, ["diff", "--unified=1"]);
    if (fallback.status === 0) diffText = fallback.stdout || "";
  }
  const findings = scanDiffForSecurity(diffText, { repoRoot, includeTests: options.includeTests });
  if (!options.staged && !options.base) {
    for (const rel of listUntrackedFiles(repoRoot)) {
      const full = path7.join(repoRoot, rel);
      try {
        const stat = fs6.lstatSync(full);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SCAN_FILE_BYTES) continue;
        const content = fs6.readFileSync(full, "utf8");
        findings.push(...scanContentForSecurity(rel, content, { repoRoot, includeTests: options.includeTests }));
      } catch {
      }
    }
  }
  return findings.map(redactFinding);
}
function walkFiles(baseDir, relPrefix, out) {
  for (const entry of fs6.readdirSync(baseDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || relPrefix === ".tmp" && entry.name === "craft") continue;
      walkFiles(path7.join(baseDir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name, out);
    } else if (entry.isFile()) {
      out.push(relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
    }
  }
}
function scanCodebase(repoRoot, options = {}) {
  const roots = Array.isArray(options.scope) && options.scope.length > 0 ? options.scope : ["."];
  const relFiles = [];
  for (const s of roots) {
    const target = path7.resolve(repoRoot, s);
    if (!fs6.existsSync(target)) continue;
    const stat = fs6.lstatSync(target);
    if (stat.isSymbolicLink()) continue;
    if (stat.isFile()) {
      relFiles.push(path7.relative(repoRoot, target).replace(/\\/gu, "/"));
    } else if (stat.isDirectory()) {
      const prefix = path7.relative(repoRoot, target).replace(/\\/gu, "/");
      walkFiles(target, prefix === "." ? "" : prefix, relFiles);
    }
  }
  const findings = [];
  for (const rel of relFiles) {
    const full = path7.join(repoRoot, rel);
    try {
      const stat = fs6.lstatSync(full);
      if (stat.size > MAX_SCAN_FILE_BYTES) continue;
      const content = fs6.readFileSync(full, "utf8");
      if (content.includes("\0")) continue;
      findings.push(...scanContentForSecurity(rel, content, { repoRoot, includeTests: options.includeTests }));
    } catch {
    }
  }
  return { filesScanned: relFiles.length, findings: findings.map(redactFinding) };
}
function writeSecurityArtifacts(reportDir, findings, meta = {}) {
  fs6.mkdirSync(reportDir, { recursive: true });
  fs6.writeFileSync(path7.join(reportDir, ".gitignore"), "*\n", "utf8");
  const sarif = toSarif(findings);
  const sarifPath = path7.join(reportDir, "CRAFT-SECURITY-RESULTS.sarif");
  const jsonlPath = path7.join(reportDir, "CRAFT-SECURITY-RESULTS.jsonl");
  const mdPath = path7.join(reportDir, "CRAFT-SECURITY-RESULTS.md");
  const stampPath = path7.join(reportDir, "revision-stamp.json");
  const mdLines = [
    "# Craft Security Scan Report",
    "",
    `- Mode: ${meta.mode || "scan-changes"}`,
    `- Generated: ${(/* @__PURE__ */ new Date()).toISOString()}`,
    `- Findings: ${findings.length} (blocking: ${findings.filter((f) => f.action === "block").length})`,
    "",
    findings.length === 0 ? "No security findings detected." : findings.map((f, idx) => `${idx + 1}. **[${f.severity}] ${f.ruleName}** (${f.cwe}) \u2014 \`${f.file}:${f.line}\`
   - Snippet: \`${f.snippet}\`
   - Fix: ${f.fixHint}`).join("\n"),
    ""
  ];
  fs6.writeFileSync(sarifPath, `${redactReportText(JSON.stringify(sarif, null, 2)).text}
`, "utf8");
  fs6.writeFileSync(jsonlPath, findings.map((f) => redactReportText(JSON.stringify(f)).text).join("\n") + (findings.length ? "\n" : ""), "utf8");
  fs6.writeFileSync(mdPath, `${redactReportText(mdLines.join("\n")).text}
`, "utf8");
  fs6.writeFileSync(stampPath, `${JSON.stringify({ schema: "super-code.security-stamp.v1", at: (/* @__PURE__ */ new Date()).toISOString(), ...meta, totalFindings: findings.length }, null, 2)}
`, "utf8");
  return { reportDir, mdPath, jsonlPath, sarifPath, stampPath };
}
function formatTextResult(mode, findings, extra = {}) {
  const blocking = findings.filter((f) => f.action === "block").length;
  if (findings.length === 0) {
    return `SECURITY PASS | ${mode} | 0 findings${extra.filesScanned !== void 0 ? ` (${extra.filesScanned} files)` : ""}`;
  }
  const header = `SECURITY ${blocking > 0 ? "FAIL" : "WARN"} | ${mode} | ${findings.length} finding(s) (${blocking} blocking)`;
  const rows = findings.slice(0, 30).map((f) => `- [${f.severity}/${f.action}] ${f.ruleName} (${f.cwe}) ${f.file}:${f.line} \u2014 ${f.fixHint}`);
  return [header, ...rows].join("\n");
}
function printHelp() {
  return [
    "Usage: craft-security <scan-changes|scan-codebase|verify-finding|guidance> [options]",
    "",
    "Options:",
    "  --root <dir>          Target repository root (default: cwd)",
    "  --base <ref>          Base git ref for scan-changes",
    "  --staged              Scan staged git diff only",
    "  --scope <a,b>         Comma-separated dirs/files for scan-codebase",
    "  --include-tests       Include test/fixture paths in scan",
    "  --sarif <file>        Write SARIF 2.1.0 output to file",
    "  --report-dir <dir>    Write MD/JSONL/SARIF/stamp bundle with .gitignore",
    "  --finding <json>      Candidate finding JSON (for verify-finding)",
    "  --votes <json>        Verifier Panel votes JSON array (for verify-finding)",
    "  --json                Print JSON output"
  ].join("\n");
}
function runSecurityCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  let args;
  try {
    args = parseSecurityArgs(argv);
  } catch (err) {
    stderr.write(`craft-security error: ${err.message}
`);
    return 2;
  }
  if (args.help) {
    stdout.write(`${printHelp()}
`);
    return 0;
  }
  const started = performance.now();
  const repoRoot = path7.resolve(args.root);
  if (args.cmd === "guidance") {
    const res = loadSecurityGuidance(repoRoot);
    stdout.write(args.json ? `${JSON.stringify(res, null, 2)}
` : `${res.text || "(no security-guidance.md configured)"}
`);
    return 0;
  }
  if (args.cmd === "verify-finding") {
    try {
      const finding = JSON.parse(args.findingJson || "{}");
      const votes = JSON.parse(args.votesJson || "[]");
      const result = tallyVerifierVotes(finding, votes);
      stdout.write(`${JSON.stringify(result, null, 2)}
`);
      return result.verdict === "TRUE_POSITIVE" ? 1 : 0;
    } catch (err) {
      stderr.write(`craft-security verify-finding error: ${err.message}
`);
      return 2;
    }
  }
  let findings = [];
  let filesScanned;
  if (args.cmd === "scan-changes") {
    findings = scanChanges(repoRoot, { base: args.base, staged: args.staged, includeTests: args.includeTests });
  } else if (args.cmd === "scan-codebase") {
    const res = scanCodebase(repoRoot, { scope: args.scope, includeTests: args.includeTests });
    findings = res.findings;
    filesScanned = res.filesScanned;
  } else {
    stderr.write(`craft-security error: unknown subcommand: ${args.cmd}
`);
    return 2;
  }
  let artifacts = null;
  if (args.sarif) {
    const sarifOut = path7.resolve(args.sarif);
    fs6.mkdirSync(path7.dirname(sarifOut), { recursive: true });
    fs6.writeFileSync(sarifOut, `${redactReportText(JSON.stringify(toSarif(findings), null, 2)).text}
`, "utf8");
  }
  if (args.reportDir) {
    artifacts = writeSecurityArtifacts(path7.resolve(args.reportDir), findings, { mode: args.cmd, filesScanned });
  }
  const blockingCount = findings.filter((f) => f.action === "block").length;
  const payload = {
    ok: blockingCount === 0,
    mode: args.cmd,
    totalFindings: findings.length,
    blockingCount,
    ...filesScanned !== void 0 ? { filesScanned } : {},
    ...artifacts ? { artifacts } : {},
    findings
  };
  recordTrace({
    plugin: "craft-super-code",
    cmd: `craft-security:${args.cmd}`,
    outcome: blockingCount === 0 ? "ok" : "fail",
    durationMs: performance.now() - started,
    repoRoot,
    metrics: { total_findings: findings.length, blocking: blockingCount }
  });
  stdout.write(args.json ? `${JSON.stringify(payload, null, 2)}
` : `${formatTextResult(args.cmd, findings, { filesScanned })}
`);
  return blockingCount === 0 ? 0 : 1;
}
var invokedDirectly = Boolean(process.argv[1]) && fs6.existsSync(process.argv[1]) && fs6.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path7.basename(fileURLToPath(import.meta.url)) === "craft-security.mjs";
if (invokedDirectly) {
  process.exitCode = runSecurityCli(process.argv.slice(2));
}
export {
  parseSecurityArgs,
  runSecurityCli,
  scanChanges,
  scanCodebase,
  writeSecurityArtifacts
};
