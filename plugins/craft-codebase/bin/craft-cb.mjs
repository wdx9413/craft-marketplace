#!/usr/bin/env node

// craft-codebase/cli.ts
import path4 from "node:path";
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

// craft-codebase/structural-index.ts
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import path3 from "node:path";
import { DatabaseSync } from "node:sqlite";

// ../craft-common/craft-common-base/dist/compact-output.js
var DEFAULT_MAX_IMPACT_ITEMS = 15;
var HARD_MAX_IMPACT_ITEMS = 20;
var DEFAULT_MAX_OUTPUT_LINES = 150;
function formatPipeLine(location, kind, detail) {
  const cleanDetail = detail.replace(/\s+/gu, " ").trim();
  return `${location.trim()} | ${kind.trim()} | ${cleanDetail}`;
}
function directoryBucket(filePath, depth) {
  const normalized = filePath.replace(/\\/gu, "/").replace(/^\.\//u, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 1)
    return "./";
  const dirParts = parts.slice(0, Math.min(depth, parts.length - 1));
  return `${dirParts.join("/")}/`;
}
function formatBoundedList(items, options = {}) {
  const rawMax = options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS;
  const maxItems = Math.max(1, Math.min(HARD_MAX_IMPACT_ITEMS, rawMax));
  const dirDepth = Math.max(1, options.dirDepth ?? 1);
  if (items.length <= maxItems) {
    return { lines: items.map((item) => item.line), total: items.length, truncated: false, summary: null };
  }
  const counts = /* @__PURE__ */ new Map();
  for (const item of items) {
    const bucket = directoryBucket(item.path, dirDepth);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  const breakdown = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([dir, count]) => `${dir} (${count})`).join(", ");
  const summary = `\u5171 ${items.length} \u5904\uFF1A${breakdown}`;
  return {
    lines: [...items.slice(0, maxItems).map((item) => item.line), summary],
    total: items.length,
    truncated: true,
    summary
  };
}
function capOutputLines(lines, maxLines = DEFAULT_MAX_OUTPUT_LINES) {
  const limit = Math.max(1, maxLines);
  if (lines.length <= limit)
    return [...lines];
  const kept = lines.slice(0, Math.max(1, limit - 1));
  kept.push(`... truncated ${lines.length - kept.length} lines (limit ${limit})`);
  return kept;
}

// craft-codebase/structural-parser.ts
import path2 from "node:path";
function detectLanguage(filePath) {
  const ext = path2.extname(filePath).toLowerCase();
  if (ext === ".java") return "java";
  if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") return "javascript";
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  return null;
}
function expandLeadingContext(lines, startLine, language) {
  let idx = Math.max(0, startLine - 1);
  let inBlockComment = false;
  while (idx > 0) {
    const prev = lines[idx - 1].trim();
    if (inBlockComment) {
      idx -= 1;
      if (prev.startsWith("/*")) inBlockComment = false;
      continue;
    }
    if (prev === "") break;
    if (language === "python") {
      if (prev.startsWith("@") || prev.startsWith("#")) {
        idx -= 1;
        continue;
      }
      break;
    }
    if (prev.startsWith("@") || prev.startsWith("//") || prev.startsWith("*")) {
      idx -= 1;
      continue;
    }
    if (prev.endsWith("*/")) {
      idx -= 1;
      if (!prev.startsWith("/*")) inBlockComment = true;
      continue;
    }
    if (prev.startsWith("/*")) {
      idx -= 1;
      continue;
    }
    break;
  }
  return idx + 1;
}
function findBraceBlockEnd(lines, startIdx) {
  let depth = 0;
  let seenOpen = false;
  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i];
    let quote = null;
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      const next = line[c + 1];
      if (quote) {
        if (ch === "\\" && c + 1 < line.length) {
          c += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") {
        depth += 1;
        seenOpen = true;
      } else if (ch === "}") {
        depth -= 1;
        if (seenOpen && depth <= 0) return i + 1;
      }
    }
    if (!seenOpen && line.trim().endsWith(";")) return i + 1;
  }
  return startIdx + 1;
}
function findPythonBlockEnd(lines, startIdx) {
  const baseLine = lines[startIdx];
  const baseIndent = baseLine.length - baseLine.trimStart().length;
  let end = startIdx + 1;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent <= baseIndent) break;
    end = i + 1;
  }
  return end;
}
function cleanSignature(line) {
  return line.trim().replace(/\s*\{\s*$/u, "").replace(/\s*:\s*$/u, "").replace(/\s+/gu, " ");
}
var JAVA_TYPE_RE = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed)\s+)*(class|interface|record|enum)\s+([A-Za-z_][\w$]*)/u;
var JAVA_METHOD_RE = /^\s*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default)\s+)+(?:<[^>]+>\s+)?(?:[\w$<>,.?[\]\s]+?\s+)?([A-Za-z_][\w$]*)\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\s*(?:\{|;)?\s*$/u;
var JAVA_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "try", "else", "return", "new", "throw", "synchronized"]);
var TS_DECL_RE = /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/u;
var TS_ARROW_RE = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/u;
var TS_METHOD_RE = /^\s*(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::[^{;]+)?\s*\{/u;
var TS_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "function", "constructor", "return", "super"]);
var PY_CLASS_RE = /^\s*class\s+([A-Za-z_]\w*)/u;
var PY_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/u;
var GO_TYPE_RE = /^\s*type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/u;
var GO_FUNC_RE = /^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*(?:\[[^\]]+\])?\s*\(/u;
var CALL_TOKEN_RE = /\b([A-Za-z_$][\w$]*)\s*\(/gu;
var SKIP_CALLS = /* @__PURE__ */ new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "throw",
  "new",
  "typeof",
  "super",
  "this",
  "function",
  "class",
  "def",
  "func",
  "import",
  "from",
  "require",
  "print",
  "println",
  "len",
  "make",
  "append"
]);
function extractReferences(lines, declNamesByLine) {
  const refs = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const declaredHere = declNamesByLine.get(lineNo);
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    const seenOnLine = /* @__PURE__ */ new Set();
    for (const match of raw.matchAll(CALL_TOKEN_RE)) {
      const name = match[1];
      if (SKIP_CALLS.has(name) || name.length < 2 || seenOnLine.has(name) || declaredHere?.has(name)) continue;
      seenOnLine.add(name);
      refs.push({ symbolName: name, line: lineNo, snippet: trimmed.slice(0, 120) });
    }
  }
  return refs;
}
function parseSourceStructure(filePath, content, language) {
  const lang = language ?? detectLanguage(filePath);
  if (!lang) throw new Error(`unsupported language for ${filePath}`);
  const lines = content.replace(/\r\n/gu, "\n").split("\n");
  const symbols = [];
  const declNamesByLine = /* @__PURE__ */ new Map();
  const recordDecl = (lineNo, name) => {
    const set = declNamesByLine.get(lineNo) ?? /* @__PURE__ */ new Set();
    set.add(name);
    declNamesByLine.set(lineNo, set);
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    const lineNo = i + 1;
    if (lang === "java") {
      const typeMatch = line.match(JAVA_TYPE_RE);
      if (typeMatch) {
        const kind = typeMatch[1];
        const name = typeMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const methodMatch = line.match(JAVA_METHOD_RE);
      if (methodMatch && !JAVA_CONTROL.has(methodMatch[1])) {
        const name = methodMatch[1];
        const kind = /^[A-Z]/u.test(name) ? "constructor" : "method";
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "typescript" || lang === "javascript") {
      const declMatch = line.match(TS_DECL_RE);
      if (declMatch) {
        const kind = declMatch[1];
        const name = declMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const arrowMatch = line.match(TS_ARROW_RE);
      if (arrowMatch) {
        const name = arrowMatch[1];
        symbols.push({ name, kind: "function", startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const methodMatch = line.match(TS_METHOD_RE);
      if (methodMatch && !TS_CONTROL.has(methodMatch[1])) {
        const name = methodMatch[1];
        symbols.push({ name, kind: "method", startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "python") {
      const clsMatch = line.match(PY_CLASS_RE);
      if (clsMatch) {
        const name = clsMatch[1];
        symbols.push({ name, kind: "class", startLine: lineNo, endLine: findPythonBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const defMatch = line.match(PY_DEF_RE);
      if (defMatch) {
        const name = defMatch[1];
        const isMethod = line.length - line.trimStart().length > 0;
        symbols.push({ name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findPythonBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "go") {
      const typeMatch = line.match(GO_TYPE_RE);
      if (typeMatch) {
        const name = typeMatch[1];
        const kind = typeMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const funcMatch = line.match(GO_FUNC_RE);
      if (funcMatch) {
        const name = funcMatch[1];
        const isMethod = /^\s*func\s*\(/u.test(line);
        symbols.push({ name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findBraceBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
    }
  }
  return { language: lang, symbols, references: extractReferences(lines, declNamesByLine) };
}
var defaultStructuralBackend = {
  name: "craft-structural-v1",
  parse: (filePath, content, language) => parseSourceStructure(filePath, content, language)
};

// craft-codebase/structural-index.ts
var DEFAULT_EXCLUDES = /* @__PURE__ */ new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".craft",
  ".craft_data",
  "coverage",
  ".venv",
  "__pycache__",
  ".idea",
  ".gradle",
  "vendor",
  ".next"
]);
var TEST_FILE_PATTERN = /(?:Test\.java$|\.test\.[tj]sx?$|\.spec\.[tj]sx?$|^test_.*\.py$|_test\.py$|_test\.go$|(?:^|\/)(?:tests?|__tests__)\/)/iu;
var StructuralCodebaseIndex = class {
  repoRoot;
  dbPath;
  #backend;
  #db;
  #excludes;
  constructor(repoRoot, options = {}) {
    this.repoRoot = path3.resolve(repoRoot);
    this.#backend = options.backend ?? defaultStructuralBackend;
    const cfg = loadCraftConfig(this.repoRoot);
    this.#excludes = /* @__PURE__ */ new Set([...DEFAULT_EXCLUDES, ...cfg.codebase.exclude ?? []]);
    this.dbPath = options.dbPath ?? path3.join(this.repoRoot, ".craft", "cache", "codebase.sqlite");
    fs2.mkdirSync(path3.dirname(this.dbPath), { recursive: true });
    this.#db = new DatabaseSync(this.dbPath);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS files (
        rel_path TEXT PRIMARY KEY,
        language TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS symbols (
        rel_path TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        doc_start_line INTEGER NOT NULL,
        signature TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
      CREATE INDEX IF NOT EXISTS idx_symbols_path ON symbols(rel_path);
      CREATE TABLE IF NOT EXISTS refs (
        rel_path TEXT NOT NULL,
        symbol_name TEXT NOT NULL,
        line INTEGER NOT NULL,
        snippet TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_refs_name ON refs(symbol_name);
      CREATE INDEX IF NOT EXISTS idx_refs_path ON refs(rel_path);
    `);
  }
  close() {
    this.#db.close();
  }
  walkSourceFiles(scopeRel) {
    const startDir = scopeRel ? path3.resolve(this.repoRoot, scopeRel) : this.repoRoot;
    if (!fs2.existsSync(startDir)) return [];
    const stat = fs2.statSync(startDir);
    if (stat.isFile()) {
      const rel = path3.relative(this.repoRoot, startDir).split(path3.sep).join("/");
      return detectLanguage(rel) ? [rel] : [];
    }
    const found = [];
    const stack = [startDir];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of fs2.readdirSync(dir, { withFileTypes: true })) {
        if (this.#excludes.has(entry.name)) continue;
        const full = path3.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && detectLanguage(entry.name)) {
          found.push(path3.relative(this.repoRoot, full).split(path3.sep).join("/"));
        }
      }
    }
    return found.sort();
  }
  /** Incrementally refresh files whose `mtime_ms` + `size` + `sha256` changed. */
  sync(scopeRel) {
    const diskFiles = this.walkSourceFiles(scopeRel);
    const diskSet = new Set(diskFiles);
    const getFile = this.#db.prepare("SELECT mtime_ms, size, sha256 FROM files WHERE rel_path = ?");
    const upsertFile = this.#db.prepare("INSERT OR REPLACE INTO files (rel_path, language, mtime_ms, size, sha256) VALUES (?, ?, ?, ?, ?)");
    const deleteSymbols = this.#db.prepare("DELETE FROM symbols WHERE rel_path = ?");
    const deleteRefs = this.#db.prepare("DELETE FROM refs WHERE rel_path = ?");
    const insertSymbol = this.#db.prepare("INSERT INTO symbols (rel_path, name, kind, start_line, end_line, doc_start_line, signature) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const insertRef = this.#db.prepare("INSERT INTO refs (rel_path, symbol_name, line, snippet) VALUES (?, ?, ?, ?)");
    let parsed = 0;
    let reused = 0;
    let removed = 0;
    this.#db.exec("BEGIN");
    try {
      for (const rel of diskFiles) {
        const full = path3.join(this.repoRoot, rel);
        const st = fs2.statSync(full);
        const existing = getFile.get(rel);
        if (existing && existing.mtime_ms === st.mtimeMs && existing.size === st.size) {
          reused += 1;
          continue;
        }
        const content = fs2.readFileSync(full, "utf8");
        const sha = createHash("sha256").update(content, "utf8").digest("hex");
        if (existing && existing.sha256 === sha) {
          upsertFile.run(rel, detectLanguage(rel), st.mtimeMs, st.size, sha);
          reused += 1;
          continue;
        }
        const language = detectLanguage(rel);
        const result = this.#backend.parse(rel, content, language);
        upsertFile.run(rel, language, st.mtimeMs, st.size, sha);
        deleteSymbols.run(rel);
        deleteRefs.run(rel);
        for (const sym of result.symbols) {
          insertSymbol.run(rel, sym.name, sym.kind, sym.startLine, sym.endLine, sym.docStartLine, sym.signature);
        }
        for (const ref of result.references) {
          insertRef.run(rel, ref.symbolName, ref.line, ref.snippet);
        }
        parsed += 1;
      }
      if (!scopeRel) {
        const cached = this.#db.prepare("SELECT rel_path FROM files").all();
        const delFile = this.#db.prepare("DELETE FROM files WHERE rel_path = ?");
        for (const row of cached) {
          if (!diskSet.has(row.rel_path)) {
            delFile.run(row.rel_path);
            deleteSymbols.run(row.rel_path);
            deleteRefs.run(row.rel_path);
            removed += 1;
          }
        }
      }
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    return { parsed, reused, removed };
  }
  /** Command 1: `craft-cb outline <file>` — pipe-delimited skeleton without bodies. */
  outline(fileRel) {
    const rel = path3.relative(this.repoRoot, path3.resolve(this.repoRoot, fileRel)).split(path3.sep).join("/");
    this.sync(rel);
    const rows = this.#db.prepare(
      "SELECT rel_path, kind, start_line, end_line, signature FROM symbols WHERE rel_path = ? ORDER BY start_line ASC"
    ).all(rel);
    return capOutputLines(rows.map((r) => formatPipeLine(`${r.rel_path}:${r.start_line}-${r.end_line}`, r.kind, r.signature)));
  }
  /** Command 2: `craft-cb symbol <name> [scope]` — locate symbol definitions in pipe format. */
  symbol(name, scopeRel) {
    this.sync(scopeRel);
    const rows = this.#db.prepare(
      "SELECT rel_path, kind, start_line, end_line, signature FROM symbols WHERE name = ? ORDER BY rel_path ASC, start_line ASC"
    ).all(name);
    const filtered = scopeRel ? rows.filter((r) => r.rel_path === scopeRel || r.rel_path.startsWith(`${scopeRel.replace(/\/+$/u, "")}/`)) : rows;
    return capOutputLines(filtered.map((r) => formatPipeLine(`${r.rel_path}:${r.start_line}-${r.end_line}`, r.kind, r.signature)));
  }
  /**
   * Command 3: `craft-cb read <file:start-end>` — slice code block while
   * automatically extending upward to capture contiguous doc comments and
   * annotations/decorators (`@Transactional`, `@Async`, Javadoc, JSDoc, etc.).
   */
  readSlice(spec, maxLines = 150) {
    const match = spec.match(/^(.+):(\d+)-(\d+)$/u);
    if (!match) throw new Error(`read expects <file:start-end>, got: ${spec}`);
    const rel = path3.relative(this.repoRoot, path3.resolve(this.repoRoot, match[1])).split(path3.sep).join("/");
    const reqStart = Math.max(1, Number(match[2]));
    const reqEnd = Math.max(reqStart, Number(match[3]));
    const fullPath = path3.join(this.repoRoot, rel);
    if (!fs2.existsSync(fullPath)) throw new Error(`file not found: ${rel}`);
    const lines = fs2.readFileSync(fullPath, "utf8").replace(/\r\n/gu, "\n").split("\n");
    const lang = detectLanguage(rel) ?? "typescript";
    const expandedStart = expandLeadingContext(lines, reqStart, lang);
    const boundedEnd = Math.min(lines.length, reqEnd);
    const header = formatPipeLine(`${rel}:${expandedStart}-${boundedEnd}`, "slice", expandedStart < reqStart ? `expanded_from:${reqStart}` : "exact");
    const numbered = [header];
    for (let ln = expandedStart; ln <= boundedEnd; ln += 1) {
      numbered.push(`${String(ln).padStart(4, " ")} | ${lines[ln - 1]}`);
    }
    return capOutputLines(numbered, maxLines);
  }
  /**
   * Command 4: `craft-cb impact <symbol>` — direct callers + related test files,
   * hard-capped at 15-20 items with directory-level aggregated count summary.
   */
  impact(symbolName, options = {}) {
    this.sync();
    const refRows = this.#db.prepare(
      "SELECT rel_path, line, snippet FROM refs WHERE symbol_name = ? ORDER BY rel_path ASC, line ASC"
    ).all(symbolName);
    const items = [];
    const testFiles = /* @__PURE__ */ new Set();
    let callerCount = 0;
    for (const row of refRows) {
      const isTest = TEST_FILE_PATTERN.test(row.rel_path);
      if (isTest) testFiles.add(row.rel_path);
      else callerCount += 1;
      items.push({
        path: row.rel_path,
        line: formatPipeLine(`${row.rel_path}:${row.line}`, isTest ? "test" : "caller", row.snippet)
      });
    }
    const allFiles = this.#db.prepare("SELECT rel_path FROM files").all();
    const stem = symbolName.toLowerCase();
    for (const f of allFiles) {
      if (TEST_FILE_PATTERN.test(f.rel_path) && f.rel_path.toLowerCase().includes(stem) && !testFiles.has(f.rel_path)) {
        testFiles.add(f.rel_path);
        items.push({
          path: f.rel_path,
          line: formatPipeLine(`${f.rel_path}:1`, "test", `related test for ${symbolName}`)
        });
      }
    }
    const bounded = formatBoundedList(items, { maxItems: options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS });
    return {
      lines: bounded.lines,
      callerCount,
      testCount: testFiles.size,
      escalate: callerCount > 5,
      truncated: bounded.truncated,
      summary: bounded.summary
    };
  }
};

// craft-codebase/lsp-broker.ts
import { spawn } from "node:child_process";
var DEFAULT_LSP_IDLE_TIMEOUT_MS = 10 * 60 * 1e3;
var DEFAULT_LSP_QUERY_TIMEOUT_MS = 3e3;
function encodeLspMessage(payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r
\r
`, "ascii"), body]);
}
function defaultSpawn(spec) {
  return spawn(spec.command, [...spec.args ?? []], {
    cwd: spec.cwd,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
}
var LazyLspBroker = class {
  #sessions = /* @__PURE__ */ new Map();
  #spawnFn;
  #transport;
  constructor(options = {}) {
    this.#spawnFn = options.spawn ?? defaultSpawn;
    this.#transport = options.transport;
  }
  /** Number of currently active warm language server sessions. */
  activeCount() {
    return this.#sessions.size;
  }
  scheduleIdleRecycle(key, entry) {
    if (entry.timer) clearTimeout(entry.timer);
    const idleMs = Math.max(20, entry.spec.idleTimeoutMs ?? DEFAULT_LSP_IDLE_TIMEOUT_MS);
    entry.timer = setTimeout(() => {
      this.stop(key);
    }, idleMs);
    entry.timer.unref?.();
  }
  ensureSession(spec) {
    const key = `${spec.language}:${spec.cwd}`;
    const existing = this.#sessions.get(key);
    if (existing) {
      existing.lastUsedAt = Date.now();
      this.scheduleIdleRecycle(key, existing);
      return existing;
    }
    const child = this.#transport ? null : this.#spawnFn(spec);
    const entry = {
      spec,
      process: child,
      lastUsedAt: Date.now(),
      timer: null,
      nextId: 1
    };
    this.#sessions.set(key, entry);
    this.scheduleIdleRecycle(key, entry);
    return entry;
  }
  /** Execute one bounded LSP semantic query; falls back to `[syntactic]` on timeout or error. */
  async query(spec, method, params) {
    const timeoutMs = Math.max(20, spec.queryTimeoutMs ?? DEFAULT_LSP_QUERY_TIMEOUT_MS);
    const entry = this.ensureSession(spec);
    const key = `${spec.language}:${spec.cwd}`;
    try {
      const items = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`LSP query timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref?.();
        if (this.#transport) {
          this.#transport(spec, method, params, timeoutMs).then((res) => {
            clearTimeout(timer);
            resolve(res);
          }).catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
          return;
        }
        const child = entry.process;
        const reqId = entry.nextId++;
        let buffer = Buffer.alloc(0);
        const onData = (chunk) => {
          buffer = Buffer.concat([buffer, chunk]);
          const sep = buffer.indexOf("\r\n\r\n");
          if (sep === -1) return;
          const header = buffer.slice(0, sep).toString("ascii");
          const lenMatch = header.match(/Content-Length:\s*(\d+)/iu);
          if (!lenMatch) return;
          const len = Number(lenMatch[1]);
          if (buffer.length < sep + 4 + len) return;
          const jsonText = buffer.slice(sep + 4, sep + 4 + len).toString("utf8");
          cleanup();
          const parsed = JSON.parse(jsonText);
          resolve(Array.isArray(parsed.result) ? parsed.result : parsed.result ? [parsed.result] : []);
        };
        const onError = (err) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          clearTimeout(timer);
          child.stdout.off("data", onData);
          child.off("error", onError);
        };
        child.stdout.on("data", onData);
        child.once("error", onError);
        child.stdin.write(encodeLspMessage({ jsonrpc: "2.0", id: reqId, method, params }));
      });
      this.scheduleIdleRecycle(key, entry);
      return { mode: "lsp", language: spec.language, reason: null, items };
    } catch (error) {
      return {
        mode: "syntactic_fallback",
        language: spec.language,
        reason: error instanceof Error ? error.message : String(error),
        items: []
      };
    }
  }
  stop(key) {
    const entry = this.#sessions.get(key);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.process && !entry.process.killed) entry.process.kill();
    this.#sessions.delete(key);
  }
  dispose() {
    for (const key of [...this.#sessions.keys()]) this.stop(key);
  }
};

// craft-codebase/cli.ts
function parseCraftCbArgs(argv, defaultRoot) {
  let root = defaultRoot;
  let maxItems;
  let useLsp = false;
  let json = false;
  let help = false;
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = argv[++i] ?? "";
    else if (arg === "--max") maxItems = Number(argv[++i]);
    else if (arg === "--lsp") useLsp = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
    else positional.push(arg);
  }
  return { root, maxItems, useLsp, json, help, positional };
}
function runCraftCb(argv, defaultRoot = process.cwd()) {
  let opts;
  try {
    opts = parseCraftCbArgs(argv, defaultRoot);
  } catch (error) {
    return { exitCode: 2, output: `craft-cb: ${error.message}` };
  }
  if (opts.help) {
    return {
      exitCode: 0,
      output: "Usage: craft-cb <outline|symbol|read|impact> <target> [scope] [--root DIR] [--max N] [--lsp] [--json]"
    };
  }
  const cmd = opts.positional[0];
  const target = opts.positional[1];
  if (!cmd || !target) {
    return { exitCode: 2, output: "craft-cb: requires <outline|symbol|read|impact> and <target>" };
  }
  const started = performance.now();
  const index = new StructuralCodebaseIndex(opts.root);
  try {
    if (cmd === "outline") {
      const lines = index.outline(target);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n") || "(no symbols)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "outline",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { lang: detectLanguage(target) ?? "unknown", output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "symbol") {
      const lines = index.symbol(target, opts.positional[2]);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n") || "(not found)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "symbol",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "read") {
      const lines = index.readSlice(target);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n");
      const filePart = target.split(":")[0] ?? target;
      recordTrace({
        plugin: "craft-codebase",
        cmd: "read",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { lang: detectLanguage(filePart) ?? "unknown", output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "impact") {
      const res = index.impact(target, { maxItems: opts.maxItems });
      const lines = [...res.lines];
      if (res.escalate) lines.push(`ESCALATE | callers=${res.callerCount} (>5), pause direct edit and upgrade complexity tier`);
      const output = opts.json ? JSON.stringify(res) : lines.join("\n") || "(no callers)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "impact",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: {
          callers: res.callerCount,
          escalated_gt5: res.escalate,
          truncated: res.truncated,
          output_lines: lines.length,
          output_chars: output.length,
          lsp_used: false
        }
      });
      return { exitCode: 0, output };
    }
    return { exitCode: 2, output: `craft-cb: unsupported command ${cmd}` };
  } catch (error) {
    recordTrace({
      plugin: "craft-codebase",
      cmd,
      outcome: "error",
      durationMs: performance.now() - started,
      repoRoot: opts.root
    });
    return { exitCode: 1, output: `craft-cb: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    index.close();
  }
}
async function runCraftCbAsync(argv, defaultRoot = process.cwd(), broker = new LazyLspBroker()) {
  let opts;
  try {
    opts = parseCraftCbArgs(argv, defaultRoot);
  } catch (error) {
    return { exitCode: 2, output: `craft-cb: ${error.message}` };
  }
  if (!opts.useLsp || opts.positional[0] !== "impact" || !opts.positional[1]) {
    return runCraftCb(argv, defaultRoot);
  }
  const target = opts.positional[1];
  const base = runCraftCb(argv.filter((a) => a !== "--lsp"), defaultRoot);
  if (base.exitCode !== 0) return base;
  const index = new StructuralCodebaseIndex(opts.root);
  let lang = null;
  try {
    const defLines = index.symbol(target);
    const firstFile = defLines[0]?.split(":")[0];
    if (firstFile) lang = detectLanguage(firstFile);
  } finally {
    index.close();
  }
  const lspStarted = performance.now();
  const lspCfg = lang ? loadCraftConfig(path4.resolve(opts.root)).codebase.lsp?.[lang] : void 0;
  let lspNote;
  let lspMode = "fallback";
  if (!lang || !lspCfg) {
    lspNote = `[syntactic] LSP not configured for ${lang ?? "unknown"} in .craft/config.yaml`;
  } else {
    const res = await broker.query(
      {
        language: lang,
        command: lspCfg.command,
        args: lspCfg.args,
        cwd: path4.resolve(opts.root),
        idleTimeoutMs: lspCfg.idleTimeoutMs,
        queryTimeoutMs: lspCfg.queryTimeoutMs
      },
      "textDocument/implementation",
      { symbol: target }
    );
    broker.dispose();
    lspMode = res.mode === "lsp" ? "lsp" : "fallback";
    lspNote = res.mode === "lsp" ? `[lsp:${lang}] ${res.items.length} semantic implementation/reference item(s)` : `[syntactic] LSP fallback (${res.reason ?? "unavailable"})`;
  }
  recordTrace({
    plugin: "craft-codebase",
    cmd: "impact-lsp",
    outcome: lspMode === "lsp" ? "ok" : "skipped",
    durationMs: performance.now() - lspStarted,
    repoRoot: opts.root,
    metrics: { lang: lang ?? "unknown", lsp_used: lspMode === "lsp", lsp_fallback: lspMode !== "lsp" }
  });
  if (opts.json) {
    const parsed = JSON.parse(base.output);
    return { exitCode: 0, output: JSON.stringify({ ...parsed, lsp: lspNote }) };
  }
  return { exitCode: 0, output: `${base.output}
${lspNote}` };
}
var invokedDirectly = Boolean(process.argv[1]) && path4.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const result = await runCraftCbAsync(process.argv.slice(2));
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runCraftCb,
  runCraftCbAsync
};
