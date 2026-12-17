#!/usr/bin/env node

// craft-super-code/scripts/craft-review.mjs
import { spawnSync } from "node:child_process";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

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

// ../craft-common/craft-common-base/dist/trace.js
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

// ../craft-common/craft-common-settings/dist/settings-source.js
import { existsSync as existsSync8, readFileSync as readFileSync6 } from "node:fs";
import { readFile as readFile2 } from "node:fs/promises";

// ../craft-common/craft-common-store-local/dist/store.js
import { closeSync as closeSync3, constants as constants3, existsSync as existsSync7, fstatSync as fstatSync3, fsyncSync as fsyncSync3, lstatSync as lstatSync6, mkdirSync as mkdirSync7, openSync as openSync3, readFileSync as readFileSync5, readdirSync as readdirSync2, realpathSync as realpathSync2, renameSync as renameSync2, statSync as statSync2, unlinkSync as unlinkSync4, writeFileSync as writeFileSync4 } from "node:fs";
import { createHash as createHash6, randomUUID as randomUUID4 } from "node:crypto";
import { backup, DatabaseSync as DatabaseSync4 } from "node:sqlite";
import { performance as performance2 } from "node:perf_hooks";
import { AsyncLocalStorage } from "node:async_hooks";

// ../craft-common/craft-common-store-local/dist/store-migrations.js
import { copyFileSync, existsSync as existsSync2 } from "node:fs";
import { mkdirSync } from "node:fs";
import { basename, join as join2 } from "node:path";

// ../craft-common/craft-common-store-local/dist/paths.js
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises";
import { appendFileSync, closeSync, constants, existsSync as existsSync3, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync as mkdirSync2, openSync, readFileSync as readFileSync2, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename as basename2, dirname, join as join3, resolve } from "node:path";
async function renamePrivateJsonWithRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = error.code;
      if (attempt >= 20 || code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")
        throw error;
      await new Promise((resolve5) => setTimeout(resolve5, 20));
    }
  }
}
async function atomicPrivateJson(path3, value, platform = process.platform) {
  const content = `${JSON.stringify(value, null, 2)}
`;
  await mkdir(dirname(path3), { recursive: true });
  const temporary = `${path3}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await open(temporary, "wx", 384);
  try {
    try {
      await handle.writeFile(content, "utf8");
    } catch (writeError) {
      try {
        await handle.close();
      } catch (closeError) {
        throw new AggregateError([writeError, closeError], "Private JSON write and handle close failed");
      }
      throw writeError;
    }
    await handle.close();
    await renamePrivateJsonWithRetry(temporary, path3);
  } catch (error) {
    try {
      await unlink(temporary);
    } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT")
        throw new AggregateError([error, cleanupError], "Private JSON write failed and staging cleanup requires reconciliation");
    }
    throw error;
  }
  if (platform !== "win32")
    await chmod(path3, 384);
}

// ../craft-common/craft-common-store-local/dist/content-store.js
import { createHash as createHash2, randomUUID as randomUUID2 } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync as existsSync4, linkSync as linkSync2, lstatSync as lstatSync2, mkdirSync as mkdirSync3, readFileSync as readFileSync3, readdirSync, renameSync, unlinkSync as unlinkSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { dirname as dirname2, isAbsolute, join as join4, relative, resolve as resolve2, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

// ../craft-common/craft-common-store-local/dist/record-files.js
import { createHash as createHash3, randomUUID as randomUUID3 } from "node:crypto";
import { closeSync as closeSync2, constants as constants2, fstatSync as fstatSync2, fsyncSync as fsyncSync2, linkSync as linkSync3, lstatSync as lstatSync3, mkdirSync as mkdirSync4, openSync as openSync2, readFileSync as readFileSync4, readSync, unlinkSync as unlinkSync3, writeFileSync as writeFileSync3 } from "node:fs";
import { dirname as dirname3, isAbsolute as isAbsolute2, join as join5, relative as relative2, resolve as resolve3, sep as sep2 } from "node:path";
var KIND_FIELDS = new Map(Object.entries({
  experience_procedure: ["lifecycle"],
  knowledge_claim: ["document_id", "claim_id"],
  knowledge_document: ["document_id"],
  memory_confirmation: ["memory_id", "memory_version"],
  memory_observation: ["observed_at_ms", "source_session_id"],
  codex_hook_signal: ["turn_id", "observed_at_ms"],
  context_ephemeral_index: ["turn_id"],
  context_resume_snapshot: ["turn_id"],
  trace: ["last_event_at", "started_at"],
  trace_event: ["trace_id", "sequence"],
  trace_feedback: ["trace_id"],
  telemetry_event: ["trace_id"],
  workbench_message_queue: ["link_id", "state", "sequence"],
  workbench_agent_session_link: ["workspace"],
  scope_alias: ["alias_kind", "alias", "alias_digest", "identity_digest", "root_path", "canonical_root_path"],
  project_identity: ["identity_digest", "project_kind", "remote_digest", "local_path_alias", "root_path", "canonical_root_path"],
  event: ["transition_id"]
}));
var PROSE_FIELDS = new Map(Object.entries({
  craft_note: ["text"],
  craft_notes_location: ["description"],
  device: ["device_note", "note", "description"],
  program_memory_candidate: ["statement"],
  task: ["prompt", "description", "goal"],
  evidence: ["claim"],
  knowledge_claim: ["content"],
  knowledge_document: ["content", "body"],
  wiki_page: ["body"],
  memory_candidate: ["content"],
  memory_ledger: ["content"],
  episodic_memory: ["content"],
  semantic_memory: ["content"]
}));

// ../craft-common/craft-common-store-local/dist/trace-shards.js
import { createHash as createHash4 } from "node:crypto";
import { existsSync as existsSync5, lstatSync as lstatSync4, mkdirSync as mkdirSync5 } from "node:fs";
import { dirname as dirname4, join as join6 } from "node:path";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
var TRACE_KINDS = /* @__PURE__ */ new Set(["trace", "trace_event", "trace_feedback", "telemetry_event", "trace_archive"]);
var TRACE_SHARDED_KINDS = /* @__PURE__ */ new Set([...TRACE_KINDS, "codex_hook_turn", "codex_hook_signal", "context_hook_session"]);

// ../craft-common/craft-common-store-local/dist/codebase-shards.js
import { createHash as createHash5 } from "node:crypto";
import { existsSync as existsSync6, lstatSync as lstatSync5, mkdirSync as mkdirSync6 } from "node:fs";
import { dirname as dirname5, join as join7 } from "node:path";
import { DatabaseSync as DatabaseSync3 } from "node:sqlite";

// ../craft-common/craft-common-store-local/dist/store.js
import { dirname as dirname6, isAbsolute as isAbsolute3, join as join8, parse, relative as relative3, resolve as resolve4, sep as sep3 } from "node:path";
var contextLockBudget = new AsyncLocalStorage();
var projectFenceTransaction = new AsyncLocalStorage();

// ../craft-common/craft-common-settings/dist/settings-source.js
var LocalJsonSettingsSource = class {
  file;
  constructor(file) {
    this.file = file;
  }
  async load() {
    if (!existsSync8(this.file))
      return {};
    return JSON.parse((await readFile2(this.file, "utf8")).replace(/^﻿/u, ""));
  }
  async save(value) {
    await atomicPrivateJson(this.file, value);
  }
  loadSync() {
    if (!existsSync8(this.file))
      return {};
    try {
      return JSON.parse(readFileSync6(this.file, "utf8").replace(/^﻿/u, ""));
    } catch {
      return {};
    }
  }
};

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

// craft-super-code/scripts/craft-review.mjs
var REVIEW_REDACTION_RULES = enabledBuiltinRules("phone,email,api_key,password,jwt,private_key");
function redactOutboundText(input) {
  const sanitizer = new Sanitizer(REVIEW_REDACTION_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  return { text: sanitizer.text(input), count: sanitizer.count };
}
var DEFAULT_MAX_DIFF_BYTES = 48e3;
var HIGH_RISK_SYSTEM_PROMPT = [
  "You are an isolated high-risk code reviewer with zero conversation history.",
  "ONLY report concrete bugs in these 5 high-risk categories:",
  "1. Null/empty/boundary omissions",
  "2. Unclosed resources, connections, streams, or handles",
  "3. Concurrency races, lock ordering, or non-atomic state transitions",
  "4. Swallowed or silenced exceptions/errors",
  "5. Breaking backward compatibility of existing public APIs/contracts",
  "STRICT NEGATIVE LIST: NEVER comment on variable naming taste, blank lines, formatting, comment style, or subjective refactors.",
  "If none of the 5 high-risk defects exist, reply with the exact single word: LGTM"
].join("\n");
function parseReviewArgs(argv) {
  const args = {
    root: process.cwd(),
    base: null,
    staged: false,
    req: "",
    model: null,
    dryRun: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") args.root = argv[++i] || "";
    else if (arg === "--base") args.base = argv[++i] || "";
    else if (arg === "--staged") args.staged = true;
    else if (arg === "--req") args.req = argv[++i] || "";
    else if (arg === "--model") args.model = argv[++i] || "";
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  return args;
}
function extractSignaturesFromDiff(diffText) {
  const signatures = /* @__PURE__ */ new Set();
  const sigRe = /^\+?\s*(?:export\s+)?(?:public|private|protected|async|static|func|def|function|class|interface|type|record|enum)\b[^\n{;]{3,140}/u;
  for (const line of String(diffText || "").split("\n")) {
    const hunk = line.match(/^@@ [^@]+ @@\s*(.+)$/u);
    if (hunk && hunk[1].trim()) {
      signatures.add(hunk[1].trim());
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++") && sigRe.test(line)) {
      signatures.add(line.slice(1).trim());
    }
  }
  return [...signatures].slice(0, 30);
}
function collectUnifiedDiff(repoRoot, options = {}) {
  const gitArgs = ["diff", "--unified=5"];
  if (options.staged) gitArgs.push("--staged");
  else if (options.base) gitArgs.push(`${options.base}...HEAD`);
  const res = spawnSync("git", gitArgs, {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? "/dev/null" }
  });
  if (res.error || res.status !== 0) {
    throw new Error(`git diff failed: ${(res.stderr || res.error?.message || "unknown error").trim()}`);
  }
  return res.stdout || "";
}
function buildReviewPacket({ diff, requirement, maxDiffBytes = DEFAULT_MAX_DIFF_BYTES }) {
  const rawDiff = String(diff || "");
  const truncated = Buffer.byteLength(rawDiff, "utf8") > maxDiffBytes;
  const boundedDiff = truncated ? `${rawDiff.slice(0, maxDiffBytes)}
... [diff truncated at ${maxDiffBytes} bytes]` : rawDiff;
  const signatures = extractSignaturesFromDiff(boundedDiff);
  const reqSummary = String(requirement || "").trim().split(/\r?\n/u).slice(0, 5).join("\n");
  const rawUserPrompt = [
    "### Requirement (3-5 lines)",
    reqSummary || "(not provided)",
    "",
    "### Core Signatures",
    signatures.length > 0 ? signatures.map((s) => `- ${s}`).join("\n") : "(none detected)",
    "",
    "### Unified Diff (--unified=5)",
    boundedDiff
  ].join("\n");
  const redacted = redactOutboundText(rawUserPrompt);
  return {
    systemPrompt: HIGH_RISK_SYSTEM_PROMPT,
    userPrompt: redacted.text,
    redactionCount: redacted.count,
    signatures,
    truncated
  };
}
function resolveReviewModel(repoRoot, requestedModel, env = process.env) {
  const craftCfg = loadCraftConfig(repoRoot).review;
  const baseUrl = env.CRAFT_REVIEW_BASE_URL || craftCfg.baseUrl;
  const model = requestedModel || env.CRAFT_REVIEW_MODEL || craftCfg.model;
  const protocol = env.CRAFT_REVIEW_PROTOCOL === "anthropic" || craftCfg.protocol === "anthropic" ? "anthropic" : "openai-compatible";
  const apiKeyEnv = env.CRAFT_REVIEW_API_KEY_ENV || craftCfg.apiKeyEnv || (protocol === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY");
  if (baseUrl && model) {
    return { protocol, baseUrl: baseUrl.replace(/\/+$/u, ""), model, apiKeyEnv, apiKey: env[apiKeyEnv] || "" };
  }
  const settings = new LocalJsonSettingsSource().read();
  const list = Array.isArray(settings?.models) ? settings.models : [];
  const chosen = (requestedModel ? list.find((m) => m.id === requestedModel || m.model === requestedModel) : null) || list[0];
  if (chosen && chosen.baseUrl && chosen.model) {
    const keyEnv = chosen.apiKeyEnv || apiKeyEnv;
    return {
      protocol: chosen.protocol === "anthropic" ? "anthropic" : "openai-compatible",
      baseUrl: String(chosen.baseUrl).replace(/\/+$/u, ""),
      model: String(chosen.model),
      apiKeyEnv: keyEnv,
      apiKey: chosen.apiKey || env[keyEnv] || ""
    };
  }
  return null;
}
async function defaultTransport(endpoint, packet) {
  const isAnthropic = endpoint.protocol === "anthropic";
  const url = isAnthropic ? `${endpoint.baseUrl}/v1/messages` : `${endpoint.baseUrl}/chat/completions`;
  const headers = isAnthropic ? { "content-type": "application/json", "x-api-key": endpoint.apiKey, "anthropic-version": "2023-06-01" } : { "content-type": "application/json", ...endpoint.apiKey ? { authorization: `Bearer ${endpoint.apiKey}` } : {} };
  const body = isAnthropic ? { model: endpoint.model, max_tokens: 1024, system: packet.systemPrompt, messages: [{ role: "user", content: packet.userPrompt }] } : { model: endpoint.model, temperature: 0, messages: [{ role: "system", content: packet.systemPrompt }, { role: "user", content: packet.userPrompt }] };
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`review API HTTP ${res.status}`);
  const data = await res.json();
  if (isAnthropic) return String(data?.content?.[0]?.text || "").trim();
  return String(data?.choices?.[0]?.message?.content || "").trim();
}
async function runReview(options, deps = {}) {
  const started = performance.now();
  const repoRoot = path2.resolve(options.root);
  const diff = deps.diff !== void 0 ? deps.diff : collectUnifiedDiff(repoRoot, options);
  const diffLines = diff ? diff.split("\n").length : 0;
  if (!diff.trim()) {
    recordTrace({ plugin: "craft-super-code", cmd: "review", outcome: "skipped", durationMs: performance.now() - started, repoRoot, metrics: { diff_lines: 0, verdict: "LGTM" } });
    return { exitCode: 0, verdict: "LGTM", text: "LGTM (empty diff)", redactionCount: 0 };
  }
  const craftCfg = loadCraftConfig(repoRoot).review;
  const packet = buildReviewPacket({
    diff,
    requirement: options.req,
    maxDiffBytes: craftCfg.maxDiffBytes ?? DEFAULT_MAX_DIFF_BYTES
  });
  if (options.dryRun) {
    recordTrace({
      plugin: "craft-super-code",
      cmd: "review",
      outcome: "ok",
      durationMs: performance.now() - started,
      repoRoot,
      metrics: { diff_lines: diffLines, redaction_count: packet.redactionCount, truncated: packet.truncated, dry_run: true, verdict: "DRY_RUN" }
    });
    return {
      exitCode: 0,
      verdict: "DRY_RUN",
      redactionCount: packet.redactionCount,
      signatures: packet.signatures,
      text: `${packet.systemPrompt}

---
${packet.userPrompt}`
    };
  }
  const endpoint = deps.endpoint !== void 0 ? deps.endpoint : resolveReviewModel(repoRoot, options.model);
  if (!endpoint) {
    recordTrace({
      plugin: "craft-super-code",
      cmd: "review",
      outcome: "error",
      durationMs: performance.now() - started,
      repoRoot,
      metrics: { diff_lines: diffLines, verdict: "UNCONFIGURED" }
    });
    return {
      exitCode: 2,
      verdict: "UNCONFIGURED",
      redactionCount: packet.redactionCount,
      text: "craft-review: no review model configured (.craft/config.yaml review.* or ~/.craft_data/settings.json)"
    };
  }
  const transport = deps.transport ?? defaultTransport;
  const reply = await transport(endpoint, packet);
  const isLgtm = /^LGTM\b/u.test(reply.trim());
  recordTrace({
    plugin: "craft-super-code",
    cmd: "review",
    outcome: isLgtm ? "ok" : "fail",
    durationMs: performance.now() - started,
    repoRoot,
    metrics: {
      diff_lines: diffLines,
      redaction_count: packet.redactionCount,
      truncated: packet.truncated,
      model: endpoint.model,
      verdict: isLgtm ? "LGTM" : "FINDINGS"
    }
  });
  return {
    exitCode: isLgtm ? 0 : 1,
    verdict: isLgtm ? "LGTM" : "FINDINGS",
    model: endpoint.model,
    redactionCount: packet.redactionCount,
    text: reply.trim() || "LGTM"
  };
}
async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseReviewArgs(argv);
  } catch (error) {
    process.stderr.write(`craft-review: ${error.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-review [--root DIR] [--base REF|--staged] [--req TEXT] [--model ID] [--dry-run] [--json]\n");
    return 0;
  }
  const result = await runReview(options);
  process.stdout.write(`${options.json ? JSON.stringify(result, null, 2) : result.text}
`);
  return result.exitCode;
}
var invokedDirectly = Boolean(process.argv[1]) && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = await main();
}
export {
  DEFAULT_MAX_DIFF_BYTES,
  HIGH_RISK_SYSTEM_PROMPT,
  buildReviewPacket,
  collectUnifiedDiff,
  extractSignaturesFromDiff,
  main,
  parseReviewArgs,
  resolveReviewModel,
  runReview
};
