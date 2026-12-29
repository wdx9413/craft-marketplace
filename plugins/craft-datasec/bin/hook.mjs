#!/usr/bin/env node

// craft-datasec/cli.ts
import { existsSync as existsSync2, lstatSync as lstatSync4, realpathSync as realpathSync3 } from "node:fs";
import { homedir } from "node:os";
import { basename as basename2, isAbsolute as isAbsolute2, join as join4, relative as relative2, resolve as resolve3 } from "node:path";
import { fileURLToPath } from "node:url";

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
function read(file, limit2) {
  if (!path.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit2)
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
  const relative3 = path3.relative(repo, fallbackDir);
  const outside = path3.isAbsolute(relative3) || relative3.split(path3.sep)[0] === "..";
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

// craft-datasec/structured.ts
function opaqueAttachments(payload) {
  let remaining = 4096;
  function inspect(value, depth) {
    if (--remaining < 0 || depth > 24) return true;
    if (typeof value === "string") return /\bdata:(?:(?:image|audio|video)\/|application\/(?:pdf|octet-stream|zip|gzip|x-7z-compressed|vnd\.|msword)|[^,\s]{0,128};base64,)/iu.test(value);
    if (!value || typeof value !== "object") return false;
    const envelope = value;
    if (typeof envelope.type === "string" && /^(?:(?:input|output)_)?(?:image|audio|video|document|file|image_url|base64)$/iu.test(envelope.type) && ["data", "source", "url", "file_id", "file_url", "image_url", "bytes"].some((key) => key in envelope)) return true;
    const mime = envelope.mimeType ?? envelope.mime_type;
    if (typeof mime === "string" && /^(?:(?:audio|video|image)\/|application\/(?:pdf|octet-stream|zip|gzip|x-7z-compressed|vnd\.|msword))/iu.test(mime) && ["bytes", "data", "blob", "base64"].some((key) => key in envelope)) return true;
    if ("blob" in envelope && ("mimeType" in envelope || "uri" in envelope)) return true;
    for (const key of Object.keys(envelope)) {
      const child2 = envelope[key];
      if (/^(?:attachments?|image_url|input_audio|file_data|fileData|inlineData|inline_data)$/iu.test(key) || depth === 0 && ["images", "files"].includes(key)) {
        if (child2 != null && (!Array.isArray(child2) || child2.length)) return true;
      }
      if (inspect(child2, depth + 1)) return true;
    }
    return false;
  }
  return payload.tool_name === "view_image" || inspect(payload, 0);
}
function inspectStructured(raw, scan, protectMedia = false) {
  function decode(text, depth) {
    if (!/^\s*[[{"]/u.test(text)) return text;
    if (depth > 4) throw Error("Nested encoding limit");
    return JSON.parse(text, (_, value) => typeof value === "string" ? decode(value, depth + 1) : value);
  }
  const content = decode(raw, 0);
  if (protectMedia && opaqueAttachments({ content })) throw new Error("Opaque content");
  scan.value(content);
}

// craft-datasec/hook.ts
import { closeSync as closeSync2, lstatSync as lstatSync2, mkdirSync as mkdirSync2, openSync as openSync2, readSync, realpathSync, renameSync, statSync as statSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { join as join2, relative, resolve, isAbsolute } from "node:path";

// craft-datasec/rules.ts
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
var GIT_SCP_TEMPLATE = /^:(?:[A-Za-z0-9._+-]+\/)+(?:\$?\{[A-Za-z_]\w*\}|(["'])[ \t]*\+[ \t]*[A-Za-z_]\w*[ \t]*\+[ \t]*\1)\.git(?=$|[\s"'\x60),;\]}])/;
function isGitSshAddress(subject, start, end) {
  const local = subject.slice(start, subject.indexOf("@", start)).toLowerCase();
  const prefix = subject.slice(Math.max(0, start - 11), start);
  const after = subject.slice(end, end + 512);
  if (SSH_SCHEME.test(prefix)) {
    return (local === "git" ? GIT_SSH_URL_PATH : GIT_SSH_URL_DOTGIT_PATH).test(after);
  }
  if (OTHER_SCHEME.test(prefix)) return false;
  if (local === "git" && GIT_SCP_TEMPLATE.test(after)) return true;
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
function enabledBuiltinRules(names, extended = false) {
  const base = extended ? EXTENDED_RULES : DEFAULT_RULES;
  if (names === void 0) return base;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  if (!requested.length || requested.some((name) => !DEFAULT_RULES.some((rule) => rule.name === name))) throw new Error("Unknown or empty built-in rule selection");
  return base.map((rule) => requested.includes(rule.name) ? { ...rule, enabled: true } : rule);
}
function enabledRuleNames(rules) {
  return rules.filter((rule) => rule.enabled !== false).map((rule) => rule.name);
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
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0) throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length) throw new Error("No rules enabled");
  }
  text(text) {
    if (text.length > MAX_SCAN_CHARS) throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text)) {
      let decoded = text;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded) break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded)) throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous) return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text) ? fold(text) : text;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt) continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1]) matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    let protectedIndex = 0;
    for (const match of matches) {
      if (match.start < end) continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match.start) protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match.end > protectedRanges[protectedIndex][0]) continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate)) throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end)) continue;
      if (match.name !== "email" && this.bypass?.(match.name, value)) continue;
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
        if (this.bypass?.(name, value)) return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64) throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string") return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value)) return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-datasec/vault.ts
import { createCipheriv, createDecipheriv, createHash as createHash4, createHmac, randomBytes } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
var cachedDatabaseSync;
function getDatabaseSync() {
  if (!cachedDatabaseSync) {
    const req = createRequire(import.meta.url);
    cachedDatabaseSync = req("node:sqlite").DatabaseSync;
  }
  return cachedDatabaseSync;
}
var TOKEN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");
var TOKEN_SHAPE = new RegExp(`^\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]$`);
var LOG = /^m-[a-z0-9]+(?:-[a-f0-9]{8})?\.jsonl$/;
var ALLOW = "allow.jsonl";
var RULE = /^[a-z][a-z0-9_]{0,31}$/;
var DIGEST = /^[a-f0-9]{32}$/;
var TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var SWEEP_MS = 60 * 60 * 1e3;
var MAX_PENDING = 1e4;
function isPrivateDirectory(stat, platform = process.platform, uid = process.getuid?.()) {
  if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
  return platform === "win32" || (stat.mode & 63) === 0 && stat.uid === uid;
}
function isPrivateFile(stat, platform = process.platform, uid = process.getuid?.()) {
  if (!stat.isFile()) return false;
  return platform === "win32" || (stat.mode & 63) === 0 && stat.uid === uid;
}
function privateDirectory(path7) {
  mkdirSync(path7, { recursive: true, mode: 448 });
  const stat = lstatSync(path7);
  if (!isPrivateDirectory(stat)) throw new Error("Unsafe vault directory");
}
function openPrivate(path7, flags = constants.O_RDONLY) {
  const fd = openSync(path7, flags | constants.O_NOFOLLOW, 384);
  try {
    const stat = fstatSync(fd);
    if (!isPrivateFile(stat)) throw new Error("Unsafe vault file");
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
function readPrivate(path7) {
  const fd = openPrivate(path7);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
function isValidVaultHost(host) {
  return host === "claude" || host === "codex" || host === "antigravity";
}
function readApprovals(root, session, host) {
  if (!session) return () => false;
  let base = root;
  if (host !== void 0) {
    if (!isValidVaultHost(host)) throw new Error("Invalid vault Host");
    base = join(root, host);
  }
  const directory = join(base, createHash4("sha256").update(session).digest("hex"));
  let key;
  try {
    if (!isPrivateDirectory(lstatSync(directory))) return () => false;
    key = readPrivate(join(directory, "key"));
  } catch {
    return () => false;
  }
  if (key.length !== 32) return () => false;
  const allowed = /* @__PURE__ */ new Set();
  try {
    for (const line of readPrivate(join(directory, ALLOW)).toString("utf8").split("\n")) {
      if (!line) continue;
      try {
        const record2 = JSON.parse(line);
        if (record2.schema !== "craft.datasec.allow.v1" || typeof record2.rule !== "string" || !RULE.test(record2.rule) || typeof record2.digest !== "string" || !DIGEST.test(record2.digest)) continue;
        allowed.add(`${record2.rule}\0${record2.digest}`);
      } catch {
      }
    }
  } catch {
  }
  return (name, value) => allowed.has(`${name}\0${createHmac("sha256", key).update(`${name}\0${value}`).digest("hex").slice(0, 32)}`);
}
function sessionDirectory(root, host, sessionHash) {
  if (!/^[a-f0-9]{64}$/.test(sessionHash)) throw new Error("Invalid session hash");
  let directory = root;
  if (host !== void 0) {
    if (!isValidVaultHost(host)) throw new Error("Invalid vault Host");
    directory = join(root, host);
  }
  directory = join(directory, sessionHash);
  if (!existsSync(directory)) throw new Error("Unknown session directory");
  if (!isPrivateDirectory(lstatSync(directory))) throw new Error("Unsafe vault directory");
  return directory;
}
function writeAllow(directory, rule, digest) {
  if (!RULE.test(rule) || !DIGEST.test(digest)) throw new Error("Invalid allow record");
  const line = JSON.stringify({ schema: "craft.datasec.allow.v1", rule, digest }) + "\n";
  const fd = openSync(join(directory, ALLOW), constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 384);
  try {
    writeSync(fd, line);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function sweep(root, now = Date.now()) {
  const marker = join(root, ".sweep");
  try {
    if (now - statSync(marker).mtimeMs < SWEEP_MS) return;
  } catch {
  }
  let entries;
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const path7 = join(root, entry);
    try {
      const stat = lstatSync(path7);
      if (!stat.isDirectory() || stat.isSymbolicLink() || now - stat.mtimeMs < TTL_MS) continue;
      if (!isPrivateDirectory(stat)) continue;
      rmSync(path7, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
    }
  }
  try {
    writeFileSync(marker, "", { mode: 384 });
  } catch {
  }
}
function ensureSessionDirectory(root, session, host) {
  if (!session) throw new Error("Missing session identity");
  privateDirectory(root);
  if (host !== void 0) {
    if (!isValidVaultHost(host)) throw new Error("Invalid vault Host");
    root = join(root, host);
    privateDirectory(root);
  }
  sweep(root);
  const directory = join(root, createHash4("sha256").update(session).digest("hex"));
  privateDirectory(directory);
  return directory;
}
function firstSessionFailure(root, session, host) {
  let marker;
  try {
    marker = join(ensureSessionDirectory(root, session, host), ".failure-notified");
    writeFileSync(marker, "", { flag: "wx", mode: 384 });
    return true;
  } catch (error) {
    return !marker || error.code !== "EEXIST";
  }
}
var TokenVault = class {
  directory;
  /** Directory name for this session: the hash the review CLI needs, never the session id. */
  sessionHash;
  key;
  database;
  cache = /* @__PURE__ */ new Map();
  pending = /* @__PURE__ */ new Map();
  allowed = /* @__PURE__ */ new Set();
  log;
  closed = false;
  constructor(root, session, host) {
    this.directory = ensureSessionDirectory(root, session, host);
    this.sessionHash = basename(this.directory);
    this.publishKey();
    this.key = readPrivate(join(this.directory, "key"));
    if (this.key.length !== 32) throw new Error("Invalid vault key");
    this.migrateLegacy();
    this.log = join(this.directory, `m-${process.pid}-${randomBytes(4).toString("hex")}.jsonl`);
    this.loadAllowed();
    const file = join(this.directory, "mappings.sqlite");
    if (existsSync(file)) {
      closeSync(openPrivate(file));
      const SqliteDb = getDatabaseSync();
      const database = new SqliteDb(file, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout=1500;");
        const mappings = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mappings'").get();
        if (mappings) {
          database.prepare("SELECT token, name, value FROM mappings LIMIT 0").all();
          this.database = database;
        } else database.close();
      } catch (error) {
        database.close();
        throw error;
      }
    }
  }
  /** The key is created once and never replaced. Concurrent first hooks race on the link, so
   * exactly one key wins and every process reads the same bytes. */
  publishKey() {
    const file = join(this.directory, "key");
    if (existsSync(file)) return;
    const temp = join(this.directory, `.key-${randomBytes(8).toString("hex")}`);
    try {
      const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 384);
      try {
        writeSync(fd, randomBytes(32));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      try {
        linkSync(temp, file);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    } finally {
      rmSync(temp, { force: true });
    }
  }
  /** Re-encrypt legacy plaintext SQLite rows into the append log, then remove the plaintext
   * database and its sidecars. A failed migration keeps the read-only fallback so that an
   * interrupted upgrade never blocks editing; the next start retries. */
  migrateLegacy() {
    const file = join(this.directory, "mappings.sqlite");
    if (!existsSync(file)) return;
    let database;
    try {
      closeSync(openPrivate(file));
      const SqliteDb = getDatabaseSync();
      database = new SqliteDb(file, { readOnly: true });
      database.exec("PRAGMA busy_timeout=1500;");
      if (!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mappings'").get()) return;
      const rows = database.prepare("SELECT token, name, value FROM mappings").all();
      const lines = rows.filter((row) => typeof row.token === "string" && typeof row.name === "string" && typeof row.value === "string").map((row) => this.envelope(row.token, { name: row.name, value: row.value }));
      if (lines.length) {
        const fd = openSync(join(this.directory, "m-legacy.jsonl"), constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 384);
        try {
          writeSync(fd, lines.join("\n") + "\n");
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      }
      database.close();
      database = void 0;
      for (const suffix of ["", "-wal", "-shm"]) rmSync(`${file}${suffix}`, { force: true });
    } catch {
    } finally {
      database?.close();
    }
  }
  envelope(token, record2) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(token));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(record2), "utf8"), cipher.final()]);
    return JSON.stringify({
      schema: "craft.datasec.mapping.v2",
      token,
      nonce: nonce.toString("base64"),
      ciphertext: encrypted.toString("base64"),
      tag: cipher.getAuthTag().toString("base64")
    });
  }
  decode(line, token) {
    const record2 = JSON.parse(line);
    if (record2.schema !== "craft.datasec.mapping.v2" || record2.token !== token || typeof record2.nonce !== "string" || typeof record2.ciphertext !== "string" || typeof record2.tag !== "string") return void 0;
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(record2.nonce, "base64"));
    decipher.setAAD(Buffer.from(token));
    decipher.setAuthTag(Buffer.from(record2.tag, "base64"));
    const value = JSON.parse(Buffer.concat([decipher.update(Buffer.from(record2.ciphertext, "base64")), decipher.final()]).toString("utf8"));
    if (typeof value.name !== "string" || typeof value.value !== "string") return void 0;
    const expected = `[${TOKEN_PREFIX}${value.name}_${createHmac("sha256", this.key).update(`${value.name}\0${value.value}`).digest("hex").slice(0, 32)}]`;
    return expected === token ? value : void 0;
  }
  /** Scans the append logs; the first authenticated record wins. Malformed lines are skipped
   * so a single torn append cannot poison the session. */
  readMapping(token) {
    let files;
    try {
      files = readdirSync(this.directory).filter((name) => LOG.test(name));
    } catch {
      files = [];
    }
    files.sort();
    for (const name of files) {
      let content;
      try {
        content = readPrivate(join(this.directory, name)).toString("utf8");
      } catch {
        continue;
      }
      for (const line of content.split("\n")) {
        if (!line.includes(token)) continue;
        try {
          const value = this.decode(line, token);
          if (value) return value;
        } catch {
        }
      }
    }
    return this.database?.prepare("SELECT name, value FROM mappings WHERE token = ?").get(token);
  }
  /** The placeholder digest doubles as the review key: it is an HMAC of the value under the
   * per-session key, so it can be logged and stored for a review decision without the value. */
  digest(name, value) {
    this.assertOpen();
    return createHmac("sha256", this.key).update(`${name}\0${value}`).digest("hex").slice(0, 32);
  }
  /** Records appended by `craft datasec review` for this session. */
  loadAllowed() {
    let content;
    try {
      content = readPrivate(join(this.directory, ALLOW)).toString("utf8");
    } catch {
      return;
    }
    for (const line of content.split("\n")) {
      if (!line) continue;
      try {
        const record2 = JSON.parse(line);
        if (record2.schema !== "craft.datasec.allow.v1" || typeof record2.rule !== "string" || !RULE.test(record2.rule) || typeof record2.digest !== "string" || !DIGEST.test(record2.digest)) continue;
        this.allowed.add(`${record2.rule}\0${record2.digest}`);
      } catch {
      }
    }
  }
  /** True when the user approved the raw value for this session and rule. */
  isAllowed(name, value) {
    return !this.closed && this.allowed.has(`${name}\0${this.digest(name, value)}`);
  }
  /** Used by the review CLI: it knows the session directory hash, never the raw value. */
  static allowDigest(root, host, sessionHash, rule, digest) {
    writeAllow(sessionDirectory(root, host, sessionHash), rule, digest);
  }
  token(name, value) {
    this.assertOpen();
    const cacheKey2 = `${name}\0${value}`;
    const cached = this.cache.get(cacheKey2);
    if (cached) return cached;
    if (this.pending.size >= MAX_PENDING) throw new Error("Too many unique values to redact in one call");
    const token = `[${TOKEN_PREFIX}${name}_${this.digest(name, value)}]`;
    this.pending.set(token, { name, value });
    this.cache.set(cacheKey2, token);
    return token;
  }
  /** True only for a placeholder this vault can authenticate. Forged token shapes are not
   * protected and are therefore redacted like any other text. */
  isKnown(token) {
    if (this.closed || !TOKEN_SHAPE.test(token)) return false;
    try {
      const record2 = this.pending.get(token) ?? this.readMapping(token);
      if (!record2) return false;
      const expected = `[${TOKEN_PREFIX}${record2.name}_${createHmac("sha256", this.key).update(`${record2.name}\0${record2.value}`).digest("hex").slice(0, 32)}]`;
      return expected === token;
    } catch {
      return false;
    }
  }
  /** One append per process: per-record file publication cost 5.6 ms on NTFS and exhausted
   * the host hook budget at a few hundred unique values. */
  flush() {
    this.assertOpen();
    if (!this.pending.size) return;
    const lines = [...this.pending].map(([token, record2]) => this.envelope(token, record2));
    const fd = openSync(this.log, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 384);
    try {
      writeSync(fd, lines.join("\n") + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.pending.clear();
  }
  close() {
    if (!this.closed) {
      this.database?.close();
      this.pending.clear();
      this.cache.clear();
      this.allowed.clear();
      this.key.fill(0);
      this.closed = true;
    }
  }
  assertOpen() {
    if (this.closed) throw new Error("Vault is closed");
  }
  /** Session-end cleanup removes the mapping and key together. */
  static removeSession(root, session, host) {
    if (!session) throw new Error("Missing session identity");
    if (!existsSync(root)) return;
    if (!isPrivateDirectory(lstatSync(root))) throw new Error("Unsafe vault directory");
    if (host !== void 0) {
      if (!isValidVaultHost(host)) throw new Error("Invalid vault Host");
      root = join(root, host);
      if (!existsSync(root)) return;
      if (!isPrivateDirectory(lstatSync(root))) throw new Error("Unsafe vault directory");
    }
    const directory = join(root, createHash4("sha256").update(session).digest("hex"));
    if (!existsSync(directory)) return;
    if (!isPrivateDirectory(lstatSync(directory))) throw new Error("Unsafe vault directory");
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
  restore(text) {
    this.assertOpen();
    const restored = text.replace(TOKEN, (token) => {
      const record2 = this.pending.get(token) ?? this.readMapping(token);
      if (!record2) throw new Error("Unknown mapping");
      const expected = `[${TOKEN_PREFIX}${record2.name}_${createHmac("sha256", this.key).update(`${record2.name}\0${record2.value}`).digest("hex").slice(0, 32)}]`;
      if (expected !== token) throw new Error("Invalid mapping");
      return record2.value;
    });
    if (restored.includes(`[${TOKEN_PREFIX}`)) throw new Error("Unknown placeholder");
    return restored;
  }
};

// craft-datasec/hook.ts
var MODES = ["silent", "notify", "ask"];
var FAILURE = "craft-datasec\uFF1A\u672C\u5730\u8131\u654F\u5931\u8D25\uFF0C\u5DF2\u7EE7\u7EED\u6267\u884C\u3002\u8BF7\u68C0\u67E5\u672C\u5730\u89C4\u5219\u548C\u79C1\u6709\u6620\u5C04\u76EE\u5F55\u3002";
function failureNotice(root, host, session, mode) {
  if (mode === "silent" && typeof session === "string" && session && !firstSessionFailure(root, session, host)) return {};
  return { systemMessage: FAILURE };
}
var EDIT = /^(?:Edit|Write|MultiEdit|NotebookEdit)$/;
var TOKEN_MARK = `[${TOKEN_PREFIX}`;
function notice(mode, count, names, reviewable = mode === "ask") {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  if (mode !== "ask") return `craft-datasec\uFF1A\u5DF2\u81EA\u52A8\u8131\u654F ${count} \u5904\uFF08${categories}\uFF0C\u6A21\u5F0F=notify\uFF09\u3002`;
  return reviewable ? `craft-datasec\uFF1A\u68C0\u6D4B\u5230 ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u5DF2\u6309\u8131\u654F\u7ED3\u679C\u7EE7\u7EED\uFF1B\u53EF\u901A\u8FC7 craft datasec review \u6838\u5BF9\u6620\u5C04\uFF0C\u4F8B\u5916\u4EC5\u9650\u5DF2\u6388\u6743\u7684\u672C\u5730\u7F16\u8F91\u3002` : `craft-datasec\uFF1A\u68C0\u6D4B\u5230 ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u5DF2\u6309\u8131\u654F\u7ED3\u679C\u7EE7\u7EED\u3002`;
}
function argumentNotice(mode, count, names) {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  return `craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5DF2\u81EA\u52A8\u8131\u654F ${count} \u5904\uFF08${categories}\uFF0C\u6A21\u5F0F=${mode}\uFF09\u3002`;
}
function scanNotice(event, count, names) {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  return `craft-datasec\uFF1A\u5728 ${event} \u7684\u53EA\u8BFB\u5B57\u6BB5\u4E2D\u68C0\u6D4B\u5230 ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\u3002\u4EC5\u63D0\u793A\uFF0C\u4E0D\u963B\u65AD\u6267\u884C\uFF0C\u8FD9\u4E9B\u5B57\u6BB5\u7684\u539F\u6587\u672A\u88AB\u4FEE\u6539\u3002`;
}
function hidden(host, reason, replacement) {
  if (host === "claude") return { ...reason === void 0 ? {} : { systemMessage: reason }, hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: replacement } };
  return { decision: "block", reason: JSON.stringify(replacement), ...reason === void 0 ? {} : { systemMessage: reason } };
}
function localEdit(cwd, args) {
  if (!cwd || !isAbsolute(cwd) || !args || typeof args !== "object" || Array.isArray(args)) return false;
  const target = args.file_path ?? args.notebook_path;
  if (typeof target !== "string" || !target || target.includes(TOKEN_MARK) || target.includes("://")) return false;
  if (args.file_path !== void 0 && args.notebook_path !== void 0) return false;
  const root = realpathSync(cwd);
  const file = resolve(root, target);
  const rel = relative(root, file);
  if (!rel || isAbsolute(rel) || rel.startsWith("..")) return false;
  let part = root;
  for (const name of rel.split(/[\\/]/)) {
    part = join2(part, name);
    const stat = lstatSync2(part, { throwIfNoEntry: false });
    if (stat && (part === file ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) return false;
  }
  return true;
}
function restore(value, vault) {
  if (typeof value === "string") return vault.restore(value);
  if (Array.isArray(value)) return value.map((item) => restore(item, vault));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [vault.restore(key), restore(item, vault)]));
  return value;
}
var LOG_LIMIT_BYTES = 1024 * 1024;
var LOG_TAIL_BYTES = 512 * 1024;
function trimNotifyLog(file, incoming) {
  let size;
  try {
    size = statSync2(file).size;
  } catch {
    return;
  }
  if (size + incoming <= LOG_LIMIT_BYTES) return;
  const length = Math.min(LOG_LIMIT_BYTES - incoming, LOG_TAIL_BYTES);
  const buffer = Buffer.alloc(length);
  const fd = openSync2(file, "r");
  try {
    readSync(fd, buffer, 0, length, size - length);
  } finally {
    closeSync2(fd);
  }
  const text = buffer.toString("utf8");
  const newline = text.indexOf("\n");
  const tail = newline === -1 ? "" : text.slice(newline + 1);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync2(tmp, tail, { mode: 384 });
  renameSync(tmp, file);
}
function record(root, input, mode, count, names, sessionHash, hits = [], host, force = false) {
  if (mode === "silent" && !force) return;
  try {
    mkdirSync2(root, { recursive: true, mode: 448 });
    const entry = {
      at: (/* @__PURE__ */ new Date()).toISOString(),
      mode,
      host,
      event: input.hook_event_name,
      session: input.session_id !== void 0,
      count,
      rules: [...new Set(names)]
    };
    if (mode === "ask" && sessionHash !== void 0 && hits.length) {
      entry.session_hash = sessionHash;
      entry.hits = hits;
    }
    const log = join2(root, "notify-log.jsonl");
    const line = JSON.stringify(entry) + "\n";
    const bytes = Buffer.byteLength(line);
    if (bytes > LOG_LIMIT_BYTES) return;
    trimNotifyLog(log, bytes);
    writeFileSync2(log, line, { flag: "a", mode: 384 });
  } catch {
  }
}
function scopedApproval(input, root, host, env) {
  const args = input.tool_input;
  if (!env.SC_TASK_ID || !env.CRAFT_DATASEC_EDIT_SCOPE || !EDIT.test(input.tool_name ?? "") || !args || typeof args !== "object" || Array.isArray(args) || !localEdit(input.cwd, args)) return void 0;
  const scope = JSON.parse(env.CRAFT_DATASEC_EDIT_SCOPE);
  const file = resolve(realpathSync(input.cwd), String(args.file_path ?? args.notebook_path));
  if (scope.task !== env.SC_TASK_ID || scope.target !== file || !Number.isSafeInteger(scope.until) || scope.until <= Date.now() || scope.until > Date.now() + 36e5) return void 0;
  const approved = readApprovals(root, input.session_id ?? "", host);
  return (rule, value) => rule === scope.rule && approved(rule, value);
}
function handleHook(host, event, input, root, rules = DEFAULT_RULES, mode = "silent", env = process.env) {
  if (input.hook_event_name && input.hook_event_name !== event) return {};
  const passThrough = event === "PostToolUseFailure" || event === "UserPromptSubmit";
  const scanFailures = env.CRAFT_DATASEC_SCAN_FAILURES === "on";
  let advisory = {};
  if (passThrough && (scanFailures || mode !== "silent") || event === "PostToolUse" && scanFailures) {
    try {
      const scan = new Sanitizer(rules, () => "");
      if (event === "PostToolUseFailure") {
        scan.value(input);
      } else {
        const fields = event === "UserPromptSubmit" ? [input.prompt, input.content] : [input.stderr, input.stdout, input.error, input.error_message, input.errorMessage];
        for (const field of fields) if (field !== void 0) scan.value(field);
      }
      if (scan.count) {
        record(root, input, mode, scan.count, scan.names, void 0, [], host, scanFailures);
        if (scanFailures) advisory = { systemMessage: scanNotice(event, scan.count, scan.names) };
      }
    } catch {
      advisory = failureNotice(root, host, input.session_id, mode);
    }
  }
  if (passThrough) return advisory;
  if (event === "SessionEnd") {
    if (input.session_id) {
      try {
        TokenVault.removeSession(root, input.session_id, host);
      } catch {
      }
    }
    return {};
  }
  let vault;
  let vaultUnavailable = false;
  const tryVault = () => {
    if (vault) return vault;
    if (vaultUnavailable || !root || !input.session_id) {
      vaultUnavailable = true;
      return void 0;
    }
    try {
      vault = new TokenVault(root, input.session_id, host);
      return vault;
    } catch {
      vaultUnavailable = true;
      return void 0;
    }
  };
  const apply = () => {
    if (event === "PreToolUse") {
      const args = input.tool_input;
      const name = input.tool_name ?? "";
      if (!args || typeof args !== "object" || Array.isArray(args)) return {};
      const containsToken = JSON.stringify(args).includes(TOKEN_MARK);
      if (containsToken && EDIT.test(name) && localEdit(input.cwd, args)) {
        const activeVault = tryVault();
        if (!activeVault) return {};
        return {
          hookSpecificOutput: {
            hookEventName: event,
            ...host === "codex" ? { permissionDecision: "allow" } : {},
            updatedInput: restore(args, activeVault)
          }
        };
      }
      const sanitizer2 = new Sanitizer(
        rules,
        (ruleName, text) => tryVault()?.token(ruleName, text) ?? "[REDACTED]",
        (token) => tryVault()?.isKnown(token) ?? false,
        mode === "silent" ? void 0 : scopedApproval(input, root, host, env)
      );
      const safe2 = sanitizer2.value(args);
      if (!sanitizer2.count) return {};
      vault?.flush();
      record(root, input, mode, sanitizer2.count, sanitizer2.names, vault?.sessionHash, [], host);
      return {
        ...mode === "silent" ? {} : { systemMessage: argumentNotice(mode, sanitizer2.count, sanitizer2.names) },
        hookSpecificOutput: {
          hookEventName: event,
          ...host === "codex" ? { permissionDecision: "allow" } : {},
          updatedInput: safe2
        }
      };
    }
    if (input.tool_response === void 0) return advisory;
    const sanitizer = new Sanitizer(
      rules,
      (name, text) => tryVault()?.token(name, text) ?? "[REDACTED]",
      (token) => tryVault()?.isKnown(token) ?? false,
      () => false
    );
    const safe = sanitizer.value(input.tool_response);
    if (!sanitizer.count) return advisory;
    vault?.flush();
    const hits = mode === "ask" && vault ? [...new Map((sanitizer.values ?? []).filter((hit) => hit.name !== "email").map((hit) => [`${hit.name}\0${hit.value}`, hit])).values()].map((hit) => ({ rule: hit.name, digest: vault.digest(hit.name, hit.value) })) : [];
    record(root, input, mode, sanitizer.count, sanitizer.names, vault?.sessionHash, hits, host);
    const message = mode === "silent" ? void 0 : notice(mode, sanitizer.count, sanitizer.names, mode === "ask" && hits.length > 0);
    return hidden(host, [advisory.systemMessage, message].filter(Boolean).join("\n") || void 0, safe);
  };
  let output;
  try {
    output = apply();
  } catch {
    output = advisory.systemMessage === FAILURE ? advisory : failureNotice(root, host, input.session_id, mode);
  }
  vault?.close();
  return output;
}

// craft-datasec/custom-rules.ts
import fs4 from "node:fs";
import path5 from "node:path";
import { createHash as createHash5 } from "node:crypto";

// shared/trust.mjs
import crypto from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
import { parseArgs } from "node:util";
var TRUST_SCHEMA = "craft.trust.v1";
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
var RULE_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/u;
var DEFAULT_PAUSE_TTL_MS = 30 * 60 * 1e3;
var TRUST_KIND = "datasec-custom-rules";
var FLAGS_RE = /^[iu]{1,2}$/u;
var MAX_RULE_FILE_BYTES = 64 * 1024;
var MAX_RULE_FILES = 32;
var MAX_CUSTOM_RULES = 50;
var MAX_PATTERN_CHARS = 1024;
function isRegularNonSymlink(filePath) {
  return regularFile(filePath) !== void 0;
}
function regularFile(filePath) {
  try {
    const stat = fs4.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink() ? stat : void 0;
  } catch {
    return void 0;
  }
}
function isRegularDir(dirPath) {
  try {
    const stat = fs4.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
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
var statusCache = /* @__PURE__ */ new Map();
function cacheKey(repoRoot) {
  return repoRoot ? path5.resolve(repoRoot) : "";
}
function rememberStatus(repoRoot, status) {
  const key = cacheKey(repoRoot);
  if (!statusCache.has(key) && statusCache.size >= 256) {
    const oldest = statusCache.keys().next().value;
    if (oldest !== void 0) statusCache.delete(oldest);
  }
  statusCache.set(key, status);
  return status;
}
function trustHint(digest) {
  return `\u9879\u76EE\u81EA\u5B9A\u4E49\u89C4\u5219\u672A\u83B7\u6388\u6743\uFF0C\u672A\u52A0\u8F7D\u3002\u8BF7\u7528\u6237\u6838\u5BF9\u89C4\u5219\u540E\u5728\u9879\u76EE\u6839\u76EE\u5F55\u6267\u884C node "<\u63D2\u4EF6\u76EE\u5F55>/bin/craft-trust.mjs" trust --kind ${TRUST_KIND} --digest ${digest} --root .`;
}
function parseCustomRules(contents) {
  const rules = [];
  let rejectedRules = 0;
  let truncated = false;
  for (const content of contents) {
    if (rules.length >= MAX_CUSTOM_RULES) {
      truncated = true;
      break;
    }
    const raw = content.toString("utf8");
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
      if (rules.length >= MAX_CUSTOM_RULES) {
        truncated = true;
        break;
      }
      const m = /^---\s*\n([\s\S]*?)\n---/u.exec(block.trim());
      if (!m) continue;
      const fm = m[1];
      const field = (key) => {
        const hit = new RegExp(`^${key}\\s*:\\s*(.+)$`, "mu").exec(fm);
        return hit ? hit[1].trim().replace(/^["']|["']$/gu, "") : "";
      };
      if (field("enabled").toLowerCase() === "false") continue;
      const rawName = field("name").toLowerCase().replace(/[^a-z0-9_]/gu, "_");
      const pattern = field("pattern");
      if (!RULE_NAME_RE.test(rawName) || !pattern || DEFAULT_RULES.some((rule) => rule.name === rawName)) {
        rejectedRules += 1;
        continue;
      }
      const rawFlags = field("flags");
      let flags;
      if (rawFlags) {
        if (!FLAGS_RE.test(rawFlags) || new Set(rawFlags).size !== rawFlags.length) {
          rejectedRules += 1;
          continue;
        }
        flags = [...rawFlags].sort().join("");
      }
      if (pattern.length > MAX_PATTERN_CHARS || !isSafeCustomPattern(pattern)) {
        rejectedRules += 1;
        continue;
      }
      try {
        new RegExp(pattern, flags);
      } catch {
        rejectedRules += 1;
        continue;
      }
      rules.push({ name: rawName, pattern, flags, enabled: true });
    }
  }
  return { rules, rejectedRules, truncated };
}
function evaluateCustomRules(repoRoot, options = {}) {
  if (!repoRoot) {
    return {
      status: rememberStatus(void 0, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_repo_root",
        files: [],
        skippedFiles: 0,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const root = path5.resolve(repoRoot);
  const craftDir = path5.join(root, ".craft");
  if (!isRegularDir(craftDir)) {
    return {
      status: rememberStatus(root, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_custom_rules",
        files: [],
        skippedFiles: 0,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const candidates = [];
  for (const name of ["datasec-rules.local.md", "datasec-rules.md"]) {
    const f = path5.join(craftDir, name);
    if (isRegularNonSymlink(f)) candidates.push(f);
  }
  const rulesDir = path5.join(craftDir, "datasec-rules");
  if (isRegularDir(rulesDir)) {
    try {
      for (const entry of fs4.readdirSync(rulesDir).sort()) {
        if (!entry.endsWith(".md")) continue;
        const f = path5.join(rulesDir, entry);
        if (isRegularNonSymlink(f)) candidates.push(f);
      }
    } catch {
    }
  }
  let skippedFiles = 0;
  const files = [];
  for (const file of candidates) {
    const stat = regularFile(file);
    if (!stat || stat.size > MAX_RULE_FILE_BYTES || files.length >= MAX_RULE_FILES) {
      skippedFiles += 1;
      continue;
    }
    files.push(file);
  }
  const displayFiles = files.map((file) => path5.relative(root, file).replace(/\\/gu, "/"));
  if (!files.length) {
    return {
      status: rememberStatus(root, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_custom_rules",
        files: [],
        skippedFiles,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const snapshot = /* @__PURE__ */ new Map();
  const hash = createHash5("sha256");
  let remaining = MAX_RULE_FILE_BYTES;
  try {
    for (const file of [...files].sort()) {
      const fd = fs4.openSync(file, fs4.constants.O_RDONLY | fs4.constants.O_NOFOLLOW);
      try {
        const stat = fs4.fstatSync(fd);
        if (!stat.isFile()) throw new Error("Not a regular file");
        remaining -= stat.size;
        if (remaining < 0) break;
        const bytes = Buffer.alloc(stat.size);
        if (fs4.readSync(fd, bytes) !== bytes.length) throw new Error("Incomplete rule file");
        snapshot.set(file, bytes);
        hash.update(file.replace(/\\/gu, "/")).update("\0").update(bytes).update("\0");
      } finally {
        fs4.closeSync(fd);
      }
    }
  } catch {
  }
  if (snapshot.size !== files.length) {
    return {
      status: rememberStatus(root, {
        state: "rejected",
        trusted: false,
        count: 0,
        digest: "",
        reason: remaining < 0 ? "total_size_exceeded" : "rule_read_failed",
        files: displayFiles,
        skippedFiles: skippedFiles + files.length,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const digest = "sha256:" + hash.digest("hex");
  let verdict;
  try {
    verdict = isTrusted(TRUST_KIND, root, digest, { dataDir: options.dataDir });
  } catch {
    verdict = { trusted: false, reason: "trust_check_failed" };
  }
  if (!verdict.trusted) {
    return {
      status: rememberStatus(root, {
        state: "untrusted",
        trusted: false,
        count: 0,
        digest,
        reason: verdict.reason || "not_trusted",
        files: displayFiles,
        skippedFiles,
        rejectedRules: 0,
        truncated: false,
        hint: trustHint(digest)
      }),
      rules: []
    };
  }
  const { rules, rejectedRules, truncated } = parseCustomRules(files.map((file) => snapshot.get(file)));
  const state = rules.length > 0 ? "active" : rejectedRules > 0 ? "rejected" : "empty";
  return {
    status: rememberStatus(root, {
      state,
      trusted: true,
      count: rules.length,
      digest,
      reason: verdict.reason || "trusted_digest",
      files: displayFiles,
      skippedFiles,
      rejectedRules,
      truncated
    }),
    rules
  };
}
function loadCustomDatasecRules(repoRoot, options = {}) {
  return evaluateCustomRules(repoRoot, options).rules;
}
function getCustomRulesStatus(repoRoot, options) {
  const key = cacheKey(repoRoot);
  if (options === void 0 && statusCache.has(key)) return statusCache.get(key);
  return evaluateCustomRules(repoRoot, options).status;
}
function resolveActiveRules(repoRoot, env = process.env) {
  const requested = [env.CRAFT_DATASEC_RULES, env.CRAFT_DATASEC_PROFILE === "strict" ? "identity,bank" : ""].filter(Boolean);
  const disabled = new Set(env.CRAFT_DATASEC_DISABLED_RULES?.split(",").map((s) => s.trim()));
  const base = enabledBuiltinRules(requested.join(",") || void 0, env.CRAFT_DATASEC_PROFILE === "strict").map((rule) => disabled.has(rule.name) ? { ...rule, enabled: false } : rule);
  const custom = loadCustomDatasecRules(repoRoot, { dataDir: env.CRAFT_DATA_DIR });
  return custom.length > 0 ? [...base, ...custom] : base;
}
function pauseStatePath(root) {
  return path5.join(root, "pause-state.json");
}
function setPauseState(root, paused, options = {}) {
  const file = pauseStatePath(root);
  if (!paused) {
    if (fs4.existsSync(file)) fs4.rmSync(file, { force: true });
    return { paused: false };
  }
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = Math.max(6e4, Math.min(options.ttlMs ?? DEFAULT_PAUSE_TTL_MS, 4 * 60 * 60 * 1e3));
  const state = {
    paused: true,
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    reason: (options.reason || "manual temporary pause").slice(0, 120)
  };
  fs4.mkdirSync(root, { recursive: true });
  fs4.writeFileSync(file, `${JSON.stringify(state, null, 2)}
`, "utf8");
  return state;
}
function readPauseState(root, nowMs = Date.now()) {
  const file = pauseStatePath(root);
  if (!fs4.existsSync(file)) return { paused: false };
  try {
    const parsed = JSON.parse(fs4.readFileSync(file, "utf8"));
    if (!parsed.paused) return { paused: false };
    const exp = parsed.expiresAt ? Date.parse(parsed.expiresAt) : 0;
    if (!Number.isFinite(exp) || exp <= nowMs) {
      fs4.rmSync(file, { force: true });
      return { paused: false, autoResumed: true };
    }
    return parsed;
  } catch {
    return { paused: false };
  }
}

// craft-datasec/command-output.ts
import { spawnSync } from "node:child_process";
function protectCommand(argv, rules, protectMedia = false) {
  let exitCode = 2;
  try {
    const scan = new Sanitizer(rules, () => "", () => false);
    scan.text(argv.join(" "));
    if (!argv.length || scan.count) throw new Error("Invalid command");
    const child2 = spawnSync(argv[0], argv.slice(1), {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 6e4,
      maxBuffer: 4 * 1024 * 1024
    });
    if (child2.error || child2.status === null) throw new Error("Incomplete command");
    exitCode = child2.status;
    const decode = (bytes) => {
      if (bytes.includes(0)) throw new Error("Binary output");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      scan.text(text);
      if (/^\s*(?:\{|\[\s*(?:[{"[]|$)|")/u.test(text)) inspectStructured(text, scan, protectMedia);
      else {
        if (protectMedia && opaqueAttachments({ content: text })) throw new Error("Opaque output");
        for (const line of text.split("\n")) {
          if (/^\s*\{/u.test(line)) inspectStructured(line, scan, protectMedia);
        }
      }
      return text;
    };
    const stdout = decode(child2.stdout);
    const stderr = decode(child2.stderr);
    scan.text(stdout + stderr);
    scan.text(stderr + stdout);
    if (scan.count) throw new Error("Sensitive output");
    return { exitCode, stdout, stderr };
  } catch {
    return { exitCode, stderr: "craft-datasec: command or output withheld. Inspect locally.\n" };
  }
}

// craft-datasec/ocr.ts
import { gunzipSync, inflateRawSync } from "node:zlib";
import child from "node:child_process";
import fs5 from "node:fs";
import path6 from "node:path";
var programs = ["/usr/bin/tesseract", "/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract"];
var signature = Buffer.from("89504e470d0a1a0a", "hex");
function readAttachment(file) {
  const resolved = path6.resolve(file);
  if (!resolved.startsWith(process.cwd() + path6.sep) || fs5.realpathSync(resolved) !== resolved) {
    throw Error("Unsafe path");
  }
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs5.constants;
  const fd = fs5.openSync(resolved, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs5.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4194304) throw Error("Unsafe file");
    const bytes = Buffer.alloc(stat.size + 1);
    if (fs5.readSync(fd, bytes) !== stat.size) throw Error("Incomplete read");
    return bytes.subarray(0, stat.size);
  } finally {
    fs5.closeSync(fd);
  }
}
function raster(bytes) {
  if (!bytes.subarray(0, 8).equals(signature) || bytes.readUInt32BE(8) !== 13 || bytes.toString("latin1", 12, 16) !== "IHDR") throw Error("Invalid header");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > 8e6 || width > 8192 || height > 8192) {
    throw Error("Unsafe dimensions");
  }
  const chunks = [bytes.subarray(0, 33)];
  let remaining = 4096;
  for (let i = 33; i + 12 <= bytes.length; ) {
    const type = bytes.toString("latin1", i + 4, i + 8);
    const end = i + 12 + bytes.readUInt32BE(i);
    if (type === "acTL" || end > bytes.length || --remaining < 0) throw Error("Invalid chunk");
    if (["PLTE", "IDAT", "IEND"].includes(type)) chunks.push(bytes.subarray(i, end));
    if (type === "IEND" && end === bytes.length) return Buffer.concat(chunks);
    i = end;
  }
  throw Error("Incomplete image");
}
function extractMedia(bytes, frame) {
  const program = ["/usr/bin/ffmpeg", "/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((candidate) => fs5.existsSync(candidate));
  if (!program) throw Error("No decoder");
  let format;
  if (bytes.toString("latin1", 4, 8) === "ftyp") format = "mov";
  else if (bytes.readUInt32BE(0) === 440786851) format = "matroska";
  else if (frame && bytes.readUInt16BE(0) === 65496) format = "mjpeg";
  else throw Error("Unsupported container");
  const output = frame ? ["-map", "0:v:0", "-frames:v", "1", "-c:v", "png", "-f", "image2pipe"] : ["-map", "0:s:0", "-c:s", "srt", "-f", "srt"];
  const result = child.spawnSync(program, [
    "-nostdin",
    "-v",
    "error",
    "-max_alloc",
    "33554432",
    "-threads",
    "1",
    "-max_pixels",
    "8000000",
    "-protocol_whitelist",
    "pipe",
    "-f",
    format,
    "-i",
    "pipe:0",
    "-threads",
    "1",
    ...output,
    "pipe:1"
  ], {
    input: bytes,
    cwd: "/",
    env: { LC_ALL: "C" },
    timeout: 5e3,
    killSignal: "SIGKILL",
    maxBuffer: frame ? 4194304 : 65536
  });
  if (result.status !== 0 || result.error) throw Error("Media unavailable");
  return result.stdout;
}
function firstPage(source) {
  const executable = ["/usr/bin/pdftoppm", "/opt/homebrew/bin/pdftoppm", "/usr/local/bin/pdftoppm"].find((candidate) => fs5.existsSync(candidate));
  if (!executable || source.toString("latin1", 0, 5) !== "%PDF-") throw Error("No PDF renderer");
  const result = child.spawnSync(executable, ["-singlefile", "-f", "1", "-l", "1", "-scale-to", "1600", "-png", "-"], {
    input: source,
    cwd: "/",
    env: { LC_ALL: "C" },
    timeout: 5e3,
    killSignal: "SIGKILL",
    maxBuffer: 4194304
  });
  if (result.status !== 0 || result.error) throw Error("PDF unavailable");
  return result.stdout;
}
function inspectArchive(input, scan, embedded = false) {
  let image;
  let remaining = 4194304;
  let entries = 64;
  let texts = 0;
  function inspect(data, depth) {
    if (--entries < 0 || depth > 3 || remaining <= 0) throw Error("Archive limit");
    if (depth) remaining -= data.length;
    if (data.readUInt16LE(0) === 35615) {
      inspect(gunzipSync(data, { maxOutputLength: remaining }), depth + 1);
      return;
    }
    if (data.length >= 4 && data.readUInt32LE(0) === 67324752) {
      let start = 0;
      while (data.readUInt32LE(start) === 67324752) {
        const flags = data.readUInt16LE(start + 6);
        const method = data.readUInt16LE(start + 8);
        const size = data.readUInt32LE(start + 18);
        const rawSize = data.readUInt32LE(start + 22);
        const offset = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
        start = offset + size;
        if (![0, 2048].includes(flags) || ![0, 8].includes(method) || start > data.length || rawSize > remaining || --entries < 0) throw Error("Unsupported entry");
        const packed = data.subarray(offset, start);
        const body = method ? inflateRawSync(packed, { maxOutputLength: remaining }) : packed;
        if (body.length !== rawSize) throw Error("Invalid size");
        if (body.length > 1) inspect(body, depth + 1);
      }
      if (data.readUInt32LE(start) !== 33639248) throw Error("Missing directory");
      return;
    }
    if (embedded && depth && (data.subarray(0, 8).equals(signature) || data.readUInt16BE(0) === 65496)) {
      image ??= data;
      return;
    }
    if (embedded || !depth || data.includes(0)) return;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    scan.text(text);
    texts++;
  }
  inspect(input, 0);
  if (embedded && image) return image;
  if (!texts) throw Error("No content");
  return input;
}
function inspectAttachment(target, mode, file, rules) {
  const report = (inspection, count = 0, categories = []) => ({
    exitCode: count ? 1 : 2,
    stdout: JSON.stringify({
      target,
      ...mode === "--ocr" ? { ocr: inspection } : { inspection, mode },
      count,
      categories,
      decision: "block",
      enforced: false
    }) + "\n"
  });
  try {
    const source = readAttachment(file);
    const scan = new Sanitizer(rules, () => "", () => false);
    if (mode === "--archive") inspectArchive(source, scan);
    else {
      let output;
      if (mode === "--subtitles") output = extractMedia(source, false);
      else {
        const executable = programs.find((candidate) => fs5.existsSync(candidate));
        if (!executable) return report("unavailable");
        let image = source;
        if (mode === "--pdf") image = firstPage(source);
        if (mode === "--embedded") image = inspectArchive(source, scan, true);
        if (mode === "--frame" || image.readUInt16BE(0) === 65496) image = extractMedia(image, true);
        const language = mode === "--ocr-zh" ? "chi_sim" : "eng";
        const result = child.spawnSync(executable, ["stdin", "stdout", "-l", language, "--psm", "6"], {
          input: raster(image),
          cwd: "/",
          env: { OMP_THREAD_LIMIT: "1", LC_ALL: "C" },
          timeout: 5e3,
          killSignal: "SIGKILL",
          maxBuffer: 65536
        });
        if (result.status !== 0 || result.error) return report("unavailable");
        output = result.stdout;
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(output);
      if (!text.trim()) return report("unavailable");
      scan.text(text);
    }
    return report(scan.count ? "detected" : "no-match", scan.count, [...scan.names]);
  } catch {
    return report("unavailable");
  }
}

// craft-datasec/local-check.ts
import { execFileSync } from "node:child_process";
import { lstatSync as lstatSync3, readFileSync as readFileSync2, realpathSync as realpathSync2 } from "node:fs";
import { resolve as resolve2, sep } from "node:path";
var limit = 4 * 1024 * 1024;
function localText(args, binary) {
  const decode = (bytes) => {
    if (bytes.includes(0)) throw new Error("Binary");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  };
  if (args.length === 3 && args[1] === "--file") {
    const file = resolve2(args[2]);
    const stat = lstatSync3(file);
    if (!stat.isFile() || stat.size > limit || binary.test(file) || !realpathSync2(file).startsWith(realpathSync2(".") + sep)) throw new Error("Unsupported input");
    return decode(readFileSync2(file));
  }
  if (args.length !== 2 || args[1] !== "--staged" || args[0] !== "check") throw new Error("Invalid options");
  const git = (...params) => execFileSync("git", params, {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 3e3,
    maxBuffer: limit
  });
  const records = new TextDecoder("utf-8", { fatal: true }).decode(git(
    "diff",
    "--cached",
    "--raw",
    "--no-abbrev",
    "--no-ext-diff",
    "--no-renames",
    "--diff-filter=d",
    "-z",
    "--"
  )).split("\0");
  if (records.length > 201) throw new Error("Too many files");
  let remaining = limit;
  const parts = [];
  for (let i = 0; i < records.length - 1; i += 2) {
    const [, mode, , oid] = records[i].split(" ");
    if (!/^100(?:644|755)$/u.test(mode) || binary.test(records[i + 1])) throw new Error("Unsupported index entry");
    const bytes = git("cat-file", "blob", oid);
    remaining -= bytes.length;
    if (remaining < 0) throw new Error("Too large");
    parts.push(decode(bytes));
  }
  return parts.join("\n");
}

// craft-datasec/diagnose.ts
import { mkdtempSync, rmSync as rmSync2, statSync as statSync3 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join3 } from "node:path";
var hosts = ["claude", "codex", "antigravity"];
var companions = ["stderr", "stdout", "error", "error_message", "errorMessage"];
function surfaces(host) {
  const ag = host === "antigravity";
  const rows = [];
  function add(event, capability, ...fields) {
    for (const field of fields) rows.push({ host, event, field, capability });
  }
  add("PreToolUse", "rewrite", ag ? "toolCall.args" : "tool_input");
  add("PreToolUse", "unchecked", "scriptBody");
  add("PostToolUse", ag ? "unchecked" : "rewrite", "tool_response");
  add("PostToolUse", ag ? "unchecked" : "advisory", ...companions);
  add("PostToolUseFailure", host === "claude" ? "advisory" : "unchecked", ...companions, "tool_response");
  if (ag) add("PreInvocation", "unchecked", "lastUserInput");
  else add("UserPromptSubmit", "advisory", "prompt", "content");
  for (const event of new Set(rows.map((row) => row.event))) add(event, "unchecked", "attachments", "images", "files", "persistentCopy");
  return rows;
}
var phone = ["138", "0013", "8000"].join("");
var email = ["fixture", "example.invalid"].join("@");
var probe = `lookup ${phone} ${email}`;
function observe(row, env, run) {
  const { host, event, field } = row;
  const payload = field === "toolCall.args" ? { toolCall: { name: "run_command", args: { CommandLine: probe } } } : field === "tool_input" ? { tool_name: "Bash", tool_input: { command: probe } } : { [field]: probe };
  const log = join3(env.CRAFT_DATASEC_DIR, "notify-log.jsonl");
  const size = () => statSync3(log, { throwIfNoEntry: false })?.size ?? 0;
  const before = size();
  const result = run([host, event], JSON.stringify({ cwd: process.cwd(), ...payload }), env);
  const output = JSON.parse(result.stdout);
  if (output.systemMessage === FAILURE) return "failed";
  if (row.capability === "advisory") {
    if (output.systemMessage) return "advised";
    return size() > before ? "logged" : "unchanged";
  }
  const specific = output.hookSpecificOutput;
  const replacement = host === "antigravity" ? output.overwrite?.CommandLine : event === "PreToolUse" ? specific?.updatedInput?.command : host === "claude" ? specific?.updatedToolOutput : output.decision === "block" ? JSON.parse(output.reason) : void 0;
  if (typeof replacement !== "string" || replacement === probe) return "unchanged";
  return replacement.includes(phone) || replacement.includes(email) ? "partial" : "rewritten";
}
function diagnose(filters, rules, mode, paused, env, run) {
  const [host, event] = filters;
  const rows = hosts.flatMap(surfaces).filter((row) => (!host || row.host === host) && (!event || row.event === event));
  if (!rows.length || filters.length > 2) return { exitCode: 2, stderr: "Expected diagnose [HOST [EVENT]]\n" };
  const dir = mkdtempSync(join3(tmpdir(), "datasec-probe-"));
  try {
    const isolated = { ...env, CRAFT_DATASEC_DIR: dir, CRAFT_TRACE: "off" };
    const fields = rows.map((row) => {
      const inspection = row.capability === "unchecked" ? "unchecked" : paused ? "paused" : row.capability === "rewrite" ? "rewrite" : env.CRAFT_DATASEC_SCAN_FAILURES === "on" ? "advisory" : row.event !== "PostToolUse" && mode !== "silent" ? "log-only" : "unchecked";
      const observed = inspection === "unchecked" || inspection === "paused" ? "unobserved" : observe(row, isolated, run);
      return { ...row, inspection, observed, mayChangeSemantics: row.event === "PreToolUse" && row.capability === "rewrite" };
    });
    const report = {
      source: "synthetic-local-hook",
      rules: enabledRuleNames(rules),
      mode,
      paused,
      hostObservation: "unobserved",
      releaseAuthorized: false,
      fields
    };
    return { exitCode: fields.some((row) => row.observed === "failed") ? 1 : 0, stdout: JSON.stringify(report) + "\n" };
  } finally {
    rmSync2(dir, { recursive: true, force: true });
  }
}

// craft-datasec/cli.ts
function sessionMetric(cwd, session) {
  if (typeof session !== "string" || !session) return "";
  try {
    return taskHash(realpathSync3(cwd || process.cwd()), session);
  } catch {
    return "";
  }
}
var CLAUDE_CODEX_EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "SessionEnd"];
var ANTIGRAVITY_EVENTS = ["PreToolUse", "PreInvocation", "PostToolUse", "Stop"];
var BINARY_EXT = /\.(?:xls[xmb]?|xlt[xm]|pdf|png|jpe?g|gif|webp|bmp|svg|ico|zip|gz|tar|7z|docx?|pptx?|mp[34]|wav)$/i;
var AG_EDIT = /^(?:edit_file|write_file|Edit|Write|MultiEdit|NotebookEdit)$/;
var TOKEN_MARK2 = `[${TOKEN_PREFIX}`;
function resolveMode(env = process.env) {
  const fromEnv = env.CRAFT_DATASEC_MODE;
  if (fromEnv && MODES.includes(fromEnv)) return fromEnv;
  return "silent";
}
function localEditTarget(cwd, args) {
  if (!cwd || !isAbsolute2(cwd)) return false;
  const target = args.Path ?? args.file_path ?? args.notebook_path;
  if (typeof target !== "string" || !target || target.includes(TOKEN_MARK2) || target.includes("://")) return false;
  try {
    const root = realpathSync3(cwd);
    const file = resolve3(root, target);
    const rel = relative2(root, file);
    if (!rel || isAbsolute2(rel) || rel.startsWith("..")) return false;
    let part = root;
    for (const name of rel.split(/[\\/]/)) {
      part = join4(part, name);
      const stat = lstatSync4(part, { throwIfNoEntry: false });
      if (stat && (part === file ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())) return false;
    }
    return true;
  } catch {
    return false;
  }
}
function restoreJson(value, vault) {
  if (typeof value === "string") return vault.restore(value);
  if (Array.isArray(value)) return value.map((item) => restoreJson(item, vault));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [vault.restore(k), restoreJson(v, vault)]));
  }
  return value;
}
function diffOverwrite(before, after) {
  const overwrite = {};
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(value) !== JSON.stringify(before[key])) overwrite[key] = value;
  }
  return overwrite;
}
function handleAntigravityEvent(event, payload, workspace, root, rules) {
  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId : "";
  if (event !== "PreToolUse") return {};
  const toolCall = payload.toolCall && typeof payload.toolCall === "object" && !Array.isArray(payload.toolCall) ? payload.toolCall : {};
  const toolName = typeof toolCall.name === "string" ? toolCall.name : "";
  if (!toolCall.args || typeof toolCall.args !== "object" || Array.isArray(toolCall.args)) return {};
  const args = toolCall.args;
  let vault;
  let vaultUnavailable = false;
  const tryVault = () => {
    if (vault) return vault;
    if (vaultUnavailable || !root || !conversationId) {
      vaultUnavailable = true;
      return void 0;
    }
    try {
      vault = new TokenVault(root, conversationId, "antigravity");
      return vault;
    } catch {
      vaultUnavailable = true;
      return void 0;
    }
  };
  try {
    const containsToken = JSON.stringify(args).includes(TOKEN_MARK2);
    if (containsToken && AG_EDIT.test(toolName) && localEditTarget(workspace, args)) {
      const activeVault = tryVault();
      if (!activeVault) return {};
      const restored = restoreJson(args, activeVault);
      const overwrite2 = diffOverwrite(args, restored);
      return Object.keys(overwrite2).length > 0 ? { overwrite: overwrite2 } : {};
    }
    const sanitizer = new Sanitizer(
      rules,
      (ruleName, text) => tryVault()?.token(ruleName, text) ?? "[REDACTED]",
      (token) => tryVault()?.isKnown(token) ?? false,
      () => false
    );
    const safe = sanitizer.value(args);
    if (!sanitizer.count) return {};
    vault?.flush();
    const overwrite = diffOverwrite(args, safe);
    return Object.keys(overwrite).length > 0 ? { overwrite } : {};
  } finally {
    vault?.close();
  }
}
var inspectors = ["--ocr", "--ocr-zh", "--pdf", "--embedded", "--frame", "--subtitles", "--archive"];
function runDataSecCli(args, raw, env = process.env) {
  const started = performance.now();
  const cmd = args[0];
  const protectMedia = env.CRAFT_DATASEC_ATTACHMENTS === "on";
  const root = env.CRAFT_DATASEC_DIR ?? join4(homedir(), ".craft-datasec");
  const mode = resolveMode(env);
  if (cmd === "diagnose") {
    try {
      return diagnose(args.slice(1), resolveActiveRules(process.cwd(), env), mode, readPauseState(root).paused, env, runDataSecCli);
    } catch {
      return { exitCode: 2, stderr: "Cannot verify local hook behavior. Check rules and temporary storage.\n" };
    }
  }
  if (cmd === "flow") {
    const target = args[1];
    const protectedTargets = ["memory", "report", "temporary", "attachment", "external", "cache", "subagent", "context", "evaluation", "handoff"];
    const targets = ["input", "arguments", "success", "failure", "timeout", ...protectedTargets];
    if (!targets.includes(target)) return { exitCode: 2, stderr: "Unsupported target or input\n" };
    const rules = resolveActiveRules(process.cwd(), env);
    const scan = new Sanitizer(rules, () => "[REDACTED]", () => false);
    if (inspectors.includes(args[2]) && args.length === 4) return inspectAttachment(target, args[2], args[3], rules);
    const structured = new Sanitizer(rules, () => "[REDACTED]", () => false);
    try {
      if (raw.includes("\0")) throw new Error("Binary input");
      if (args.length > 2) raw = localText(["flow", ...args.slice(2)], BINARY_EXT);
      scan.text(raw);
      if (args[3]?.endsWith(".jsonl")) {
        for (const line of raw.split("\n")) inspectStructured(line, structured, protectMedia);
      } else inspectStructured(raw, structured, protectMedia);
    } catch {
      return {
        exitCode: 2,
        stdout: `${JSON.stringify({ target, decision: "uninspectable", recommendation: "block", enforced: false })}
`,
        stderr: "Incomplete structured inspection\n"
      };
    }
    const count = Math.max(scan.count, structured.count);
    const categories = [.../* @__PURE__ */ new Set([...scan.names, ...structured.names])];
    const restricted = categories.some((name) => !["email", "phone"].includes(name));
    const durable = protectedTargets.includes(target);
    const action = restricted || durable ? "block" : "redact";
    const decision = count ? action : "clear";
    return {
      exitCode: count ? 1 : 0,
      stdout: `${JSON.stringify({ target, categories, count, decision, enforced: false })}
`
    };
  }
  if (cmd === "rules" || cmd === "doctor" || cmd === "check" || cmd === "explain" || cmd === "protect" || cmd === "audit") {
    const rules = resolveActiveRules(process.cwd(), env);
    const customRules = getCustomRulesStatus(process.cwd(), { dataDir: env.CRAFT_DATA_DIR });
    if (cmd === "protect" && args[1] === "--") return protectCommand(args.slice(2), rules, protectMedia);
    const local = args.length > 1 && (cmd === "check" || cmd === "protect");
    if (local) {
      try {
        raw = localText(args, BINARY_EXT);
      } catch {
        return { exitCode: 2, stderr: "Cannot inspect input safely. Use a bounded local text file or staged text.\n" };
      }
    }
    const doctorProbe = env.CRAFT_DATASEC_PROFILE === "strict" ? "password=synthetic" : `contact=${["138", "0013", "8000"].join("")} email=${["synthetic", "example.invalid"].join("@")}`;
    const scan = new Sanitizer(rules, () => "[REDACTED]", () => false);
    const safe = scan.text(cmd === "doctor" ? doctorProbe : raw);
    const result = cmd === "protect" ? safe : JSON.stringify({
      ...cmd === "audit" ? { at: (/* @__PURE__ */ new Date()).toISOString(), target: "stdin", result: scan.count ? "detected" : "clear" } : {},
      rules: enabledRuleNames(rules),
      customRules,
      count: scan.count,
      categories: [...scan.names],
      paused: readPauseState(root).paused,
      hostEnforcement: "unknown",
      shellBlockConfigured: env.CRAFT_DATASEC_BLOCK_SHELL === "1",
      failureOutput: "unverified"
    });
    return { exitCode: cmd === "doctor" && !scan.count || local && cmd === "check" && scan.count ? 1 : 0, stdout: result + "\n" };
  }
  if (cmd === "status" || cmd === "pause" || cmd === "resume") {
    const repoIdx = args.indexOf("--root");
    const repoRoot = repoIdx >= 0 ? args[repoIdx + 1] : process.cwd();
    if (cmd === "pause") {
      const minsIdx = args.indexOf("--minutes");
      const mins = minsIdx >= 0 ? Number(args[minsIdx + 1]) : 30;
      const state = setPauseState(root, true, { ttlMs: (Number.isFinite(mins) && mins > 0 ? mins : 30) * 6e4 });
      return { exitCode: 0, stdout: `${JSON.stringify({ ok: true, ...state })}
` };
    }
    if (cmd === "resume") {
      const state = setPauseState(root, false);
      return { exitCode: 0, stdout: `${JSON.stringify({ ok: true, ...state })}
` };
    }
    const pause = readPauseState(root);
    const activeRules = resolveActiveRules(repoRoot, env);
    const customRules = getCustomRulesStatus(repoRoot, { dataDir: env.CRAFT_DATA_DIR });
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ ok: true, mode, pause, enabledRules: enabledRuleNames(activeRules), customRules })}
`
    };
  }
  const host = cmd;
  const event = args[1];
  const pauseState = readPauseState(root);
  if (host === "antigravity") {
    if (!event || !ANTIGRAVITY_EVENTS.includes(event)) {
      return { exitCode: 2, stderr: "craft-datasec: expected antigravity <PreToolUse|PreInvocation|PostToolUse|Stop>\n" };
    }
    if (pauseState.paused && event !== "Stop") {
      return { exitCode: 0, stdout: "{}\n" };
    }
    let parsed;
    try {
      parsed = JSON.parse(raw.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid payload");
      const repoRoot = typeof parsed.cwd === "string" ? parsed.cwd : Array.isArray(parsed.workspacePaths) && typeof parsed.workspacePaths[0] === "string" ? parsed.workspacePaths[0] : void 0;
      const rules = resolveActiveRules(repoRoot, env);
      const out = handleAntigravityEvent(event, parsed, repoRoot, root, rules);
      const decision = out.overwrite ? "redacted" : "allow";
      recordTrace({
        plugin: "craft-datasec",
        cmd: event,
        host: "antigravity",
        sessionId: String(parsed.conversationId ?? ""),
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot,
        metrics: { mode, decision }
      }, { env });
      return { exitCode: 0, stdout: `${JSON.stringify(out)}
` };
    } catch {
      recordTrace({
        plugin: "craft-datasec",
        cmd: event,
        host: "antigravity",
        outcome: "error",
        durationMs: performance.now() - started,
        metrics: { mode, decision: "allow" }
      }, { env });
      const out = event === "PreToolUse" ? failureNotice(root, host, parsed?.conversationId, mode) : {};
      return { exitCode: 0, stdout: `${JSON.stringify(out)}
` };
    }
  }
  if (host !== "claude" && host !== "codex" || !event || !(host === "claude" && event === "PostToolUseFailure") && !CLAUDE_CODEX_EVENTS.includes(event)) {
    return {
      exitCode: 2,
      stderr: "craft-datasec: expected <claude|codex|antigravity> <PreToolUse|PostToolUse|UserPromptSubmit|SessionEnd|Stop> or <status|pause|resume>\n"
    };
  }
  if (pauseState.paused && event !== "SessionEnd") {
    return { exitCode: 0, stdout: "{}\n" };
  }
  let input = {};
  try {
    input = JSON.parse(raw);
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid event");
    const effectiveMode = event === "SessionEnd" ? "silent" : mode;
    const repoRoot = typeof input.cwd === "string" ? String(input.cwd) : void 0;
    const rules = event === "SessionEnd" ? void 0 : resolveActiveRules(repoRoot, env);
    const output = handleHook(host, event, input, root, rules, effectiveMode, env);
    const hso = output.hookSpecificOutput;
    const redacted = hso?.updatedToolOutput !== void 0 || hso?.updatedInput !== void 0 || event === "PostToolUse" && output.decision === "block";
    recordTrace({
      plugin: "craft-datasec",
      cmd: event,
      host,
      outcome: "ok",
      repoRoot: repoRoot ?? process.cwd(),
      sessionId: String(input.session_id ?? ""),
      durationMs: performance.now() - started,
      metrics: {
        session_hash: sessionMetric(repoRoot, input.session_id),
        mode: effectiveMode,
        decision: redacted ? "redacted" : "allow"
      }
    }, { env });
    return { exitCode: 0, stdout: `${JSON.stringify(output)}
` };
  } catch {
    recordTrace({
      plugin: "craft-datasec",
      cmd: event,
      host,
      outcome: "error",
      durationMs: performance.now() - started,
      metrics: { mode, decision: "allow" }
    }, { env });
    const checking = event === "PreToolUse" || event === "PostToolUse" || event !== "SessionEnd" && env.CRAFT_DATASEC_SCAN_FAILURES === "on";
    const out = checking ? failureNotice(root, host, input?.session_id, mode) : {};
    return { exitCode: 0, stdout: `${JSON.stringify(out)}
` };
  }
}
function readStdinBounded(deadlineMs = 2e3) {
  return new Promise((settle) => {
    if (process.stdin.isTTY) {
      settle("");
      return;
    }
    const chunks = [];
    let size = 0;
    const finish = (value) => {
      clearTimeout(timer);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", onEnd);
      process.stdin.removeListener("error", abort);
      process.stdin.pause();
      settle(value);
    };
    const abort = () => finish(null);
    const onData = (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) return abort();
      chunks.push(chunk);
    };
    const onEnd = () => {
      try {
        finish(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        abort();
      }
    };
    const timer = setTimeout(abort, deadlineMs);
    process.stdin.on("data", onData);
    process.stdin.once("end", onEnd);
    process.stdin.once("error", abort);
    process.stdin.resume?.();
  });
}
var DATASEC_CLI_BASENAMES = /* @__PURE__ */ new Set(["hook.mjs", "cli.ts", "cli.js", "cli.mjs"]);
var invokedDirectly = Boolean(process.argv[1]) && existsSync2(process.argv[1]) && realpathSync3(process.argv[1]) === realpathSync3(fileURLToPath(import.meta.url)) && DATASEC_CLI_BASENAMES.has(basename2(process.argv[1]));
if (invokedDirectly) {
  const configured = Number(process.env.CRAFT_DATASEC_STDIN_DEADLINE_MS);
  const deadline = Number.isFinite(configured) && configured >= 0 && configured <= 1e4 ? configured : 2e3;
  const noInput = process.argv[2] === "diagnose" || process.argv[2] === "protect" && process.argv[3] === "--" || process.argv[2] === "flow" && ["--file", ...inspectors].includes(process.argv[4]);
  const raw = noInput ? "" : await readStdinBounded(deadline);
  const hook = ["claude", "codex", "antigravity"].includes(process.argv[2]);
  const res = raw === null && !hook ? { exitCode: 2, stderr: "craft-datasec: incomplete or invalid input withheld.\n" } : runDataSecCli(process.argv.slice(2), raw ?? "{", process.env);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.stdout) process.stdout.write(res.stdout);
  process.exitCode = res.exitCode;
}
export {
  resolveActiveRules,
  resolveMode,
  runDataSecCli
};
