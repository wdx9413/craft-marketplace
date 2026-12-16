// bin/craft-datasec-hook.ts
import { readFileSync as readFileSync4 } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir as homedir2 } from "node:os";
import { fileURLToPath } from "node:url";
import { resolve as resolve3, join as join5 } from "node:path";

// node_modules/.pnpm/craft-common-store-local@0.28.0/node_modules/craft-common-store-local/dist/paths.js
import { appendFileSync, closeSync, constants, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
function dataRoot(env = process.env) {
  const configured = env.CRAFT_DATA_DIR?.trim();
  if (configured)
    return resolve(configured);
  const defaultRoot = join(homedir(), ".craft_data");
  const settingsPath = env.CRAFT_SETTINGS_FILE?.trim() || join(defaultRoot, "settings.json");
  if (existsSync(settingsPath)) {
    try {
      const value = JSON.parse(readFileSync(settingsPath, "utf8").replace(/^\uFEFF/u, ""));
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const candidate = value.dataRoot;
        if (typeof candidate === "string" && candidate.trim())
          return resolve(candidate);
      }
    } catch {
    }
  }
  return resolve(defaultRoot);
}
function craftPaths(root = dataRoot()) {
  const resolved = resolve(root);
  return {
    root: resolved,
    configDir: join(resolved, "config"),
    configFile: join(resolved, "config", "config.json"),
    settingsFile: join(resolved, "settings.json"),
    secretsFile: join(resolved, "secrets.json"),
    databaseDir: join(resolved, "db"),
    databaseFile: join(resolved, "db", "craft.db"),
    legacyDatabaseFile: join(resolved, "craft.db"),
    indexDir: join(resolved, "index"),
    indexFile: join(resolved, "index", "capabilities.db"),
    logsDir: join(resolved, "logs"),
    cacheDir: join(resolved, "cache"),
    backupsDir: join(resolved, "backups"),
    runtimeDir: join(resolved, "runtime"),
    artifactsDir: join(resolved, "artifacts"),
    knowledgeDir: join(resolved, "knowledge"),
    memoryDir: join(resolved, "memory"),
    sessionsDir: join(resolved, "sessions"),
    experienceDir: join(resolved, "experience"),
    knowledgeDatabaseFile: join(resolved, "knowledge", "knowledge.db"),
    memoryDatabaseFile: join(resolved, "memory", "memory.db"),
    experienceDatabaseFile: join(resolved, "experience", "experience.db"),
    experienceProcedureDir: join(resolved, "experience", "procedures"),
    knowledgeContentDir: join(resolved, "knowledge", "md"),
    memoryContentDir: join(resolved, "memory", "md"),
    experienceContentDir: join(resolved, "experience", "md"),
    // The searchable knowledge projection shares the knowledge domain DB;
    // its tables are independent from the content-index projection.
    knowledgeIndex: join(resolved, "knowledge", "knowledge.db")
  };
}

// core/interfaces/codex-hook-runtime-diagnostics.ts
import { createHash } from "node:crypto";
import { lstatSync as lstatSync2, mkdirSync as mkdirSync2, openSync as openSync2, writeSync, closeSync as closeSync2 } from "node:fs";
import { join as join2, resolve as resolve2 } from "node:path";
var DATABASE_ROLES = /* @__PURE__ */ new Set(["primary", "capability_partition"]);
var DATABASE_PHASES = /* @__PURE__ */ new Set(["transaction_begin", "transaction_operation", "savepoint_begin", "savepoint_operation"]);
function safeDirectory(path) {
  try {
    mkdirSync2(path, { recursive: true, mode: 448 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const stat = lstatSync2(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Hook diagnostics path must use regular directories");
}
function appendLine(path, value) {
  const fd = openSync2(path, "a", 384);
  try {
    writeSync(fd, `${JSON.stringify(value)}
`);
  } finally {
    closeSync2(fd);
  }
}
function beginHookRuntimeDiagnostic(args) {
  const root = resolve2(args.data_root);
  const traceRoot = join2(root, "trace");
  const hookRoot = join2(traceRoot, "hook-runtime");
  const directory = join2(hookRoot, "v1");
  safeDirectory(root);
  safeDirectory(traceRoot);
  safeDirectory(hookRoot);
  safeDirectory(directory);
  const shard = createHash("sha256").update(args.request_id).digest()[0].toString(16).padStart(2, "0");
  const path = join2(directory, `${shard}.jsonl`);
  const existingFile = lstatSync2(path, { throwIfNoEntry: false });
  if (existingFile) {
    const stat = existingFile;
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("Hook diagnostics file must be a regular file");
  }
  const now = args.now ?? (() => performance.now());
  const wallClock = args.wall_clock ?? (() => (/* @__PURE__ */ new Date()).toISOString());
  const started = now();
  const sessionHash = args.session_id ? createHash("sha256").update(args.session_id).digest("hex") : void 0;
  const turnHash = args.turn_id ? createHash("sha256").update(args.turn_id).digest("hex") : void 0;
  const base = {
    request_id: args.request_id,
    member: args.member,
    event: args.event,
    ...args.host ? { host: args.host } : {},
    started_at: wallClock(),
    ...sessionHash ? { session_hash: sessionHash } : {},
    ...turnHash ? { turn_hash: turnHash } : {}
  };
  appendLine(path, { ...base, phase: "started" });
  let finished = false;
  return { finish(timing = {}) {
    if (finished) return;
    finished = true;
    const duration = now() - started;
    appendLine(path, {
      ...base,
      phase: "finished",
      finished_at: wallClock(),
      duration_ms: Math.max(0, Math.round(duration)),
      ...timing.process_elapsed_ms === void 0 ? {} : { process_elapsed_ms: Math.max(0, Math.round(timing.process_elapsed_ms)) },
      ...timing.input_read_ms === void 0 ? {} : { input_read_ms: Math.max(0, Math.round(timing.input_read_ms)) },
      ...timing.input_parse_ms === void 0 ? {} : { input_parse_ms: Math.max(0, Math.round(timing.input_parse_ms)) },
      ...timing.input_bytes === void 0 ? {} : { input_bytes: Math.max(0, Math.round(timing.input_bytes)) },
      ...timing.rules_load_ms === void 0 ? {} : { rules_load_ms: Math.max(0, Math.round(timing.rules_load_ms)) },
      ...timing.store_open_ms === void 0 ? {} : { store_open_ms: Math.max(0, Math.round(timing.store_open_ms)) },
      ...timing.runtime_import_ms === void 0 ? {} : { runtime_import_ms: Math.max(0, Math.round(timing.runtime_import_ms)) },
      ...timing.service_open_ms === void 0 ? {} : { service_open_ms: Math.max(0, Math.round(timing.service_open_ms)) },
      ...timing.handler_ms === void 0 ? {} : { handler_ms: Math.max(0, Math.round(timing.handler_ms)) },
      ...timing.output_write_ms === void 0 ? {} : { output_write_ms: Math.max(0, Math.round(timing.output_write_ms)) },
      ...timing.store_close_ms === void 0 ? {} : { store_close_ms: Math.max(0, Math.round(timing.store_close_ms)) },
      ...timing.outcome ? { outcome: timing.outcome } : {},
      ...timing.error_code ? { error_code: timing.error_code.slice(0, 80) } : {},
      ...timing.error_type ? { error_type: timing.error_type.slice(0, 80) } : {},
      ...timing.database_role && DATABASE_ROLES.has(timing.database_role) ? { database_role: timing.database_role } : {},
      ...timing.database_phase && DATABASE_PHASES.has(timing.database_phase) ? { database_phase: timing.database_phase } : {},
      ...Number.isSafeInteger(timing.busy_timeout_ms) && Number(timing.busy_timeout_ms) >= 0 && Number(timing.busy_timeout_ms) <= 6e4 ? { busy_timeout_ms: timing.busy_timeout_ms } : {},
      ...Number.isSafeInteger(timing.waited_ms) && Number(timing.waited_ms) >= 0 && Number(timing.waited_ms) <= 36e5 ? { waited_ms: timing.waited_ms } : {},
      ...typeof timing.retryable === "boolean" ? { retryable: timing.retryable } : {}
    });
  } };
}

// node_modules/.pnpm/@craft+capability-datasec@0.28.0/node_modules/@craft/capability-datasec/dist/hook.js
import { mkdirSync as mkdirSync4, writeFileSync as writeFileSync3 } from "node:fs";
import { extname, join as join4 } from "node:path";

// node_modules/.pnpm/@craft+capability-datasec@0.28.0/node_modules/@craft/capability-datasec/dist/rules.js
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
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false }
];
function enabledBuiltinRules(names) {
  if (names === void 0)
    return DEFAULT_RULES;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  if (!requested.length || requested.some((name) => !DEFAULT_RULES.some((rule) => rule.name === name)))
    throw new Error("Unknown or empty built-in rule selection");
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
    let end = 0, result2 = "";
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
      result2 += text.slice(end, match.start) + replacement;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result2 + text.slice(end);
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
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.value(item, depth + 1)]));
    return value;
  }
};

// node_modules/.pnpm/@craft+capability-datasec@0.28.0/node_modules/@craft/capability-datasec/dist/vault.js
import { createCipheriv, createDecipheriv, createHash as createHash2, createHmac, randomBytes } from "node:crypto";
import { constants as constants2, closeSync as closeSync3, existsSync as existsSync2, fstatSync as fstatSync2, fsyncSync as fsyncSync2, linkSync as linkSync2, lstatSync as lstatSync3, mkdirSync as mkdirSync3, openSync as openSync3, readFileSync as readFileSync2, readdirSync, rmSync, statSync as statSync2, writeFileSync as writeFileSync2, writeSync as writeSync2 } from "node:fs";
import { basename as basename2, join as join3 } from "node:path";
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
  if (!stat.isDirectory() || stat.isSymbolicLink())
    return false;
  return platform === "win32" || (stat.mode & 63) === 0 && stat.uid === uid;
}
function isPrivateFile(stat, platform = process.platform, uid = process.getuid?.()) {
  if (!stat.isFile())
    return false;
  return platform === "win32" || (stat.mode & 63) === 0 && stat.uid === uid;
}
function privateDirectory(path) {
  mkdirSync3(path, { recursive: true, mode: 448 });
  const stat = lstatSync3(path);
  if (!isPrivateDirectory(stat))
    throw new Error("Unsafe vault directory");
}
function openPrivate(path, flags = constants2.O_RDONLY) {
  const fd = openSync3(path, flags | constants2.O_NOFOLLOW, 384);
  try {
    const stat = fstatSync2(fd);
    if (!isPrivateFile(stat))
      throw new Error("Unsafe vault file");
    return fd;
  } catch (error) {
    closeSync3(fd);
    throw error;
  }
}
function readPrivate(path) {
  const fd = openPrivate(path);
  try {
    return readFileSync2(fd);
  } finally {
    closeSync3(fd);
  }
}
function readApprovals(root, session, host) {
  if (!session)
    return () => false;
  let base = root;
  if (host !== void 0) {
    if (host !== "claude" && host !== "codex")
      throw new Error("Invalid vault Host");
    base = join3(root, host);
  }
  const directory = join3(base, createHash2("sha256").update(session).digest("hex"));
  let key;
  try {
    if (!isPrivateDirectory(lstatSync3(directory)))
      return () => false;
    key = readPrivate(join3(directory, "key"));
  } catch {
    return () => false;
  }
  if (key.length !== 32)
    return () => false;
  const allowed = /* @__PURE__ */ new Set();
  try {
    for (const line of readPrivate(join3(directory, ALLOW)).toString("utf8").split("\n")) {
      if (!line)
        continue;
      try {
        const record2 = JSON.parse(line);
        if (record2.schema !== "craft.datasec.allow.v1" || typeof record2.rule !== "string" || !RULE.test(record2.rule) || typeof record2.digest !== "string" || !DIGEST.test(record2.digest))
          continue;
        allowed.add(`${record2.rule}\0${record2.digest}`);
      } catch {
      }
    }
  } catch {
  }
  return (name, value) => allowed.has(`${name}\0${createHmac("sha256", key).update(`${name}\0${value}`).digest("hex").slice(0, 32)}`);
}
function sessionDirectory(root, host, sessionHash) {
  if (!/^[a-f0-9]{64}$/.test(sessionHash))
    throw new Error("Invalid session hash");
  let directory = root;
  if (host !== void 0)
    directory = join3(root, host);
  directory = join3(directory, sessionHash);
  if (!existsSync2(directory))
    throw new Error("Unknown session directory");
  if (!isPrivateDirectory(lstatSync3(directory)))
    throw new Error("Unsafe vault directory");
  return directory;
}
function writeAllow(directory, rule, digest) {
  if (!RULE.test(rule) || !DIGEST.test(digest))
    throw new Error("Invalid allow record");
  const line = JSON.stringify({ schema: "craft.datasec.allow.v1", rule, digest }) + "\n";
  const fd = openSync3(join3(directory, ALLOW), constants2.O_WRONLY | constants2.O_CREAT | constants2.O_APPEND | constants2.O_NOFOLLOW, 384);
  try {
    writeSync2(fd, line);
    fsyncSync2(fd);
  } finally {
    closeSync3(fd);
  }
}
function sweep(root, now = Date.now()) {
  const marker = join3(root, ".sweep");
  try {
    if (now - statSync2(marker).mtimeMs < SWEEP_MS)
      return;
  } catch {
  }
  let entries;
  try {
    entries = readdirSync(root);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.startsWith("."))
      continue;
    const path = join3(root, entry);
    try {
      const stat = lstatSync3(path);
      if (!stat.isDirectory() || stat.isSymbolicLink() || now - stat.mtimeMs < TTL_MS)
        continue;
      if (!isPrivateDirectory(stat))
        continue;
      rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
    }
  }
  try {
    writeFileSync2(marker, "", { mode: 384 });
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
    if (!session)
      throw new Error("Missing session identity");
    privateDirectory(root);
    if (host !== void 0) {
      if (host !== "claude" && host !== "codex")
        throw new Error("Invalid vault Host");
      root = join3(root, host);
      privateDirectory(root);
    }
    this.directory = join3(root, createHash2("sha256").update(session).digest("hex"));
    this.sessionHash = basename2(this.directory);
    privateDirectory(this.directory);
    sweep(root);
    this.publishKey();
    this.key = readPrivate(join3(this.directory, "key"));
    if (this.key.length !== 32)
      throw new Error("Invalid vault key");
    this.migrateLegacy();
    this.log = join3(this.directory, `m-${process.pid}-${randomBytes(4).toString("hex")}.jsonl`);
    this.loadAllowed();
    const file = join3(this.directory, "mappings.sqlite");
    if (existsSync2(file)) {
      closeSync3(openPrivate(file));
      const database = new DatabaseSync(file, { readOnly: true });
      try {
        database.exec("PRAGMA busy_timeout=1500;");
        const mappings = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mappings'").get();
        if (mappings) {
          database.prepare("SELECT token, name, value FROM mappings LIMIT 0").all();
          this.database = database;
        } else
          database.close();
      } catch (error) {
        database.close();
        throw error;
      }
    }
  }
  /** The key is created once and never replaced. Concurrent first hooks race on the link, so
   * exactly one key wins and every process reads the same bytes. */
  publishKey() {
    const file = join3(this.directory, "key");
    if (existsSync2(file))
      return;
    const temp = join3(this.directory, `.key-${randomBytes(8).toString("hex")}`);
    try {
      const fd = openSync3(temp, constants2.O_WRONLY | constants2.O_CREAT | constants2.O_EXCL | constants2.O_NOFOLLOW, 384);
      try {
        writeSync2(fd, randomBytes(32));
        fsyncSync2(fd);
      } finally {
        closeSync3(fd);
      }
      try {
        linkSync2(temp, file);
      } catch (error) {
        if (error.code !== "EEXIST")
          throw error;
      }
    } finally {
      rmSync(temp, { force: true });
    }
  }
  /** Re-encrypt legacy plaintext SQLite rows into the append log, then remove the plaintext
   * database and its sidecars. A failed migration keeps the read-only fallback so that an
   * interrupted upgrade never blocks editing; the next start retries. */
  migrateLegacy() {
    const file = join3(this.directory, "mappings.sqlite");
    if (!existsSync2(file))
      return;
    let database;
    try {
      closeSync3(openPrivate(file));
      database = new DatabaseSync(file, { readOnly: true });
      database.exec("PRAGMA busy_timeout=1500;");
      if (!database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mappings'").get())
        return;
      const rows = database.prepare("SELECT token, name, value FROM mappings").all();
      const lines = rows.filter((row) => typeof row.token === "string" && typeof row.name === "string" && typeof row.value === "string").map((row) => this.envelope(row.token, { name: row.name, value: row.value }));
      if (lines.length) {
        const fd = openSync3(join3(this.directory, "m-legacy.jsonl"), constants2.O_WRONLY | constants2.O_CREAT | constants2.O_APPEND | constants2.O_NOFOLLOW, 384);
        try {
          writeSync2(fd, lines.join("\n") + "\n");
          fsyncSync2(fd);
        } finally {
          closeSync3(fd);
        }
      }
      database.close();
      database = void 0;
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(`${file}${suffix}`, { force: true });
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
    if (record2.schema !== "craft.datasec.mapping.v2" || record2.token !== token || typeof record2.nonce !== "string" || typeof record2.ciphertext !== "string" || typeof record2.tag !== "string")
      return void 0;
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(record2.nonce, "base64"));
    decipher.setAAD(Buffer.from(token));
    decipher.setAuthTag(Buffer.from(record2.tag, "base64"));
    const value = JSON.parse(Buffer.concat([decipher.update(Buffer.from(record2.ciphertext, "base64")), decipher.final()]).toString("utf8"));
    if (typeof value.name !== "string" || typeof value.value !== "string")
      return void 0;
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
        content = readPrivate(join3(this.directory, name)).toString("utf8");
      } catch {
        continue;
      }
      for (const line of content.split("\n")) {
        if (!line.includes(token))
          continue;
        try {
          const value = this.decode(line, token);
          if (value)
            return value;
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
      content = readPrivate(join3(this.directory, ALLOW)).toString("utf8");
    } catch {
      return;
    }
    for (const line of content.split("\n")) {
      if (!line)
        continue;
      try {
        const record2 = JSON.parse(line);
        if (record2.schema !== "craft.datasec.allow.v1" || typeof record2.rule !== "string" || !RULE.test(record2.rule) || typeof record2.digest !== "string" || !DIGEST.test(record2.digest))
          continue;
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
    if (cached)
      return cached;
    if (this.pending.size >= MAX_PENDING)
      throw new Error("Too many unique values to redact in one call");
    const token = `[${TOKEN_PREFIX}${name}_${this.digest(name, value)}]`;
    this.pending.set(token, { name, value });
    this.cache.set(cacheKey, token);
    return token;
  }
  /** True only for a placeholder this vault can authenticate. Forged token shapes are not
   * protected and are therefore redacted like any other text. */
  isKnown(token) {
    if (this.closed || !TOKEN_SHAPE.test(token))
      return false;
    try {
      const record2 = this.pending.get(token) ?? this.readMapping(token);
      if (!record2)
        return false;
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
    if (!this.pending.size)
      return;
    const lines = [...this.pending].map(([token, record2]) => this.envelope(token, record2));
    const fd = openSync3(this.log, constants2.O_WRONLY | constants2.O_CREAT | constants2.O_APPEND | constants2.O_NOFOLLOW, 384);
    try {
      writeSync2(fd, lines.join("\n") + "\n");
      fsyncSync2(fd);
    } finally {
      closeSync3(fd);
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
    if (this.closed)
      throw new Error("Vault is closed");
  }
  /** Session-end cleanup removes the mapping and key together. */
  static removeSession(root, session, host) {
    if (!session)
      throw new Error("Missing session identity");
    if (!existsSync2(root))
      return;
    if (!isPrivateDirectory(lstatSync3(root)))
      throw new Error("Unsafe vault directory");
    if (host !== void 0) {
      if (host !== "claude" && host !== "codex")
        throw new Error("Invalid vault Host");
      root = join3(root, host);
      if (!existsSync2(root))
        return;
      if (!isPrivateDirectory(lstatSync3(root)))
        throw new Error("Unsafe vault directory");
    }
    const directory = join3(root, createHash2("sha256").update(session).digest("hex"));
    if (!existsSync2(directory))
      return;
    if (!isPrivateDirectory(lstatSync3(directory)))
      throw new Error("Unsafe vault directory");
    rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
  restore(text) {
    this.assertOpen();
    const restored = text.replace(TOKEN, (token) => {
      const record2 = this.pending.get(token) ?? this.readMapping(token);
      if (!record2)
        throw new Error("Unknown mapping");
      const expected = `[${TOKEN_PREFIX}${record2.name}_${createHmac("sha256", this.key).update(`${record2.name}\0${record2.value}`).digest("hex").slice(0, 32)}]`;
      if (expected !== token)
        throw new Error("Invalid mapping");
      return record2.value;
    });
    if (restored.includes(`[${TOKEN_PREFIX}`))
      throw new Error("Unknown placeholder");
    return restored;
  }
};

// node_modules/.pnpm/@craft+capability-datasec@0.28.0/node_modules/@craft/capability-datasec/dist/hook.js
var MODES = ["silent", "notify", "ask"];
var FAILURE = "craft-datasec\uFF1A\u672C\u5730\u8131\u654F\u5931\u8D25\uFF0C\u5185\u5BB9\u5DF2\u9690\u85CF\u3002\u8BF7\u68C0\u67E5\u672C\u5730\u89C4\u5219\u548C\u79C1\u6709\u6620\u5C04\u76EE\u5F55\u3002";
var BINARY = /\.(?:xls[xmb]?|xlt[xm]|pdf|png|jpe?g|gif|webp|bmp|svg|ico|zip|gz|tar|7z|docx?|pptx?|mp[34]|wav)$/i;
var EDIT = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/;
var READONLY = /^(?:Read|Grep|Glob|LS|NotebookRead|WebFetch|WebSearch|TodoWrite)$/;
var TOKEN_MARK = `[${TOKEN_PREFIX}`;
function notice(mode, count, names, reviewable = mode === "ask") {
  const categories = [...new Set(names)].join("\u3001") || "\u654F\u611F\u5185\u5BB9";
  if (mode !== "ask")
    return `craft-datasec\uFF1A\u5DF2\u62E6\u622A\u5E76\u8131\u654F ${count} \u5904\uFF08${categories}\uFF0C\u6A21\u5F0F=notify\uFF09\u3002`;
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
  if (host === "claude")
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } };
  return denied(reason);
}
function hidden(host, reason, replacement) {
  if (host === "claude")
    return { ...reason === void 0 ? {} : { systemMessage: reason }, hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: replacement } };
  return { decision: "block", reason: JSON.stringify(replacement), ...reason === void 0 ? {} : { systemMessage: reason } };
}
function blank(value, depth = 0) {
  if (depth > 64)
    return null;
  if (typeof value === "string")
    return ["text", "image", "base64", "file", "resource", "tool_result"].includes(value) ? value : "";
  if (typeof value === "number")
    return 0;
  if (Array.isArray(value))
    return value.map((item) => blank(item, depth + 1));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item], index) => [/^[A-Za-z_$][\w$-]*$/.test(key) ? key : `hidden_${index}`, blank(item, depth + 1)]));
  return value;
}
function restore(value, vault) {
  if (typeof value === "string")
    return vault.restore(value);
  if (Array.isArray(value))
    return value.map((item) => restore(item, vault));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [vault.restore(key), restore(item, vault)]));
  return value;
}
function record(root, input, mode, count, names, sessionHash, hits = [], host) {
  if (mode === "silent")
    return;
  try {
    mkdirSync4(root, { recursive: true, mode: 448 });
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
    writeFileSync3(join4(root, "notify-log.jsonl"), JSON.stringify(entry) + "\n", { flag: "a", mode: 384 });
  } catch {
  }
}
function handleHook(host, event, input, root, rules = DEFAULT_RULES, mode = "silent") {
  if (event === "UserPromptSubmit")
    return {};
  if (event === "SessionEnd") {
    if (input.session_id)
      TokenVault.removeSession(root, input.session_id, host);
    return {};
  }
  let vault;
  const getVault = () => vault ??= new TokenVault(root, input.session_id ?? "", host);
  const apply = () => {
    if (input.hook_event_name !== event)
      throw new Error("Mismatched hook event");
    if (event === "PreToolUse") {
      const args = input.tool_input ?? {};
      const name = input.tool_name ?? "";
      const detector = new Sanitizer(rules, () => "[REDACTED]", void 0, mode === "silent" ? void 0 : readApprovals(root, input.session_id ?? "", host));
      detector.value(args);
      if (detector.count) {
        if (mode === "silent")
          return denied("craft-datasec\uFF1A\u5DE5\u5177\u53C2\u6570\u5305\u542B\u654F\u611F\u4FE1\u606F\uFF0C\u8BF7\u5148\u8131\u654F\u540E\u518D\u8C03\u7528\u3002");
        record(root, input, mode, detector.count, detector.names, void 0, [], host);
        return askOrDeny(host, argumentNotice(mode, detector.count, detector.names));
      }
      if (name === "Read" && typeof args === "object" && args !== null && !Array.isArray(args) && typeof args.file_path === "string" && BINARY.test(extname(args.file_path))) {
        return denied("craft-datasec\uFF1A\u6B64\u6587\u4EF6\u4E0D\u662F\u53D7\u652F\u6301\u7684\u7EAF\u6587\u672C\uFF0C\u8BF7\u5148\u5728\u672C\u5730\u5BFC\u51FA\u7EAF\u6587\u672C\u5E76\u8131\u654F\u3002");
      }
      if (!JSON.stringify(args).includes(TOKEN_MARK))
        return {};
      if (!EDIT.test(name)) {
        if (READONLY.test(name))
          return {};
        return denied("craft-datasec\uFF1A\u5360\u4F4D\u7B26\u53EA\u5141\u8BB8\u5728\u672C\u5730\u6587\u4EF6\u7F16\u8F91\u5DE5\u5177\u4E2D\u8FD8\u539F\uFF0C\u4E0D\u80FD\u81EA\u52A8\u7528\u4E8E\u547D\u4EE4\u6216\u8FDC\u7A0B\u8C03\u7528\u3002");
      }
      return { hookSpecificOutput: { hookEventName: event, updatedInput: restore(args, getVault()) } };
    }
    if (input.tool_response === void 0)
      throw new Error("Missing tool result");
    const sanitizer = new Sanitizer(rules, (name, text) => getVault().token(name, text), (token) => getVault().isKnown(token), (rule, value) => getVault().isAllowed(rule, value));
    const safe = sanitizer.value(input.tool_response);
    if (!sanitizer.count)
      return {};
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

// core/datasec-policy.ts
import { constants as constants3, closeSync as closeSync4, fstatSync as fstatSync3, lstatSync as lstatSync4, openSync as openSync4, readFileSync as readFileSync3 } from "node:fs";
import { isAbsolute } from "node:path";

// node_modules/.pnpm/craft-common-base@0.28.0/node_modules/craft-common-base/dist/digest.js
import { createHash as createHash3 } from "node:crypto";
function stableDigest(value) {
  return stableDigestStreaming(value);
}
function stableDigestStreaming(value) {
  const hash = createHash3("sha256");
  const keyOrderCache = /* @__PURE__ */ new Map();
  let chunks = [];
  let chunkLength = 0;
  const flush = () => {
    hash.update(chunks.join(""));
    chunks = [];
    chunkLength = 0;
  };
  const append = (chunk) => {
    chunks.push(chunk);
    chunkLength += chunk.length;
    if (chunkLength >= 32768)
      flush();
  };
  const write = (item) => {
    if (Array.isArray(item)) {
      append("[");
      for (let index = 0; index < item.length; index++) {
        if (index)
          append(",");
        write(item[index]);
      }
      append("]");
      return true;
    }
    if (item && typeof item === "object") {
      const entries = Object.entries(item);
      const signature = JSON.stringify(entries.map(([key]) => key));
      let orderedKeys = keyOrderCache.get(signature);
      if (!orderedKeys) {
        orderedKeys = entries.map(([key]) => key).sort((left, right) => left.localeCompare(right, "zh"));
        if (keyOrderCache.size < 256)
          keyOrderCache.set(signature, orderedKeys);
      }
      const values = new Map(entries);
      append("{");
      orderedKeys.forEach((key, index) => {
        if (index)
          append(",");
        append(`${JSON.stringify(key)}:`);
        if (!write(values.get(key)))
          append("undefined");
      });
      append("}");
      return true;
    }
    const serialized = JSON.stringify(item);
    if (serialized === void 0)
      return false;
    append(serialized);
    return true;
  };
  if (!write(value))
    throw new Error(`canonicalJson cannot serialize ${typeof value}`);
  flush();
  return `sha256:${hash.digest("hex")}`;
}

// core/datasec-policy.ts
var CREDENTIAL_RULES = ["api_key", "password", "jwt", "private_key"];
var MAX_RULE_FILE_BYTES = 256e3;
var MAX_RULE_COUNT = 100;
function readTrustedRuleFile(path) {
  let fd;
  try {
    if (!path || !isAbsolute(path)) throw new Error("datasec rule file must be an absolute path");
    const noFollow = constants3.O_NOFOLLOW;
    if (noFollow === void 0) {
      if (lstatSync4(path).isSymbolicLink()) throw new Error("datasec rule file is not trusted");
    }
    fd = openSync4(path, constants3.O_RDONLY | (noFollow ?? 0));
    const before = fstatSync3(fd);
    const posix = process.platform !== "win32";
    if (!before.isFile() || before.size < 2 || before.size > MAX_RULE_FILE_BYTES || posix && (before.mode & 18) !== 0 || posix && typeof process.getuid === "function" && before.uid !== process.getuid()) throw new Error("datasec rule file is not trusted");
    const content = readFileSync3(fd, "utf8");
    const after = fstatSync3(fd);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("datasec rule file changed while reading");
    const parsed = JSON.parse(content);
    if (!Array.isArray(parsed) || !parsed.length || parsed.length > MAX_RULE_COUNT || parsed.some((rule) => !rule || typeof rule !== "object" || Array.isArray(rule))) throw new Error("datasec rule file must be a non-empty array of rules");
    return parsed;
  } finally {
    if (fd !== void 0) closeSync4(fd);
  }
}
function resolveDatasecPolicy(input = {}) {
  const env = input.env ?? {};
  const readRuleFile = input.readRuleFile ?? readTrustedRuleFile;
  const mode = input.datasec?.mode ?? "silent";
  const policy = resolveRules(input, env, readRuleFile, mode);
  if (input.allRules) return withCredentials(policy, true);
  return input.includeCredentials ? withCredentials(policy, false) : policy;
}
function resolveRules(input, env, readRuleFile, mode) {
  const custom = env.CRAFT_DATASEC_RULES;
  if (custom !== void 0 && custom !== "") return freeze(readRuleFile(custom), mode, "custom");
  const envNames = env.CRAFT_DATASEC_ENABLE_RULES;
  if (envNames !== void 0) return freeze(enabledBuiltinRules(envNames), mode, "environment");
  const names = input.datasec?.rules ?? [];
  if (names.length) return freeze(enabledBuiltinRules(names.join(",")), mode, "settings");
  return freeze(DEFAULT_RULES, mode, "default");
}
function withCredentials(policy, all) {
  const rules = policy.rules.map((rule) => all || CREDENTIAL_RULES.includes(rule.name) ? { ...rule, enabled: true } : rule);
  return freeze(rules, policy.mode, policy.source);
}
function freeze(rules, mode, source) {
  const enabled = enabledRuleNames(rules);
  if (!enabled.length) throw new Error("datasec policy enables no rules");
  return Object.freeze({
    rules: Object.freeze(rules.map((rule) => Object.freeze({ ...rule }))),
    enabled: Object.freeze(enabled),
    mode,
    source,
    digest: stableDigest({ schema: "craft.datasec-policy.v1", rules: rules.map((rule) => ({ ...rule })) })
  });
}

// bin/craft-datasec-hook.ts
var EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "SessionEnd"];
function resolveMode(env, readSettings) {
  const fromEnv = env.CRAFT_DATASEC_MODE;
  if (fromEnv !== void 0) return MODES.includes(fromEnv) ? fromEnv : "silent";
  try {
    const mode = readSettings()?.datasec?.mode;
    return typeof mode === "string" && MODES.includes(mode) ? mode : "silent";
  } catch {
    return "silent";
  }
}
function resolvePolicy(env, readSettings) {
  const datasec = (() => {
    try {
      return readSettings()?.datasec;
    } catch {
      return void 0;
    }
  })();
  const policy = resolveDatasecPolicy({ datasec, env });
  const mode = resolveMode(env, readSettings);
  return { rules: policy.rules, mode };
}
function runDataSecHookCli(args, raw, env = process.env, onTiming, readSettings) {
  const [host, event] = args;
  if (!["claude", "codex"].includes(host) || !EVENTS.includes(event)) {
    return { exitCode: 2, stderr: "craft-datasec: expected <claude|codex> <PreToolUse|PostToolUse|UserPromptSubmit|SessionEnd>\n" };
  }
  let input = {};
  try {
    const parseStarted = performance.now();
    input = JSON.parse(raw);
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid event");
    onTiming?.("input_parse_ms", performance.now() - parseStarted);
    const rulesStarted = performance.now();
    const { rules, mode: policyMode } = resolvePolicy(env, readSettings ?? (() => void 0));
    const mode = event === "SessionEnd" ? "silent" : policyMode;
    onTiming?.("rules_load_ms", performance.now() - rulesStarted);
    const root = env.CRAFT_DATASEC_DIR ?? join5(homedir2(), ".craft-datasec");
    const handlerStarted = performance.now();
    let output;
    try {
      output = handleHook(host, event, input, root, rules, mode);
    } finally {
      onTiming?.("handler_ms", performance.now() - handlerStarted);
    }
    return { exitCode: 0, stdout: `${JSON.stringify(output)}
` };
  } catch {
    const fallback = event === "PostToolUse" ? { ...hidden(host, FAILURE, blankResult(input?.tool_response ?? null)), ...host === "claude" ? { continue: false, stopReason: FAILURE } : {} } : handleHook(host, event, {}, "", [], "silent");
    return { exitCode: 0, stdout: `${JSON.stringify(fallback)}
` };
  }
}
function runIfInvoked(argv1, modulePath, run) {
  return argv1 && resolve3(argv1) === resolve3(modulePath) ? run() : null;
}
async function runIfInvokedAsync(argv1, modulePath, run) {
  return argv1 && resolve3(argv1) === resolve3(modulePath) ? run() : null;
}
function readStdinBounded(stream, deadlineMs, now = () => Date.now()) {
  return new Promise((settle) => {
    const chunks = [];
    const started = now();
    let done = false;
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.removeListener("data", onData);
      stream.removeListener("end", onEnd);
      if (timedOut) stream.destroy?.();
      settle({ text: Buffer.concat(chunks).toString("utf8"), timedOut });
    };
    const onData = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    };
    const onEnd = () => finish(false);
    const timer = setTimeout(() => finish(true), Math.max(0, deadlineMs - (now() - started)));
    timer.unref?.();
    stream.on("data", onData);
    stream.once("end", onEnd);
    stream.once("error", onEnd);
    stream.resume?.();
  });
}
function writeCliResult(result2, stdout, stderr) {
  if (!result2) return;
  if (result2.stderr) stderr.write(result2.stderr);
  if (result2.stdout) stdout.write(result2.stdout);
  process.exitCode = result2.exitCode;
}
var diagnostic;
var inputReadMs = 0;
var inputBytes = 0;
var inputTimedOut = false;
var timings = {};
var HOOK_STDIN_DEADLINE_MS = (() => {
  const configured = Number(process.env.CRAFT_DATASEC_STDIN_DEADLINE_MS);
  return Number.isFinite(configured) && configured >= 0 && configured <= 1e4 ? configured : 2e3;
})();
function readDatasecSettings() {
  try {
    return JSON.parse(readFileSync4(craftPaths().settingsFile, "utf8"));
  } catch {
    return void 0;
  }
}
var result = await runIfInvokedAsync(process.argv[1], fileURLToPath(import.meta.url), async () => {
  const args = process.argv.slice(2), [host, event] = args;
  if (!(host === "claude" || host === "codex") || !EVENTS.includes(event)) {
    return runDataSecHookCli(args, (await readStdinBounded(process.stdin, HOOK_STDIN_DEADLINE_MS)).text);
  }
  try {
    diagnostic = beginHookRuntimeDiagnostic({ data_root: craftPaths().root, request_id: randomUUID(), member: "datasec", event, host });
  } catch {
  }
  const readStarted = performance.now();
  const { text: raw, timedOut } = await readStdinBounded(process.stdin, HOOK_STDIN_DEADLINE_MS);
  inputTimedOut = timedOut;
  inputReadMs = performance.now() - readStarted;
  inputBytes = Buffer.byteLength(raw);
  return runDataSecHookCli(args, raw, process.env, (stage, durationMs) => {
    timings[stage] = durationMs;
  }, readDatasecSettings);
});
var outputStarted = performance.now();
writeCliResult(result, process.stdout, process.stderr);
diagnostic?.finish({
  process_elapsed_ms: process.uptime() * 1e3,
  input_read_ms: inputReadMs,
  input_bytes: inputBytes,
  input_parse_ms: timings.input_parse_ms,
  rules_load_ms: timings.rules_load_ms,
  handler_ms: timings.handler_ms,
  output_write_ms: performance.now() - outputStarted,
  outcome: "completed",
  ...inputTimedOut ? { error_code: "HOOK_STDIN_TIMEOUT" } : {}
});
export {
  readStdinBounded,
  resolveMode,
  runDataSecHookCli,
  runIfInvoked,
  runIfInvokedAsync,
  writeCliResult
};
