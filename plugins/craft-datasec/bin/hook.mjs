#!/usr/bin/env node

// craft-datasec/cli.ts
import { homedir } from "node:os";
import { extname as extname2, join as join3, resolve } from "node:path";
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

// craft-datasec/hook.ts
import { mkdirSync as mkdirSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { extname, join as join2 } from "node:path";

// craft-datasec/rules.ts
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
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|access[_-]?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1, enabled: false },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1, enabled: false },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}`, enabled: false },
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----`, enabled: false },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
function enabledBuiltinRules(names) {
  if (names === void 0) return DEFAULT_RULES;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  if (!requested.length || requested.some((name) => !DEFAULT_RULES.some((rule) => rule.name === name))) throw new Error("Unknown or empty built-in rule selection");
  return DEFAULT_RULES.map((rule) => requested.includes(rule.name) ? { ...rule, enabled: true } : rule);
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
    this.rules = rules.filter((rule) => rule.enabled !== false).map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0) throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length) throw new Error("No rules enabled");
  }
  text(text) {
    if (text.length > MAX_SCAN_CHARS) throw new Error("Text exceeds the redaction scan limit");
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
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start)) continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate)) throw new Error("Invalid email rule match");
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
  value(value, depth = 0) {
    if (depth > 64) throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string") return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value)) return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.value(item, depth + 1)]));
    return value;
  }
};

// craft-datasec/vault.ts
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
function privateDirectory(path3) {
  mkdirSync(path3, { recursive: true, mode: 448 });
  const stat = lstatSync(path3);
  if (!isPrivateDirectory(stat)) throw new Error("Unsafe vault directory");
}
function openPrivate(path3, flags = constants.O_RDONLY) {
  const fd = openSync(path3, flags | constants.O_NOFOLLOW, 384);
  try {
    const stat = fstatSync(fd);
    if (!isPrivateFile(stat)) throw new Error("Unsafe vault file");
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
function readPrivate(path3) {
  const fd = openPrivate(path3);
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
  const directory = join(base, createHash("sha256").update(session).digest("hex"));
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
  if (host !== void 0) directory = join(root, host);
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
    const path3 = join(root, entry);
    try {
      const stat = lstatSync(path3);
      if (!stat.isDirectory() || stat.isSymbolicLink() || now - stat.mtimeMs < TTL_MS) continue;
      if (!isPrivateDirectory(stat)) continue;
      rmSync(path3, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
    }
  }
  try {
    writeFileSync(marker, "", { mode: 384 });
  } catch {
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
    if (!session) throw new Error("Missing session identity");
    privateDirectory(root);
    if (host !== void 0) {
      if (!isValidVaultHost(host)) throw new Error("Invalid vault Host");
      root = join(root, host);
      privateDirectory(root);
    }
    this.directory = join(root, createHash("sha256").update(session).digest("hex"));
    this.sessionHash = basename(this.directory);
    privateDirectory(this.directory);
    sweep(root);
    this.publishKey();
    this.key = readPrivate(join(this.directory, "key"));
    if (this.key.length !== 32) throw new Error("Invalid vault key");
    this.migrateLegacy();
    this.log = join(this.directory, `m-${process.pid}-${randomBytes(4).toString("hex")}.jsonl`);
    this.loadAllowed();
    const file = join(this.directory, "mappings.sqlite");
    if (existsSync(file)) {
      closeSync(openPrivate(file));
      const database = new DatabaseSync(file, { readOnly: true });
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
      database = new DatabaseSync(file, { readOnly: true });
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
    const cacheKey = `${name}\0${value}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    if (this.pending.size >= MAX_PENDING) throw new Error("Too many unique values to redact in one call");
    const token = `[${TOKEN_PREFIX}${name}_${this.digest(name, value)}]`;
    this.pending.set(token, { name, value });
    this.cache.set(cacheKey, token);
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
    const directory = join(root, createHash("sha256").update(session).digest("hex"));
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
var FAILURE = "craft-datasec\uFF1A\u672C\u5730\u8131\u654F\u5931\u8D25\uFF0C\u5185\u5BB9\u5DF2\u9690\u85CF\u3002\u8BF7\u68C0\u67E5\u672C\u5730\u89C4\u5219\u548C\u79C1\u6709\u6620\u5C04\u76EE\u5F55\u3002";
var BINARY = /\.(?:xls[xmb]?|xlt[xm]|pdf|png|jpe?g|gif|webp|bmp|svg|ico|zip|gz|tar|7z|docx?|pptx?|mp[34]|wav)$/i;
var EDIT = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/;
var READONLY = /^(?:Read|Grep|Glob|LS|NotebookRead|WebFetch|WebSearch|TodoWrite)$/;
var TOKEN_MARK = `[${TOKEN_PREFIX}`;
function notice(mode, count, names, reviewable = mode === "ask") {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  if (mode !== "ask") return `craft-datasec\uFF1A\u5DF2\u62E6\u622A\u5E76\u8131\u654F ${count} \u5904\uFF08${categories}\uFF0C\u6A21\u5F0F=notify\uFF09\u3002`;
  return reviewable ? `craft-datasec\uFF1A\u68C0\u6D4B\u5230 ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u5DF2\u6309\u8131\u654F\u7ED3\u679C\u7EE7\u7EED\uFF1B\u9700\u8981\u539F\u6587\u8BF7\u8FD0\u884C craft datasec review \u9010\u9879\u653E\u884C\u3002` : `craft-datasec\uFF1A\u68C0\u6D4B\u5230 ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u5DF2\u6309\u8131\u654F\u7ED3\u679C\u7EE7\u7EED\u3002`;
}
function argumentNotice(mode, count, names) {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  return mode === "ask" ? `craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u662F\u5426\u7EE7\u7EED\u7531\u4F60\u51B3\u5B9A\u3002` : `craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B ${count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF0C\u6A21\u5F0F=notify\uFF09\u3002`;
}
function denied(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}
function askOrDeny(host, reason) {
  if (host === "claude") return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } };
  return denied(reason);
}
function hidden(host, reason, replacement) {
  if (host === "claude") return { ...reason === void 0 ? {} : { systemMessage: reason }, hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: replacement } };
  return { decision: "block", reason: JSON.stringify(replacement), ...reason === void 0 ? {} : { systemMessage: reason } };
}
function blank(value, depth = 0) {
  if (depth > 64) return null;
  if (typeof value === "string") return ["text", "image", "base64", "file", "resource", "tool_result"].includes(value) ? value : "";
  if (typeof value === "number") return 0;
  if (Array.isArray(value)) return value.map((item) => blank(item, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item], index) => [/^[A-Za-z_$][\w$-]*$/.test(key) ? key : `hidden_${index}`, blank(item, depth + 1)]));
  return value;
}
function restore(value, vault) {
  if (typeof value === "string") return vault.restore(value);
  if (Array.isArray(value)) return value.map((item) => restore(item, vault));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [vault.restore(key), restore(item, vault)]));
  return value;
}
function record(root, input, mode, count, names, sessionHash, hits = [], host) {
  if (mode === "silent") return;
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
    writeFileSync2(join2(root, "notify-log.jsonl"), JSON.stringify(entry) + "\n", { flag: "a", mode: 384 });
  } catch {
  }
}
function handleHook(host, event, input, root, rules = DEFAULT_RULES, mode = "silent") {
  if (event === "UserPromptSubmit") return {};
  if (event === "SessionEnd") {
    if (input.session_id) TokenVault.removeSession(root, input.session_id, host);
    return {};
  }
  let vault;
  const getVault = () => vault ??= new TokenVault(root, input.session_id ?? "", host);
  const apply = () => {
    if (input.hook_event_name !== event) throw new Error("Mismatched hook event");
    if (event === "PreToolUse") {
      const args = input.tool_input ?? {};
      const name = input.tool_name ?? "";
      const detector = new Sanitizer(
        rules,
        () => "[REDACTED]",
        void 0,
        mode === "silent" ? void 0 : readApprovals(root, input.session_id ?? "", host)
      );
      detector.value(args);
      if (detector.count) {
        if (mode === "silent") return denied("craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B\u654F\u611F\u4FE1\u606F\uFF0C\u8BF7\u5148\u8131\u654F\u540E\u518D\u8C03\u7528\u3002");
        record(root, input, mode, detector.count, detector.names, void 0, [], host);
        return askOrDeny(host, argumentNotice(mode, detector.count, detector.names));
      }
      if (name === "Read" && typeof args === "object" && args !== null && !Array.isArray(args) && typeof args.file_path === "string" && BINARY.test(extname(args.file_path))) {
        return denied("craft-datasec\uFF1A\u6B64\u6587\u4EF6\u4E0D\u662F\u53D7\u652F\u6301\u7684\u7EAF\u6587\u672C\uFF0C\u8BF7\u5148\u5728\u672C\u5730\u5BFC\u51FA\u7EAF\u6587\u672C\u5E76\u8131\u654F\u3002");
      }
      if (!JSON.stringify(args).includes(TOKEN_MARK)) return {};
      if (!EDIT.test(name)) {
        if (READONLY.test(name)) return {};
        return denied("craft-datasec\uFF1A\u5360\u4F4D\u7B26\u53EA\u5141\u8BB8\u5728\u672C\u5730\u6587\u4EF6\u7F16\u8F91\u5DE5\u5177\u4E2D\u8FD8\u539F\uFF0C\u4E0D\u80FD\u81EA\u52A8\u7528\u4E8E\u547D\u4EE4\u6216\u8FDC\u7A0B\u8C03\u7528\u3002");
      }
      return { hookSpecificOutput: { hookEventName: event, updatedInput: restore(args, getVault()) } };
    }
    if (input.tool_response === void 0) throw new Error("Missing tool result");
    const sanitizer = new Sanitizer(
      rules,
      (name, text) => getVault().token(name, text),
      (token) => getVault().isKnown(token),
      (rule, value) => getVault().isAllowed(rule, value)
    );
    const safe = sanitizer.value(input.tool_response);
    if (!sanitizer.count) return {};
    vault?.flush();
    const hits = mode === "ask" ? [...new Map((sanitizer.values ?? []).filter((hit) => hit.name !== "email").map((hit) => [`${hit.name}\0${hit.value}`, hit])).values()].map((hit) => ({ rule: hit.name, digest: getVault().digest(hit.name, hit.value) })) : [];
    record(root, input, mode, sanitizer.count, sanitizer.names, vault?.sessionHash, hits, host);
    return hidden(host, mode === "silent" ? void 0 : notice(mode, sanitizer.count, sanitizer.names, mode === "ask" && hits.length > 0), safe);
  };
  let output;
  try {
    output = apply();
  } catch {
    if (event === "PostToolUse") {
      const replacement = input.tool_response ?? null;
      output = { ...hidden(host, FAILURE, blankResult(replacement)), continue: false, stopReason: FAILURE };
    } else {
      output = denied(FAILURE);
    }
  }
  vault?.close();
  return output;
}
function blankResult(value) {
  return blank(value);
}

// craft-datasec/custom-rules.ts
import fs2 from "node:fs";
import path2 from "node:path";
var RULE_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/u;
var DEFAULT_PAUSE_TTL_MS = 30 * 60 * 1e3;
function isRegularNonSymlink(filePath) {
  try {
    const stat = fs2.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function isRegularDir(dirPath) {
  try {
    const stat = fs2.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function loadCustomDatasecRules(repoRoot) {
  if (!repoRoot) return [];
  const craftDir = path2.join(repoRoot, ".craft");
  if (!isRegularDir(craftDir)) return [];
  const files = [];
  for (const name of ["datasec-rules.local.md", "datasec-rules.md"]) {
    const f = path2.join(craftDir, name);
    if (isRegularNonSymlink(f)) files.push(f);
  }
  const rulesDir = path2.join(craftDir, "datasec-rules");
  if (isRegularDir(rulesDir)) {
    for (const entry of fs2.readdirSync(rulesDir).sort()) {
      if (!entry.endsWith(".md")) continue;
      const f = path2.join(rulesDir, entry);
      if (isRegularNonSymlink(f)) files.push(f);
    }
  }
  const rules = [];
  for (const file of files) {
    const raw = fs2.readFileSync(file, "utf8");
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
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
      if (!RULE_NAME_RE.test(rawName) || !pattern) continue;
      const flags = field("flags") || void 0;
      try {
        new RegExp(pattern, flags);
      } catch {
        continue;
      }
      rules.push({ name: rawName, pattern, flags, enabled: true });
    }
  }
  return rules;
}
function pauseStatePath(root) {
  return path2.join(root, "pause-state.json");
}
function setPauseState(root, paused, options = {}) {
  const file = pauseStatePath(root);
  if (!paused) {
    if (fs2.existsSync(file)) fs2.rmSync(file, { force: true });
    return { paused: false };
  }
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = Math.max(6e4, Math.min(options.ttlMs ?? DEFAULT_PAUSE_TTL_MS, 4 * 60 * 60 * 1e3));
  const state = {
    paused: true,
    expiresAt: new Date(nowMs + ttlMs).toISOString(),
    reason: (options.reason || "manual temporary pause").slice(0, 120)
  };
  fs2.mkdirSync(root, { recursive: true });
  fs2.writeFileSync(file, `${JSON.stringify(state, null, 2)}
`, "utf8");
  return state;
}
function readPauseState(root, nowMs = Date.now()) {
  const file = pauseStatePath(root);
  if (!fs2.existsSync(file)) return { paused: false };
  try {
    const parsed = JSON.parse(fs2.readFileSync(file, "utf8"));
    if (!parsed.paused) return { paused: false };
    const exp = parsed.expiresAt ? Date.parse(parsed.expiresAt) : 0;
    if (!Number.isFinite(exp) || exp <= nowMs) {
      fs2.rmSync(file, { force: true });
      return { paused: false, autoResumed: true };
    }
    return parsed;
  } catch {
    return { paused: false };
  }
}

// craft-datasec/cli.ts
var CLAUDE_CODEX_EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "SessionEnd"];
var ANTIGRAVITY_EVENTS = ["PreToolUse", "Stop"];
var BINARY_EXT = /\.(?:xls[xmb]?|xlt[xm]|pdf|png|jpe?g|gif|webp|bmp|svg|ico|zip|gz|tar|7z|docx?|pptx?|mp[34]|wav)$/i;
function resolveMode(env = process.env) {
  const fromEnv = env.CRAFT_DATASEC_MODE;
  if (fromEnv && MODES.includes(fromEnv)) return fromEnv;
  return "silent";
}
function handleAntigravityEvent(event, payload, root, rules, mode) {
  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId : "";
  if (event === "Stop") {
    if (conversationId) {
      try {
        TokenVault.removeSession(root, conversationId, "antigravity");
      } catch {
      }
    }
    return {};
  }
  if (event !== "PreToolUse") return {};
  const toolCall = payload.toolCall && typeof payload.toolCall === "object" && !Array.isArray(payload.toolCall) ? payload.toolCall : {};
  const toolName = typeof toolCall.name === "string" ? toolCall.name : "";
  const args = toolCall.args && typeof toolCall.args === "object" ? toolCall.args : {};
  const detector = new Sanitizer(
    rules,
    () => "[REDACTED]",
    void 0,
    mode === "silent" ? void 0 : readApprovals(root, conversationId, "antigravity")
  );
  detector.value(args);
  if (detector.count > 0) {
    const categories = [...new Set(detector.names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
    if (mode === "silent") {
      return { decision: "deny", reason: `craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B ${detector.count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF09\uFF0C\u8BF7\u5148\u8131\u654F\u540E\u518D\u8C03\u7528\u3002` };
    }
    return {
      decision: "ask",
      reason: `craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B ${detector.count} \u5904\u654F\u611F\u4FE1\u606F\uFF08${categories}\uFF0C\u6A21\u5F0F=${mode}\uFF09\uFF0C\u8BF7\u786E\u8BA4\u662F\u5426\u7EE7\u7EED\u3002`
    };
  }
  if (toolName === "read_file" && args && typeof args === "object" && !Array.isArray(args)) {
    const p = args.Path;
    if (typeof p === "string" && BINARY_EXT.test(extname2(p))) {
      return { decision: "deny", reason: "craft-datasec\uFF1A\u6B64\u6587\u4EF6\u4E0D\u662F\u53D7\u652F\u6301\u7684\u7EAF\u6587\u672C\uFF0C\u8BF7\u5148\u5728\u672C\u5730\u5BFC\u51FA\u7EAF\u6587\u672C\u5E76\u8131\u654F\u3002" };
    }
  }
  return {};
}
function resolveActiveRules(repoRoot, env = process.env) {
  const base = env.CRAFT_DATASEC_RULES ? enabledBuiltinRules(env.CRAFT_DATASEC_RULES) : DEFAULT_RULES;
  const custom = loadCustomDatasecRules(repoRoot);
  return custom.length > 0 ? [...base, ...custom] : base;
}
function runDataSecCli(args, raw, env = process.env) {
  const started = performance.now();
  const cmd = args[0];
  const root = env.CRAFT_DATASEC_DIR ?? join3(homedir(), ".craft-datasec");
  const mode = resolveMode(env);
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
    return {
      exitCode: 0,
      stdout: `${JSON.stringify({ ok: true, mode, pause, enabledRules: enabledRuleNames(activeRules) })}
`
    };
  }
  const host = cmd;
  const event = args[1];
  const pauseState = readPauseState(root);
  if (host === "antigravity") {
    if (!event || !ANTIGRAVITY_EVENTS.includes(event)) {
      return { exitCode: 2, stderr: "craft-datasec: expected antigravity <PreToolUse|Stop>\n" };
    }
    if (pauseState.paused && event === "PreToolUse") {
      return { exitCode: 0, stdout: "{}\n" };
    }
    try {
      const parsed = JSON.parse(raw.trim() || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid payload");
      const repoRoot = typeof parsed.cwd === "string" ? parsed.cwd : Array.isArray(parsed.workspacePaths) && typeof parsed.workspacePaths[0] === "string" ? parsed.workspacePaths[0] : void 0;
      const rules = resolveActiveRules(repoRoot, env);
      const out = handleAntigravityEvent(event, parsed, root, rules, mode);
      const decision = out.decision === "deny" ? "denied" : out.decision === "ask" ? "asked" : "ok";
      recordTrace({
        plugin: "craft-datasec",
        cmd: event,
        host: "antigravity",
        outcome: decision,
        durationMs: performance.now() - started,
        repoRoot: typeof parsed.cwd === "string" ? parsed.cwd : void 0,
        metrics: { mode, decision: out.decision ?? "allow" }
      }, { env });
      return { exitCode: 0, stdout: `${JSON.stringify(out)}
` };
    } catch {
      const fallback = event === "PreToolUse" ? { decision: "deny", reason: FAILURE } : {};
      recordTrace({
        plugin: "craft-datasec",
        cmd: event,
        host: "antigravity",
        outcome: "error",
        durationMs: performance.now() - started,
        metrics: { mode, decision: event === "PreToolUse" ? "deny" : "allow" }
      }, { env });
      return { exitCode: 0, stdout: `${JSON.stringify(fallback)}
` };
    }
  }
  if (host !== "claude" && host !== "codex" || !event || !CLAUDE_CODEX_EVENTS.includes(event)) {
    return {
      exitCode: 2,
      stderr: "craft-datasec: expected <claude|codex|antigravity> <PreToolUse|PostToolUse|UserPromptSubmit|SessionEnd|Stop> or <status|pause|resume>\n"
    };
  }
  if (pauseState.paused && event !== "SessionEnd") {
    return { exitCode: 0, stdout: `${JSON.stringify({ continue: true })}
` };
  }
  let input = {};
  try {
    input = JSON.parse(raw);
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid event");
    const effectiveMode = event === "SessionEnd" ? "silent" : mode;
    const repoRoot = typeof input.cwd === "string" ? String(input.cwd) : void 0;
    const output = handleHook(host, event, input, root, resolveActiveRules(repoRoot, env), effectiveMode);
    const hso = output.hookSpecificOutput;
    const perm = typeof hso?.permissionDecision === "string" ? hso.permissionDecision : typeof output.decision === "string" ? output.decision : "";
    const outcome = perm === "deny" || perm === "block" ? "denied" : perm === "ask" ? "asked" : "ok";
    recordTrace({
      plugin: "craft-datasec",
      cmd: event,
      host,
      outcome,
      durationMs: performance.now() - started,
      metrics: { mode: effectiveMode, decision: perm || (hso?.updatedToolOutput !== void 0 ? "redacted" : "allow") }
    }, { env });
    return { exitCode: 0, stdout: `${JSON.stringify(output)}
` };
  } catch {
    const fallback = event === "PostToolUse" ? { ...hidden(host, FAILURE, blankResult(input?.tool_response ?? null)), ...host === "claude" ? { continue: false, stopReason: FAILURE } : {} } : handleHook(host, event, {}, "", [], "silent");
    recordTrace({
      plugin: "craft-datasec",
      cmd: event,
      host,
      outcome: "error",
      durationMs: performance.now() - started,
      metrics: { mode, decision: "fail_closed" }
    }, { env });
    return { exitCode: 0, stdout: `${JSON.stringify(fallback)}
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
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", onEnd);
      settle(Buffer.concat(chunks).toString("utf8"));
    };
    const onData = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    };
    const onEnd = () => finish();
    const timer = setTimeout(finish, deadlineMs);
    timer.unref?.();
    process.stdin.on("data", onData);
    process.stdin.once("end", onEnd);
    process.stdin.once("error", onEnd);
    process.stdin.resume?.();
  });
}
var invokedDirectly = Boolean(process.argv[1]) && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const configured = Number(process.env.CRAFT_DATASEC_STDIN_DEADLINE_MS);
  const deadline = Number.isFinite(configured) && configured >= 0 && configured <= 1e4 ? configured : 2e3;
  const raw = await readStdinBounded(deadline);
  const res = runDataSecCli(process.argv.slice(2), raw, process.env);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.stdout) process.stdout.write(res.stdout);
  process.exitCode = res.exitCode;
}
export {
  resolveActiveRules,
  resolveMode,
  runDataSecCli
};
