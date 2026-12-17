#!/usr/bin/env node

// craft-slim/slim.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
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

// craft-slim/slim.mjs
var DEFAULT_MAX_LINES = 80;
var DEFAULT_MAX_CHARS = 6e3;
var VALID_KINDS = /* @__PURE__ */ new Set(["auto", "diff", "status", "grep", "list", "json", "log"]);
var ERROR_LINE_RE = /error|fail|exception|panic|assert|fatal|traceback|warn|✖|✘|\bERR\b/iu;
function stripAnsi(text) {
  return String(text ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/gu, "");
}
function detectKind(hint, text) {
  if (hint && hint !== "auto" && VALID_KINDS.has(hint)) return hint;
  const trimmed = text.trim();
  if (!trimmed) return "log";
  if (/^diff --git /mu.test(trimmed) || /^@@ -\d+/mu.test(trimmed)) return "diff";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
    }
  }
  const nonEmpty = trimmed.split(/\r?\n/u).filter(Boolean);
  const sample = nonEmpty.slice(0, 40);
  const grepHits = sample.filter((l) => /^[^\s:]+:\d+:/u.test(l)).length;
  if (grepHits > sample.length * 0.5) return "grep";
  const statusHits = sample.filter((l) => /^[ MADRCU?!]{2}\s+\S/u.test(l)).length;
  if (statusHits > sample.length * 0.5) return "status";
  const listHits = sample.filter((l) => /^[^\s]+\/[^\s]+$/u.test(l)).length;
  if (listHits > sample.length * 0.7) return "list";
  return "log";
}
function compressDiff(lines, maxLines) {
  const fileStats = /* @__PURE__ */ new Map();
  let currentFile = "(unknown)";
  const kept = [];
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/b\/(.+)$/u);
      currentFile = m ? m[1] : line;
      fileStats.set(currentFile, { add: 0, del: 0 });
      if (kept.length < maxLines) kept.push(line);
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      const st = fileStats.get(currentFile);
      if (st) st.add += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      const st = fileStats.get(currentFile);
      if (st) st.del += 1;
    }
    if (kept.length < maxLines) {
      kept.push(line);
    }
  }
  if (fileStats.size > 0) {
    kept.push("--- diff summary ---");
    for (const [file, st] of [...fileStats.entries()].slice(0, 30)) {
      kept.push(`  ${file} (+${st.add}/-${st.del})`);
    }
  }
  return kept.join("\n");
}
function groupByTopDir(paths) {
  const dirs = /* @__PURE__ */ new Map();
  for (const p of paths) {
    const seg = p.includes("/") ? p.split("/")[0] : ".";
    dirs.set(seg, (dirs.get(seg) ?? 0) + 1);
  }
  return [...dirs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function compressStatus(lines, maxLines) {
  const nonEmpty = lines.filter(Boolean);
  const paths = nonEmpty.map((l) => l.slice(3).trim());
  const head = nonEmpty.slice(0, Math.max(10, maxLines - 12));
  const summary = groupByTopDir(paths).slice(0, 10).map(([d, n]) => `${d}/:${n}`).join(", ");
  return [...head, `... (${nonEmpty.length} total; dirs: ${summary})`].join("\n");
}
function compressGrep(lines, maxLines) {
  const byFile = /* @__PURE__ */ new Map();
  const extra = [];
  for (const line of lines) {
    const m = line.match(/^([^\s:]+):(\d+):(.*)$/u);
    if (!m) {
      if (line.trim()) extra.push(line);
      continue;
    }
    const list = byFile.get(m[1]) ?? [];
    list.push(`${m[2]}:${m[3].trim().slice(0, 120)}`);
    byFile.set(m[1], list);
  }
  const out = [];
  for (const [file, hits] of byFile.entries()) {
    if (out.length >= maxLines - 2) break;
    out.push(`${file} (${hits.length} hits)`);
    for (const h of hits.slice(0, 3)) {
      if (out.length >= maxLines - 2) break;
      out.push(`  ${h}`);
    }
    if (hits.length > 3) out.push(`  ... +${hits.length - 3} more`);
  }
  if (extra.length > 0 && out.length < maxLines - 1) out.push(extra[0]);
  out.push(`--- grep summary: ${lines.filter(Boolean).length} lines across ${byFile.size} files ---`);
  return out.join("\n");
}
function compressList(lines, maxLines) {
  const nonEmpty = lines.filter(Boolean);
  const head = nonEmpty.slice(0, Math.max(10, maxLines - 12));
  const summary = groupByTopDir(nonEmpty).slice(0, 10).map(([d, n]) => `${d}/:${n}`).join(", ");
  return [...head, `... (${nonEmpty.length} paths; dirs: ${summary})`].join("\n");
}
function summarizeJsonValue(val, depth = 0) {
  if (val === null || typeof val !== "object") {
    const s = String(val);
    return s.length > 120 ? `${s.slice(0, 117)}...` : val;
  }
  if (depth >= 2) return Array.isArray(val) ? `[Array(${val.length})]` : `{Object(${Object.keys(val).length} keys)}`;
  if (Array.isArray(val)) {
    if (val.length <= 4) return val.map((item) => summarizeJsonValue(item, depth + 1));
    return {
      __arrayLength: val.length,
      first: val.slice(0, 2).map((item) => summarizeJsonValue(item, depth + 1)),
      last: summarizeJsonValue(val[val.length - 1], depth + 1)
    };
  }
  const keys = Object.keys(val);
  const out = {};
  for (const key of keys.slice(0, 20)) {
    out[key] = summarizeJsonValue(val[key], depth + 1);
  }
  if (keys.length > 20) out.__omittedKeys = keys.length - 20;
  return out;
}
function compressJson(text, maxLines) {
  const parsed = JSON.parse(text);
  const slimLines = JSON.stringify(summarizeJsonValue(parsed), null, 2).split("\n");
  if (slimLines.length <= maxLines) return slimLines.join("\n");
  return [...slimLines.slice(0, maxLines - 1), `... (${slimLines.length - maxLines + 1} lines omitted)`].join("\n");
}
function compressLog(lines, maxLines) {
  const deduped = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let repeat = 1;
    while (i + 1 < lines.length && lines[i + 1] === line) {
      repeat += 1;
      i += 1;
    }
    deduped.push(repeat > 1 ? `${line} (x${repeat})` : line);
  }
  const keepIdx = /* @__PURE__ */ new Set();
  const headCount = Math.min(6, deduped.length);
  const tailStart = Math.max(0, deduped.length - 15);
  for (let i = 0; i < headCount; i += 1) keepIdx.add(i);
  for (let i = tailStart; i < deduped.length; i += 1) keepIdx.add(i);
  for (let i = 0; i < deduped.length; i += 1) {
    if (ERROR_LINE_RE.test(deduped[i])) {
      if (i > 0) keepIdx.add(i - 1);
      keepIdx.add(i);
      if (i + 1 < deduped.length) keepIdx.add(i + 1);
    }
  }
  const sorted = [...keepIdx].sort((a, b) => a - b).slice(0, maxLines);
  const out = [];
  let prev = -1;
  for (const idx of sorted) {
    if (prev >= 0 && idx > prev + 1) {
      out.push(`... (${idx - prev - 1} lines omitted) ...`);
    }
    out.push(deduped[idx]);
    prev = idx;
  }
  return out.join("\n");
}
function compressOutput(rawText, options = {}) {
  const started = performance.now();
  const clean = stripAnsi(rawText);
  const maxLines = Math.max(10, Number(options.maxLines || DEFAULT_MAX_LINES));
  const maxChars = Math.max(400, Number(options.maxChars || DEFAULT_MAX_CHARS));
  const root = path2.resolve(options.root || process.cwd());
  const saveRaw = options.saveRaw !== false;
  const lines = clean.split(/\r?\n/u);
  const kind = detectKind(options.hint || "auto", clean);
  if (lines.length <= maxLines && clean.length <= maxChars) {
    return {
      text: clean,
      compressed: false,
      kind,
      rawLines: lines.length,
      slimLines: lines.length,
      rawChars: clean.length,
      slimChars: clean.length,
      savedPct: 0,
      rawPath: null
    };
  }
  let body;
  if (kind === "diff") body = compressDiff(lines, maxLines);
  else if (kind === "status") body = compressStatus(lines, maxLines);
  else if (kind === "grep") body = compressGrep(lines, maxLines);
  else if (kind === "list") body = compressList(lines, maxLines);
  else if (kind === "json") body = compressJson(clean, maxLines);
  else body = compressLog(lines, maxLines);
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars - 40)}
... [truncated to ${maxChars} chars]`;
  }
  let rawPath = null;
  if (saveRaw) {
    const dir = path2.join(root, ".craft", "tmp", "slim");
    fs2.mkdirSync(dir, { recursive: true });
    const hash = createHash("sha256").update(clean).digest("hex").slice(0, 8);
    const file = path2.join(dir, `${Date.now()}-${hash}.log`);
    fs2.writeFileSync(file, clean, "utf8");
    rawPath = path2.relative(root, file).split(path2.sep).join("/");
  }
  const slimLines = body.split(/\r?\n/u).length;
  const savedPct = Math.max(0, Math.round((1 - body.length / Math.max(1, clean.length)) * 100));
  const footer = `[craft-slim] ${lines.length}L->${slimLines}L (-${savedPct}%, kind=${kind})${rawPath ? ` | raw: ${rawPath}` : ""}`;
  const text = `${body}
${footer}`;
  recordTrace({
    plugin: "craft-slim",
    cmd: "slim",
    outcome: "ok",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: { kind, raw_chars: clean.length, slim_chars: text.length, saved_pct: savedPct }
  }, { env: options.env });
  return {
    text,
    compressed: true,
    kind,
    rawLines: lines.length,
    slimLines,
    rawChars: clean.length,
    slimChars: text.length,
    savedPct,
    rawPath
  };
}
function parseSlimArgs(argv) {
  const args = {
    hint: "auto",
    maxLines: DEFAULT_MAX_LINES,
    maxChars: DEFAULT_MAX_CHARS,
    root: process.cwd(),
    saveRaw: true,
    json: false,
    help: false,
    command: []
  };
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === "--") {
      args.command = argv.slice(i + 1);
      break;
    }
    if (tok === "--hint") args.hint = argv[++i] || "";
    else if (tok === "--max-lines") args.maxLines = Number(argv[++i]);
    else if (tok === "--max-chars") args.maxChars = Number(argv[++i]);
    else if (tok === "--root") args.root = argv[++i] || process.cwd();
    else if (tok === "--no-save") args.saveRaw = false;
    else if (tok === "--json") args.json = true;
    else if (tok === "--help" || tok === "-h") args.help = true;
    else throw new Error(`unknown option: ${tok}`);
  }
  if (!VALID_KINDS.has(args.hint)) throw new Error(`invalid --hint: ${args.hint}`);
  return args;
}
function runWrappedCommand(cmdArgs, options = {}, execSyncFn = spawnSync) {
  const res = execSyncFn(cmdArgs[0], cmdArgs.slice(1), {
    cwd: path2.resolve(options.root || process.cwd()),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true
  });
  const combined = `${res.stdout || ""}${res.stderr ? (res.stdout ? "\n" : "") + res.stderr : ""}`;
  const result = compressOutput(combined, options);
  return { exitCode: typeof res.status === "number" ? res.status : 1, result };
}
async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  let args;
  try {
    args = parseSlimArgs(argv);
  } catch (err) {
    stderr.write(`craft-slim: ${err.message}
`);
    return 2;
  }
  if (args.help) {
    stdout.write("Usage: craft-slim [--hint auto|diff|status|grep|list|json|log] [--max-lines N] [--max-chars N] [--root DIR] [--no-save] [--json] [-- <command...>]\n");
    return 0;
  }
  if (args.command.length > 0) {
    const { exitCode, result: result2 } = runWrappedCommand(args.command, args, io.execSyncFn);
    stdout.write(`${args.json ? JSON.stringify(result2, null, 2) : result2.text}
`);
    return exitCode;
  }
  const stdin = io.stdin || process.stdin;
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  const result = compressOutput(raw, args);
  stdout.write(`${args.json ? JSON.stringify(result, null, 2) : result.text}
`);
  return 0;
}
var invokedDirectly = Boolean(process.argv[1]) && fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path2.basename(process.argv[1]) === "craft-slim.mjs" || path2.basename(process.argv[1]) === "slim.mjs");
if (invokedDirectly) {
  process.exitCode = await main();
}
export {
  compressOutput,
  detectKind,
  main,
  parseSlimArgs,
  runWrappedCommand,
  stripAnsi
};
