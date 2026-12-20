#!/usr/bin/env node

// craft-super-code/scripts/craft-contract.mjs
import fs4 from "node:fs";
import path4 from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path2.join(os.homedir(), ".craft-traces");
  const primaryDir = path2.resolve(rawPrimary.startsWith("~/") ? path2.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path2.join(path2.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path2.join(dir, name), { force: true });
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
    const target = path2.join(dir, filename);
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
  const event = {
    eventId: randomUUID(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path2.basename(path2.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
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

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
async function runTool(name, strings, flags, handler) {
  const start = performance.now();
  let root = process.cwd();
  let result;
  try {
    const options = {};
    for (const key of ["root", "task-id", ...strings]) options[key] = { type: "string" };
    for (const key of ["json", "help", ...flags]) options[key] = { type: "boolean" };
    const { values, positionals } = parseArgs({ options, allowPositionals: true });
    root = fs3.realpathSync(values.root || root);
    const git = (...args) => execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref) => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
    result = await handler({ root, git, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: name,
    outcome: process.exitCode ? "error" : "ok",
    repoRoot: root,
    durationMs: performance.now() - start,
    metrics: {
      exit_code: process.exitCode,
      ...result?.analysis?.performed ? { local_analyses: result.analysis.performed } : {}
    }
  });
}
function safePath(root, file) {
  const full = path3.resolve(root, file);
  const rel = path3.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path3.isAbsolute(rel) && !rel.split(path3.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path3.sep)) {
    cursor = path3.join(cursor, part);
    requireInput(!fs3.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/craft-contract.mjs
function signatures(text) {
  const entries = /* @__PURE__ */ new Map();
  for (const m of text.matchAll(/^\s*export\s+(?:default\s+)?(?:async\s+)?(function|class|interface|type|const)\s+(\w+)\s*(?:\(([^)]*)\))?/gm)) {
    const required = (m[3] ?? "").split(",").filter((p) => p.trim() && !/[?=]|\.\.\./.test(p));
    entries.set(m[2], { kind: m[1], required: required.length });
  }
  return entries;
}
runTool("contract", ["base"], ["strict", "allow-commands"], ({ root, opts, git, resolveRef }) => {
  if (opts.help) return { text: "craft-contract [--base target] [--strict] [--allow-commands]" };
  const base = git("merge-base", resolveRef(opts.base ?? "HEAD"), "HEAD");
  const files = git("diff", "--name-only", "--no-renames", "-z", base, "--").split("\0").filter(Boolean);
  const warnings = [], checks = [];
  for (const file of files.filter((f) => /\.[cm]?[jt]sx?$/.test(f))) {
    const full = safePath(root, file);
    if (!git("ls-tree", base, "--", file)) continue;
    const old = signatures(git("show", base + ":" + file));
    const next = signatures(fs4.existsSync(full) ? fs4.readFileSync(full, "utf8") : "");
    for (const [name, prev] of old) {
      const item = next.get(name);
      if (!item || item.kind !== prev.kind || item.required > prev.required)
        warnings.push({ rule: "breaking_export", file, name, reason: item ? "signature changed" : "removed" });
    }
  }
  for (const name of ["ddl-check", "contract-check", "docs-drift"]) {
    const args = ["--root", root, "--json"];
    if (name === "ddl-check") args.push("--base", base);
    if (name === "contract-check") {
      const file = safePath(root, ".super-code/contract.json");
      if (!fs4.existsSync(file)) {
        checks.push({ name, status: "not_applicable" });
        continue;
      }
      if (!opts["allow-commands"] && JSON.parse(fs4.readFileSync(file, "utf8")).requires?.some((r2) => r2.command)) {
        checks.push({ name, status: "unverified", reason: "command execution requires --allow-commands" });
        continue;
      }
    }
    const tool = path4.join(path4.dirname(fileURLToPath(import.meta.url)), name + ".mjs");
    if (!fs4.existsSync(tool)) throw new Error("missing checker: " + name);
    const r = spawnSync(process.execPath, [tool, ...args], { cwd: root, encoding: "utf8", timeout: 9e4 });
    const status = r.status === 0 ? "pass" : r.status === 1 ? "fail" : "unverified";
    checks.push({ name, status, detail: (r.stdout || r.stderr || r.error?.message || "").slice(0, 2e3) });
  }
  const code = checks.some((c) => c.status === "unverified") ? 3 : checks.some((c) => c.status === "fail") || opts.strict && warnings.length ? 1 : 0;
  requireInput(!opts.base || opts.base.trim(), "empty base");
  return { code, base, checks, warnings, api: "heuristic only" };
});
