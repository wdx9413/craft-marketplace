#!/usr/bin/env node

// craft-super-code/scripts/craft-review.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash9 } from "node:crypto";
import fs2 from "node:fs";
import { homedir as homedir2, tmpdir } from "node:os";

// ../craft-common/craft-common-base/dist/digest.js
import { createHash } from "node:crypto";

// ../craft-common/craft-common-base/dist/model-compat.js
function normalizeModelPricing(value) {
  if (value === void 0)
    return void 0;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("model pricing must be an object");
  const raw = value;
  if (typeof raw.version !== "string" || !raw.version.trim())
    throw new Error("model pricing version is required");
  const pricing = { version: raw.version.trim(), input_usd_per_million: raw.input_usd_per_million, output_usd_per_million: raw.output_usd_per_million };
  if (raw.cached_input_usd_per_million !== void 0)
    pricing.cached_input_usd_per_million = raw.cached_input_usd_per_million;
  for (const [key, rate] of Object.entries(pricing))
    if (key !== "version" && (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0))
      throw new Error("model pricing rates must be non-negative finite numbers");
  return pricing;
}
function isLoopbackBaseUrl(value) {
  try {
    const host = new URL(value).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

// ../craft-common/craft-common-settings/dist/model-config.js
function text(value, name, fallback) {
  if (value === void 0)
    return fallback;
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${name} must be a non-empty string`);
  return value.trim();
}
function httpUrl(value, name, fallback) {
  if (value === void 0)
    return fallback;
  const raw = text(value, name, fallback);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be a valid HTTP(S) URL`);
  }
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error(`${name} must be http or https`);
  return raw.replace(/\/+$/u, "");
}
function normalizeModelConfigs(value) {
  if (value === void 0 || value === null)
    return [];
  if (!Array.isArray(value))
    throw new Error("models must be an array");
  const seen = /* @__PURE__ */ new Set();
  return value.map(function(item, index) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error(`models[${index}] must be an object`);
    const entry = item;
    const id = text(entry.id, `models[${index}].id`, `model-${index}`);
    if (seen.has(id))
      throw new Error(`Duplicate model id: ${id}`);
    seen.add(id);
    const protocol = text(entry.protocol, `models[${index}].protocol`, "openai-compatible");
    if (protocol !== "openai-compatible" && protocol !== "anthropic")
      throw new Error(`models[${index}].protocol must be openai-compatible or anthropic`);
    const supportsTools = entry.supportsTools === void 0 ? true : Boolean(entry.supportsTools);
    const baseUrl = httpUrl(entry.baseUrl, `models[${index}].baseUrl`, "https://api.openai.com/v1");
    const apiKey = entry.apiKey === void 0 ? void 0 : text(entry.apiKey, `models[${index}].apiKey`, "");
    if (apiKey !== void 0 && !isLoopbackBaseUrl(baseUrl))
      throw new Error(`models[${index}].apiKey is only allowed for a loopback baseUrl; use apiKeyEnv instead`);
    return {
      id,
      name: text(entry.name, `models[${index}].name`, id),
      protocol,
      baseUrl,
      model: text(entry.model, `models[${index}].model`, "gpt-4o-mini"),
      apiKeyEnv: text(entry.apiKeyEnv, `models[${index}].apiKeyEnv`, "CRAFT_API_KEY"),
      supportsTools,
      ...entry.pricing === void 0 ? {} : { pricing: normalizeModelPricing(entry.pricing) },
      ...apiKey === void 0 ? {} : { apiKey }
    };
  });
}

// craft-super-code/scripts/craft-review.mjs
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
function parseSimpleYaml(text2) {
  const lines = text2.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
import { createHash as createHash7, randomUUID as randomUUID4 } from "node:crypto";
import { backup, DatabaseSync as DatabaseSync4 } from "node:sqlite";
import { performance as performance2 } from "node:perf_hooks";
import { AsyncLocalStorage } from "node:async_hooks";

// ../craft-common/craft-common-store-local/dist/store-migrations.js
import { copyFileSync, existsSync as existsSync2 } from "node:fs";
import { mkdirSync } from "node:fs";
import { basename, join as join2 } from "node:path";

// ../craft-common/craft-common-store-local/dist/paths.js
import { createHash as createHash2, randomUUID } from "node:crypto";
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
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync as existsSync4, linkSync as linkSync2, lstatSync as lstatSync2, mkdirSync as mkdirSync3, readFileSync as readFileSync3, readdirSync, renameSync, unlinkSync as unlinkSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { dirname as dirname2, isAbsolute, join as join4, relative, resolve as resolve2, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

// ../craft-common/craft-common-store-local/dist/record-files.js
import { createHash as createHash4, randomUUID as randomUUID3 } from "node:crypto";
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
import { createHash as createHash5 } from "node:crypto";
import { existsSync as existsSync5, lstatSync as lstatSync4, mkdirSync as mkdirSync5 } from "node:fs";
import { dirname as dirname4, join as join6 } from "node:path";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
var TRACE_KINDS = /* @__PURE__ */ new Set(["trace", "trace_event", "trace_feedback", "telemetry_event", "trace_archive"]);
var TRACE_SHARDED_KINDS = /* @__PURE__ */ new Set([...TRACE_KINDS, "codex_hook_turn", "codex_hook_signal", "context_hook_session"]);

// ../craft-common/craft-common-store-local/dist/codebase-shards.js
import { createHash as createHash6 } from "node:crypto";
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
function fold(text2) {
  return text2.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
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
  text(text2) {
    if (text2.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    const subject = FULLWIDTH.test(text2) ? fold(text2) : text2;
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
      const value = text2.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name !== "email" && this.bypass?.(match.name, value))
        continue;
      const replacement = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text2.slice(end, match.start) + replacement;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text2.slice(end);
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

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash8 } from "node:crypto";
function computeWorkspaceDiffFingerprint(root) {
  const status = spawnSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (status.status !== 0) return null;
  const changed = status.stdout.split(/\r?\n/u).filter((line) => line.length >= 4).filter((line) => !/^(?:\.craft|\.super-code|\.scratch)\//u.test(line.slice(3).trim()));
  if (changed.length === 0) return null;
  const diff = spawnSync("git", ["diff", "HEAD", "--unified=0"], {
    cwd: root,
    encoding: "utf8",
    timeout: 5e3,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  return createHash8("sha256").update(changed.join("\n")).update("\0").update(diff.stdout || "").digest("hex").slice(0, 16);
}

// craft-super-code/scripts/craft-review.mjs
var VALID_BACKENDS = /* @__PURE__ */ new Set(["auto", "api", "codex", "claude"]);
var VALID_VERDICTS = /* @__PURE__ */ new Set(["LGTM", "FINDINGS"]);
var NON_CODE_FILE_RE = /(?:^|\/)(?:tests?|__tests__|docs?)\/|(?:\.test\.|\.spec\.|Test\.java|_test\.py|_test\.go|\.md)$/iu;
var MAX_AUTO_CHUNKS = 4;
var CLI_REVIEW_TIMEOUT_MS = 18e4;
function splitDiffByFile(diffText) {
  const sections = [];
  let current = null;
  for (const line of String(diffText || "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      if (current) sections.push({ file: current.file, content: current.lines.join("\n") });
      const m = line.match(/b\/(.+)$/u);
      current = { file: m ? m[1] : line, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push({ file: current.file, content: current.lines.join("\n") });
  return sections;
}
function filterDiffFiles(diffText, { files = [], codeOnly = false } = {}) {
  if (files.length === 0 && !codeOnly) return diffText;
  const sections = splitDiffByFile(diffText);
  if (sections.length === 0) return diffText;
  const allowSet = files.length > 0 ? new Set(files) : null;
  return sections.filter((sec) => {
    if (allowSet && !allowSet.has(sec.file)) return false;
    if (codeOnly && NON_CODE_FILE_RE.test(sec.file)) return false;
    return true;
  }).map((sec) => sec.content).join("\n");
}
function chunkDiffByFiles(diffText, maxDiffBytes = DEFAULT_MAX_DIFF_BYTES, maxChunks = MAX_AUTO_CHUNKS) {
  if (Buffer.byteLength(diffText, "utf8") <= maxDiffBytes) return [diffText];
  const sections = splitDiffByFile(diffText);
  if (sections.length < 2) return null;
  const chunks = [];
  let current = [];
  let currentBytes = 0;
  for (const sec of sections) {
    const secBytes = Buffer.byteLength(sec.content, "utf8");
    if (secBytes > maxDiffBytes) return null;
    if (current.length > 0 && currentBytes + secBytes + 1 > maxDiffBytes) {
      chunks.push(current.join("\n"));
      current = [sec.content];
      currentBytes = secBytes;
    } else {
      current.push(sec.content);
      currentBytes += secBytes + (current.length > 1 ? 1 : 0);
    }
  }
  if (current.length > 0) chunks.push(current.join("\n"));
  return chunks.length <= maxChunks ? chunks : null;
}
function persistReviewOutcome(repoRoot, outcome) {
  const dir = path2.join(repoRoot, ".craft", "tmp");
  fs2.mkdirSync(dir, { recursive: true });
  const receipt = { schema: "super-code.review.v1", at: (/* @__PURE__ */ new Date()).toISOString(), ...outcome };
  fs2.writeFileSync(path2.join(dir, "review-last.json"), `${JSON.stringify(receipt, null, 2)}
`, "utf8");
  return receipt;
}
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
    impact: "",
    contextFile: null,
    model: null,
    backend: "auto",
    files: [],
    codeOnly: false,
    recordVerdict: null,
    summary: "",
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
    else if (arg === "--impact") args.impact = argv[++i];
    else if (arg === "--context-file") args.contextFile = argv[++i];
    else if (arg === "--model") args.model = argv[++i] || "";
    else if (arg === "--backend") args.backend = argv[++i] || "";
    else if (arg === "--files") args.files = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--code-only") args.codeOnly = true;
    else if (arg === "--record-verdict") args.recordVerdict = String(argv[++i] || "").toUpperCase();
    else if (arg === "--summary") args.summary = argv[++i] || "";
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  if (args.staged && args.base) throw new Error("--base and --staged are mutually exclusive");
  if (!VALID_BACKENDS.has(args.backend)) throw new Error(`invalid --backend: ${args.backend}`);
  if (args.recordVerdict !== null && !VALID_VERDICTS.has(args.recordVerdict)) {
    throw new Error(`invalid --record-verdict: ${args.recordVerdict}`);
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
  const res = spawnSync2("git", gitArgs, {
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
function buildReviewPacket({ diff, requirement, impact = "", maxDiffBytes = DEFAULT_MAX_DIFF_BYTES }) {
  const rawDiff = String(diff || "");
  const truncated = Buffer.byteLength(rawDiff, "utf8") > maxDiffBytes;
  const boundedDiff = truncated ? `${Buffer.from(rawDiff).subarray(0, maxDiffBytes).toString("utf8").replace(/\uFFFD$/u, "")}
... [diff truncated at ${maxDiffBytes} bytes]` : rawDiff;
  const signatures = extractSignaturesFromDiff(boundedDiff);
  const reqSummary = String(requirement || "").trim().split(/\r?\n/u).slice(0, 5).join("\n");
  const impactSummary = String(impact || "").trim().slice(0, 4e3);
  const sections = [
    "### Requirement (3-5 lines)",
    reqSummary || "(not provided)",
    "",
    "### Core Signatures",
    signatures.length > 0 ? signatures.map((s) => `- ${s}`).join("\n") : "(none detected)"
  ];
  if (impactSummary) {
    sections.push("", "### Caller Impact & Context", impactSummary);
  }
  sections.push("", "### Unified Diff (--unified=5)", boundedDiff);
  const rawUserPrompt = sections.join("\n");
  const redacted = redactOutboundText(rawUserPrompt);
  return {
    systemPrompt: HIGH_RISK_SYSTEM_PROMPT,
    userPrompt: redacted.text,
    redactionCount: redacted.count,
    signatures: signatures.map((signature) => redactOutboundText(signature).text),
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
  const file = path2.join(env.HOME || homedir2(), ".craft_data", "settings.json");
  const settings = new LocalJsonSettingsSource(file).loadSync();
  const list = Array.isArray(settings?.models) ? settings.models : [];
  if (!model && list.length !== 1) return null;
  const selected = model ? list.find((entry) => entry?.id === model || entry?.model === model) : list[0];
  if (selected?.baseUrl && selected.model) {
    const [chosen] = normalizeModelConfigs([selected]);
    return {
      protocol: chosen.protocol,
      baseUrl: chosen.baseUrl,
      model: chosen.model,
      apiKeyEnv: chosen.apiKeyEnv,
      apiKey: chosen.apiKey || env[chosen.apiKeyEnv] || ""
    };
  }
  return null;
}
function commandExists(cmd, platform = process.platform, execSyncFn = spawnSync2) {
  const probe = execSyncFn(platform === "win32" ? "where" : "which", [cmd], {
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return probe.status === 0;
}
function cliOutputSnippet(res) {
  return String(res.stderr ?? res.stdout ?? "").trim().slice(0, 200);
}
function resolveHostCliBackend(requestedBackend = "auto", env = process.env, hasCommand = commandExists) {
  if (requestedBackend === "api") return null;
  if (requestedBackend === "codex" || requestedBackend === "claude") {
    return hasCommand(requestedBackend) ? requestedBackend : null;
  }
  const order = env.CODEX_SANDBOX || env.CODEX_THREAD_ID ? ["claude", "codex"] : ["codex", "claude"];
  for (const candidate of order) {
    if (hasCommand(candidate)) return candidate;
  }
  return null;
}
function runHostCliTransport(backend, model, packet, repoRoot, execSyncFn = spawnSync2) {
  if (backend === "codex") {
    const outFile = path2.join(tmpdir(), `craft-review-codex-${process.pid}-${Date.now()}.txt`);
    const args2 = ["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "-o", outFile];
    if (model) args2.push("-m", model);
    args2.push("-");
    try {
      const res2 = execSyncFn("codex", args2, {
        cwd: repoRoot,
        input: `${packet.systemPrompt}

---
${packet.userPrompt}
`,
        encoding: "utf8",
        timeout: CLI_REVIEW_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true
      });
      if (res2.status !== 0) throw new Error(`codex exec failed (exit ${res2.status}): ${cliOutputSnippet(res2)}`);
      return fs2.existsSync(outFile) ? fs2.readFileSync(outFile, "utf8").trim() : String(res2.stdout ?? "").trim();
    } finally {
      if (fs2.existsSync(outFile)) fs2.rmSync(outFile, { force: true });
    }
  }
  const args = ["-p", "--no-session-persistence", "--tools", "", "--system-prompt", packet.systemPrompt];
  if (model) args.push("--model", model);
  const res = execSyncFn("claude", args, {
    cwd: repoRoot,
    input: packet.userPrompt,
    encoding: "utf8",
    timeout: CLI_REVIEW_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  if (res.status !== 0) throw new Error(`claude -p failed (exit ${res.status}): ${cliOutputSnippet(res)}`);
  return String(res.stdout ?? "").trim();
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
  if (options.recordVerdict) {
    const diffHash2 = computeWorkspaceDiffFingerprint(repoRoot) || createHash9("sha256").update(String(deps.diff || "")).digest("hex").slice(0, 16);
    const verdict2 = options.recordVerdict;
    const modelLabel2 = options.model || "subagent";
    const summary = options.summary || verdict2;
    persistReviewOutcome(repoRoot, { verdict: verdict2, model: modelLabel2, diffHash: diffHash2, summary });
    recordTrace({
      plugin: "craft-super-code",
      cmd: "review",
      outcome: verdict2 === "LGTM" ? "ok" : "fail",
      durationMs: performance.now() - started,
      repoRoot,
      metrics: { model: modelLabel2, verdict: verdict2, recorded: true }
    });
    return { exitCode: verdict2 === "LGTM" ? 0 : 1, verdict: verdict2, model: modelLabel2, diffHash: diffHash2, redactionCount: 0, text: summary };
  }
  const rawDiff = deps.diff !== void 0 ? deps.diff : collectUnifiedDiff(repoRoot, options);
  const diff = filterDiffFiles(rawDiff, { files: options.files || [], codeOnly: options.codeOnly === true });
  const diffLines = diff ? diff.split("\n").length : 0;
  if (!diff.trim()) {
    recordTrace({ plugin: "craft-super-code", cmd: "review", outcome: "skipped", durationMs: performance.now() - started, repoRoot, metrics: { diff_lines: 0, verdict: "EMPTY" } });
    return { exitCode: 2, verdict: "EMPTY", text: "craft-review: empty diff. Check --staged, --base or untracked files.", redactionCount: 0 };
  }
  const craftCfg = loadCraftConfig(repoRoot).review;
  const impactParts = [];
  if (options.impact) impactParts.push(options.impact);
  if (options.contextFile) {
    const ctxPath = path2.isAbsolute(options.contextFile) ? options.contextFile : path2.resolve(repoRoot, options.contextFile);
    if (!fs2.existsSync(ctxPath)) {
      return { exitCode: 2, verdict: "UNCONFIGURED", redactionCount: 0, text: `craft-review: context file not found: ${ctxPath}` };
    }
    impactParts.push(fs2.readFileSync(ctxPath, "utf8"));
  }
  const maxDiffBytes = craftCfg.maxDiffBytes ?? DEFAULT_MAX_DIFF_BYTES;
  const packet = buildReviewPacket({
    diff,
    requirement: options.req,
    impact: impactParts.join("\n"),
    maxDiffBytes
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
  const diffChunks = chunkDiffByFiles(diff, maxDiffBytes);
  if (!diffChunks) {
    recordTrace({ plugin: "craft-super-code", cmd: "review", outcome: "skipped", durationMs: performance.now() - started, repoRoot, metrics: { diff_lines: diffLines, verdict: "TRUNCATED" } });
    return { exitCode: 2, verdict: "TRUNCATED", text: "craft-review: diff exceeds max_diff_bytes (even after file-boundary chunking). Pass --code-only or --files <a,b> to scope.", redactionCount: packet.redactionCount };
  }
  const {
    transport = defaultTransport,
    cliRunner = runHostCliTransport,
    env = process.env,
    hasCommand = commandExists
  } = deps;
  const backendPref = options.backend || "auto";
  const endpoint = backendPref === "codex" || backendPref === "claude" ? null : deps.endpoint !== void 0 ? deps.endpoint : resolveReviewModel(repoRoot, options.model, env);
  const cliBackend = endpoint ? null : deps.cliBackend !== void 0 ? deps.cliBackend : resolveHostCliBackend(backendPref, env, hasCommand);
  if (!endpoint && !cliBackend) {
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
      text: "craft-review: no review model configured (.craft/config.yaml review.*, CRAFT_REVIEW_BASE_URL + CRAFT_REVIEW_MODEL env, ~/.craft_data/settings.json, or local codex/claude CLI)"
    };
  }
  const chunkPackets = diffChunks.length === 1 ? [packet] : diffChunks.map((chunkDiff) => buildReviewPacket({ diff: chunkDiff, requirement: options.req, impact: impactParts.join("\n"), maxDiffBytes }));
  const totalRedactions = chunkPackets.reduce((sum, p) => sum + p.redactionCount, 0);
  const modelLabel = endpoint ? endpoint.model : `${cliBackend}-cli${options.model ? `:${options.model}` : ""}`;
  const replies = [];
  for (const chunkPkt of chunkPackets) {
    const rawReply = endpoint ? await transport(endpoint, chunkPkt) : await cliRunner(cliBackend, options.model, chunkPkt, repoRoot);
    replies.push(rawReply.trim());
  }
  const allLgtm = replies.every((r) => r === "LGTM");
  const verdict = allLgtm ? "LGTM" : "FINDINGS";
  const mergedText = allLgtm ? "LGTM" : chunkPackets.length === 1 ? replies[0] || "craft-review: empty response from review model" : replies.map((r, i) => r === "LGTM" ? null : `[chunk ${i + 1}/${chunkPackets.length}]
${r || "empty response"}`).filter(Boolean).join("\n\n");
  const diffHash = computeWorkspaceDiffFingerprint(repoRoot) || createHash9("sha256").update(diff).digest("hex").slice(0, 16);
  persistReviewOutcome(repoRoot, { verdict, model: modelLabel, diffHash, chunks: chunkPackets.length, summary: mergedText.slice(0, 240) });
  recordTrace({
    plugin: "craft-super-code",
    cmd: "review",
    outcome: allLgtm ? "ok" : "fail",
    durationMs: performance.now() - started,
    repoRoot,
    metrics: {
      diff_lines: diffLines,
      chunks: chunkPackets.length,
      redaction_count: totalRedactions,
      truncated: false,
      model: modelLabel,
      verdict
    }
  });
  return {
    exitCode: allLgtm ? 0 : 1,
    verdict,
    model: modelLabel,
    chunks: chunkPackets.length,
    diffHash,
    redactionCount: totalRedactions,
    text: mergedText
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
    process.stdout.write("Usage: craft-review [--root DIR] [--base REF|--staged] [--req TEXT] [--impact TEXT] [--context-file FILE] [--backend auto|api|codex|claude] [--model ID] [--record-verdict LGTM|FINDINGS --summary TEXT] [--dry-run] [--json]\n");
    return 0;
  }
  const result = await runReview(options);
  process.stdout.write(`${options.json ? JSON.stringify(result, null, 2) : result.text}
`);
  return result.exitCode;
}
var invokedDirectly = Boolean(process.argv[1]) && fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path2.basename(process.argv[1]) === "craft-review.mjs";
if (invokedDirectly) {
  process.exitCode = await main();
}
export {
  DEFAULT_MAX_DIFF_BYTES,
  HIGH_RISK_SYSTEM_PROMPT,
  buildReviewPacket,
  chunkDiffByFiles,
  collectUnifiedDiff,
  commandExists,
  extractSignaturesFromDiff,
  filterDiffFiles,
  main,
  parseReviewArgs,
  persistReviewOutcome,
  resolveHostCliBackend,
  resolveReviewModel,
  runHostCliTransport,
  runReview,
  splitDiffByFile
};
