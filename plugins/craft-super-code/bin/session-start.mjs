#!/usr/bin/env node

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs2.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs2.readFileSync(filePath, "utf8"));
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
function getHeadSha(root) {
  const res = spawnSync2("git", ["rev-parse", "--verify", "HEAD"], {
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
    cursor = path2.join(cursor, part);
    if (fs2.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path2.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path2.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path2.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(path2.join(tmpDir, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path2.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path2.join(tmpDir, "task-gate.json"));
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

// craft-super-code/hooks/session-start.mjs
import fs5 from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";

// ../../../craft-common/craft-common-base/dist/trace.js
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path3.join(os.homedir(), ".craft-traces");
  const primaryDir = path3.resolve(rawPrimary.startsWith("~/") ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path3.join(path3.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs3.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs3.rmSync(path3.join(dir, name), { force: true });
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
    fs3.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path3.join(dir, filename);
    const isNewFile = !fs3.existsSync(target);
    fs3.appendFileSync(target, `${line}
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
    repo: repoRoot ? path3.basename(path3.resolve(repoRoot)) : "(unknown)",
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

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";

// ../../../craft-common/craft-common-base/dist/craft-config.js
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

// craft-super-code/scripts/lib/git-topology.mjs
var DEFAULT_WORKFLOWS = {
  feature: { prefix: "feat/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L2" },
  bugfix: { prefix: "fix/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L1" },
  hotfix: { prefix: "hotfix/csc-", base: null, promote: ["main", "pre"], minTier: "L2" },
  refactor: { prefix: "refactor/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L2" },
  docs: { prefix: "docs/csc-", base: null, promote: ["main"], minTier: "L1" }
};
var VALID_CLEANUP_MODES = /* @__PURE__ */ new Set(["ask", "auto", "keep"]);
var CSC_BRANCH_RE = /^(?:feat|fix|hotfix|refactor|docs|chore)\/csc-/u;
function runGit(repoRoot, args, timeout = 5e3) {
  const res = spawnSync3("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout,
    windowsHide: true
  });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: String(res.stdout || "").trim(),
    stderr: String(res.stderr || "").trim()
  };
}
function isRegularNonSymlinkFile(filePath) {
  try {
    const st = fs4.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function detectMainBranch(repoRoot) {
  const headRef = runGit(repoRoot, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (headRef.ok && headRef.stdout) {
    return headRef.stdout.replace(/^origin\//u, "");
  }
  for (const candidate of ["main", "master"]) {
    if (runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`]).ok) {
      return candidate;
    }
    if (runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`]).ok) {
      return candidate;
    }
  }
  return "main";
}
function normalizeStringList(val) {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") return val.split(/[,\s]+/u).map((v) => v.trim()).filter(Boolean);
  return void 0;
}
function mergeWorkflows(baseFlows, overrideFlows, mainBranch) {
  const merged = {};
  for (const [k, v] of Object.entries(baseFlows)) {
    merged[k] = {
      prefix: v.prefix,
      base: v.base || mainBranch,
      promote: v.promote.map((b) => b === "main" ? mainBranch : b),
      minTier: v.minTier || "L1"
    };
  }
  if (overrideFlows && typeof overrideFlows === "object" && !Array.isArray(overrideFlows)) {
    for (const [k, raw] of Object.entries(overrideFlows)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const prev = merged[k] || { prefix: `${k}/csc-`, base: mainBranch, promote: [mainBranch], minTier: "L1" };
      const promote = normalizeStringList(raw.promote);
      merged[k] = {
        prefix: typeof raw.prefix === "string" && raw.prefix.trim() ? raw.prefix.trim() : prev.prefix,
        base: typeof raw.base === "string" && raw.base.trim() ? raw.base.trim() : prev.base,
        promote: promote && promote.length > 0 ? promote : prev.promote,
        minTier: typeof raw.minTier === "string" && /^(?:L1|L2|L3)$/u.test(raw.minTier.trim()) ? raw.minTier.trim() : prev.minTier
      };
    }
  }
  return merged;
}
function loadTopologyFromCraftContext(repoRoot, options = {}) {
  const repoScope = `repo/${path4.basename(path4.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os2.homedir();
  const roots = [
    path4.join(homeDir, ".craft-context"),
    path4.join(repoRoot, ".craft", "context", "team"),
    path4.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path4.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs4.readFileSync(indexPath, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.replace(/\r\n/gu, "\n").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("- {")) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed.slice(2));
      } catch {
        continue;
      }
      if (!entry || entry.status !== "active") continue;
      if (String(entry.scopeTag || "").toLowerCase() !== repoScope) continue;
      const tags = Array.isArray(entry.tags) ? entry.tags.map((t) => String(t).toLowerCase()) : [];
      const hasTopoTag = tags.some((t) => t === "git-topology" || t === "workflow" || t === "branch-topology");
      if (!hasTopoTag) continue;
      let combined = `${entry.summary || ""}`;
      if (typeof entry.file === "string" && entry.file) {
        const notePath = path4.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs4.readFileSync(notePath, "utf8")}`;
          } catch {
          }
        }
      }
      const mainM = /\bmainBranch\s*[:=]\s*([A-Za-z0-9._/-]+)/iu.exec(combined);
      if (mainM) extracted.mainBranch = mainM[1].trim();
      const envM = /\benvBranches\s*[:=]\s*\[?([^\]\n]+)\]?/iu.exec(combined);
      if (envM) extracted.envBranches = normalizeStringList(envM[1]);
      const cleanM = /\bcleanupOnMainMerge\s*[:=]\s*(ask|auto|keep)\b/iu.exec(combined);
      if (cleanM) extracted.cleanupOnMainMerge = cleanM[1].toLowerCase();
      const wtM = /\bworktreeRoot\s*[:=]\s*([^\s,;\n]+)/iu.exec(combined);
      if (wtM) extracted.worktreeRoot = wtM[1].trim();
      const reuseM = /\breuseCurrentFeatureBranch\s*[:=]\s*(true|false)\b/iu.exec(combined);
      if (reuseM) extracted.reuseCurrentFeatureBranch = reuseM[1].toLowerCase() === "true";
    }
  }
  return extracted;
}
function readGitConfigLayer(filePath) {
  if (!isRegularNonSymlinkFile(filePath)) return null;
  try {
    const parsed = parseSimpleYaml(fs4.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path4.resolve(repoRoot);
  const sources = [];
  let mainBranch = detectMainBranch(absRoot);
  let envBranches = ["test", "pre"];
  let worktreeRoot = "../.worktrees";
  let cleanupOnMainMerge = "ask";
  let reuseCurrentFeatureBranch = true;
  let workflowOverrides = {};
  const applyLayer = (label, layer) => {
    if (!layer || Object.keys(layer).length === 0) return;
    sources.push(label);
    if (typeof layer.mainBranch === "string" && layer.mainBranch.trim()) mainBranch = layer.mainBranch.trim();
    const envList = normalizeStringList(layer.envBranches);
    if (envList) envBranches = envList;
    if (typeof layer.worktreeRoot === "string" && layer.worktreeRoot.trim()) worktreeRoot = layer.worktreeRoot.trim();
    if (typeof layer.cleanupOnMainMerge === "string" && VALID_CLEANUP_MODES.has(layer.cleanupOnMainMerge.trim().toLowerCase())) {
      cleanupOnMainMerge = layer.cleanupOnMainMerge.trim().toLowerCase();
    }
    if (typeof layer.reuseCurrentFeatureBranch === "boolean") {
      reuseCurrentFeatureBranch = layer.reuseCurrentFeatureBranch;
    }
    if (layer.workflows && typeof layer.workflows === "object" && !Array.isArray(layer.workflows)) {
      workflowOverrides = { ...workflowOverrides, ...layer.workflows };
    }
  };
  applyLayer("craft-ctx", loadTopologyFromCraftContext(absRoot, options));
  applyLayer(".craft/config.yaml", readGitConfigLayer(path4.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path4.join(absRoot, ".craft", "config.local.yaml")));
  const workflows = mergeWorkflows(DEFAULT_WORKFLOWS, workflowOverrides, mainBranch);
  return {
    mainBranch,
    envBranches: [...new Set(envBranches.filter((b) => b !== mainBranch))],
    worktreeRoot,
    cleanupOnMainMerge,
    reuseCurrentFeatureBranch,
    workflows,
    sources
  };
}
function readWorktreeMetadata(repoRoot) {
  const metaPath = path4.join(repoRoot, ".craft", "tmp", "worktrees.json");
  if (!isRegularNonSymlinkFile(metaPath)) return {};
  try {
    const data = JSON.parse(fs4.readFileSync(metaPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
function getMergedBranches(repoRoot, mainBranch) {
  const merged = /* @__PURE__ */ new Set();
  for (const ref of [mainBranch, `origin/${mainBranch}`]) {
    const res = runGit(repoRoot, ["branch", "--merged", ref, "--format=%(refname:short)"]);
    if (!res.ok || !res.stdout) continue;
    for (const line of res.stdout.split(/\r?\n/u)) {
      const b = line.trim();
      if (b) merged.add(b);
    }
  }
  return merged;
}
function listActiveWorktrees(repoRoot, options = {}) {
  const absRoot = path4.resolve(repoRoot);
  const config = options.config ?? loadGitTopologyConfig(absRoot, options);
  const wtRes = runGit(absRoot, ["worktree", "list", "--porcelain"]);
  if (!wtRes.ok || !wtRes.stdout) {
    return { isGitRepo: false, config, currentBranch: null, worktrees: [] };
  }
  const curRes = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const currentBranch = curRes.ok && curRes.stdout !== "HEAD" ? curRes.stdout : null;
  const mergedSet = getMergedBranches(absRoot, config.mainBranch);
  const meta = readWorktreeMetadata(absRoot);
  const envSet = new Set(config.envBranches);
  const absRootReal = fs4.existsSync(absRoot) ? fs4.realpathSync(absRoot) : absRoot;
  const blocks = wtRes.stdout.split(/\n\n+/u).filter((b) => b.trim());
  const worktrees = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch = null;
    let detached = false;
    let bare = false;
    for (const line of block.split(/\r?\n/u)) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length).trim();
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 12);
      else if (line.startsWith("branch refs/heads/")) branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "detached") detached = true;
      else if (line === "bare") bare = true;
    }
    if (!wtPath || bare) continue;
    const wtReal = fs4.existsSync(wtPath) ? fs4.realpathSync(wtPath) : wtPath;
    const isMainWorktree = wtReal === absRootReal;
    const isMainBranch = branch === config.mainBranch;
    const isEnvBranch = Boolean(branch && envSet.has(branch));
    const isCscBranch = Boolean(branch && CSC_BRANCH_RE.test(branch));
    const stRes = fs4.existsSync(wtPath) ? runGit(wtPath, ["status", "--porcelain"]) : { ok: false, stdout: "" };
    const dirtyCount = stRes.ok && stRes.stdout ? stRes.stdout.split(/\r?\n/u).filter((l) => l.trim()).length : 0;
    const logRes = fs4.existsSync(wtPath) ? runGit(wtPath, ["log", "-1", "--format=%s"]) : { ok: false, stdout: "" };
    const lastSubject = logRes.ok ? logRes.stdout : "";
    const mergedToMain = Boolean(branch && !isMainBranch && !isEnvBranch && mergedSet.has(branch));
    const cleanupEligible = Boolean(
      branch && !isMainWorktree && !isMainBranch && !isEnvBranch && mergedToMain && dirtyCount === 0
    );
    const metaEntry = branch ? meta[branch] : void 0;
    worktrees.push({
      path: wtPath,
      head,
      branch,
      detached,
      isMainWorktree,
      isMainBranch,
      isEnvBranch,
      isCscBranch,
      dirtyCount,
      lastSubject,
      topic: metaEntry?.topic || "",
      demandType: metaEntry?.demandType || "",
      mergedToMain,
      cleanupEligible
    });
  }
  const metaKeys = Object.keys(meta);
  if (metaKeys.length > 0) {
    let pruned = false;
    for (const key of metaKeys) {
      if (!runGit(absRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${key}`]).ok) {
        delete meta[key];
        pruned = true;
      }
    }
    if (pruned) {
      const metaPath = path4.join(absRoot, ".craft", "tmp", "worktrees.json");
      try {
        fs4.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}
`, "utf8");
      } catch {
      }
    }
  }
  return { isGitRepo: true, config, currentBranch, worktrees };
}
function summarizeActiveWorktrees(repoRoot, options = {}) {
  const state = listActiveWorktrees(repoRoot, options);
  if (!state.isGitRepo) return "";
  const lines = [];
  const activeDev = state.worktrees.filter((w) => !w.isMainWorktree && !w.isMainBranch && !w.isEnvBranch && !w.mergedToMain);
  if (activeDev.length > 0) {
    const items = activeDev.slice(0, 3).map((w) => {
      const label = w.topic || w.lastSubject || "";
      const dirty = w.dirtyCount > 0 ? `, ${w.dirtyCount} dirty` : "";
      return `${w.branch}${label ? ` "${label.slice(0, 40)}"` : ""} (${path4.relative(repoRoot, w.path) || w.path}${dirty})`;
    });
    lines.push(`Active worktrees (reuse if same task): ${items.join("; ")}`);
  }
  const cleanupReady = state.worktrees.filter((w) => w.cleanupEligible);
  if (cleanupReady.length > 0 && state.config.cleanupOnMainMerge !== "keep") {
    lines.push(`Merged into ${state.config.mainBranch} (ask user to cleanup): ${cleanupReady.map((w) => w.branch).join(", ")}`);
  }
  return lines.join("\n");
}

// craft-super-code/hooks/session-start.mjs
var FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_SUMMARY_CHARS = 900;
function readJsonSafe2(filePath) {
  if (!fs5.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs5.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function resolveWorkspaceRoot(payload) {
  if (typeof payload?.cwd === "string" && payload.cwd.trim()) return path5.resolve(payload.cwd);
  if (Array.isArray(payload?.workspacePaths) && typeof payload.workspacePaths[0] === "string" && payload.workspacePaths[0].trim()) {
    return path5.resolve(payload.workspacePaths[0]);
  }
  return process.cwd();
}
function buildRecoverySummary(root, nowMs = Date.now()) {
  const lines = [];
  const state = readTaskState(root, { taskId: process.env.SC_TASK_ID, nowMs });
  if (state.taskId && state.task) {
    const changed = state.task.baseSha && state.task.baseSha !== getHeadSha(root);
    lines.push(`Task ${state.taskId}, plan v${state.task.planVersion}, delivery ${state.task.deliveryStatus}. ${state.effectiveApproved ? "Plan approved." : "Recheck plan approval."}${changed ? " HEAD changed, recheck evidence." : ""}`);
  }
  const handoffIdx = readJsonSafe2(path5.join(root, ".super-code", "handoff-index.json"));
  if (handoffIdx && handoffIdx.status === "active" && typeof handoffIdx.path === "string") {
    const absHandoff = path5.resolve(root, handoffIdx.path);
    const ts = Date.parse(String(handoffIdx.generated_at));
    if (absHandoff.startsWith(path5.resolve(root) + path5.sep) && !state.stale && fs5.existsSync(absHandoff) && Number.isFinite(ts) && nowMs - ts >= 0 && nowMs - ts <= FRESHNESS_MS) {
      lines.push(`Handoff active: read ${handoffIdx.path} before restarting work.`);
    }
  }
  const loopState = readJsonSafe2(path5.join(root, ".super-code", "loop", "state.json"));
  if (loopState && loopState.status === "running") {
    const pending = Array.isArray(loopState.features) ? loopState.features.filter((f) => !f.done).map((f) => f.id) : [];
    const pendingInfo = pending.length > 0 ? ` pending=[${pending.join(",")}]` : "";
    lines.push(`Loop running: iter=${loopState.iteration}/${loopState.maxIterations}${pendingInfo} (run craft-loop status).`);
  }
  const draftsPath = path5.join(root, ".craft", "tmp", "ctx-drafts.jsonl");
  if (fs5.existsSync(draftsPath)) {
    const count = fs5.readFileSync(draftsPath, "utf8").split(/\r?\n/u).filter((l) => l.trim()).length;
    if (count > 0) {
      lines.push(`Context drafts: ${count} recovered failure(s) pending (run craft-ctx maintain to review/upsert).`);
    }
  }
  try {
    const wtSummary = summarizeActiveWorktrees(root);
    if (wtSummary) lines.push(wtSummary);
  } catch {
  }
  return lines.length > 0 ? lines.join("\n").slice(0, MAX_SUMMARY_CHARS) : "";
}
function processRawSessionStart(raw, hostHint) {
  try {
    if (!raw.trim()) return {};
    const payload = JSON.parse(raw);
    return handleSessionStart(payload, hostHint);
  } catch {
    return {};
  }
}
function handleSessionStart(payload, hostHint, nowMs = Date.now()) {
  const started = performance.now();
  const root = resolveWorkspaceRoot(payload);
  const isAntigravity = hostHint === "antigravity" || payload?.hookEventName === "SessionStart" || Array.isArray(payload?.workspacePaths);
  const summary = buildRecoverySummary(root, nowMs);
  recordTrace({
    plugin: "craft-super-code",
    cmd: "session-start",
    host: isAntigravity ? "antigravity" : void 0,
    outcome: summary ? "ok" : "skipped",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: { output_chars: summary.length }
  });
  if (!summary) return {};
  if (isAntigravity) {
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: `[craft-super-code]
${summary}`
          }
        }
      ]
    };
  }
  return {
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: summary
    }
  };
}
async function runSessionStartCli({ stdin = process.stdin, stdout = process.stdout, hostHint } = {}) {
  if (stdin.isTTY) {
    stdout.write("{}\n");
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawSessionStart(raw, hostHint))}
`);
}
var invokedDirectly = fs5.existsSync(process.argv[1]) && fs5.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const hostHint = process.argv[2] === "antigravity" ? "antigravity" : void 0;
  await runSessionStartCli({ hostHint });
}
export {
  buildRecoverySummary,
  handleSessionStart,
  processRawSessionStart,
  runSessionStartCli
};
