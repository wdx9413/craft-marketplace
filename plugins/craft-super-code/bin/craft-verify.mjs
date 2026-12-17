#!/usr/bin/env node

// craft-super-code/scripts/craft-verify.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import fs6 from "node:fs";
import path6 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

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

// ../craft-common/craft-common-base/dist/compact-output.js
function formatVerifyPass(summary, durationMs) {
  const secs = (Math.max(0, durationMs) / 1e3).toFixed(durationMs < 1e4 ? 2 : 1);
  return `PASS | ${summary.trim()} (${secs}s)`;
}
function formatFullLogPointer(logPath, totalLines) {
  return `full_log: ${logPath} (${totalLines} lines)`;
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

// craft-super-code/scripts/lib/log-dehydrate.mjs
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]|\r/gu;
var PROGRESS_NOISE_PATTERNS = [
  /^\s*(?:Downloading|Downloaded)\s+from\s+/iu,
  /^\s*Progress\s*\(\d+\):/iu,
  /^\s*\[INFO\]\s*(?:---|\s*$|Downloading|Downloaded|Building\s|Scanning for projects|Total time:|Finished at:)/iu,
  /^\s*>\s*Task\s+:\S+\s+(?:UP-TO-DATE|FROM-CACHE|NO-SOURCE)/u,
  /^\s*(?:Resolving|Fetching|Packages:|Progress: resolved)\b/u,
  /^\s*\d+%\s*[|█▓▒░=#-]+/u,
  /^\s*collected\s+\d+\s+items?\s*$/iu,
  /^\s*=== RUN\s+\S+\s*$/u
];
var FRAMEWORK_FRAME_PATTERNS = [
  // Java Spring / Netty / JDK reflection / JUnit runner internals
  /^\s*at\s+(?:org\.springframework\.|io\.netty\.|java\.lang\.reflect\.|jdk\.internal\.|sun\.reflect\.|org\.junit\.platform\.|org\.junit\.jupiter\.engine\.|org\.apache\.maven\.surefire\.|org\.gradle\.)/u,
  // Node / Jest / Vitest internals
  /^\s*at\s+.*(?:\(node:|node:internal\/|node_modules\/(?:jest|@jest|vitest|@vitest|mocha|tsx|ts-node)\/)/u,
  // Python pytest / pluggy / unittest runner internals
  /^\s*File\s+"[^"]*(?:site-packages\/(?:_pytest|pluggy|pytest)|\/unittest\/)/u,
  // Go testing runner internals
  /^\s*testing\.tRunner\(/u
];
var HIGH_SIGNAL_PATTERNS = [
  /(?:^|\s)(?:ERROR|FAIL|FAILED|FAILURE|AssertionError|TypeError|ReferenceError|SyntaxError|NullPointerException|Exception|panic:|fatal:)/u,
  /(?:error TS\d+:|\[ERROR\]|Cannot find|cannot find symbol|incompatible types)/u,
  /(?:Expected|Actual|expected|received|AssertionError|assert\s|E\s+assert|---\s*FAIL:|^\s*[-+]\s)/u,
  /(?:Caused by:)/u,
  /(?:\.(?:java|ts|tsx|js|mjs|cjs|py|go):\d+)/u
];
function stripAnsi(raw) {
  return String(raw || "").replace(ANSI_RE, "");
}
function isNoiseLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (PROGRESS_NOISE_PATTERNS.some((re) => re.test(line))) return true;
  if (FRAMEWORK_FRAME_PATTERNS.some((re) => re.test(line))) return true;
  return false;
}
function extractErrorSignature(rawLog) {
  const clean = stripAnsi(rawLog);
  const lines = clean.split("\n").filter((l) => !isNoiseLine(l)).map((l) => l.trim()).filter(Boolean);
  let file = "unknown";
  let errorType = "unknown_error";
  let headline = "";
  for (const line of lines) {
    if (file === "unknown") {
      const fileMatch = line.match(/([A-Za-z0-9_./-]+\.(?:java|ts|tsx|js|mjs|cjs|py|go))(?::(\d+))?/u);
      if (fileMatch) file = fileMatch[1];
    }
    if (errorType === "unknown_error") {
      const typeMatch = line.match(/(error TS\d+|AssertionError|TypeError|ReferenceError|SyntaxError|[A-Z][A-Za-z0-9]+Exception|panic|FAIL\s+\S+|compilation failed|cannot find symbol)/u);
      if (typeMatch) {
        errorType = typeMatch[1];
        headline = line.slice(0, 140);
      }
    }
    if (file !== "unknown" && errorType !== "unknown_error") break;
  }
  if (!headline) {
    headline = (lines.find((l) => HIGH_SIGNAL_PATTERNS.some((re) => re.test(l))) || lines[lines.length - 1] || "unknown").slice(0, 140);
  }
  const normalizedHeadline = headline.replace(/\d+/gu, "#").replace(/\s+/gu, " ").trim();
  const hash = createHash("sha256").update(`${file}|${errorType}|${normalizedHeadline}`).digest("hex").slice(0, 16);
  return { file, errorType, headline, hash };
}
function dehydrateFailureLog(rawLog, options = {}) {
  const maxLines = Math.max(10, Math.min(40, options.maxLines ?? 35));
  const clean = stripAnsi(rawLog);
  const allLines = clean.split("\n");
  const totalLines = allLines.length;
  const filtered = allLines.filter((line) => !isNoiseLine(line));
  const droppedCount = Math.max(0, totalLines - filtered.length);
  if (filtered.length <= maxLines) {
    return {
      lines: filtered,
      totalLines,
      droppedCount,
      truncated: false,
      signature: extractErrorSignature(clean)
    };
  }
  const chosenIdx = /* @__PURE__ */ new Set();
  for (let i = 0; i < filtered.length; i += 1) {
    if (HIGH_SIGNAL_PATTERNS.some((re) => re.test(filtered[i]))) {
      chosenIdx.add(i);
      if (i + 1 < filtered.length) chosenIdx.add(i + 1);
    }
  }
  const tailStart = Math.max(0, filtered.length - 10);
  for (let i = tailStart; i < filtered.length; i += 1) chosenIdx.add(i);
  const ordered = [...chosenIdx].sort((a, b) => a - b).map((i) => filtered[i]);
  const kept = ordered.length <= maxLines ? ordered : [...ordered.slice(0, Math.floor(maxLines * 0.6)), "... [dehydrated middle frames] ...", ...ordered.slice(-(maxLines - Math.floor(maxLines * 0.6) - 1))];
  return {
    lines: kept,
    totalLines,
    droppedCount,
    truncated: true,
    signature: extractErrorSignature(clean)
  };
}
function persistRawVerifyLog(repoRoot, rawLog, now = /* @__PURE__ */ new Date()) {
  const tmpDir = path2.join(repoRoot, ".craft", "tmp");
  fs2.mkdirSync(tmpDir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/gu, "-");
  const fileName = `verify-${stamp}.log`;
  const fullPath = path2.join(tmpDir, fileName);
  fs2.writeFileSync(fullPath, stripAnsi(rawLog), "utf8");
  const existing = fs2.readdirSync(tmpDir).filter((name) => /^verify-.*\.log$/u.test(name)).sort();
  while (existing.length > 5) {
    const oldest = existing.shift();
    fs2.rmSync(path2.join(tmpDir, oldest), { force: true });
  }
  return { fullPath, relativePath: `.craft/tmp/${fileName}` };
}

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs3 from "node:fs";
import path3 from "node:path";
var DEFAULT_STRIKE_LIMIT = 3;
function breakerStatePath(repoRoot) {
  return path3.join(repoRoot, ".craft", "tmp", "verify-strikes.json");
}
function readBreakerState(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (!fs3.existsSync(file)) return { lastHash: null, strikes: 0, tripped: false, history: [] };
  try {
    const parsed = JSON.parse(fs3.readFileSync(file, "utf8"));
    return {
      lastHash: typeof parsed.lastHash === "string" ? parsed.lastHash : null,
      strikes: Number.isSafeInteger(parsed.strikes) ? parsed.strikes : 0,
      tripped: parsed.tripped === true,
      history: Array.isArray(parsed.history) ? parsed.history : []
    };
  } catch {
    return { lastHash: null, strikes: 0, tripped: false, history: [] };
  }
}
function writeBreakerState(repoRoot, state) {
  const file = breakerStatePath(repoRoot);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  fs3.writeFileSync(file, `${JSON.stringify(state, null, 2)}
`, "utf8");
}
function resetBreaker(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (fs3.existsSync(file)) fs3.rmSync(file, { force: true });
}
function recordBreakerFailure(repoRoot, signature, options = {}) {
  const limit = Math.max(1, options.limit ?? DEFAULT_STRIKE_LIMIT);
  const nowIso = options.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
  const prev = readBreakerState(repoRoot);
  const sameError = prev.lastHash === signature.hash;
  const strikes = sameError ? prev.strikes + 1 : 1;
  const tripped = strikes >= limit;
  const entry = {
    at: nowIso,
    hash: signature.hash,
    file: signature.file,
    errorType: signature.errorType,
    headline: signature.headline
  };
  const history = sameError ? [...prev.history.slice(-(limit - 1)), entry] : [entry];
  const next = { lastHash: signature.hash, strikes, tripped, history };
  writeBreakerState(repoRoot, next);
  return next;
}
function formatBreakerDiagnosis(state, limit = DEFAULT_STRIKE_LIMIT) {
  const last = state.history[state.history.length - 1];
  const lines = [
    `CIRCUIT_BREAKER_OPEN | \u540C\u7C7B\u9519\u8BEF\u5DF2\u8FDE\u7EED\u5931\u8D25 ${state.strikes}/${limit} \u6B21\uFF0C\u5F3A\u5236\u963B\u65AD\u7B2C ${state.strikes + 1} \u6B21\u76F2\u6539`,
    `error_hash: ${state.lastHash} | file: ${last?.file ?? "unknown"} | type: ${last?.errorType ?? "unknown"}`,
    `headline: ${last?.headline ?? ""}`,
    "\u5FC5\u987B\u505C\u6B62\u7EE7\u7EED\u6539\u7801\uFF0C\u5411\u7528\u6237\u8F93\u51FA\u4EE5\u4E0B\u4E09\u9879\u7ED3\u6784\u5316\u8BCA\u65AD\u540E\u518D\u51B3\u7B56\uFF1A",
    "1) \u5DF2\u5C1D\u8BD5\u7684 3 \u79CD\u6539\u6CD5\u6458\u8981",
    "2) \u5931\u6548\u6839\u56E0\u63A8\u6D4B\uFF08\u533A\u5206\u4EE3\u7801\u903B\u8F91 / \u4F9D\u8D56\u73AF\u5883 / \u524D\u7F6E\u5047\u8BBE\uFF09",
    "3) \u9700\u4EBA\u5DE5\u62CD\u677F\u7684\u5206\u652F\u70B9\uFF08\u5B8C\u6210\u8BCA\u65AD\u6216\u4EBA\u5DE5\u786E\u8BA4\u540E\u4F7F\u7528 craft-verify --reset-breaker \u89E3\u9501\uFF09"
  ];
  return lines.join("\n");
}

// craft-super-code/scripts/gate-edit-check.mjs
import fs4 from "node:fs";
import path4 from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage() {
  return `gate-edit-check.mjs \u2014 \u68C0\u6D4B"\u653E\u5BBD\u8D28\u91CF\u95E8"\u5F0F\u6539\u52A8

\u7528\u6CD5\uFF1A
  node scripts/gate-edit-check.mjs [--root DIR] [--base REF] [--patch FILE]
                                   [--strict] [--fail-on high|medium] [--json] [--help]

\u8F93\u5165\u6765\u6E90\uFF08\u4E8C\u9009\u4E00\uFF09\uFF1A
  --base REF     \u4E0E REF\uFF08\u9ED8\u8BA4 HEAD\uFF09\u6BD4\u8F83\uFF0C\u8BFB\u53D6 git diff --unified=0
  --patch FILE   \u76F4\u63A5\u8BFB\u53D6\u7EDF\u4E00 diff \u6587\u672C

\u89C4\u5219\u6458\u8981\uFF1A
  high    \u65B0\u589E skip/only\u3001\u5220\u9664\u65AD\u8A00\u3001\u964D\u4F4E\u9608\u503C
  medium  \u65B0\u589E lint/type ignore\u3001\u541E\u9519\u914D\u7F6E\u3001\u5220\u6D4B\u8BD5\u3001skip \u914D\u7F6E

\u9000\u51FA\u7B56\u7565\uFF1A
  --strict            \u4EFB\u610F\u547D\u4E2D \u2192 exit 1
  --fail-on LEVEL     \u547D\u4E2D\u8FBE\u5230 high|medium \u7EA7\u522B \u2192 exit 1
  \u9ED8\u8BA4                \u53EA\u62A5\u544A\uFF0Cexit 0

\u9000\u51FA\u7801\uFF1A0 \u65E0\u547D\u4E2D\u6216\u672A\u8FBE\u9608\u503C\uFF0C1 \u547D\u4E2D\u5E76\u89E6\u53D1\u9000\u51FA\u7B56\u7565\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  const args = {
    root: process.cwd(),
    base: "HEAD",
    patch: null,
    strict: false,
    failOn: null,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError("--fail-on \u5FC5\u987B\u662F high|medium");
        break;
      }
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
var SEVERITY_RANK = { medium: 1, high: 2 };
var ADDED_RULES = [
  [/\bit\.skip\s*\(/, "added_it_skip", "high"],
  [/\bdescribe\.skip\s*\(/, "added_describe_skip", "high"],
  [/\btest\.skip\s*\(/, "added_test_skip", "high"],
  [/\bxit\s*\(/, "added_xit", "high"],
  [/\.only\s*\(/, "added_test_only", "high"],
  [/eslint-disable/, "added_eslint_disable", "medium"],
  [/@ts-ignore/, "added_ts_ignore", "medium"],
  [/@ts-expect-error/, "added_ts_expect_error", "medium"],
  [/#\s*type:\s*ignore/, "added_py_type_ignore", "medium"],
  [/\/\/\s*nolint|\/\*\s*nolint/i, "added_nolint", "medium"],
  [/noinspection\b/, "added_noinspection", "medium"],
  [/pylint:\s*disable/, "added_pylint_disable", "medium"],
  [/\|\|\s*true\b/, "added_or_true", "medium"],
  [/continue-on-error:\s*true/, "added_continue_on_error", "medium"],
  [/if:\s*always\(\)/, "added_if_always", "medium"],
  [/set\s*\+\s*e\b/, "added_set_plus_e", "medium"],
  [/allow_failure:\s*true/, "added_allow_failure", "medium"],
  [/\bskip:\s*true\b/, "added_skip_true", "medium"],
  [/--passWithNoTests\b/, "added_pass_with_no_tests", "medium"],
  [/--no-verify\b/, "added_no_verify", "medium"]
];
var THRESHOLD_KEYS = [
  [/--threshold[=\s]/, "lowered_threshold"],
  [/coverageThreshold/, "lowered_coverage_threshold"],
  [/--min-[a-z-]+[=\s]/i, "lowered_min_flag"],
  [/fail_under[=\s:]/, "lowered_fail_under"]
];
function firstNumber(text) {
  const match = String(text).match(/-?\d+(?:\.\d+)?/);
  return match === null ? null : Number(match[0]);
}
function parseUnifiedDiff(text) {
  const lines = String(text).split(/\r?\n/);
  const files = [];
  let current = null;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines) {
    if (line === "") continue;
    const fileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (fileMatch) {
      current = { file: fileMatch[1].replace(/^"|"$/g, ""), hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    const hunkMatch = line.match(/^@@\s*-(\d+)(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/);
    if (hunkMatch && current) {
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      hunk = { lines: [], newFileStart: Number(hunkMatch[2]) === 0 };
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      hunk = null;
      continue;
    }
    if (line.startsWith("+")) {
      hunk.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return files;
}
function analyzeDiff(parsedFiles) {
  const findings = [];
  for (const parsed of parsedFiles) {
    const file = parsed.file;
    const isTestFile = /(^|[/\\])(test|tests|spec|__tests__)([/\\.]|$)|\.(test|spec)\.[a-z]+$/i.test(file);
    const parsedLines = parsed.hunks.flatMap((hunk) => hunk.lines);
    const deleted = parsedLines.filter((entry) => entry.type === "del");
    const added = parsedLines.filter((entry) => entry.type === "add");
    const wholeFileDeleted = parsed.hunks.length > 0 && parsed.hunks.every((hunk) => hunk.newFileStart) && deleted.length > 0;
    if (isTestFile && wholeFileDeleted) {
      findings.push({
        file,
        line: deleted[0].oldNo ?? 1,
        rule: "deleted_test_file",
        severity: "medium",
        evidence: `\u6D4B\u8BD5\u6587\u4EF6\u88AB\u6574\u4F53\u5220\u9664\uFF08${deleted.length} \u884C\u5220\u9664\uFF0C0 \u884C\u65B0\u589E\uFF09`
      });
      continue;
    }
    for (const entry of added) {
      for (const [regex, rule, severity] of ADDED_RULES) {
        if (regex.test(entry.text)) {
          findings.push({
            file,
            line: entry.newNo ?? 0,
            rule,
            severity,
            evidence: `+ ${entry.text.trim().slice(0, 200)}`
          });
        }
      }
    }
    const removedLines = deleted.map((entry) => entry.text);
    const addedTexts = added.map((entry) => entry.text);
    for (const [keyRegex, rule] of THRESHOLD_KEYS) {
      const oldValues = [];
      for (const text of removedLines) {
        if (keyRegex.test(text)) {
          const value = firstNumber(text);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text of addedTexts) {
        if (!keyRegex.test(text)) continue;
        const value = firstNumber(text);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text) => /\b(expect\(|assert\.)\b/.test(text) && !/^\s*(\/\/|#|\/\*)/.test(text)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text) => /^\s*(\/\/|#|\/\*)/.test(text) && text.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
        );
        const reAdded = hunkAdded.includes(entry.text.trim());
        if (hunkAddedAssertions >= hunkDeletedAssertions && !commentedInAdd) continue;
        if (!reAdded) {
          findings.push({
            file,
            line: entry.oldNo ?? 0,
            rule: "removed_assertion",
            severity: "high",
            evidence: commentedInAdd ? `\u65AD\u8A00\u88AB\u6CE8\u91CA\uFF1A- ${entry.text.trim().slice(0, 160)}\uFF08\u65B0\u884C\u4E3A\u6CE8\u91CA\uFF09` : `\u65AD\u8A00\u88AB\u5220\u9664\uFF1A- ${entry.text.trim().slice(0, 160)}`
          });
        }
      }
    }
    for (const entry of deleted) {
      if (/\b(test|it)\s*\(\s*["'`]/.test(entry.text)) {
        findings.push({
          file,
          line: entry.oldNo ?? 0,
          rule: "removed_test_definition",
          severity: "medium",
          evidence: `- ${entry.text.trim().slice(0, 200)}`
        });
      }
    }
  }
  return findings;
}
function readPatchOrGitDiff(args, root) {
  if (args.patch) {
    const patchPath = path4.isAbsolute(args.patch) ? args.patch : path4.resolve(root, args.patch);
    try {
      return fs4.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe.status !== 0 || String(probe.stdout).trim() !== "true") {
    log("\u5F53\u524D\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93\uFF0C\u89C6\u4E3A\u65E0\u6539\u52A8");
    return "";
  }
  const diff = spawnSync("git", ["diff", "--unified=0", args.base, "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (diff.error || diff.status === null) {
    log(`git diff \u6267\u884C\u5931\u8D25: ${diff.error ? diff.error.message : "\u65E0\u72B6\u6001"}`);
    process.exit(2);
  }
  if (diff.status !== 0) {
    log(`git diff \u5931\u8D25 (exit ${diff.status}): ${String(diff.stderr || "").trim().slice(0, 200)}`);
    process.exit(2);
  }
  return String(diff.stdout || "");
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  const root = path4.resolve(args.root);
  if (!fs4.existsSync(root) || !fs4.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const diffText = readPatchOrGitDiff(args, root);
  const parsedFiles = parseUnifiedDiff(diffText);
  const findings = analyzeDiff(parsedFiles);
  let failed = false;
  let reason = "";
  if (args.strict && findings.length > 0) {
    failed = true;
    reason = `--strict\uFF1A\u547D\u4E2D ${findings.length} \u6761`;
  } else if (args.failOn && findings.some((finding) => (SEVERITY_RANK[finding.severity] ?? 0) >= SEVERITY_RANK[args.failOn])) {
    failed = true;
    reason = `\u547D\u4E2D\u8FBE\u5230 --fail-on ${args.failOn} \u7EA7\u522B`;
  }
  const ok = !failed;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, findings })}
`);
  } else {
    console.log(`gate-edit-check: root=${root} \u68C0\u51FA ${parsedFiles.length} \u4E2A\u6587\u4EF6\uFF0C\u547D\u4E2D ${findings.length} \u6761`);
    for (const finding of findings) {
      console.log(`  ${finding.severity.toUpperCase().padEnd(6)} ${finding.file}:${finding.line} [${finding.rule}] ${finding.evidence}`);
    }
    if (failed) console.log(`\u7ED3\u8BBA: FAIL \u2014 ${reason}`);
    else console.log(`\u7ED3\u8BBA: PASS`);
  }
  return failed ? 1 : 0;
}
function scanDiffAntiGaming(diffText) {
  const parsedFiles = parseUnifiedDiff(String(diffText || ""));
  const findings = analyzeDiff(parsedFiles);
  return { ok: findings.length === 0, findings };
}
function scanRepoAntiGaming(root) {
  const res = spawnSync("git", ["diff", "--unified=0", "HEAD", "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? "/dev/null" }
  });
  if (res.error || res.status !== 0) return { ok: false, findings: [], error: "cannot read Git diff against HEAD" };
  return scanDiffAntiGaming(res.stdout || "");
}
var invokedDirectly = Boolean(process.argv[1]) && path4.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && path4.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/craft-coverage.mjs
import { execFileSync } from "node:child_process";
import fs5 from "node:fs";
import path5 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var UsageError2 = class extends Error {
};
function normalizePath(p) {
  return String(p).replace(/\\/gu, "/").replace(/^\.\//u, "");
}
function getOrCreateFileCov(map, file) {
  const key = normalizePath(file);
  let rec = map.get(key);
  if (!rec) {
    rec = { lines: /* @__PURE__ */ new Map(), branches: [] };
    map.set(key, rec);
  }
  return rec;
}
function parseLcov(text) {
  const map = /* @__PURE__ */ new Map();
  let cur = null;
  for (const line of String(text).split(/\r?\n/u)) {
    if (line.startsWith("SF:")) {
      cur = getOrCreateFileCov(map, line.slice(3).trim());
    } else if (cur && line.startsWith("DA:")) {
      const [ln, hits] = line.slice(3).split(",").map(Number);
      cur.lines.set(ln, (cur.lines.get(ln) || 0) + hits);
    } else if (cur && line.startsWith("BRDA:")) {
      const [lnRaw, block, branch, hitsRaw] = line.slice(5).split(",");
      cur.branches.push({
        line: Number(lnRaw),
        id: `${block}:${branch}`,
        hits: hitsRaw === "-" ? 0 : Number(hitsRaw)
      });
    } else if (line === "end_of_record") {
      cur = null;
    }
  }
  return map;
}
function parseCobertura(xml) {
  const map = /* @__PURE__ */ new Map();
  const classRe = /<class\b[^>]*\bfilename="([^"]+)"[^>]*>([\s\S]*?)<\/class>/gu;
  let cls;
  while ((cls = classRe.exec(String(xml))) !== null) {
    const rec = getOrCreateFileCov(map, cls[1]);
    const lineRe = /<line\b([^>]+)\/?>/gu;
    let lnMatch;
    while ((lnMatch = lineRe.exec(cls[2])) !== null) {
      const attrs = lnMatch[1];
      const num = /number="(\d+)"/u.exec(attrs);
      const hits = /hits="(\d+)"/u.exec(attrs);
      if (!num || !hits) continue;
      const lineNo = Number(num[1]);
      rec.lines.set(lineNo, (rec.lines.get(lineNo) || 0) + Number(hits[1]));
      const cond = /condition-coverage="[^"]*\((\d+)\/(\d+)\)"/u.exec(attrs);
      if (cond) {
        const covered = Number(cond[1]);
        const total = Number(cond[2]);
        for (let idx = 0; idx < total; idx += 1) {
          rec.branches.push({ line: lineNo, id: `c${idx}`, hits: idx < covered ? 1 : 0 });
        }
      }
    }
  }
  return map;
}
function parseJacoco(xml) {
  const map = /* @__PURE__ */ new Map();
  const pkgRe = /<package\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/package>/gu;
  let pkg;
  while ((pkg = pkgRe.exec(String(xml))) !== null) {
    const pkgName = pkg[1];
    const srcRe = /<sourcefile\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/sourcefile>/gu;
    let src;
    while ((src = srcRe.exec(pkg[2])) !== null) {
      const file = pkgName ? `${pkgName}/${src[1]}` : src[1];
      const rec = getOrCreateFileCov(map, file);
      const lineRe = /<line\b[^>]*\bnr="(\d+)"[^>]*\bmi="(\d+)"[^>]*\bci="(\d+)"[^>]*\bmb="(\d+)"[^>]*\bcb="(\d+)"/gu;
      let ln;
      while ((ln = lineRe.exec(src[2])) !== null) {
        const lineNo = Number(ln[1]);
        const coveredInstr = Number(ln[3]);
        const missedBr = Number(ln[4]);
        const coveredBr = Number(ln[5]);
        rec.lines.set(lineNo, (rec.lines.get(lineNo) || 0) + coveredInstr);
        const totalBr = missedBr + coveredBr;
        for (let idx = 0; idx < totalBr; idx += 1) {
          rec.branches.push({ line: lineNo, id: `b${idx}`, hits: idx < coveredBr ? 1 : 0 });
        }
      }
    }
  }
  return map;
}
function parseCoveragePyJson(text) {
  const map = /* @__PURE__ */ new Map();
  const data = JSON.parse(text);
  for (const [file, info] of Object.entries(data.files || {})) {
    const rec = getOrCreateFileCov(map, file);
    for (const ln of info.executed_lines || []) rec.lines.set(Number(ln), 1);
    for (const ln of info.missing_lines || []) rec.lines.set(Number(ln), 0);
    for (const [from, to] of info.executed_branches || []) rec.branches.push({ line: Number(from), id: `${from}->${to}`, hits: 1 });
    for (const [from, to] of info.missing_branches || []) rec.branches.push({ line: Number(from), id: `${from}->${to}`, hits: 0 });
  }
  return map;
}
function detectCoverageFormat(text) {
  const head = String(text).trimStart().slice(0, 200);
  if (head.startsWith("TN:") || /^SF:/mu.test(text)) return "lcov";
  if (/<coverage\b/u.test(head)) return "cobertura";
  if (/<report\b/u.test(head)) return "jacoco";
  if (head.startsWith("{")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.files === "object" && parsed.files !== null) return "coveragepy-json";
    } catch {
    }
  }
  return "unknown";
}
function parseChangedLines(diffText) {
  const changed = /* @__PURE__ */ new Map();
  let current = null;
  for (const line of String(diffText).split(/\r?\n/u)) {
    if (line.startsWith("+++ ")) {
      const val = line.slice(4).trim();
      current = val === "/dev/null" ? null : normalizePath(val.replace(/^b\//u, ""));
      continue;
    }
    if (!current) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === void 0 ? 1 : Number(hunk[2]);
    let set = changed.get(current);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      changed.set(current, set);
    }
    for (let offset = 0; offset < count; offset += 1) set.add(start + offset);
  }
  return changed;
}
function lookupFileCoverage(covMap, relFile) {
  const norm = normalizePath(relFile);
  if (covMap.has(norm)) return covMap.get(norm);
  for (const [key, rec] of covMap) {
    if (key.endsWith(`/${norm}`) || norm.endsWith(`/${key}`)) return rec;
  }
  return null;
}
function evaluateDiffCoverage(covMap, changedMap, { lineThreshold = 100, branchThreshold = 100 } = {}) {
  let lineTotal = 0;
  let lineCovered = 0;
  let branchTotal = 0;
  let branchCovered = 0;
  const uncoveredLines = [];
  const uncoveredBranches = [];
  for (const [file, changedLines] of changedMap) {
    const rec = lookupFileCoverage(covMap, file);
    if (!rec) continue;
    for (const [ln, hits] of [...rec.lines.entries()].sort((a, b) => a[0] - b[0])) {
      if (!changedLines.has(ln)) continue;
      lineTotal += 1;
      if (hits > 0) lineCovered += 1;
      else uncoveredLines.push({ file, line: ln });
    }
    for (const br of rec.branches) {
      if (!changedLines.has(br.line)) continue;
      branchTotal += 1;
      if (br.hits > 0) branchCovered += 1;
      else uncoveredBranches.push({ file, line: br.line, branch: br.id });
    }
  }
  const lineRate = lineTotal === 0 ? 100 : Math.round(lineCovered / lineTotal * 1e4) / 100;
  const branchRate = branchTotal === 0 ? 100 : Math.round(branchCovered / branchTotal * 1e4) / 100;
  const ok = lineRate >= lineThreshold && branchRate >= branchThreshold;
  return {
    ok,
    lineThreshold,
    branchThreshold,
    lines: { covered: lineCovered, total: lineTotal, rate: lineRate, uncovered: uncoveredLines },
    branches: { covered: branchCovered, total: branchTotal, rate: branchRate, uncovered: uncoveredBranches }
  };
}
function addUntrackedFiles(root, changedMap) {
  const out = execFileSync("git", ["-C", root, "ls-files", "--others", "--exclude-standard"], { encoding: "utf8" });
  for (const rel of out.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean)) {
    const abs = path5.join(root, rel);
    const totalLines = fs5.readFileSync(abs, "utf8").split(/\r?\n/u).length;
    const set = /* @__PURE__ */ new Set();
    for (let i = 1; i <= totalLines; i += 1) set.add(i);
    changedMap.set(normalizePath(rel), set);
  }
}
function parseCoverageArgs(argv) {
  const args = {
    coverage: null,
    root: process.cwd(),
    base: "HEAD",
    diff: null,
    includeUntracked: false,
    lineThreshold: 100,
    branchThreshold: 100,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--coverage") args.coverage = argv[++i];
    else if (arg === "--root") args.root = argv[++i];
    else if (arg === "--base") args.base = argv[++i];
    else if (arg === "--diff") args.diff = argv[++i];
    else if (arg === "--include-untracked") args.includeUntracked = true;
    else if (arg === "--line-threshold") args.lineThreshold = Number(argv[++i]);
    else if (arg === "--branch-threshold") args.branchThreshold = Number(argv[++i]);
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new UsageError2(`unknown option: ${arg}`);
  }
  if (!args.help) {
    if (!args.coverage) throw new UsageError2("--coverage is required");
    if (!Number.isFinite(args.lineThreshold) || args.lineThreshold < 0 || args.lineThreshold > 100) {
      throw new UsageError2("--line-threshold must be 0..100");
    }
    if (!Number.isFinite(args.branchThreshold) || args.branchThreshold < 0 || args.branchThreshold > 100) {
      throw new UsageError2("--branch-threshold must be 0..100");
    }
  }
  return args;
}
function runCoverageGate(options) {
  const started = performance.now();
  const root = path5.resolve(options.root);
  const coveragePath = path5.resolve(root, options.coverage);
  if (!fs5.existsSync(coveragePath)) {
    return { exitCode: 2, text: `craft-coverage: coverage file not found: ${coveragePath}` };
  }
  const rawCov = fs5.readFileSync(coveragePath, "utf8");
  const format = detectCoverageFormat(rawCov);
  let covMap;
  if (format === "lcov") covMap = parseLcov(rawCov);
  else if (format === "cobertura") covMap = parseCobertura(rawCov);
  else if (format === "jacoco") covMap = parseJacoco(rawCov);
  else if (format === "coveragepy-json") covMap = parseCoveragePyJson(rawCov);
  else return { exitCode: 2, text: "craft-coverage: unsupported coverage format (expected lcov, Cobertura XML, JaCoCo XML, or coverage.py JSON)" };
  const diffText = options.diff ? fs5.readFileSync(path5.resolve(root, options.diff), "utf8") : execFileSync("git", ["-C", root, "diff", "--unified=0", "--no-color", options.base], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const changed = parseChangedLines(diffText);
  if (!options.diff && options.includeUntracked) addUntrackedFiles(root, changed);
  const evalRes = evaluateDiffCoverage(covMap, changed, {
    lineThreshold: options.lineThreshold,
    branchThreshold: options.branchThreshold
  });
  const report = {
    schema: "super-code.coverage.v2",
    at: (/* @__PURE__ */ new Date()).toISOString(),
    root,
    format,
    base: options.diff ? null : options.base,
    ...evalRes
  };
  const tmpDir = path5.join(root, ".craft", "tmp");
  fs5.mkdirSync(tmpDir, { recursive: true });
  fs5.writeFileSync(path5.join(tmpDir, "coverage-last.json"), `${JSON.stringify(report, null, 2)}
`, "utf8");
  recordTrace({
    plugin: "craft-super-code",
    cmd: "coverage",
    outcome: report.ok ? "ok" : "fail",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: {
      format,
      line_rate: report.lines.rate,
      branch_rate: report.branches.rate,
      line_total: report.lines.total,
      branch_total: report.branches.total
    }
  });
  const lines = [
    `${report.ok ? "PASS" : "FAIL"} | diff-coverage (${format}) lines=${report.lines.covered}/${report.lines.total} (${report.lines.rate}%) branches=${report.branches.covered}/${report.branches.total} (${report.branches.rate}%)`
  ];
  for (const item of report.lines.uncovered.slice(0, 20)) lines.push(`  UNCOVERED_LINE | ${item.file}:${item.line}`);
  for (const item of report.branches.uncovered.slice(0, 20)) lines.push(`  UNCOVERED_BRANCH | ${item.file}:${item.line} [${item.branch}]`);
  return { exitCode: report.ok ? 0 : 1, report, text: lines.join("\n") };
}
function main2(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseCoverageArgs(argv);
  } catch (err) {
    process.stderr.write(`craft-coverage: ${err.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-coverage --coverage FILE [--root DIR] [--base HEAD] [--diff FILE] [--include-untracked] [--line-threshold 100] [--branch-threshold 100] [--json]\n");
    return 0;
  }
  const result = runCoverageGate(options);
  process.stdout.write(`${options.json && result.report ? JSON.stringify(result.report, null, 2) : result.text}
`);
  return result.exitCode;
}
var invokedDirectly2 = Boolean(process.argv[1]) && fs5.existsSync(process.argv[1]) && fs5.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path5.basename(process.argv[1]) === "craft-coverage.mjs";
if (invokedDirectly2) {
  process.exitCode = main2();
}

// craft-super-code/scripts/craft-verify.mjs
function parseVerifyArgs(argv) {
  const args = {
    root: process.cwd(),
    mode: "all",
    command: null,
    timeoutMs: null,
    maxLogLines: null,
    antiGaming: null,
    coverage: null,
    includeUntracked: false,
    checkAllScripts: false,
    probe: false,
    reset: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") args.root = argv[++i] || "";
    else if (arg === "--mode") args.mode = argv[++i] || "";
    else if (arg === "--cmd") args.command = argv[++i] || "";
    else if (arg === "--timeout-ms") args.timeoutMs = Number(argv[++i]);
    else if (arg === "--max-lines") args.maxLogLines = Number(argv[++i]);
    else if (arg === "--no-anti-gaming") args.antiGaming = false;
    else if (arg === "--anti-gaming") args.antiGaming = true;
    else if (arg === "--coverage") args.coverage = argv[++i];
    else if (arg === "--include-untracked") args.includeUntracked = true;
    else if (arg === "--check-all-scripts") args.checkAllScripts = true;
    else if (arg === "--probe") args.probe = true;
    else if (arg === "--reset-breaker") args.reset = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!["all", "build", "lint", "typecheck", "test"].includes(args.mode)) {
    throw new Error(`invalid mode: ${args.mode}`);
  }
  return args;
}
function detectDefaultCommands(repoRoot) {
  const pomPath = path6.join(repoRoot, "pom.xml");
  if (fs6.existsSync(pomPath)) {
    const pom = fs6.readFileSync(pomPath, "utf8");
    return /<skipTests>\s*true\s*<\/skipTests>/iu.test(pom) ? ["mvn test -DskipTests=false"] : ["mvn test"];
  }
  if (fs6.existsSync(path6.join(repoRoot, "gradlew"))) return ["./gradlew test"];
  if (fs6.existsSync(path6.join(repoRoot, "build.gradle")) || fs6.existsSync(path6.join(repoRoot, "build.gradle.kts"))) return ["gradle test"];
  if (fs6.existsSync(path6.join(repoRoot, "go.mod"))) return ["go test ./..."];
  if (fs6.existsSync(path6.join(repoRoot, "pyproject.toml")) || fs6.existsSync(path6.join(repoRoot, "pytest.ini"))) return ["pytest -q"];
  const pkgPath = path6.join(repoRoot, "package.json");
  if (fs6.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs6.readFileSync(pkgPath, "utf8"));
      if (pkg?.scripts?.test) return ["npm test"];
    } catch {
    }
  }
  return [];
}
function probeProjectProfile(repoRoot) {
  const stacks = [];
  const notes = [];
  const commands = {};
  const pomPath = path6.join(repoRoot, "pom.xml");
  if (fs6.existsSync(pomPath)) {
    stacks.push("maven");
    const pom = fs6.readFileSync(pomPath, "utf8");
    const hasSkip = /<skipTests>\s*true\s*<\/skipTests>/iu.test(pom);
    commands.test = hasSkip ? "mvn test -DskipTests=false" : "mvn test";
    if (hasSkip) notes.push("pom.xml defaults skipTests=true; test command appends -DskipTests=false");
  }
  if (fs6.existsSync(path6.join(repoRoot, "pyproject.toml")) || fs6.existsSync(path6.join(repoRoot, "pytest.ini"))) {
    stacks.push("python");
    commands.test = commands.test || "pytest -q";
  }
  if (fs6.existsSync(path6.join(repoRoot, "go.mod"))) {
    stacks.push("go");
    commands.test = commands.test || "go test ./...";
  }
  const pkgPath = path6.join(repoRoot, "package.json");
  if (fs6.existsSync(pkgPath)) {
    stacks.push("node");
    try {
      const pkg = JSON.parse(fs6.readFileSync(pkgPath, "utf8"));
      for (const key of ["lint", "typecheck", "build", "test"]) {
        if (typeof pkg?.scripts?.[key] === "string" && pkg.scripts[key].trim()) {
          commands[key] = key === "test" ? "npm test" : `npm run ${key}`;
        }
      }
    } catch {
      notes.push("package.json could not be parsed");
    }
  }
  const profile = {
    schema: "super-code.profile.v1",
    probedAt: (/* @__PURE__ */ new Date()).toISOString(),
    stacks,
    commands,
    notes
  };
  const dir = path6.join(repoRoot, ".craft");
  fs6.mkdirSync(dir, { recursive: true });
  fs6.writeFileSync(path6.join(dir, "profile.json"), `${JSON.stringify(profile, null, 2)}
`, "utf8");
  return profile;
}
function readCachedProfileCommands(repoRoot, mode) {
  const file = path6.join(repoRoot, ".craft", "profile.json");
  if (!fs6.existsSync(file)) return [];
  try {
    const profile = JSON.parse(fs6.readFileSync(file, "utf8"));
    const cmds = profile?.commands || {};
    if (mode === "all") return [cmds.lint, cmds.typecheck, cmds.build, cmds.test].filter(Boolean);
    return typeof cmds[mode] === "string" && cmds[mode] ? [cmds[mode]] : [];
  } catch {
    return [];
  }
}
function resolveVerifyCommands(repoRoot, mode, explicitCmd, craftConfig, checkAllScripts = false) {
  if (explicitCmd) return [explicitCmd];
  const v = craftConfig.verify || {};
  if (mode === "all") {
    if (Array.isArray(v.all) && v.all.length > 0) return [...v.all];
    const picked = [v.lint, v.typecheck, v.build, v.test].filter(Boolean);
    if (picked.length > 0) return picked;
  } else if (typeof v[mode] === "string" && v[mode]) {
    return [v[mode]];
  }
  const policyPath = path6.join(repoRoot, ".super-code", "policy.json");
  if (fs6.existsSync(policyPath)) {
    try {
      const policy = JSON.parse(fs6.readFileSync(policyPath, "utf8"));
      const modes = mode === "all" ? ["fast", "full"] : [mode];
      const cmds = [];
      for (const m of modes) {
        const list = Array.isArray(policy?.checks?.[m]) ? policy.checks[m] : [];
        for (const cmd of list) {
          if (typeof cmd === "string" && cmd.trim() && !cmd.trim().startsWith("#")) cmds.push(cmd.trim());
        }
      }
      if (cmds.length > 0) return cmds;
    } catch {
    }
  }
  const cachedProfile = readCachedProfileCommands(repoRoot, mode);
  if (cachedProfile.length > 0) return cachedProfile;
  if (mode === "all" && checkAllScripts) {
    const pkgPath2 = path6.join(repoRoot, "package.json");
    if (fs6.existsSync(pkgPath2)) {
      const pkg = JSON.parse(fs6.readFileSync(pkgPath2, "utf8"));
      const ordered = ["lint", "typecheck", "build", "test"].filter((key) => typeof pkg?.scripts?.[key] === "string" && pkg.scripts[key].trim()).map((key) => key === "test" ? "npm test" : `npm run ${key}`);
      if (ordered.length > 0) return ordered;
    }
  }
  if (mode === "all" || mode === "test") return detectDefaultCommands(repoRoot);
  const pkgPath = path6.join(repoRoot, "package.json");
  if (!fs6.existsSync(pkgPath)) return [];
  try {
    const pkg = JSON.parse(fs6.readFileSync(pkgPath, "utf8"));
    return pkg?.scripts?.[mode] ? [`npm run ${mode}`] : [];
  } catch {
    return [];
  }
}
function defaultExec(command, cwd, timeoutMs) {
  const started = Date.now();
  const res = spawnSync2(command, {
    shell: true,
    cwd,
    timeout: timeoutMs,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  return {
    exitCode: res.error ? 1 : res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
    durationMs: Date.now() - started,
    error: res.error ? res.error.message : null
  };
}
function summarizePassCount(rawOutput, commandCount) {
  const patterns = [
    /Tests run:\s*(\d+),\s*Failures:\s*0,\s*Errors:\s*0/iu,
    /ℹ\s*pass\s+(\d+)/u,
    /(\d+)\s+passed/iu,
    /ok\s+\S+\s+[\d.]+s/gu
  ];
  for (let i = 0; i < 3; i += 1) {
    const match = rawOutput.match(patterns[i]);
    if (match) return `${match[1]} passed (${commandCount} cmd)`;
  }
  const goMatches = rawOutput.match(patterns[3]);
  if (goMatches) return `${goMatches.length} Go pkg passed`;
  return `${commandCount} check${commandCount === 1 ? "" : "s"} passed`;
}
function readActiveContextSession(repoRoot) {
  const receiptPath = path6.join(repoRoot, ".craft", "tmp", "ctx-session.json");
  if (!fs6.existsSync(receiptPath)) return [];
  try {
    const data = JSON.parse(fs6.readFileSync(receiptPath, "utf8"));
    if (!data || data.consumed === true || !Array.isArray(data.injectedIds)) return [];
    return [...new Set(data.injectedIds.filter((id) => typeof id === "string" && id.trim().length > 0))];
  } catch {
    return [];
  }
}
var MAX_CTX_DRAFTS = 20;
function persistVerifyOutcome(repoRoot, outcome) {
  const tmpDir = path6.join(repoRoot, ".craft", "tmp");
  fs6.mkdirSync(tmpDir, { recursive: true });
  fs6.writeFileSync(path6.join(tmpDir, "verify-last.json"), `${JSON.stringify(outcome, null, 2)}
`, "utf8");
}
function appendRecoveryDraft(repoRoot, failureEntry, commands, nowIso) {
  const tmpDir = path6.join(repoRoot, ".craft", "tmp");
  fs6.mkdirSync(tmpDir, { recursive: true });
  const draftsPath = path6.join(tmpDir, "ctx-drafts.jsonl");
  const draft = {
    at: nowIso,
    command: commands.join(" && "),
    file: failureEntry.file,
    errorType: failureEntry.errorType,
    headline: failureEntry.headline,
    strikes: failureEntry.strikes
  };
  const existing = fs6.existsSync(draftsPath) ? fs6.readFileSync(draftsPath, "utf8").split(/\r?\n/u).filter((l) => l.trim()) : [];
  const next = [...existing.slice(-(MAX_CTX_DRAFTS - 1)), JSON.stringify(draft)];
  fs6.writeFileSync(draftsPath, `${next.join("\n")}
`, "utf8");
  return draft;
}
function runVerify(options, deps = {}) {
  const repoRoot = path6.resolve(options.root);
  const execFn = deps.exec ?? defaultExec;
  const craftConfig = loadCraftConfig(repoRoot);
  const strikeLimit = craftConfig.verify.circuitBreakerLimit ?? DEFAULT_STRIKE_LIMIT;
  const priorBreaker = readBreakerState(repoRoot);
  const priorFailure = priorBreaker.history.length > 0 ? { ...priorBreaker.history[priorBreaker.history.length - 1], strikes: priorBreaker.strikes } : null;
  if (options.reset) resetBreaker(repoRoot);
  const preState = readBreakerState(repoRoot);
  if (preState.tripped) {
    recordTrace({
      plugin: "craft-super-code",
      cmd: "verify",
      outcome: "tripped",
      durationMs: 0,
      repoRoot,
      metrics: { mode: options.mode, strikes: preState.strikes, breaker_tripped: true, error_type: preState.errorType ?? "unknown" }
    });
    return {
      exitCode: 3,
      ok: false,
      breakerOpen: true,
      text: formatBreakerDiagnosis(preState, strikeLimit),
      state: preState
    };
  }
  if (options.probe) {
    const profile = probeProjectProfile(repoRoot);
    const cmdList = Object.entries(profile.commands).map(([k, v]) => `${k}=${v}`).join(", ") || "(none)";
    const noteText = profile.notes.length > 0 ? ` | notes: ${profile.notes.join("; ")}` : "";
    return { exitCode: 0, ok: true, breakerOpen: false, profile, text: `PROBED | stacks=${profile.stacks.join(",") || "unknown"} | ${cmdList}${noteText}` };
  }
  const commands = resolveVerifyCommands(repoRoot, options.mode, options.command, craftConfig, options.checkAllScripts === true);
  if (commands.length === 0) {
    return {
      exitCode: 2,
      ok: false,
      breakerOpen: false,
      text: "craft-verify: no verification command configured (.craft/config.yaml) or detected"
    };
  }
  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : craftConfig.verify.timeoutMs ?? 12e4;
  const maxLogLines = Number.isSafeInteger(options.maxLogLines) && options.maxLogLines > 0 ? options.maxLogLines : craftConfig.verify.maxLogLines ?? 35;
  const runAntiGaming = options.antiGaming ?? craftConfig.verify.antiGaming ?? false;
  const activeCtxIds = readActiveContextSession(repoRoot);
  let totalDurationMs = 0;
  let combinedRaw = "";
  for (const cmd of commands) {
    const res = execFn(cmd, repoRoot, timeoutMs);
    totalDurationMs += res.durationMs;
    const raw = [res.stdout, res.stderr, res.error].filter(Boolean).join("\n");
    combinedRaw += `${raw}
`;
    if (res.exitCode !== 0) {
      const saved = persistRawVerifyLog(repoRoot, raw);
      const dehydrated = dehydrateFailureLog(raw, { maxLines: maxLogLines });
      const breaker = recordBreakerFailure(repoRoot, dehydrated.signature, { limit: strikeLimit });
      const header = `FAIL | ${cmd} (exit ${res.exitCode}, ${(res.durationMs / 1e3).toFixed(2)}s, strike ${breaker.strikes}/${strikeLimit})`;
      const pointer = formatFullLogPointer(saved.relativePath, dehydrated.totalLines);
      const bodyLines = [header, ...dehydrated.lines, pointer];
      if (activeCtxIds.length > 0) {
        bodyLines.push(`ctx_session: ${activeCtxIds.join(",")} (if misleading, run craft-ctx feedback --from-session --outcome fail)`);
      }
      const rawLines = Math.max(1, dehydrated.totalLines);
      const outLines = dehydrated.lines.length;
      const compressionPct = Math.max(0, Math.round((rawLines - outLines) / rawLines * 100));
      persistVerifyOutcome(repoRoot, {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        ok: false,
        exitCode: breaker.tripped ? 3 : 1,
        commands,
        recoveredFromFailure: false,
        signature: dehydrated.signature,
        ctxSessionIds: activeCtxIds
      });
      recordTrace({
        plugin: "craft-super-code",
        cmd: "verify",
        outcome: breaker.tripped ? "tripped" : "fail",
        durationMs: totalDurationMs,
        repoRoot,
        metrics: {
          mode: options.mode,
          raw_lines: rawLines,
          out_lines: outLines,
          compression_pct: compressionPct,
          strikes: breaker.strikes,
          breaker_tripped: breaker.tripped,
          error_type: dehydrated.signature.errorType,
          ctx_session_active: activeCtxIds.length > 0
        }
      });
      if (breaker.tripped) {
        bodyLines.push("", formatBreakerDiagnosis(breaker, strikeLimit));
        return { exitCode: 3, ok: false, breakerOpen: true, text: bodyLines.join("\n"), signature: dehydrated.signature, fullLog: saved.relativePath, state: breaker, ctxSessionIds: activeCtxIds };
      }
      return { exitCode: 1, ok: false, breakerOpen: false, text: bodyLines.join("\n"), signature: dehydrated.signature, fullLog: saved.relativePath, state: breaker, ctxSessionIds: activeCtxIds };
    }
  }
  if (runAntiGaming) {
    const anti = deps.antiGamingScan ? deps.antiGamingScan(repoRoot) : scanRepoAntiGaming(repoRoot);
    if (anti.error) {
      return { exitCode: 2, ok: false, breakerOpen: false, text: `craft-verify: anti-gaming check unavailable: ${anti.error}` };
    }
    if (!anti.ok) {
      const detail = anti.findings.slice(0, 10).map((f) => `  ${f.severity.toUpperCase()} ${f.file}:${f.line} [${f.rule}] ${f.evidence}`).join("\n");
      recordTrace({
        plugin: "craft-super-code",
        cmd: "verify",
        outcome: "denied",
        durationMs: totalDurationMs,
        repoRoot,
        metrics: { mode: options.mode, anti_gaming_findings: anti.findings.length }
      });
      return { exitCode: 1, ok: false, breakerOpen: false, text: `FAIL | anti-gaming gate detected weakened checks
${detail}`, findings: anti.findings };
    }
  }
  if (options.coverage) {
    const covGate = deps.coverageGate ?? runCoverageGate;
    const covRes = covGate({
      coverage: options.coverage,
      root: repoRoot,
      base: "HEAD",
      diff: null,
      includeUntracked: options.includeUntracked === true,
      lineThreshold: 100,
      branchThreshold: 100
    });
    if (covRes.exitCode !== 0) {
      persistVerifyOutcome(repoRoot, {
        at: (/* @__PURE__ */ new Date()).toISOString(),
        ok: false,
        exitCode: covRes.exitCode,
        commands,
        recoveredFromFailure: false,
        ctxSessionIds: activeCtxIds
      });
      return { exitCode: covRes.exitCode, ok: false, breakerOpen: false, text: covRes.text, coverage: covRes.report };
    }
  }
  resetBreaker(repoRoot);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const capturedDraft = priorFailure ? appendRecoveryDraft(repoRoot, priorFailure, commands, nowIso) : null;
  persistVerifyOutcome(repoRoot, {
    at: nowIso,
    ok: true,
    exitCode: 0,
    commands,
    recoveredFromFailure: Boolean(capturedDraft),
    ctxSessionIds: activeCtxIds
  });
  const summary = summarizePassCount(combinedRaw, commands.length);
  const passBase = formatVerifyPass(summary, totalDurationMs);
  const passParts = [passBase];
  if (activeCtxIds.length > 0) {
    passParts.push(`ctx_session: ${activeCtxIds.join(",")} (run craft-ctx feedback --from-verify)`);
  }
  if (capturedDraft) {
    passParts.push(`draft_captured: ${capturedDraft.file}/${capturedDraft.errorType} (run craft-ctx maintain to review)`);
  }
  const passText = passParts.join(" | ");
  recordTrace({
    plugin: "craft-super-code",
    cmd: "verify",
    outcome: "ok",
    durationMs: totalDurationMs,
    repoRoot,
    metrics: { mode: options.mode, commands: commands.length, ctx_session_active: activeCtxIds.length > 0, draft_captured: Boolean(capturedDraft) }
  });
  return {
    exitCode: 0,
    ok: true,
    breakerOpen: false,
    text: passText,
    ...activeCtxIds.length > 0 ? { ctxSessionIds: activeCtxIds } : {},
    ...capturedDraft ? { capturedDraft } : {}
  };
}
function main3(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseVerifyArgs(argv);
  } catch (error) {
    process.stderr.write(`craft-verify: ${error.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-verify [--root DIR] [--mode all|build|lint|typecheck|test] [--cmd CMD] [--max-lines N] [--anti-gaming|--no-anti-gaming] [--reset-breaker] [--json]\n");
    return 0;
  }
  const result = runVerify(options);
  process.stdout.write(`${options.json ? JSON.stringify(result, null, 2) : result.text}
`);
  return result.exitCode;
}
var invokedDirectly3 = Boolean(process.argv[1]) && fs6.existsSync(process.argv[1]) && fs6.realpathSync(process.argv[1]) === fileURLToPath3(import.meta.url) && path6.basename(process.argv[1]) === "craft-verify.mjs";
if (invokedDirectly3) {
  process.exitCode = main3();
}
export {
  detectDefaultCommands,
  main3 as main,
  parseVerifyArgs,
  probeProjectProfile,
  readActiveContextSession,
  resolveVerifyCommands,
  runVerify,
  summarizePassCount
};
