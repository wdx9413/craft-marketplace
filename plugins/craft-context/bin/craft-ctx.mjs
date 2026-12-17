#!/usr/bin/env node

// craft-context/cli.ts
import path3 from "node:path";
import { fileURLToPath } from "node:url";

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

// craft-context/context-cli-store.ts
import { spawnSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
import { DatabaseSync } from "node:sqlite";

// ../craft-common/craft-common-base/dist/scope-policy.js
var COGNITIVE_SCOPE_KINDS = ["user", "project", "workspace", "task", "session", "team", "organization", "global"];

// ../craft-common/craft-common-base/dist/validation.js
function text(value, name) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${name} must not be empty`);
  return value.trim();
}
var SCOPE_KINDS = new Set(COGNITIVE_SCOPE_KINDS);

// ../craft-common/craft-common-base/dist/bm25.js
var IDENTIFIER = /[A-Za-z]*\d|^[0-9a-f]{8,}$|[-_/.:]{1}/u;
function tokenize(value) {
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  return value.toLowerCase().split(/[^\p{L}\p{N}_.:/-]+/u).map((token) => token.replace(/^[.:/]+|[.:/]+$/gu, "")).filter(Boolean).flatMap((word) => new RegExp("\\p{Script=Han}", "u").test(word) ? [...segmenter.segment(word)].filter((part) => part.isWordLike).map((part) => part.segment) : [word]);
}
var Bm25Index = class {
  #entries = /* @__PURE__ */ new Map();
  #totalLength = 0;
  #documentFrequency = /* @__PURE__ */ new Map();
  #postings = /* @__PURE__ */ new Map();
  #k1;
  #b;
  constructor(options = {}) {
    this.#k1 = options.k1 ?? 1.2;
    this.#b = options.b ?? 0.75;
    if (!(this.#k1 > 0))
      throw new Error("BM25 k1 must be positive");
    if (!(this.#b >= 0 && this.#b <= 1))
      throw new Error("BM25 b must be between 0 and 1");
  }
  get size() {
    return this.#entries.size;
  }
  add(id, value) {
    const key = text(id, "id");
    if (this.#entries.has(key))
      throw new Error(`BM25 document ${key} already exists`);
    const tokens = tokenize(text(value, "value"));
    const frequencies = /* @__PURE__ */ new Map();
    for (const token of tokens)
      frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    this.#entries.set(key, { length: tokens.length, joined: tokens.join(" ") });
    this.#totalLength += tokens.length;
    for (const [term, frequency] of frequencies) {
      this.#documentFrequency.set(term, (this.#documentFrequency.get(term) ?? 0) + 1);
      const posting = this.#postings.get(term) ?? /* @__PURE__ */ new Map();
      posting.set(key, frequency);
      this.#postings.set(term, posting);
    }
  }
  #averageLength() {
    return this.#totalLength / this.#entries.size;
  }
  score(query) {
    const terms = tokenize(text(query, "query"));
    if (!terms.length || !this.#entries.size)
      return [];
    const total = this.#entries.size;
    const queryIdentifiers = terms.filter((term) => IDENTIFIER.test(term));
    const scores = /* @__PURE__ */ new Map();
    const averageLength = this.#averageLength();
    for (const term of terms) {
      const posting = this.#postings.get(term);
      if (!posting)
        continue;
      const df = this.#documentFrequency.get(term);
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      for (const [id, frequency] of posting) {
        const entry = this.#entries.get(id);
        const contribution = idf * (frequency * (this.#k1 + 1) / (frequency + this.#k1 * (1 - this.#b + this.#b * (entry.length / averageLength))));
        scores.set(id, (scores.get(id) ?? 0) + contribution);
      }
    }
    const results = [];
    for (const [id, score] of scores) {
      const exact = queryIdentifiers.some((term) => this.#entries.get(id).joined.includes(term));
      results.push({ id, score: score + (exact ? 10 : 0), exact_identifier: exact });
    }
    return results.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  }
};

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

// ../craft-common/craft-common-base/dist/compact-output.js
function formatPipeLine(location, kind, detail) {
  const cleanDetail = detail.replace(/\s+/gu, " ").trim();
  return `${location.trim()} | ${kind.trim()} | ${cleanDetail}`;
}

// ../craft-common/craft-common-ontology/dist/concepts.js
var CONCEPT_KINDS = [
  "fact",
  "rule",
  "decision",
  "term",
  "preference",
  "procedure"
];
var EMPTY_PHRASES = [
  "\u76F8\u5173\u5185\u5BB9",
  "\u4E00\u4E9B\u4E1C\u897F",
  "\u5F85\u8865\u5145",
  "\u5F85\u5B9A",
  "\u5F85\u66F4\u65B0",
  "\u4EE5\u540E\u518D\u8BF4",
  "\u548C\u5176\u4ED6\u5185\u5BB9\u4E00\u6837",
  "\u89C1\u4E0A\u6587",
  "\u89C1\u4E0B\u6587",
  "\u540C\u4E0A",
  " miscellaneous ",
  " tbd ",
  " tbc "
];
function isConceptKind(value) {
  return typeof value === "string" && CONCEPT_KINDS.includes(value);
}

// ../craft-common/craft-common-ontology/dist/validation.js
var CONCEPT_MAX_LENGTH = 300;
function validateConceptBody(body, name = "body") {
  if (typeof body !== "string" || !body.trim())
    throw new Error(`${name} must be a non-empty string`);
  const lower = ` ${body.toLowerCase()} `;
  for (const phrase of EMPTY_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) {
      throw new Error(`${name} must not contain the filler phrase "${phrase.trim()}" \u2014 say what the rule actually means`);
    }
  }
  if (/^(?:这|the |this |it )?(?:个|条|些)?(?:相关的?|其他的?|上面|下面|以上)/u.test(body.trim())) {
    throw new Error(`${name} must stand on its own \u2014 it cannot rely on surrounding text`);
  }
  return body;
}
var AFFIRMATIVE_MODIFIER_RE = /^(?:(?:please|always|must|should|allow)\s+|(?:请|务必|必须|应该|应当|总是|始终|统一|优先|允许)\s*)/u;
var NEGATIVE_MODIFIER_RE = /^(?:(?:never|do not|don't|avoid|forbid|ban)\b\s*|(?:不要|禁止|严禁|不得|不能|不可以|避免|切勿|勿)\s*)/u;
function checkConceptConsistency(records) {
  const issues = [];
  const terms = /* @__PURE__ */ new Map();
  const rules = /* @__PURE__ */ new Map();
  for (const record of records) {
    if (typeof record.statement !== "string" || !record.statement.trim())
      continue;
    if (record.concept_kind === "term") {
      const key = (record.subject ?? record.statement).trim().replace(/\s+/gu, " ").toLowerCase();
      const bucket = terms.get(key) ?? [];
      bucket.push({ id: record.id, statement: record.statement });
      terms.set(key, bucket);
    }
    if (record.concept_kind === "rule") {
      const key = record.statement.trim().replace(/\s+/gu, " ").toLowerCase();
      const normalized = key.replace(AFFIRMATIVE_MODIFIER_RE, "").replace(NEGATIVE_MODIFIER_RE, "").replace(/[。.!！]$/u, "");
      const bucket = rules.get(normalized) ?? [];
      bucket.push({ id: record.id, statement: record.statement });
      rules.set(normalized, bucket);
    }
  }
  for (const [key, bucket] of terms) {
    const distinct = new Set(bucket.map((item) => item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    if (distinct.size > 1) {
      issues.push({ kind: "duplicate_term_definition", detail: `term "${key}" has ${distinct.size} distinct definitions`, recordIds: bucket.map((item) => item.id) });
    }
  }
  for (const [key, bucket] of rules) {
    if (bucket.length < 2)
      continue;
    const affirmative = bucket.filter((item) => !NEGATIVE_MODIFIER_RE.test(item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    const negative = bucket.filter((item) => NEGATIVE_MODIFIER_RE.test(item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    if (affirmative.length && negative.length) {
      issues.push({ kind: "conflicting_rule", detail: `rules both require and forbid "${key}"`, recordIds: bucket.map((item) => item.id) });
    }
  }
  return issues;
}

// ../craft-common/craft-common-ontology/dist/value-gate.js
import { createHash } from "node:crypto";

// ../craft-common/craft-common-ontology/dist/evolution.js
import { createHash as createHash2 } from "node:crypto";

// ../craft-common/craft-common-ontology/dist/redlines.js
var STATIC_CODE_PATTERNS = [
  /(?:表|table)\s*[`'"\w.-]+\s*(?:包含|有|字段为|columns?\s*(?:are|include))/iu,
  /(?:类|class|interface)\s+[A-Za-z_][\w.]*\s*(?:继承|实现|extends|implements)\s+[A-Za-z_][\w.]*/iu,
  /(?:接口|路由|endpoint|route)\s*(?:路径|path)?\s*(?:是|为|is)\s*["'`]?(?:GET|POST|PUT|DELETE|PATCH)?\s*\/[\w/{}.-]+/iu,
  /(?:^|做法结论[：:]\s*)(?:本项目|这个项目|该项目|this project|the project)\s*(?:目前)?(?:使用|采用|基于)\s+(?:Spring|React|Vue|TypeScript|Java|Python|Go|MySQL|Redis|Node\.js|Next\.js|Express|FastAPI)\b/iu
];
var CONSTRAINT_OR_QUIRK_SIGNAL = /(?:坑|怪癖|quirk|workaround|必须|禁止|严禁|避免|不要|超时|死锁|内存泄漏|兼容|冲突|回滚|失败|报错|排障|根因|约定|取舍|must|never|avoid|bug|crash|gotcha)/iu;
var TRANSIENT_FLAKE_PATTERN = /(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|ECONNREFUSED|socket hang up|HTTP\s*50[234]|502 Bad Gateway|503 Service Unavailable|504 Gateway|rate limit|偶发超时|偶发失败|网络抖动|节点抖动|临时网络)/iu;
var SPECULATION_PATTERN = /(?:(?:可能|大概|猜测|估计|疑似|或许)|(?:^|\s)(?:maybe|probably|might be|i guess|presumably)(?:\s|[,.!?:;]|$))/iu;
var SECRET_PATTERN = /(?:api[_-]?key|authorization|cookie|password|secret|token)\s*[:=]\s*[^\s]{6,}|\bbearer\s+[A-Za-z0-9._-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9]{16,}/iu;
function isStaticCodeFact(text2) {
  const trimmed = text2.trim();
  if (!trimmed || CONSTRAINT_OR_QUIRK_SIGNAL.test(trimmed))
    return false;
  return STATIC_CODE_PATTERNS.some((pattern) => pattern.test(trimmed));
}
function isTransientFlake(text2) {
  return TRANSIENT_FLAKE_PATTERN.test(text2);
}
function isUnverifiedSpeculation(text2, verified) {
  if (verified)
    return false;
  return SPECULATION_PATTERN.test(text2);
}
function validateThreeSectionNote(sections) {
  const conclusion = sections.conclusion.trim();
  const boundary = sections.boundary.trim();
  const verification = sections.verification.trim();
  if (!conclusion || !boundary || !verification) {
    throw new Error("note requires all 3 non-empty sections: conclusion, boundary, verification");
  }
  const formatted = `\u505A\u6CD5\u7ED3\u8BBA\uFF1A${conclusion}
\u89E6\u53D1\u8FB9\u754C\uFF1A${boundary}
\u9A8C\u8BC1\u65B9\u5F0F\uFF1A${verification}`;
  validateConceptBody(formatted, "note");
  if (formatted.length > CONCEPT_MAX_LENGTH) {
    throw new Error(`note exceeds ${CONCEPT_MAX_LENGTH} characters (${formatted.length})`);
  }
  return formatted;
}
function checkWriteRedlines(input) {
  const violations = [];
  let formattedBody = input.text.trim();
  if (input.sections) {
    try {
      formattedBody = validateThreeSectionNote(input.sections);
    } catch (error) {
      const message = error.message;
      const code = message.includes("3 non-empty sections") ? "missing_three_sections" : message.includes("exceeds") ? "length_exceeded" : "unreadable_text";
      violations.push({ code, message });
    }
  } else if (input.requireThreeSections) {
    violations.push({ code: "missing_three_sections", message: "three-section structure (conclusion, boundary, verification) is required" });
  } else {
    try {
      validateConceptBody(formattedBody, "note");
    } catch (error) {
      violations.push({ code: "unreadable_text", message: error.message });
    }
    if (formattedBody.length > CONCEPT_MAX_LENGTH) {
      violations.push({ code: "length_exceeded", message: `note exceeds ${CONCEPT_MAX_LENGTH} characters (${formattedBody.length})` });
    }
  }
  if (SECRET_PATTERN.test(formattedBody)) {
    violations.push({ code: "secret_detected", message: "note contains credential or secret material" });
  }
  const staticTarget = input.sections ? input.sections.conclusion : formattedBody;
  if (isStaticCodeFact(staticTarget) || input.text.trim() && isStaticCodeFact(input.text)) {
    violations.push({ code: "static_code_fact", message: "static code structure or schema belongs in source code, not durable context" });
  }
  if (isTransientFlake(formattedBody)) {
    violations.push({ code: "transient_flake", message: "transient network or node flake must not be persisted as durable experience" });
  }
  if (isUnverifiedSpeculation(formattedBody, input.verified === true)) {
    violations.push({ code: "unverified_speculation", message: "unverified guess cannot be written; run verification first" });
  }
  return { allowed: violations.length === 0, violations, formattedBody };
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

// craft-context/context-cli-store.ts
var VALID_MEMBERS = /* @__PURE__ */ new Set(["memory", "knowledge", "experience", "notes"]);
var DATASEC_RULES = enabledBuiltinRules("phone,email,api_key,password,jwt,private_key");
function sanitizeNoteText(text2) {
  const sanitizer = new Sanitizer(DATASEC_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  return sanitizer.text(text2);
}
function serializeIndexYaml(entries) {
  const header = "# craft-ctx compact index (one logical record per entry, generated deterministically)\nentries:\n";
  if (entries.length === 0) return `${header}  []
`;
  const lines = [header.trimEnd()];
  for (const e of entries) {
    lines.push(`  - ${JSON.stringify(e)}`);
  }
  return `${lines.join("\n")}
`;
}
function parseIndexYaml(raw) {
  const entries = [];
  for (const line of raw.replace(/\r\n/gu, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("- {")) continue;
    try {
      entries.push(JSON.parse(trimmed.slice(2)));
    } catch {
    }
  }
  return entries;
}
function freshnessFactor(updatedAt, nowMs) {
  const ts = Date.parse(updatedAt);
  if (!Number.isFinite(ts)) return 0.7;
  const ageDays = Math.max(0, (nowMs - ts) / 864e5);
  return Math.max(0.35, Math.pow(0.5, ageDays / 90));
}
function readGitHeadShort(repoRoot) {
  const res = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return res.status === 0 ? res.stdout.trim() : void 0;
}
function hasGitPathChanged(repoRoot, fromHead, targetPath) {
  const res = spawnSync("git", ["diff", "--name-only", `${fromHead}..HEAD`, "--", targetPath], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return res.status === 0 && res.stdout.trim().length > 0;
}
function extractConclusionLine(body) {
  const match = /^做法结论[：:]\s*(.+)$/mu.exec(body);
  return match ? match[1].trim() : "";
}
function feedbackFactor(entry) {
  const positive = Math.min(0.4, entry.hitCount * 0.05);
  const penalty = Math.min(0.6, entry.failCount * 0.25);
  const impressionDecay = entry.hitCount === 0 && (entry.impressionCount ?? 0) >= 6 ? 0.25 : 0;
  return Math.max(0.2, 1 + positive - penalty - impressionDecay);
}
var CraftContextStore = class {
  repoRoot;
  globalDir;
  staleFailThreshold;
  maxItems;
  constructor(repoRoot, options = {}) {
    this.repoRoot = path2.resolve(repoRoot);
    const cfg = loadCraftConfig(this.repoRoot).context;
    const rawGlobal = options.globalDir ?? process.env.CRAFT_CTX_GLOBAL_DIR ?? cfg.globalDir ?? path2.join(os2.homedir(), ".craft-context");
    this.globalDir = path2.resolve(rawGlobal.startsWith("~/") ? path2.join(os2.homedir(), rawGlobal.slice(2)) : rawGlobal);
    this.staleFailThreshold = Math.max(1, options.staleFailThreshold ?? cfg.staleFailThreshold ?? 2);
    this.maxItems = Math.max(1, Math.min(3, options.maxItems ?? cfg.maxItems ?? 3));
  }
  tierDir(tier) {
    if (tier === "global") return this.globalDir;
    return path2.join(this.repoRoot, ".craft", "context", tier);
  }
  readTierEntries(tier) {
    const dir = this.tierDir(tier);
    try {
      const idxPath = path2.join(dir, "index.yaml");
      if (!fs2.existsSync(idxPath)) return { entries: [], accessible: true };
      return { entries: parseIndexYaml(fs2.readFileSync(idxPath, "utf8")), accessible: true };
    } catch {
      return { entries: [], accessible: false };
    }
  }
  writeTierEntries(tier, entries) {
    const dir = this.tierDir(tier);
    fs2.mkdirSync(dir, { recursive: true });
    fs2.writeFileSync(path2.join(dir, "index.yaml"), serializeIndexYaml(entries), "utf8");
  }
  readBody(entry) {
    const full = path2.join(this.tierDir(entry.scopeTier), entry.file);
    if (!fs2.existsSync(full)) return entry.summary;
    const raw = fs2.readFileSync(full, "utf8");
    const parts = raw.split(/^---$/mu);
    return (parts.length >= 3 ? parts.slice(2).join("---") : raw).trim();
  }
  writeNoteFile(entry, body) {
    const dir = path2.join(this.tierDir(entry.scopeTier), "notes");
    fs2.mkdirSync(dir, { recursive: true });
    const frontmatter = [
      "---",
      `id: ${entry.id}`,
      `member: ${entry.member}`,
      `concept: ${entry.concept}`,
      `scope: ${entry.scopeTag}`,
      `status: ${entry.status}`,
      `verified: ${entry.verified}`,
      `updated_at: ${entry.updatedAt}`,
      "---",
      "",
      body,
      ""
    ].join("\n");
    fs2.writeFileSync(path2.join(this.tierDir(entry.scopeTier), entry.file), frontmatter, "utf8");
  }
  loadAllActive(includeStale = false) {
    const all = [];
    let globalAccessible = true;
    for (const tier of ["team", "local", "global"]) {
      const loaded = this.readTierEntries(tier);
      if (tier === "global" && !loaded.accessible) globalAccessible = false;
      for (const entry of loaded.entries) {
        if (entry.status === "superseded") continue;
        if (!includeStale && entry.status === "stale") continue;
        all.push(entry);
      }
    }
    return { entries: all, globalAccessible };
  }
  /**
   * Zero-LLM local weighted recall:
   *   always-top memory > error-fingerprint experience > exact scope / dir note > BM25 & tag overlap.
   * Strictly isolates foreign `project/*` / `repo/*` scopes unless `allProjects: true`.
   * Returns Top 2-3 notes and writes `.craft/tmp/ctx-session.json` receipt.
   */
  search(query, options = {}) {
    const limit = Math.max(1, Math.min(3, options.limit ?? this.maxItems));
    const nowMs = options.nowMs ?? Date.now();
    const currentPathNorm = (options.currentPath ? path2.relative(this.repoRoot, path2.resolve(this.repoRoot, options.currentPath)) : "").replace(/\\/gu, "/").replace(/^\.\//u, "");
    const activeScopeTags = /* @__PURE__ */ new Set([
      `repo/${path2.basename(this.repoRoot).toLowerCase()}`,
      `device/${process.platform}`,
      ...(options.scopeTags ?? []).map((t) => t.toLowerCase())
    ]);
    const { entries, globalAccessible } = this.loadAllActive(options.includeStale === true);
    if (entries.length === 0) {
      return {
        items: [],
        globalAccessible,
        note: globalAccessible ? null : "global ~/.craft-context unavailable in sandbox; searched repo context only"
      };
    }
    const bm25 = new Bm25Index();
    for (const entry of entries) {
      bm25.add(entry.id, `${entry.scopeTag} ${entry.tags.join(" ")} ${entry.summary} ${entry.member} ${entry.concept} ${entry.scenarioKey ?? ""} ${entry.targetPath ?? ""}`);
    }
    const effectiveQuery = query.trim() || (options.errorKey ?? "").trim();
    const bm25Map = effectiveQuery ? new Map(bm25.score(effectiveQuery).map((h) => [h.id, h.score])) : /* @__PURE__ */ new Map();
    const queryLower = query.toLowerCase();
    const errorKeyLower = (options.errorKey ?? "").trim().toLowerCase();
    const scored = [];
    for (const entry of entries) {
      const scopeExact = activeScopeTags.has(entry.scopeTag.toLowerCase()) ? 1 : 0;
      const isForeignProjectScope = /^(?:project|repo)\//u.test(entry.scopeTag.toLowerCase()) && scopeExact === 0;
      if (isForeignProjectScope && options.allProjects !== true) continue;
      const textScore = bm25Map.get(entry.id) ?? 0;
      const tagHits = entry.tags.filter((t) => queryLower.includes(t.toLowerCase()) || activeScopeTags.has(t.toLowerCase())).length;
      const notePathMatch = entry.member === "notes" && entry.targetPath ? entry.targetPath === "." || currentPathNorm && (currentPathNorm === entry.targetPath || currentPathNorm.startsWith(`${entry.targetPath.replace(/\/+$/u, "")}/`)) ? 1 : 0 : 0;
      const scenarioMatch = entry.member === "experience" && entry.scenarioKey && queryLower.includes(entry.scenarioKey.toLowerCase()) ? 1 : 0;
      const errorMatch = errorKeyLower && entry.member === "experience" && `${entry.scenarioKey ?? ""} ${entry.tags.join(" ")} ${entry.summary}`.toLowerCase().includes(errorKeyLower) ? 1 : 0;
      const alwaysTopBoost = entry.alwaysTop === true && entry.member === "memory" ? 1 : 0;
      if (query.trim() && textScore === 0 && scopeExact === 0 && tagHits === 0 && notePathMatch === 0 && scenarioMatch === 0 && errorMatch === 0 && alwaysTopBoost === 0) continue;
      const scopePenalty = isForeignProjectScope ? 0.25 : 1;
      const base = alwaysTopBoost * 15 + errorMatch * 14 + scopeExact * 12 + notePathMatch * 10 + scenarioMatch * 8 + textScore * 3 + tagHits * 2 + (entry.verified ? 2.5 : 0.5);
      const finalScore = Number((base * scopePenalty * freshnessFactor(entry.updatedAt, nowMs) * feedbackFactor(entry)).toFixed(4));
      scored.push({ entry, body: this.readBody(entry), score: finalScore });
    }
    scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
    const selected = scored.slice(0, limit);
    if (selected.length > 0) {
      const tmpDir = path2.join(this.repoRoot, ".craft", "tmp");
      fs2.mkdirSync(tmpDir, { recursive: true });
      fs2.writeFileSync(
        path2.join(tmpDir, "ctx-session.json"),
        `${JSON.stringify({ at: new Date(nowMs).toISOString(), query, injectedIds: selected.map((s) => s.entry.id), consumed: false }, null, 2)}
`,
        "utf8"
      );
      const byTier = /* @__PURE__ */ new Map();
      for (const item of selected) {
        const set = byTier.get(item.entry.scopeTier) ?? /* @__PURE__ */ new Set();
        set.add(item.entry.id);
        byTier.set(item.entry.scopeTier, set);
      }
      for (const [tier, idSet] of byTier.entries()) {
        const tierEntries = this.readTierEntries(tier).entries;
        for (let i = 0; i < tierEntries.length; i += 1) {
          const item = tierEntries[i];
          if (idSet.has(item.id)) {
            tierEntries[i] = { ...item, impressionCount: (item.impressionCount ?? 0) + 1 };
          }
        }
        this.writeTierEntries(tier, tierEntries);
      }
    }
    return {
      items: selected,
      globalAccessible,
      note: globalAccessible ? null : "global ~/.craft-context unavailable in sandbox; searched repo context only"
    };
  }
  /** Find Top 1-2 most similar active or stale notes in the same tier for mandatory Upsert dedup / stale revival. */
  findSimilar(tier, scopeTag, tags, summary) {
    const candidates = this.readTierEntries(tier).entries.filter((e) => e.status === "active" || e.status === "stale");
    if (candidates.length === 0) return [];
    const query = `${tags.join(" ")} ${summary}`.trim();
    if (!query) return [];
    const bm25 = new Bm25Index();
    for (const entry of candidates) {
      bm25.add(entry.id, `${entry.tags.join(" ")} ${entry.summary}`);
    }
    const byId = new Map(candidates.map((e) => [e.id, e]));
    const scopeLower = scopeTag.toLowerCase();
    const hits = bm25.score(query).filter((h) => {
      const entry = byId.get(h.id);
      const sameScope = entry.scopeTag.toLowerCase() === scopeLower;
      return h.score > (sameScope ? 0.5 : 1.2);
    }).slice(0, 2);
    return hits.map((h) => byId.get(h.id));
  }
  collectConsistencyWarnings(entry) {
    if (entry.member !== "knowledge" && entry.concept !== "rule" && entry.concept !== "decision") return [];
    return this.checkConsistency().issues.filter((issue) => issue.recordIds.includes(entry.id));
  }
  /**
   * Enforce 4 write redlines + datasec redaction + mandatory Top 1-2 Upsert
   * (`UPDATE` / `SUPERSEDE`) before persisting.
   */
  upsert(input) {
    if (!VALID_MEMBERS.has(input.member)) {
      return { ok: false, status: "rejected", message: `invalid member: ${input.member}` };
    }
    if (!isConceptKind(input.concept)) {
      return { ok: false, status: "rejected", message: `invalid concept kind: ${input.concept}` };
    }
    const sanitizedSections = {
      conclusion: sanitizeNoteText(input.sections.conclusion),
      boundary: sanitizeNoteText(input.sections.boundary),
      verification: sanitizeNoteText(input.sections.verification)
    };
    const redline = checkWriteRedlines({
      text: sanitizeNoteText(input.summary),
      verified: input.verified,
      sections: sanitizedSections,
      requireThreeSections: true
    });
    if (!redline.allowed) {
      return {
        ok: false,
        status: "rejected",
        violations: redline.violations,
        message: `write rejected by redlines: ${redline.violations.map((v) => `${v.code}(${v.message})`).join("; ")}`
      };
    }
    const nowIso = input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
    const tierEntries = this.readTierEntries(input.scopeTier).entries;
    const action = input.action ?? "create";
    const summaryClean = sanitizeNoteText(input.summary).trim().replace(/\s+/gu, " ").slice(0, 120);
    if (action === "create" && !input.forceNew) {
      const similar = this.findSimilar(input.scopeTier, input.scopeTag, input.tags, summaryClean);
      if (similar.length > 0) {
        return {
          ok: false,
          status: "duplicate_check_required",
          similar,
          message: `found ${similar.length} similar note(s); re-run with --action update --target <id> or --action supersede --target <id> (or --force-new)`
        };
      }
    }
    if (action === "update") {
      const idx = tierEntries.findIndex((e) => e.id === input.targetId);
      if (idx === -1) return { ok: false, status: "rejected", message: `target note not found: ${input.targetId ?? "(none)"}` };
      const old = tierEntries[idx];
      const normTargetPath2 = input.targetPath !== void 0 ? input.targetPath.replace(/\\/gu, "/").replace(/^\.\//u, "") : old.targetPath;
      const sourceHead2 = normTargetPath2 ? readGitHeadShort(this.repoRoot) : void 0;
      const updated = {
        ...old,
        member: input.member,
        concept: input.concept,
        scopeTag: input.scopeTag,
        tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
        summary: summaryClean,
        verified: input.verified,
        status: "active",
        consecutiveFails: 0,
        updatedAt: nowIso,
        ...input.subjectType !== void 0 ? { subjectType: input.subjectType } : {},
        ...input.targetPath !== void 0 ? { targetPath: normTargetPath2 } : {},
        ...sourceHead2 ? { sourceHead: sourceHead2 } : {},
        ...input.scenarioKey !== void 0 ? { scenarioKey: input.scenarioKey } : {},
        ...input.relations !== void 0 ? { relations: input.relations } : {}
      };
      tierEntries[idx] = updated;
      this.writeNoteFile(updated, redline.formattedBody);
      this.writeTierEntries(input.scopeTier, tierEntries);
      const warnings2 = this.collectConsistencyWarnings(updated);
      return {
        ok: true,
        status: "updated",
        entry: updated,
        ...warnings2.length > 0 ? { warnings: warnings2 } : {},
        message: `UPDATED | ${updated.id} | ${updated.summary}`
      };
    }
    const id = `${input.member.slice(0, 3)}_${createHash3("sha256").update(`${input.scopeTag}|${summaryClean}|${nowIso}`).digest("hex").slice(0, 10)}`;
    const file = `notes/${id}.md`;
    const normTargetPath = input.targetPath ? input.targetPath.replace(/\\/gu, "/").replace(/^\.\//u, "") : void 0;
    const sourceHead = normTargetPath ? readGitHeadShort(this.repoRoot) : void 0;
    const created = {
      id,
      member: input.member,
      concept: input.concept,
      scopeTier: input.scopeTier,
      scopeTag: input.scopeTag,
      tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
      summary: summaryClean,
      verified: input.verified,
      status: "active",
      hitCount: 0,
      failCount: 0,
      consecutiveFails: 0,
      updatedAt: nowIso,
      file,
      ...action === "supersede" && input.targetId ? { supersedes: input.targetId, relations: [...input.relations ?? [], { kind: "supersedes", targetId: input.targetId }] } : input.relations?.length ? { relations: input.relations } : {},
      ...input.subjectType ? { subjectType: input.subjectType } : {},
      ...normTargetPath ? { targetPath: normTargetPath } : {},
      ...sourceHead ? { sourceHead } : {},
      ...input.scenarioKey ? { scenarioKey: input.scenarioKey } : {},
      ...input.alwaysTop ? { alwaysTop: true } : {}
    };
    if (action === "supersede") {
      const idx = tierEntries.findIndex((e) => e.id === input.targetId);
      if (idx === -1) return { ok: false, status: "rejected", message: `target note not found for supersede: ${input.targetId ?? "(none)"}` };
      tierEntries[idx] = { ...tierEntries[idx], status: "superseded", supersededBy: id, updatedAt: nowIso };
    }
    tierEntries.push(created);
    this.writeNoteFile(created, redline.formattedBody);
    this.writeTierEntries(input.scopeTier, tierEntries);
    const warnings = this.collectConsistencyWarnings(created);
    return {
      ok: true,
      status: action === "supersede" ? "superseded" : "created",
      entry: created,
      ...warnings.length > 0 ? { warnings } : {},
      message: `${action === "supersede" ? "SUPERSEDED" : "CREATED"} | ${created.id} | ${created.summary}`
    };
  }
  /** Apply hit/fail feedback to notes recorded in `.craft/tmp/ctx-session.json` once per recall receipt. */
  feedbackFromSession(outcome, nowIso = (/* @__PURE__ */ new Date()).toISOString(), onlyIds) {
    const receiptPath = path2.join(this.repoRoot, ".craft", "tmp", "ctx-session.json");
    if (!fs2.existsSync(receiptPath)) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no active ctx-session.json receipt" };
    }
    let receipt;
    try {
      receipt = JSON.parse(fs2.readFileSync(receiptPath, "utf8"));
    } catch {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | malformed ctx-session.json receipt" };
    }
    if (receipt.consumed === true) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | current session receipt already recorded" };
    }
    let ids = Array.isArray(receipt.injectedIds) ? [...new Set(receipt.injectedIds.filter((v) => typeof v === "string" && v.trim().length > 0))] : [];
    if (onlyIds && onlyIds.length > 0) {
      const allow = new Set(onlyIds);
      ids = ids.filter((id) => allow.has(id));
    }
    if (ids.length === 0) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no injected note IDs in session receipt" };
    }
    const results = ids.map((id) => {
      const res = this.feedback(id, outcome, nowIso);
      return { id, ok: res.ok, demoted: res.demoted, message: res.message };
    });
    fs2.writeFileSync(
      receiptPath,
      `${JSON.stringify({ ...receipt, consumed: true, feedbackOutcome: outcome, feedbackIds: ids, feedbackAt: nowIso }, null, 2)}
`,
      "utf8"
    );
    const ok = results.every((r) => r.ok);
    const summary = results.map((r) => r.message).join("\n");
    return { ok, skipped: false, results, message: summary };
  }
  /** Apply session feedback automatically from `.craft/tmp/verify-last.json` emitted by `craft-verify`. */
  feedbackFromVerify(nowIso = (/* @__PURE__ */ new Date()).toISOString(), onlyIds) {
    const verifyPath = path2.join(this.repoRoot, ".craft", "tmp", "verify-last.json");
    if (!fs2.existsSync(verifyPath)) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no verify-last.json outcome found" };
    }
    let verifyData;
    try {
      verifyData = JSON.parse(fs2.readFileSync(verifyPath, "utf8"));
    } catch {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | malformed verify-last.json" };
    }
    if (typeof verifyData.ok !== "boolean") {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | verify-last.json missing boolean ok" };
    }
    return this.feedbackFromSession(verifyData.ok ? "hit" : "fail", nowIso, onlyIds);
  }
  /** Record hit/fail feedback; 2 consecutive failures automatically downgrade entry to `stale`. */
  feedback(id, outcome, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
    for (const tier of ["team", "local", "global"]) {
      const entries = this.readTierEntries(tier).entries;
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) continue;
      const current = entries[idx];
      const consecutiveFails = outcome === "fail" ? current.consecutiveFails + 1 : 0;
      const demoted = outcome === "fail" && consecutiveFails >= this.staleFailThreshold;
      const updated = {
        ...current,
        hitCount: outcome === "hit" ? current.hitCount + 1 : current.hitCount,
        failCount: outcome === "fail" ? current.failCount + 1 : current.failCount,
        consecutiveFails,
        status: demoted ? "stale" : current.status,
        updatedAt: nowIso
      };
      entries[idx] = updated;
      this.writeTierEntries(tier, entries);
      return {
        ok: true,
        entry: updated,
        demoted,
        message: demoted ? `STALE | ${updated.id} auto-demoted after ${consecutiveFails} consecutive failures` : `FEEDBACK | ${updated.id} | hits=${updated.hitCount} fails=${updated.failCount}`
      };
    }
    return { ok: false, demoted: false, message: `note not found: ${id}` };
  }
  /**
   * Read-only, idempotent migration bridge from legacy `~/.craft_data/` SQLite
   * stores (`memory_ledger`, `knowledge_claim`, `experience_procedure`,
   * `craft_note`, `craft_notes_location`) into `craft-ctx` `index.yaml` + Markdown.
   */
  migrateFromLegacy(legacyDataDir, targetTier = "global") {
    const rootDir = path2.resolve(legacyDataDir);
    const dbCandidates = [
      path2.join(rootDir, "db", "craft.db"),
      path2.join(rootDir, "memory", "memory.db"),
      path2.join(rootDir, "knowledge", "knowledge.db"),
      path2.join(rootDir, "experience", "experience.db")
    ].filter((p) => fs2.existsSync(p));
    const kindMap = {
      memory_ledger: { member: "memory", concept: "preference" },
      knowledge_claim: { member: "knowledge", concept: "rule" },
      experience_procedure: { member: "experience", concept: "procedure" },
      craft_note: { member: "notes", concept: "fact" },
      craft_notes_location: { member: "notes", concept: "fact" }
    };
    const existing = this.readTierEntries(targetTier).entries;
    const seenIds = new Set(existing.map((e) => e.id));
    let imported = 0;
    let skipped = 0;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    for (const dbFile of dbCandidates) {
      let db = null;
      try {
        db = new DatabaseSync(dbFile, { readOnly: true });
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'records'").all();
        if (tables.length === 0) continue;
        const cols = db.prepare("PRAGMA table_info(records)").all().map((c) => c.name);
        const payloadCol = cols.includes("payload_json") ? "payload_json" : cols.includes("payload") ? "payload" : null;
        if (!payloadCol) continue;
        const rows = db.prepare(`SELECT kind, id, ${payloadCol} AS payload FROM records ORDER BY version DESC`).all();
        const latestSeen = /* @__PURE__ */ new Set();
        for (const row of rows) {
          const mapped = kindMap[row.kind];
          if (!mapped) continue;
          const dedupKey = `${row.kind}:${row.id}`;
          if (latestSeen.has(dedupKey)) continue;
          latestSeen.add(dedupKey);
          let payload;
          try {
            payload = JSON.parse(row.payload);
          } catch {
            skipped += 1;
            continue;
          }
          const status = String(payload.status ?? "active");
          if (["revoked", "expired", "superseded", "rejected", "archived"].includes(status)) {
            skipped += 1;
            continue;
          }
          let rawText = String(payload.statement ?? payload.content ?? payload.note ?? payload.summary ?? payload.title ?? "").trim();
          if (!rawText && payload.content_ref && typeof payload.content_ref === "object") {
            const refPath = payload.content_ref.path;
            if (typeof refPath === "string" && fs2.existsSync(refPath)) {
              rawText = fs2.readFileSync(refPath, "utf8").replace(/^---[\s\S]*?---/u, "").trim();
            }
          }
          if (!rawText) {
            skipped += 1;
            continue;
          }
          if (/^#\s+/u.test(rawText) && rawText.length > 160) {
            skipped += 1;
            continue;
          }
          const sanitized = sanitizeNoteText(rawText).replace(/\s+/gu, " ").slice(0, 260);
          if (isStaticCodeFact(sanitized) || isTransientFlake(sanitized)) {
            skipped += 1;
            continue;
          }
          const migratedId = `mig_${createHash3("sha256").update(dedupKey).digest("hex").slice(0, 10)}`;
          if (seenIds.has(migratedId)) {
            skipped += 1;
            continue;
          }
          const conceptRaw = typeof payload.concept_kind === "string" && isConceptKind(payload.concept_kind) ? payload.concept_kind : mapped.concept;
          const scopeObj = payload.scope && typeof payload.scope === "object" ? payload.scope : {};
          const scopeTag = typeof scopeObj.id === "string" && scopeObj.id ? `${String(scopeObj.kind ?? "project")}/${scopeObj.id}` : `legacy/${mapped.member}`;
          const entry = {
            id: migratedId,
            member: mapped.member,
            concept: conceptRaw,
            scopeTier: targetTier,
            scopeTag,
            tags: [mapped.member, "migrated"],
            summary: sanitized.slice(0, 120),
            verified: status === "confirmed" || status === "reviewed" || status === "active",
            status: "active",
            hitCount: 0,
            failCount: 0,
            consecutiveFails: 0,
            updatedAt: typeof payload.updated_at === "string" ? payload.updated_at : nowIso,
            file: `notes/${migratedId}.md`
          };
          const body = `\u505A\u6CD5\u7ED3\u8BBA\uFF1A${sanitized}
\u89E6\u53D1\u8FB9\u754C\uFF1A\u81EA\u5386\u53F2 ${row.kind} (${row.id}) \u8FC1\u79FB
\u9A8C\u8BC1\u65B9\u5F0F\uFF1A\u5386\u53F2\u5DF2\u786E\u8BA4\u8BB0\u5F55`;
          this.writeNoteFile(entry, body.slice(0, 300));
          existing.push(entry);
          seenIds.add(migratedId);
          imported += 1;
        }
      } catch {
        skipped += 1;
      } finally {
        db?.close();
      }
    }
    if (imported > 0) this.writeTierEntries(targetTier, existing);
    return { imported, skipped, sources: dbCandidates };
  }
  /** Read pending troubleshooting experience drafts captured by `craft-verify` after FAIL -> PASS recovery. */
  readPendingDrafts() {
    const draftsPath = path2.join(this.repoRoot, ".craft", "tmp", "ctx-drafts.jsonl");
    if (!fs2.existsSync(draftsPath)) return [];
    const drafts = [];
    for (const line of fs2.readFileSync(draftsPath, "utf8").split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed.headline === "string" && parsed.headline.trim()) {
          drafts.push({
            at: typeof parsed.at === "string" ? parsed.at : "",
            command: typeof parsed.command === "string" ? parsed.command : "",
            file: typeof parsed.file === "string" ? parsed.file : "unknown",
            errorType: typeof parsed.errorType === "string" ? parsed.errorType : "unknown_error",
            headline: parsed.headline,
            strikes: typeof parsed.strikes === "number" ? parsed.strikes : 1
          });
        }
      } catch {
      }
    }
    return drafts;
  }
  /**
   * Zero-LLM maintenance pass (code-anchored staleness, unused-age decay,
   * ontology conflict audit, and pending verify-recovery draft summary).
   */
  maintain(options = {}) {
    const staleDays = Math.max(1, options.staleDays ?? 180);
    const apply = options.apply === true;
    const nowMs = options.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const consistency = this.checkConsistency();
    const staleCandidates = [];
    const demotedIds = [];
    for (const tier of ["team", "local", "global"]) {
      const entries = this.readTierEntries(tier).entries;
      const seenSummaryKeys = /* @__PURE__ */ new Set();
      let mutated = false;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.status !== "active") continue;
        let candidate = null;
        if (entry.tags.includes("migrated") && /^#\s+/u.test(entry.summary)) {
          candidate = { id: entry.id, scopeTier: tier, reason: "readme_bloat", detail: "migrated Markdown README heading excerpt" };
        }
        const summaryKey = `${entry.scopeTag.toLowerCase()}::${entry.summary.trim().toLowerCase()}`;
        if (!candidate && seenSummaryKeys.has(summaryKey)) {
          candidate = { id: entry.id, scopeTier: tier, reason: "duplicate_summary", detail: `duplicate summary in ${entry.scopeTag}` };
        }
        seenSummaryKeys.add(summaryKey);
        if (!candidate && tier !== "global" && entry.targetPath) {
          const absTarget = path2.resolve(this.repoRoot, entry.targetPath);
          const relCheck = path2.relative(this.repoRoot, absTarget);
          const insideRepo = relCheck !== "" && !relCheck.startsWith("..") && !path2.isAbsolute(relCheck);
          if (insideRepo) {
            if (!fs2.existsSync(absTarget)) {
              candidate = { id: entry.id, scopeTier: tier, reason: "target_missing", detail: `target path removed: ${entry.targetPath}` };
            } else if (entry.sourceHead && hasGitPathChanged(this.repoRoot, entry.sourceHead, entry.targetPath)) {
              candidate = { id: entry.id, scopeTier: tier, reason: "code_changed", detail: `${entry.targetPath} changed since ${entry.sourceHead}` };
            }
          }
        }
        if (!candidate && entry.hitCount === 0 && (entry.impressionCount ?? 0) >= 10) {
          candidate = { id: entry.id, scopeTier: tier, reason: "unused_impressions", detail: `injected ${entry.impressionCount} times with 0 hits` };
        }
        if (!candidate && entry.hitCount === 0) {
          const ts = Date.parse(entry.updatedAt);
          if (Number.isFinite(ts) && (nowMs - ts) / 864e5 >= staleDays) {
            candidate = { id: entry.id, scopeTier: tier, reason: "aged_unused", detail: `unused for >= ${staleDays} days` };
          }
        }
        if (candidate) {
          staleCandidates.push(candidate);
          if (apply) {
            entries[i] = { ...entry, status: "stale", updatedAt: nowIso };
            demotedIds.push(entry.id);
            mutated = true;
          }
        }
      }
      if (mutated) this.writeTierEntries(tier, entries);
    }
    const pendingDrafts = this.readPendingDrafts();
    return {
      ok: consistency.issues.length === 0 && staleCandidates.length === 0,
      applied: apply,
      activeCount: consistency.activeCount - demotedIds.length,
      staleCount: consistency.staleCount + demotedIds.length,
      staleCandidates,
      demotedIds,
      consistencyIssues: consistency.issues,
      pendingDrafts
    };
  }
  /** Distill candidate lessons from pending verify-recovery drafts & active handoff decisions (read-only; never auto-writes). */
  distill() {
    const repoScope = `repo/${path2.basename(this.repoRoot).toLowerCase()}`;
    const seen = /* @__PURE__ */ new Set();
    const candidates = [];
    for (const draft of this.readPendingDrafts()) {
      const key = `draft:${draft.errorType}:${draft.headline}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const safeSummary = draft.headline.replace(/"/gu, "'").slice(0, 100);
      candidates.push({
        source: "verify_draft",
        member: "experience",
        concept: "procedure",
        summary: safeSummary,
        detail: `${draft.file} [${draft.errorType}] (cmd: ${draft.command})`,
        suggestedCommand: `craft-ctx upsert --member experience --kind procedure --scope local --scope-tag ${repoScope} --tags ${draft.errorType} --scenario ${draft.errorType} --summary "${safeSummary}" --conclusion "<root-cause & fix>" --boundary "${draft.file}" --verify "${draft.command || "craft-verify PASS"}" --verified`
      });
    }
    const handoffPath = path2.join(this.repoRoot, ".scratch", "super-code-handoff", "handoff.md");
    if (fs2.existsSync(handoffPath)) {
      const raw = fs2.readFileSync(handoffPath, "utf8");
      const m = /^##\s+Decisions\s*\r?\n([\s\S]*)/mu.exec(raw);
      if (m) {
        const section = m[1].split(/\r?\n##\s+/u)[0];
        for (const line of section.split(/\r?\n/u)) {
          const item = line.replace(/^\s*[-*]\s+/u, "").trim();
          if (item.length < 8 || /^[(（].*[)）]$/u.test(item)) continue;
          const key = `dec:${item}`.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          const safeSummary = item.replace(/"/gu, "'").slice(0, 100);
          candidates.push({
            source: "handoff_decision",
            member: "knowledge",
            concept: "decision",
            summary: safeSummary,
            detail: "from active handoff ## Decisions",
            suggestedCommand: `craft-ctx upsert --member knowledge --kind decision --scope team --scope-tag ${repoScope} --tags decision --summary "${safeSummary}" --conclusion "${safeSummary}" --boundary "${repoScope}" --verify "handoff confirmed" --verified`
          });
        }
      }
    }
    return { count: candidates.length, candidates };
  }
  /** Run read-only Knowledge/Ontology consistency diagnostics across active entries (summary + conclusion body). */
  checkConsistency() {
    const active = this.loadAllActive(false).entries;
    const allInclStale = this.loadAllActive(true).entries;
    const staleCount = allInclStale.length - active.length;
    const records = [];
    for (const entry of active) {
      const subject = entry.tags[0] ?? entry.scopeTag;
      records.push({ id: entry.id, concept_kind: entry.concept, statement: entry.summary, subject });
      const conclusion = extractConclusionLine(this.readBody(entry));
      if (conclusion && conclusion.toLowerCase() !== entry.summary.trim().toLowerCase()) {
        records.push({ id: entry.id, concept_kind: entry.concept, statement: conclusion, subject });
      }
    }
    const rawIssues = checkConceptConsistency(records);
    const issues = rawIssues.map((issue) => ({ ...issue, recordIds: [...new Set(issue.recordIds)] })).filter((issue) => issue.recordIds.length > 1);
    return { ok: issues.length === 0, activeCount: active.length, staleCount, issues };
  }
};
function formatSearchResults(res) {
  const lines = [];
  if (res.note) lines.push(`NOTE | ${res.note}`);
  if (res.items.length === 0) {
    lines.push("(no relevant context notes)");
    return lines.join("\n");
  }
  for (const item of res.items) {
    const e = item.entry;
    lines.push(formatPipeLine(`${e.id} [${e.scopeTier}:${e.scopeTag}]`, `${e.member}/${e.concept}`, `${e.summary} (score=${item.score}, verified=${e.verified})`));
    lines.push(item.body);
  }
  return lines.join("\n");
}

// craft-context/cli.ts
function runCraftCtx(argv, defaultRoot = process.cwd()) {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    return {
      exitCode: 0,
      output: "Usage: craft-ctx <search|upsert|note|feedback|check|maintain|distill|migrate> [options]"
    };
  }
  let root = defaultRoot;
  let globalDir;
  let json = false;
  let limit;
  const scopeTags = [];
  let member = "experience";
  let kind = "procedure";
  let scopeTier = "local";
  let scopeTag = "";
  let tags = [];
  let summary = "";
  let conclusion = "";
  let boundary = "";
  let verify = "";
  let verified = false;
  let action = "create";
  let targetId;
  let forceNew = false;
  let id = "";
  let onlyIds;
  let fromSession = false;
  let fromVerify = false;
  let outcome = "hit";
  let staleDays;
  let apply = false;
  let fromDir = "";
  let targetPath;
  let subjectType;
  let scenarioKey;
  let allProjects = false;
  let errorKey;
  let alwaysTop = false;
  const positional = [];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = argv[++i] ?? "";
    else if (arg === "--global-dir") globalDir = argv[++i] ?? "";
    else if (arg === "--from") fromDir = argv[++i] ?? "";
    else if (arg === "--path") targetPath = argv[++i] ?? "";
    else if (arg === "--subject") subjectType = argv[++i] ?? "directory";
    else if (arg === "--scenario") scenarioKey = argv[++i] ?? "";
    else if (arg === "--json") json = true;
    else if (arg === "--limit") limit = Number(argv[++i]);
    else if (arg === "--scope-tag") {
      scopeTag = argv[++i] ?? "";
      scopeTags.push(scopeTag);
    } else if (arg === "--scope") scopeTier = argv[++i] ?? "local";
    else if (arg === "--member") member = argv[++i] ?? "experience";
    else if (arg === "--kind") kind = argv[++i] ?? "procedure";
    else if (arg === "--tags") tags = (argv[++i] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    else if (arg === "--summary") summary = argv[++i] ?? "";
    else if (arg === "--conclusion") conclusion = argv[++i] ?? "";
    else if (arg === "--boundary") boundary = argv[++i] ?? "";
    else if (arg === "--verify") verify = argv[++i] ?? "";
    else if (arg === "--verified") verified = true;
    else if (arg === "--action") action = argv[++i] ?? "create";
    else if (arg === "--target") targetId = argv[++i] ?? "";
    else if (arg === "--force-new") forceNew = true;
    else if (arg === "--id") id = argv[++i] ?? "";
    else if (arg === "--ids") onlyIds = String(argv[++i]).split(",").map((v) => v.trim()).filter(Boolean);
    else if (arg === "--from-session") fromSession = true;
    else if (arg === "--from-verify") fromVerify = true;
    else if (arg === "--stale-days") staleDays = Number(argv[++i]);
    else if (arg === "--apply") apply = true;
    else if (arg === "--all-projects") allProjects = true;
    else if (arg === "--error") errorKey = argv[++i] ?? "";
    else if (arg === "--always-top") alwaysTop = true;
    else if (arg === "--outcome") outcome = argv[++i] ?? "hit";
    else if (arg.startsWith("-")) return { exitCode: 2, output: `craft-ctx: unknown option ${arg}` };
    else positional.push(arg);
  }
  const started = performance.now();
  const store = new CraftContextStore(root, { globalDir });
  if (cmd === "search") {
    const query = positional.join(" ");
    const res = store.search(query, { scopeTags, currentPath: targetPath, limit, allProjects, errorKey });
    const output = json ? JSON.stringify(res, null, 2) : formatSearchResults(res);
    recordTrace({
      plugin: "craft-context",
      cmd: "search",
      outcome: "ok",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: {
        hit_count: res.items.length,
        top_score: res.items[0]?.score ?? 0,
        injected_ids: res.items.map((i) => i.entry.id),
        output_chars: output.length,
        global_accessible: res.globalAccessible
      }
    });
    return { exitCode: 0, output };
  }
  if (cmd === "upsert" || cmd === "note") {
    const isNote = cmd === "note";
    const resolvedSubject = isNote ? subjectType ?? "directory" : subjectType;
    const defaultRepoScope = `repo/${path3.basename(path3.resolve(root)).toLowerCase()}`;
    const resolvedScopeTag = resolvedSubject === "device" ? `device/${process.platform}` : scopeTag || defaultRepoScope;
    const res = store.upsert({
      member: isNote ? "notes" : member,
      concept: isNote ? "rule" : kind,
      scopeTier,
      scopeTag: resolvedScopeTag,
      tags: isNote ? [.../* @__PURE__ */ new Set([...tags, resolvedSubject ?? "note"])] : tags,
      summary,
      sections: { conclusion, boundary, verification: verify },
      verified,
      action,
      targetId,
      forceNew,
      subjectType: resolvedSubject,
      targetPath,
      scenarioKey,
      alwaysTop
    });
    recordTrace({
      plugin: "craft-context",
      cmd,
      outcome: res.ok ? "ok" : res.status === "duplicate_check_required" ? "duplicate" : "denied",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: {
        member: isNote ? "notes" : member,
        action,
        status: res.status,
        redline_codes: (res.violations ?? []).map((v) => v.code),
        conflict_count: res.warnings?.length ?? 0
      }
    });
    if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
    const lines = [res.message];
    if (res.similar?.length) {
      for (const s of res.similar) lines.push(`  SIMILAR | ${s.id} [${s.status}] | ${s.scopeTag} | ${s.summary}`);
    }
    if (res.warnings?.length) {
      for (const w of res.warnings) lines.push(`  CONFLICT | ${w.kind} | ${w.detail} (${w.recordIds.join(",")})`);
    }
    return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
  }
  if (cmd === "feedback") {
    if (fromVerify) {
      const res2 = store.feedbackFromVerify(void 0, onlyIds);
      const demotedCount = res2.results.filter((r) => r.demoted).length;
      recordTrace({
        plugin: "craft-context",
        cmd: "feedback",
        outcome: res2.skipped ? "skipped" : demotedCount > 0 ? "stale" : "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { from_verify: true, count: res2.results.length, demoted_stale: demotedCount }
      });
      return { exitCode: res2.ok ? 0 : 1, output: json ? JSON.stringify(res2, null, 2) : res2.message };
    }
    if (outcome !== "hit" && outcome !== "fail") {
      return { exitCode: 2, output: "craft-ctx feedback requires --outcome <hit|fail>" };
    }
    if (fromSession) {
      const res2 = store.feedbackFromSession(outcome, void 0, onlyIds);
      const demotedCount = res2.results.filter((r) => r.demoted).length;
      recordTrace({
        plugin: "craft-context",
        cmd: "feedback",
        outcome: res2.skipped ? "skipped" : demotedCount > 0 ? "stale" : "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { from_session: true, feedback_outcome: outcome, count: res2.results.length, demoted_stale: demotedCount }
      });
      return { exitCode: res2.ok ? 0 : 1, output: json ? JSON.stringify(res2, null, 2) : res2.message };
    }
    if (!id) {
      return { exitCode: 2, output: "craft-ctx feedback requires --id <ID>, --from-session, or --from-verify" };
    }
    const res = store.feedback(id, outcome);
    recordTrace({
      plugin: "craft-context",
      cmd: "feedback",
      outcome: !res.ok ? "fail" : res.demoted ? "stale" : "ok",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: { from_session: false, feedback_outcome: outcome, demoted_stale: res.demoted ? 1 : 0 }
    });
    return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
  }
  if (cmd === "maintain") {
    const res = store.maintain({ staleDays: Number.isFinite(staleDays) ? staleDays : void 0, apply });
    recordTrace({
      plugin: "craft-context",
      cmd: "maintain",
      outcome: res.ok ? "ok" : "fail",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: {
        applied: res.applied,
        stale_candidates: res.staleCandidates.length,
        demoted_count: res.demotedIds.length,
        issues_count: res.consistencyIssues.length,
        pending_drafts: res.pendingDrafts.length
      }
    });
    if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
    const lines = [
      `MAINTAIN | active=${res.activeCount} stale=${res.staleCount} candidates=${res.staleCandidates.length} demoted=${res.demotedIds.length} issues=${res.consistencyIssues.length} drafts=${res.pendingDrafts.length} \u2014 ${res.ok ? "OK" : "ATTENTION"}`
    ];
    for (const c of res.staleCandidates) lines.push(`  STALE_CANDIDATE | ${c.id} [${c.reason}] | ${c.detail}`);
    for (const w of res.consistencyIssues) lines.push(`  CONFLICT | ${w.kind} | ${w.detail} (${w.recordIds.join(",")})`);
    for (const d of res.pendingDrafts.slice(-3)) lines.push(`  DRAFT | ${d.file} | ${d.errorType} | ${d.headline}`);
    return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
  }
  if (cmd === "check") {
    const res = store.checkConsistency();
    recordTrace({
      plugin: "craft-context",
      cmd: "check",
      outcome: res.ok ? "ok" : "fail",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: { active_count: res.activeCount, stale_count: res.staleCount, issues_count: res.issues.length }
    });
    if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
    const lines = [`CHECK | active=${res.activeCount} stale=${res.staleCount} issues=${res.issues.length} \u2014 ${res.ok ? "OK" : "CONFLICTS"}`];
    for (const issue of res.issues) lines.push(`  CONFLICT | ${issue.kind} | ${issue.detail} (${issue.recordIds.join(",")})`);
    return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
  }
  if (cmd === "distill") {
    const res = store.distill();
    recordTrace({
      plugin: "craft-context",
      cmd: "distill",
      outcome: "ok",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: { candidates: res.count }
    });
    if (json) return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const lines = [`DISTILL | candidates=${res.count}`];
    for (const c of res.candidates) {
      lines.push(`  [${c.source}] ${c.member}/${c.concept} | ${c.summary}`);
      lines.push(`    -> ${c.suggestedCommand}`);
    }
    return { exitCode: 0, output: lines.join("\n") };
  }
  if (cmd === "migrate") {
    if (!fromDir) return { exitCode: 2, output: "craft-ctx migrate requires --from <legacy_craft_data_dir>" };
    const res = store.migrateFromLegacy(fromDir, scopeTier);
    recordTrace({
      plugin: "craft-context",
      cmd: "migrate",
      outcome: "ok",
      durationMs: performance.now() - started,
      repoRoot: root,
      metrics: { imported: res.imported, skipped: res.skipped, sources: res.sources.length }
    });
    return {
      exitCode: 0,
      output: json ? JSON.stringify(res, null, 2) : `MIGRATED | imported=${res.imported} skipped=${res.skipped} sources=${res.sources.length}`
    };
  }
  return { exitCode: 2, output: `craft-ctx: unsupported command ${cmd}` };
}
var invokedDirectly = Boolean(process.argv[1]) && path3.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const result = runCraftCtx(process.argv.slice(2));
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runCraftCtx
};
