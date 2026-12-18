#!/usr/bin/env node

// craft-super-code/hooks/write-guard.mjs
import fs4 from "node:fs";
import path4 from "node:path";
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

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs3.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs3.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id)) throw new Error("invalid task id");
  return id;
}
function getCurrentBranch(root) {
  const res = spawnSync2("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId) {
  let cursor = root;
  for (const part of [".craft", "tmp", "tasks", sanitizeTaskId(taskId)]) {
    cursor = path3.join(cursor, part);
    if (fs3.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
}
function evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs }) {
  const staleReasons = [];
  if (task.branch && currentBranch && task.branch !== currentBranch) {
    staleReasons.push("branch_mismatch");
  }
  const tsStr = task.approvedAt || task.updatedAt || task.at || null;
  if (tsStr !== null) {
    const ts = Date.parse(String(tsStr));
    if (!Number.isFinite(ts) || nowMs - ts > ttlMs || nowMs - ts < -6e4) {
      staleReasons.push("expired_ttl");
    }
  }
  const planChanged = Boolean(
    task.planHash && (task.approvedPlanHash && task.planHash !== task.approvedPlanHash || task.approved === true && !task.approvedPlanHash && task.schema === TASK_STATE_SCHEMA)
  );
  const stale = staleReasons.length > 0;
  const effectiveApproved = Boolean(task.approved === true && !stale && !planChanged);
  return { stale, staleReasons, planChanged, effectiveApproved };
}
function readTaskState(root, options = {}) {
  const resolvedRoot = path3.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path3.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path3.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(path3.join(tmpDir, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path3.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path3.join(tmpDir, "task-gate.json"));
      if (legacy) {
        task = legacy;
        source = "legacy";
        taskId = typeof legacy.taskId === "string" && legacy.taskId.trim() ? sanitizeTaskId(legacy.taskId) : null;
      }
    }
  }
  if (!task) {
    return {
      exists: false,
      source: "none",
      taskId: null,
      task: null,
      currentBranch,
      stale: false,
      staleReasons: [],
      planChanged: false,
      effectiveApproved: false
    };
  }
  const freshness = evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs });
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}

// craft-super-code/hooks/write-guard.mjs
var WRITE_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "multiedit", "notebookedit", "write_file", "edit_file", "apply_patch"]);
var GENERATED_PATTERNS = [
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|cargo\.lock|poetry\.lock|go\.sum|composer\.lock|gemfile\.lock)$/iu,
  /(?:^|\/)(?:vendor|dist|build|node_modules)\//u
];
function extractTargetPath(toolInput) {
  if (!toolInput || typeof toolInput !== "object") return "";
  for (const key of ["Path", "path", "file_path", "filePath", "target_file"]) {
    if (typeof toolInput[key] === "string" && toolInput[key].trim()) return toolInput[key].trim();
  }
  const patchText = typeof toolInput.input === "string" ? toolInput.input : typeof toolInput.patch === "string" ? toolInput.patch : "";
  const patchMatch = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$/mu.exec(patchText);
  return patchMatch ? patchMatch[1].trim() : "";
}
function toRelPosix(targetPath, root) {
  const abs = path4.isAbsolute(targetPath) ? targetPath : path4.resolve(root, targetPath);
  return path4.relative(root, abs).replace(/\\/gu, "/");
}
function decideWriteGuard(input, options = {}) {
  const env = options.env || process.env;
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "PreToolUse" || Boolean(input?.toolCall);
  const allow = () => isAntigravity ? {} : { continue: true };
  const deny = (reason) => isAntigravity ? { decision: "deny", reason } : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  if (String(env.SC_WRITE_GUARD || "").trim().toLowerCase() === "off") return allow();
  const event = input?.hook_event_name || input?.hookEventName || "Unknown";
  if (event !== "PreToolUse") return allow();
  const toolName = String(input?.tool_name || input?.toolCall?.name || "");
  if (!WRITE_TOOLS.has(toolName.toLowerCase())) return allow();
  const toolInput = input?.tool_input || input?.toolCall?.args;
  const rawTarget = extractTargetPath(toolInput);
  if (!rawTarget) return allow();
  const started = performance.now();
  const root = path4.resolve(input?.cwd || options.root || (Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : "") || process.cwd());
  const rel = toRelPosix(rawTarget, root);
  const host = isAntigravity ? "antigravity" : options.host;
  if (String(env.SC_ALLOW_GENERATED || "") !== "1" && GENERATED_PATTERNS.some((re) => re.test(rel))) {
    const reason = `Super Code write-guard: \u7981\u6B62\u624B\u6539\u751F\u6210\u6587\u4EF6/\u9501\u6587\u4EF6/\u6784\u5EFA\u4EA7\u7269\uFF08${rel}\uFF09\u3002\u8BF7\u6539\u6E90\u7801\u5E76\u901A\u8FC7\u5305\u7BA1\u7406\u5668\u6216\u6784\u5EFA\u811A\u672C\u66F4\u65B0\uFF0C\u6216\u5728\u660E\u786E\u6388\u6743\u540E\u8BBE\u7F6E SC_ALLOW_GENERATED=1\u3002`;
    recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { rule: "generated_file", path: rel } }, { env });
    return deny(reason);
  }
  const isMetaPath = /^(?:\.craft|\.super-code|\.scratch)\//u.test(rel);
  if (!isMetaPath) {
    const state = readTaskState(root, { taskId: env.SC_TASK_ID });
    const gate = state.task;
    if (gate && !state.stale && !state.effectiveApproved && (gate.gate === "plan" || state.source === "task")) {
      const reason = `Super Code write-guard: \u5F53\u524D\u4EFB\u52A1\u5904\u4E8E WAIT_PLAN \u4EBA\u5DE5\u95E8\u7981\uFF08tier=${gate.recommendedTier}\uFF09\uFF0C\u5C1A\u672A\u83B7\u5F97\u7528\u6237\u6279\u51C6\uFF0C\u7981\u6B62\u7F16\u8F91 ${rel}\u3002\u8BF7\u5148\u5411\u7528\u6237\u5448\u73B0\u8BA1\u5212\uFF0C\u83B7\u6279\u540E\u6267\u884C craft-classify --gate plan --approve-plan \u518D\u4FEE\u6539\u3002`;
      recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { rule: "unapproved_plan_gate", path: rel } }, { env });
      return deny(reason);
    }
  }
  recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { decision: "allow" } }, { env });
  return allow();
}
function processRawWriteGuard(raw, options = {}) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
    return decideWriteGuard(payload, options);
  } catch {
    return options.host === "antigravity" ? {} : { continue: true };
  }
}
async function runWriteGuardCli({ stdin = process.stdin, stdout = process.stdout, host } = {}) {
  if (stdin.isTTY) {
    stdout.write(`${JSON.stringify(host === "antigravity" ? {} : { continue: true })}
`);
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawWriteGuard(raw, { host }))}
`);
}
var invokedDirectly = fs4.existsSync(process.argv[1]) && fs4.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const hostIdx = process.argv.indexOf("--host");
  const host = hostIdx >= 0 ? process.argv[hostIdx + 1] : void 0;
  await runWriteGuardCli({ host });
}
export {
  decideWriteGuard,
  processRawWriteGuard,
  runWriteGuardCli
};
