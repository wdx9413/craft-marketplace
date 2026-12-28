#!/usr/bin/env node

// craft-super-code/hooks/confirm-command.mjs
import { spawnSync } from "node:child_process";
var dialogScript = `
ObjC.import("Foundation");
const app = Application.currentApplication();
app.includeStandardAdditions = true;
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const message = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding));
const answer = app.displayDialog(message, {
  withTitle: "Craft \xB7 \u4EC5\u786E\u8BA4\u5F53\u524D\u547D\u4EE4", buttons: ["\u53D6\u6D88", "\u4EC5\u5141\u8BB8\u672C\u6B21"],
  defaultButton: "\u53D6\u6D88", cancelButton: "\u53D6\u6D88", givingUpAfter: 45
});
(!answer.gaveUp && answer.buttonReturned === "\u4EC5\u5141\u8BB8\u672C\u6B21") ? "approved" : "cancelled";
`;
function confirmCommand({ cwd, command, reason }, platform = process.platform, run = spawnSync) {
  if (platform !== "darwin") return false;
  try {
    const message = [reason, "\u5DE5\u4F5C\u76EE\u5F55 " + cwd, "\u547D\u4EE4 " + command].join("\n\n");
    if (message.length > 800 || /[\p{Cc}\p{Cf}]/u.test(command + cwd)) return false;
    const result = run("/usr/bin/osascript", ["-l", "JavaScript", "-e", dialogScript], {
      input: message,
      encoding: "utf8",
      timeout: 48e3,
      killSignal: "SIGKILL"
    });
    return result.status === 0 && result.stdout.trim() === "approved";
  } catch {
    return false;
  }
}

// craft-super-code/scripts/lib/continuity.mjs
import path4 from "node:path";
import os2 from "node:os";
import fs4 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs3 from "node:fs";
import path3 from "node:path";

// shared/project-anchor.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
var EPHEMERAL_TTL_MS = 7 * 24 * 60 * 60 * 1e3;

// craft-super-code/scripts/lib/continuity.mjs
var canon = (p) => {
  try {
    return fs4.realpathSync.native(p);
  } catch {
    return fs4.realpathSync(p);
  }
};
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import fs5 from "node:fs";
import os3 from "node:os";
import path5 from "node:path";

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

// craft-super-code/scripts/lib/git-topology.mjs
var DEFAULT_WORKFLOWS = {
  feature: { prefix: "feat/csc-", base: null, promote: ["test", "staging", "trunk"] },
  bugfix: { prefix: "fix/csc-", base: null, promote: ["test", "staging", "trunk"] },
  hotfix: { prefix: "hotfix/csc-", base: null, promote: ["trunk", "staging"] },
  refactor: { prefix: "refactor/csc-", base: null, promote: ["test", "staging", "trunk"] },
  docs: { prefix: "docs/csc-", base: null, promote: ["trunk"] }
};
var VALID_CLEANUP_MODES = /* @__PURE__ */ new Set(["ask", "auto", "keep"]);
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
    const st = fs5.lstatSync(filePath);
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
  return null;
}
function normalizeStringList(val) {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") return val.split(/[,\s]+/u).map((v) => v.trim()).filter(Boolean);
  return void 0;
}
function mergeWorkflows(baseFlows, overrideFlows, mainBranch, roles) {
  const merged = {};
  for (const [k, v] of Object.entries(baseFlows)) {
    merged[k] = {
      prefix: v.prefix,
      base: v.base || mainBranch,
      promote: v.promote.map((b) => roles[b]).filter(Boolean)
    };
  }
  if (overrideFlows && typeof overrideFlows === "object" && !Array.isArray(overrideFlows)) {
    for (const [k, raw] of Object.entries(overrideFlows)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const prev = merged[k] || { prefix: `${k}/csc-`, base: mainBranch, promote: [mainBranch] };
      const promote = normalizeStringList(raw.promote);
      merged[k] = {
        prefix: typeof raw.prefix === "string" && raw.prefix.trim() ? raw.prefix.trim() : prev.prefix,
        base: typeof raw.base === "string" && raw.base.trim() ? raw.base.trim() : prev.base,
        promote: promote && promote.length > 0 ? promote : prev.promote
      };
    }
  }
  return merged;
}
function loadTopologyFromCraftContext(repoRoot, options = {}) {
  const repoScope = `repo/${path5.basename(path5.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os3.homedir();
  const roots = [
    path5.join(homeDir, ".craft-context"),
    path5.join(repoRoot, ".craft", "context", "team"),
    path5.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path5.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs5.readFileSync(indexPath, "utf8");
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
        const notePath = path5.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs5.readFileSync(notePath, "utf8")}`;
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
    const parsed = parseSimpleYaml(fs5.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
    throw Error("Cannot read Git topology config");
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path5.resolve(repoRoot);
  const sources = [];
  const detected = detectMainBranch(absRoot);
  const protectedSet = /* @__PURE__ */ new Set(["main", "master", "test", "pre", "release"]);
  const branchRoles = /* @__PURE__ */ Object.create(null);
  const record = (role, row, source) => {
    const branch = row?.branch;
    if (!/^[a-z][a-z0-9_-]*$/u.test(role) || typeof branch !== "string" || !branch || branch.startsWith("refs/") || branch.startsWith("-") || !runGit(absRoot, ["check-ref-format", `refs/heads/${branch}`]).ok) {
      throw Error("Invalid git.branchRoles entry");
    }
    for (const note of [row.purpose, row.evidence]) {
      if (note !== void 0 && (typeof note !== "string" || note.length > 256)) {
        throw Error("Invalid branch role metadata");
      }
    }
    protectedSet.add(branch);
    branchRoles[role] = { branch, purpose: row.purpose, evidence: row.evidence, source };
  };
  if (detected) record("trunk", { branch: detected }, "git");
  let envBranches;
  let worktreeRoot = "../.worktrees";
  let cleanupOnMainMerge = "ask";
  let reuseCurrentFeatureBranch = true;
  let includeTicketInBranch = false;
  let workflowOverrides = {};
  const applyLayer = (label, layer) => {
    if (!layer || Object.keys(layer).length === 0) return;
    sources.push(label);
    if (typeof layer.mainBranch === "string") record("trunk", { branch: layer.mainBranch.trim() }, label);
    const mapping = layer.branchRoles;
    if (mapping !== void 0 && (!mapping || typeof mapping !== "object" || Array.isArray(mapping))) {
      throw Error("Expected git.branchRoles mapping");
    }
    const roles = Object.entries(mapping ?? {});
    if (roles.length > 32) throw Error("Too many git.branchRoles entries");
    for (const [role, row] of roles) record(role, row, label);
    const envList = normalizeStringList(layer.envBranches);
    if (envList) {
      envBranches = envList;
      for (const name of envList) protectedSet.add(name);
    }
    if (typeof layer.worktreeRoot === "string" && layer.worktreeRoot.trim()) worktreeRoot = layer.worktreeRoot.trim();
    if (typeof layer.cleanupOnMainMerge === "string" && VALID_CLEANUP_MODES.has(layer.cleanupOnMainMerge.trim().toLowerCase())) {
      cleanupOnMainMerge = layer.cleanupOnMainMerge.trim().toLowerCase();
    }
    if (typeof layer.includeTicketInBranch === "boolean") {
      includeTicketInBranch = layer.includeTicketInBranch;
    }
    if (typeof layer.reuseCurrentFeatureBranch === "boolean") {
      reuseCurrentFeatureBranch = layer.reuseCurrentFeatureBranch;
    }
    if (layer.workflows && typeof layer.workflows === "object" && !Array.isArray(layer.workflows)) {
      for (const flow of Object.values(layer.workflows)) {
        for (const target of normalizeStringList(flow?.promote) ?? []) protectedSet.add(target);
      }
      workflowOverrides = { ...workflowOverrides, ...layer.workflows };
    }
  };
  applyLayer("craft-ctx", loadTopologyFromCraftContext(absRoot, options));
  const shared = (dir, file, label) => {
    const config = readGitConfigLayer(path5.join(dir, file));
    if (!config) return;
    const layer = { branchRoles: config.branchRoles, workflows: /* @__PURE__ */ Object.create(null) };
    for (const [name, flow] of Object.entries(config.workflows ?? {})) {
      if (!/^[a-z][a-z0-9_-]*$/u.test(name)) throw Error("Invalid workflow name");
      if (flow?.promote) layer.workflows[name] = { promote: flow.promote };
    }
    if (file === ".craft/config.yaml") {
      layer.mainBranch = config.mainBranch;
      layer.envBranches = config.envBranches;
    }
    applyLayer(label, layer);
  };
  const trees = runGit(absRoot, ["worktree", "list", "--porcelain", "-z"]);
  const primary = trees.stdout.split("\0")[0].replace(/^worktree /u, "");
  if (primary && fs5.existsSync(primary) && canon(primary) !== canon(absRoot)) {
    shared(primary, "craft-branches.yaml", "primary/craft-branches.yaml");
    shared(primary, ".craft/config.yaml", "primary/.craft/config.yaml");
  }
  shared(absRoot, "craft-branches.yaml", "craft-branches.yaml");
  applyLayer(".craft/config.yaml", readGitConfigLayer(path5.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path5.join(absRoot, ".craft", "config.local.yaml")));
  const mainBranch = branchRoles.trunk?.branch ?? null;
  const named = Object.entries(branchRoles).filter(([role]) => role !== "trunk");
  const environments = named.map(([, row]) => row.branch);
  const legacy = envBranches ?? (named.length ? [] : ["test", "pre"]);
  const workflows = mergeWorkflows(DEFAULT_WORKFLOWS, workflowOverrides, mainBranch, {
    trunk: mainBranch,
    staging: branchRoles.staging?.branch ?? envBranches?.find((name) => name === "pre"),
    test: branchRoles.test?.branch ?? envBranches?.find((name) => name === "test")
  });
  return {
    mainBranch,
    branchRoles,
    protectedBranches: [...protectedSet],
    envBranches: [...new Set([...legacy, ...environments].filter((b) => b !== mainBranch))],
    worktreeRoot,
    cleanupOnMainMerge,
    reuseCurrentFeatureBranch,
    includeTicketInBranch,
    workflows,
    sources
  };
}
function protectedBranch(config, branch) {
  return Boolean(branch && (branch.startsWith("release/") || config.protectedBranches.includes(branch)));
}

// craft-super-code/hooks/bash-guard.mjs
import { existsSync as existsSync2, lstatSync, readFileSync as readFileSync2, writeSync } from "node:fs";
import { spawnSync as spawnSync4 } from "node:child_process";
import path8 from "node:path";
import process2 from "node:process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash3 } from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path6.resolve(root), taskId];
  return createHash3("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash4, randomUUID as randomUUID3 } from "node:crypto";
import fs7 from "node:fs";
import os4 from "node:os";
import path7 from "node:path";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path7.join(env.CRAFT_DATA_DIR?.trim() || path7.join(os4.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path7.resolve(/^~[\\/]/u.test(rawPrimary) ? path7.join(os4.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path7.resolve(options.repoRoot);
  const scope = createHash4("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path7.resolve(os4.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative = path7.relative(repo, fallbackDir);
  const outside = path7.isAbsolute(relative) || relative.split(path7.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs7.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs7.rmSync(path7.join(dir, name), { force: true });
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
    fs7.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path7.join(dir, filename);
    const isNewFile = !fs7.existsSync(target);
    fs7.appendFileSync(target, `${line}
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
    eventId: randomUUID3(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path7.basename(path7.resolve(repoRoot)) : "(unknown)",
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

// craft-super-code/hooks/bash-guard.mjs
var STDIN_TIMEOUT_MS = 5e3;
var GUARDED_TOOLS = /* @__PURE__ */ new Set(["bash", "powershell", "run_command", "exec", "exec_command", "shell"]);
var DENY = 2;
var ASK = 1;
var SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "powershell", "pwsh"]);
var SYSTEM_DIRS = [
  "/etc",
  "/usr",
  "/bin",
  "/var",
  "/boot",
  "/System",
  "/Library",
  "/sbin",
  "/lib",
  "/lib64",
  "/opt",
  "/root",
  "/home",
  "/dev",
  "/proc",
  "/sys"
];
var WRAPPERS = /* @__PURE__ */ new Set([
  "sudo",
  "doas",
  "command",
  "builtin",
  "exec",
  "nohup",
  "time",
  "env",
  "xargs",
  "watch",
  "nice",
  "ionice",
  "stdbuf",
  "timeout",
  "setsid",
  "chronic"
]);
var REDIRECT_BLOCK_DEVICE = />{1,2}\s*\/dev\/(?:sd|hd|vd|xvd|nvme|disk|mmcblk|da)\w*/i;
var SQL_CLIENTS = /* @__PURE__ */ new Set([
  "psql",
  "mysql",
  "mariadb",
  "sqlite3",
  "sqlcmd",
  "mongosh",
  "mongo",
  "clickhouse-client",
  "snowsql",
  "duckdb"
]);
var UsageError = class extends Error {
};
function log(message) {
  try {
    writeSync(2, `[super-code bash-guard] ${message}
`);
  } catch {
  }
}
function emit(payload) {
  try {
    writeSync(1, `${JSON.stringify(payload)}
`);
  } catch {
  }
}
function readStdin() {
  return new Promise((settle) => {
    if (process2.stdin.isTTY) {
      settle("");
      return;
    }
    let data = "";
    const timer = setTimeout(() => settle(data), STDIN_TIMEOUT_MS);
    process2.stdin.setEncoding("utf8");
    process2.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process2.stdin.on("end", () => {
      clearTimeout(timer);
      settle(data);
    });
    process2.stdin.on("error", () => {
      clearTimeout(timer);
      settle(data);
    });
  });
}
async function readInput(payloadArg) {
  const arg = String(payloadArg || "").trim();
  if (arg) {
    if (arg.startsWith("{")) return JSON.parse(arg);
    if (existsSync2(arg)) return JSON.parse(readFileSync2(arg, "utf8"));
    log("payload \u65E2\u4E0D\u662F JSON \u4E5F\u4E0D\u662F\u5B58\u5728\u7684\u6587\u4EF6\uFF1B\u56DE\u9000\u5230 stdin");
  }
  const raw = (await readStdin()).trim();
  return raw ? JSON.parse(raw) : {};
}
function parseArgs(argv) {
  const options = { root: "", host: "", json: false, help: false, payload: "" };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--host") {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) throw new UsageError("--host \u9700\u8981\u4E00\u4E2A\u5BBF\u4E3B\u53C2\u6570");
      options.host = value.toLowerCase();
      i++;
      continue;
    }
    if (arg === "--root") {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u76EE\u5F55\u53C2\u6570");
      options.root = value;
      i++;
      continue;
    }
    if (arg.startsWith("--root=")) {
      options.root = arg.slice("--root=".length);
      continue;
    }
    if (!options.payload) {
      options.payload = arg;
      continue;
    }
    throw new UsageError(`\u672A\u77E5\u53C2\u6570: ${arg}`);
  }
  return options;
}
function printUsage() {
  const text = [
    "bash-guard.mjs \u2014 PreToolUse(Bash|PowerShell) \u7834\u574F\u6027\u547D\u4EE4\u95F8\u53E3 hook",
    "",
    "\u7528\u6CD5\uFF1A",
    "  node hooks/bash-guard.mjs [--root DIR] [--json] [hook-payload-json | payload-file]",
    "  echo '<json>' | node hooks/bash-guard.mjs",
    "",
    "\u9009\u9879\uFF1A",
    "  --root DIR   \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4 process.cwd()\uFF1Bpayload.cwd \u4F18\u5148\uFF09",
    "  --json       \u7ED3\u6784\u5316\u8F93\u51FA\uFF08\u672C hook \u59CB\u7EC8\u8F93\u51FA\u5355\u884C JSON\uFF0C\u6B64\u53C2\u6570\u4E3A\u517C\u5BB9\u4FDD\u7559\uFF09",
    "  --help, -h   \u663E\u793A\u672C\u5E2E\u52A9",
    "",
    "\u73AF\u5883\u53D8\u91CF\uFF1A",
    "  SC_BASH_GUARD=off        \u5168\u90E8\u653E\u884C",
    "  SC_BASH_GUARD=deny-only  \u53EA\u4FDD\u7559 deny\uFF0Cask \u964D\u7EA7\u4E3A\u653E\u884C",
    "",
    "\u9000\u51FA\u7801\uFF1A0 \u6B63\u5E38\uFF08\u51B3\u7B56\u5728 JSON \u4E2D\uFF09\uFF1B2 \u7528\u6CD5\u9519\u8BEF\u3002"
  ].join("\n");
  writeSync(1, `${text}
`);
}
function makeVerdict(level, reason) {
  return { level, reason };
}
function rank(level) {
  return level === "deny" ? DENY : ASK;
}
function pickWorst(verdicts) {
  if (!verdicts.length) return null;
  return verdicts.reduce((worst, item) => rank(item.level) > rank(worst.level) ? item : worst);
}
function deobfuscate(command) {
  return String(command).replace(/\$\{IFS\}/g, " ").replace(/\$IFS\b/g, " ");
}
function splitSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length && /[\s"'\\]/.test(command[i + 1])) {
      current += ch + command[++i];
      continue;
    }
    if (ch === "\n" || ch === ";") {
      segments.push(current);
      current = "";
      continue;
    }
    if (ch === "&") {
      const prev = current.trimEnd().slice(-1);
      if (prev === ">" || prev === "<") {
        current += ch;
        continue;
      }
      if (command[i + 1] === "&") i++;
      segments.push(current);
      current = "";
      continue;
    }
    if (ch === "|") {
      if (command[i + 1] === "|") i++;
      segments.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter(Boolean);
}
function tokenize(segment) {
  const tokens = [];
  let current = "";
  let started = false;
  let quote = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length && /[\s"'\\]/.test(segment[i + 1])) {
      current += segment[++i];
      started = true;
      continue;
    }
    current += ch;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}
function commandIndex(tokens) {
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index++;
      continue;
    }
    const cmdBase = baseName(token);
    if (/(?:^|[\\/])(?:craft-)?slim(?:\.mjs)?$/i.test(token)) {
      const sep = tokens.indexOf("--", index + 1);
      if (sep !== -1 && sep + 1 < tokens.length) {
        index = sep + 1;
        continue;
      }
    }
    if (cmdBase === "node" || cmdBase === "node.exe") {
      let scriptIdx = index + 1;
      while (scriptIdx < tokens.length && tokens[scriptIdx].startsWith("-")) {
        const flag = tokens[scriptIdx];
        scriptIdx++;
        if (/^(?:-r|--require|--import|--loader|--conditions|-C|--env-file)$/i.test(flag) && scriptIdx < tokens.length) {
          scriptIdx++;
        }
      }
      if (/^(?:craft-trust|trust-cli|craft-ctx)\.mjs$/u.test(baseName(tokens[scriptIdx])) || /(?:^|[\\/])craft-context[\\/]cli\.[jt]s$/iu.test(tokens[scriptIdx])) return scriptIdx;
      if (scriptIdx < tokens.length && /(?:^|[\\/])(?:craft-)?slim(?:\.mjs)?$/i.test(tokens[scriptIdx])) {
        const sep = tokens.indexOf("--", scriptIdx + 1);
        if (sep !== -1 && sep + 1 < tokens.length) {
          index = sep + 1;
          continue;
        }
      }
    }
    if (WRAPPERS.has(token.toLowerCase())) {
      index++;
      while (index < tokens.length && tokens[index].startsWith("-")) {
        const flag = tokens[index];
        index++;
        if (/^(-u|-g|-p|-C|-h|-r|-t|-n|-d|--user|--group|--chdir|--host|--prompt|--signal|--kill-after)$/i.test(flag) && index < tokens.length) {
          index++;
        }
      }
      if (index < tokens.length && /^\d+(\.\d+)?[smhd]?$/.test(tokens[index])) index++;
      continue;
    }
    break;
  }
  return index;
}
function baseName(token) {
  const cleaned = String(token || "").replace(/^["']+|["']+$/g, "");
  const parts = cleaned.split(/[\\/]/);
  const last = parts[parts.length - 1] || "";
  return last.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/i, "");
}
function currentBranch(cwd) {
  const run = (args) => {
    try {
      const result = spawnSync4("git", args, {
        cwd: cwd || process2.cwd(),
        encoding: "utf8",
        timeout: 3e3,
        windowsHide: true
      });
      return result.status === 0 ? String(result.stdout || "").trim() : "";
    } catch {
      return "";
    }
  };
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]) || run(["symbolic-ref", "--short", "HEAD"]);
  return branch === "HEAD" ? "" : branch;
}
function targetDanger(target) {
  let value = String(target || "").trim();
  value = value.replace(/^["']+|["']+$/g, "");
  value = value.replace(/\\/g, "/");
  const original = value;
  value = value.replace(/\/+$/, "");
  value = value.replace(/\/?\*+$/, "");
  value = value.replace(/\/+$/, "");
  if (value === "") {
    return original.startsWith("/") ? "root" : null;
  }
  if (value === "~" || value === process2.env.HOME || /^\$(?:\{)?HOME(?:\})?$/i.test(value) || /^%USERPROFILE%$/i.test(value) || /^\$env:USERPROFILE$/i.test(value)) {
    return "home";
  }
  if (/^[a-zA-Z]:$/.test(value)) return "drive-root";
  const lower = value.toLowerCase();
  for (const dir of SYSTEM_DIRS) {
    const normalized = dir.toLowerCase();
    if (lower === normalized) return "system";
    if (lower.startsWith(`${normalized}/`)) return "system-sub";
  }
  return null;
}
function routineRemoval(targets) {
  if (targets.length !== 1) return false;
  const target = targets[0].replaceAll("\\", "/").replace(/^\.\//, "");
  return /^(?:(?:~|\$HOME)\/\.cache\/[\w-]+|tmp|build|dist|node_modules|\.cache|__pycache__)\/?$/u.test(target);
}
function singleFile(paths, cwd) {
  if (paths.length !== 1 || /[:*?\[\]{}$~`]/u.test(paths[0])) return false;
  try {
    return lstatSync(path8.resolve(cwd, paths[0])).isFile();
  } catch {
    return false;
  }
}
function isForkBomb(command) {
  if (/([A-Za-z_:][\w:]*)\s*\(\s*\)\s*\{[^}]*\1\s*\|\s*\1[^}]*&[^}]*\}\s*;\s*\1/.test(command)) {
    return true;
  }
  return /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command);
}
function checkRm(tokens, start) {
  const verdicts = [];
  const args = tokens.slice(start);
  let recursive = false;
  let force = false;
  let preserveRoot = false;
  const targets = [];
  let flagsDone = false;
  for (const arg of args) {
    if (/^(?:\d+)?[<>]/.test(arg)) continue;
    if (!flagsDone && arg === "--") {
      flagsDone = true;
      continue;
    }
    if (!flagsDone && arg.startsWith("-") && arg !== "-") {
      const lower = arg.toLowerCase();
      if (lower === "--recursive") recursive = true;
      else if (lower === "--force") force = true;
      else if (lower === "--no-preserve-root") preserveRoot = true;
      else if (/^-[a-z]+$/.test(lower)) {
        if (lower.includes("r")) recursive = true;
        if (lower.includes("f")) force = true;
      }
      continue;
    }
    targets.push(arg);
  }
  if (!recursive) return verdicts;
  if (preserveRoot) {
    verdicts.push(makeVerdict("deny", "rm --no-preserve-root \u8868\u660E\u76EE\u6807\u662F\u6587\u4EF6\u7CFB\u7EDF\u6839"));
  }
  for (const target of targets) {
    const danger = targetDanger(target);
    if (danger === "root" || danger === "home" || danger === "drive-root" || danger === "system") {
      verdicts.push(makeVerdict("deny", `rm \u9012\u5F52\u5220\u9664\u5173\u952E\u76EE\u5F55\uFF08${target}\uFF09`));
    }
  }
  if (!verdicts.length && !routineRemoval(targets)) {
    const label = force ? "rm -rf" : "rm -r";
    verdicts.push(
      makeVerdict("ask", `${label} \u9012\u5F52\u5220\u9664 ${targets.join(" ") || "\uFF08\u76EE\u6807\u7531\u7BA1\u9053/xargs \u63D0\u4F9B\uFF0C\u65E0\u6CD5\u9759\u6001\u5224\u5B9A\uFF09"}`)
    );
  }
  return verdicts;
}
function checkDd(tokens, start) {
  const args = tokens.slice(start);
  if (args.some((arg) => /^of=\/dev\//i.test(arg))) {
    return [makeVerdict("deny", "dd \u76F4\u63A5\u5199\u5757\u8BBE\u5907\uFF08of=/dev/...\uFF09")];
  }
  return [];
}
function protectedRef(ctx, ref) {
  const dest = ref.trim().replace(/^refs\/heads\//iu, "");
  if (/^(main|master)$/iu.test(dest)) return true;
  try {
    const result = spawnSync4("git", ["rev-parse", "--show-toplevel"], {
      cwd: ctx.cwd,
      encoding: "utf8",
      timeout: 3e3
    });
    const root = result.stdout.trim() || ctx.cwd;
    return protectedBranch(loadGitTopologyConfig(root), dest);
  } catch {
    return true;
  }
}
function refDestination(arg) {
  const value = String(arg || "").replace(/^\+/, "");
  return value.includes(":") ? value.split(":").pop() : value;
}
function checkGit(tokens, start, context) {
  let ctx = context;
  const verdicts = [];
  let index = start;
  while (index < tokens.length && tokens[index].startsWith("-")) {
    const flag = tokens[index];
    index++;
    if (flag.startsWith("-C")) {
      const dir = flag.slice(2) || tokens[index++];
      const cwd = dir ? path8.resolve(ctx.cwd, dir) : ctx.cwd;
      ctx = { cwd, branchOf: () => currentBranch(cwd) };
      continue;
    }
    if (/^(-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(flag) && index < tokens.length) {
      index++;
    }
  }
  const sub = (tokens[index] || "").toLowerCase();
  const args = tokens.slice(index + 1);
  if (sub === "push") {
    const forceFlag = args.some(
      (arg) => /^(?:-f|--force|--force-with-lease(?:=.*)?|--force-if-includes)$/i.test(arg) || /^-[a-z]+$/i.test(arg) && !arg.startsWith("--") && /f/i.test(arg)
    );
    const forceRefspec = args.some((arg) => /^\+/.test(arg));
    if (forceFlag || forceRefspec) {
      const refspecs = args.filter((arg) => !arg.startsWith("-"));
      const explicit = refspecs.length >= 2 ? refspecs.slice(1) : [];
      const destination = (arg) => /^\+?HEAD$/u.test(arg) ? ctx.branchOf() : refDestination(arg);
      if (explicit.some((arg) => protectedRef(ctx, destination(arg)))) {
        verdicts.push(makeVerdict("deny", "git push --force \u8986\u76D6\u53D7\u4FDD\u62A4\u5206\u652F"));
      } else if (explicit.length > 0) {
        verdicts.push(makeVerdict("ask", "git push --force \u4F1A\u6539\u5199\u8FDC\u7AEF\u5386\u53F2"));
      } else {
        const branch = ctx.branchOf();
        if (protectedRef(ctx, branch)) {
          verdicts.push(makeVerdict("deny", `\u5728 ${branch} \u4E0A git push --force`));
        } else {
          verdicts.push(makeVerdict("ask", "git push --force \u4F1A\u6539\u5199\u8FDC\u7AEF\u5386\u53F2"));
        }
      }
    }
  } else if (sub === "clean") {
    if (args.some((arg) => /^(?:-[a-z]*f[a-z]*|--force)$/i.test(arg))) {
      verdicts.push(makeVerdict("ask", "git clean \u4F1A\u5220\u9664\u672A\u8DDF\u8E2A\u6587\u4EF6"));
    }
  } else if (sub === "reset") {
    if (args.includes("--hard")) {
      const branch = ctx.branchOf();
      if (protectedRef(ctx, branch)) {
        verdicts.push(makeVerdict("deny", `\u5728 ${branch} \u4E0A git reset --hard`));
      } else {
        verdicts.push(makeVerdict("ask", "git reset --hard \u4F1A\u4E22\u5F03\u672A\u63D0\u4EA4\u6539\u52A8"));
      }
    }
  } else if (sub === "checkout") {
    const dash = args.indexOf("--");
    if (dash >= 0 && !singleFile(args.slice(dash + 1), ctx.cwd)) {
      verdicts.push(makeVerdict("ask", "git checkout -- <path> \u4F1A\u4E22\u5F03\u672C\u5730\u6539\u52A8"));
    } else if (args.length === 1 && args[0] === ".") {
      verdicts.push(makeVerdict("ask", "git checkout . \u4F1A\u4E22\u5F03\u672C\u5730\u6539\u52A8"));
    }
  } else if (sub === "restore") {
    const paths = args.filter((arg) => !arg.startsWith("-"));
    if ((!args.includes("--staged") || args.includes("--worktree")) && !singleFile(paths, ctx.cwd)) {
      verdicts.push(makeVerdict("ask", "git restore \u4F1A\u4E22\u5F03\u5DE5\u4F5C\u533A\u6539\u52A8"));
    }
  }
  return verdicts;
}
function checkDocker(tokens, start) {
  const verdicts = [];
  const args = tokens.slice(start).map((token) => token.toLowerCase());
  if (args.includes("system") && args.includes("prune") && args.includes("--volumes")) {
    verdicts.push(makeVerdict("ask", "docker system prune \u4F1A\u6E05\u7406\u955C\u50CF/\u5BB9\u5668/\u7F51\u7EDC"));
  }
  if (args.includes("volume") && args.includes("rm")) {
    verdicts.push(makeVerdict("ask", "docker volume rm \u4F1A\u5220\u9664\u6570\u636E\u5377"));
  }
  return verdicts;
}
function checkChmod(tokens, start) {
  const args = tokens.slice(start);
  const recursive = args.some(
    (arg) => /^-[a-z]*r/i.test(arg) && !arg.startsWith("--") || arg === "--recursive"
  );
  const mode = args.find((arg) => /^[0-7]{3,4}$/.test(arg));
  if (!recursive || mode !== "777" && mode !== "0777") return [];
  const targets = args.filter((arg) => !arg.startsWith("-") && arg !== mode);
  const dangerous = targets.some(
    (target) => ["root", "system", "drive-root", "home"].includes(targetDanger(target))
  );
  return dangerous ? [makeVerdict("ask", `chmod -R ${mode} \u4F5C\u7528\u4E8E\u5173\u952E\u76EE\u5F55`)] : [];
}
function checkChown(tokens, start) {
  const args = tokens.slice(start);
  const recursive = args.some(
    (arg) => /^-[a-z]*r/i.test(arg) && !arg.startsWith("--") || arg === "--recursive"
  );
  if (!recursive) return [];
  const pathLike = (arg) => /^(\/|~|\$|\.{1,2}(\/|$)|[a-zA-Z]:)/.test(arg);
  const targets = args.filter((arg) => !arg.startsWith("-") && pathLike(arg));
  const dangerous = targets.some((target) => ["root", "system", "drive-root"].includes(targetDanger(target)));
  return dangerous ? [makeVerdict("ask", "chown -R \u4F5C\u7528\u4E8E\u6839\u76EE\u5F55/\u7CFB\u7EDF\u76EE\u5F55")] : [];
}
function checkRemoveItem(tokens, start) {
  const args = tokens.slice(start);
  const recurse = args.some((arg) => /^-(recurse|r)$/i.test(arg));
  if (!recurse) return [];
  const force = args.some((arg) => /^-(force|fo|f)$/i.test(arg));
  const targets = args.filter((arg) => !arg.startsWith("-"));
  const dangerous = targets.some(
    (target) => ["root", "home", "drive-root", "system"].includes(targetDanger(target))
  );
  if (dangerous) {
    return [makeVerdict("deny", `Remove-Item -Recurse \u6307\u5411\u5173\u952E\u76EE\u5F55\uFF08${targets.join(" ")}\uFF09`)];
  }
  if (routineRemoval(targets)) return [];
  return [makeVerdict("ask", `Remove-Item -Recurse${force ? " -Force" : ""} \u9012\u5F52\u5220\u9664`)];
}
function checkSql(segment, base, ctx) {
  const looksLikeSql = SQL_CLIENTS.has(base) || Boolean(ctx && ctx.sqlClient) || /^\s*(drop|truncate|delete)\b/i.test(segment);
  if (!looksLikeSql) return null;
  if (/\bdrop\s+(table|database|schema)\b/i.test(segment)) {
    return makeVerdict("ask", "SQL DROP TABLE/DATABASE");
  }
  if (/\btruncate\s+(table\s+)?\S/i.test(segment)) {
    return makeVerdict("ask", "SQL TRUNCATE");
  }
  if (/\bdelete\s+from\b/i.test(segment) && !/\bwhere\b/i.test(segment)) {
    return makeVerdict("ask", "DELETE FROM \u6CA1\u6709 WHERE \u6761\u4EF6");
  }
  return null;
}
function shellInline(tokens, index) {
  const base = baseName(tokens[index]);
  const args = tokens.slice(index + 1);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (base === "powershell" || base === "pwsh") {
      if (/^-(e|ec|enc|encodedcommand)$/i.test(flag)) {
        try {
          return Buffer.from(args[i + 1] || "", "base64").toString("utf16le");
        } catch {
          return "";
        }
      }
      if (/^-(c|command)$/i.test(flag)) return args[i + 1] || "";
    } else if (/^-[a-z]*c[a-z]*$/i.test(flag) && !flag.startsWith("--")) {
      return args[i + 1] || "";
    }
  }
  return "";
}
function inspectSegment(segment, ctx) {
  const tokens = tokenize(segment);
  if (!tokens.length) return null;
  const index = commandIndex(tokens);
  const base = baseName(tokens[index]);
  const verdicts = [];
  const sql = checkSql(segment, base, ctx);
  if (sql) verdicts.push(sql);
  if (SHELLS.has(base)) {
    const inner = shellInline(tokens, index);
    if (inner.trim()) {
      const nested = inspect(inner, ctx.cwd);
      if (nested) verdicts.push(nested);
    }
  }
  if (/^(?:craft-trust(?:\.mjs)?|trust-cli\.mjs)$/u.test(base) && ["trust", "approve-policy", "approve-credential"].includes(tokens[index + 1])) {
    return makeVerdict("deny", "\u4FE1\u4EFB\u4ED3\u5E93\u3001\u6279\u51C6\u7B56\u7565\u7F16\u8F91\u548C\u653E\u884C\u660E\u6587\u51ED\u636E\u5199\u5165\u9700\u8981\u7528\u6237\u5728\u7EC8\u7AEF\u4EB2\u81EA\u6388\u6743");
  }
  if (/^(?:craft-ctx(?:\.mjs)?|cli\.[jt]s)$/u.test(base)) {
    const op = tokens[index + 1];
    const args = tokens.slice(index + 2);
    if (["sync", "restore", "publish", "curate"].includes(op) && args.includes("apply") || op === "documents-git" && args.some((word) => ["commit", "push"].includes(word))) {
      verdicts.push(makeVerdict("ask", "\u8BF7\u6838\u5BF9\u77E5\u8BC6\u6765\u6E90\u3001\u5199\u5165\u76EE\u5F55\u3001\u516C\u5F00\u8303\u56F4\u3001\u63D0\u4EA4\u6216\u63A8\u9001\u76EE\u6807\u4EE5\u53CA\u8BA1\u5212\u6458\u8981\u540E\u518D\u786E\u8BA4\u6267\u884C"));
    }
  }
  if (base === "rm") verdicts.push(...checkRm(tokens, index + 1));
  else if (/^mkfs(\..*)?$/.test(base) || base === "mke2fs") {
    verdicts.push(makeVerdict("deny", `\u683C\u5F0F\u5316\u6587\u4EF6\u7CFB\u7EDF\uFF08${base}\uFF09`));
  } else if (base === "dd") verdicts.push(...checkDd(tokens, index + 1));
  else if (base === "diskutil") {
    if (tokens.slice(index + 1).some((token) => /^(erase|zero|secureerase)/i.test(token))) {
      verdicts.push(makeVerdict("deny", "diskutil \u64E6\u9664\u78C1\u76D8/\u5377"));
    }
  } else if (base === "format") {
    if (/^[a-zA-Z]:$/.test(tokens[index + 1] || "")) {
      verdicts.push(makeVerdict("deny", `\u683C\u5F0F\u5316 Windows \u76D8\u7B26 ${tokens[index + 1]}`));
    }
  } else if (["shutdown", "reboot", "halt", "poweroff"].includes(base)) {
    verdicts.push(makeVerdict("deny", `\u5173\u673A/\u91CD\u542F\u547D\u4EE4\uFF08${base}\uFF09`));
  } else if (base === "stop-computer" || base === "restart-computer") {
    verdicts.push(makeVerdict("deny", `PowerShell \u5173\u673A/\u91CD\u542F\uFF08${base}\uFF09`));
  } else if (base === "systemctl") {
    const args = tokens.slice(index + 1).map((token) => token.toLowerCase());
    if (args.some((arg) => ["reboot", "poweroff", "halt", "kexec"].includes(arg))) {
      verdicts.push(makeVerdict("deny", "systemctl \u5173\u673A/\u91CD\u542F"));
    }
  } else if (base === "git") verdicts.push(...checkGit(tokens, index + 1, ctx));
  else if (base === "kubectl") {
    if (tokens.slice(index + 1).some((token) => token.toLowerCase() === "delete")) {
      verdicts.push(makeVerdict("ask", "kubectl delete \u4F1A\u5220\u9664\u96C6\u7FA4\u8D44\u6E90"));
    }
  } else if (base === "docker") verdicts.push(...checkDocker(tokens, index + 1));
  else if (base === "chmod") verdicts.push(...checkChmod(tokens, index + 1));
  else if (base === "chown") verdicts.push(...checkChown(tokens, index + 1));
  else if (base === "remove-item" || base === "ri") verdicts.push(...checkRemoveItem(tokens, index + 1));
  if (!verdicts.some((item) => item.level === "deny") && REDIRECT_BLOCK_DEVICE.test(segment)) {
    verdicts.push(makeVerdict("deny", "\u91CD\u5B9A\u5411\u5230\u5757\u8BBE\u5907"));
  }
  return pickWorst(verdicts);
}
function inspect(rawCommand, cwd) {
  const command = deobfuscate(rawCommand);
  const verdicts = [];
  if (isForkBomb(command)) verdicts.push(makeVerdict("deny", "\u7591\u4F3C fork bomb"));
  const ctx = {
    cwd,
    branch: void 0,
    sqlClient: false,
    branchOf() {
      if (this.branch === void 0) this.branch = currentBranch(this.cwd);
      return this.branch;
    }
  };
  const segments = splitSegments(command);
  ctx.sqlClient = segments.some((segment) => {
    const tokens = tokenize(segment);
    return SQL_CLIENTS.has(baseName(tokens[commandIndex(tokens)] || ""));
  });
  for (const segment of segments) {
    const verdict = inspectSegment(segment, ctx);
    if (verdict) verdicts.push(verdict);
  }
  return pickWorst(verdicts);
}
function commandOf(toolInput, toolName) {
  if (!toolInput || typeof toolInput !== "object") return "";
  const command = typeof toolInput.command === "string" ? toolInput.command : typeof toolInput.CommandLine === "string" ? toolInput.CommandLine : typeof toolInput.cmd === "string" ? toolInput.cmd : "";
  if (command.trim()) return command;
  if (toolName.toLowerCase() === "powershell" && typeof toolInput.script === "string") {
    return toolInput.script;
  }
  return "";
}
function decide(input, options = {}) {
  const env = options.env || process2.env;
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "PreToolUse" || Boolean(input?.toolCall);
  const isCodex = !isAntigravity && (options.host === "codex" || !options.host && !env.CLAUDE_PLUGIN_ROOT && !env.CLAUDECODE && Boolean(env.CODEX_SANDBOX || env.CODEX_THREAD_ID));
  const allowPayload = () => isAntigravity ? {} : { continue: true };
  const mode = String(env.SC_BASH_GUARD ?? "").trim().toLowerCase();
  if (mode === "off") {
    log("SC_BASH_GUARD=off\uFF0C\u653E\u884C\u5168\u90E8\u547D\u4EE4");
    return allowPayload();
  }
  const event = input?.hook_event_name || input?.hookEventName || "Unknown";
  if (event !== "PreToolUse") {
    log(`${event}: \u975E PreToolUse\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const toolName = String(input?.tool_name || input?.toolCall?.name || "");
  if (!GUARDED_TOOLS.has(toolName.toLowerCase())) {
    log(`PreToolUse ${toolName || "(\u672A\u77E5\u5DE5\u5177)"}: \u975E Bash/PowerShell/run_command\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const toolInput = input?.tool_input || input?.toolCall?.args;
  const command = commandOf(toolInput, toolName);
  if (!command.trim()) {
    log(`${toolName}: \u65E0\u547D\u4EE4\u5185\u5BB9\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const started = performance.now();
  const root = typeof input.cwd === "string" ? input.cwd : options.root || process2.cwd();
  const cwd = path8.resolve(root, typeof toolInput.workdir === "string" ? toolInput.workdir : ".");
  const verdict = inspect(command, cwd);
  const host = isAntigravity ? "antigravity" : isCodex ? "codex" : void 0;
  if (!verdict) {
    log(`${toolName}: \u547D\u4EE4\u5B89\u5168\uFF0C\u653E\u884C`);
    recordTrace({ plugin: "craft-super-code", cmd: "bash-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: cwd, metrics: { decision: "allow", tool: toolName.toLowerCase() } }, { env });
    return allowPayload();
  }
  if (verdict.level === "ask" && mode === "deny-only") {
    log(`SC_BASH_GUARD=deny-only\uFF1Aask \u964D\u7EA7\u653E\u884C\uFF08${verdict.reason}\uFF09`);
    recordTrace({ plugin: "craft-super-code", cmd: "bash-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: cwd, metrics: { decision: "allow_deny_only", tool: toolName.toLowerCase() } }, { env });
    return allowPayload();
  }
  if (isCodex && verdict.level === "ask" && input.session_id && confirmCommand({ cwd, command, reason: verdict.reason })) {
    recordTrace({
      plugin: "craft-super-code",
      cmd: "bash-guard",
      host,
      outcome: "ok",
      durationMs: performance.now() - started,
      repoRoot: cwd,
      metrics: { decision: "confirmed_once" }
    }, { env });
    return allowPayload();
  }
  const label = verdict.level === "deny" ? "\u5DF2\u62D2\u7EDD\u9AD8\u5371\u547D\u4EE4" : isCodex ? "\u672A\u83B7\u5F97\u672C\u6B21\u786E\u8BA4\uFF0C\u5DF2\u53D6\u6D88\u6267\u884C" : "\u8BF7\u786E\u8BA4\u662F\u5426\u6267\u884C";
  const reason = `Super Code bash-guard: ${label}\uFF08${verdict.reason}\uFF09\u3002`;
  log(label);
  recordTrace({
    plugin: "craft-super-code",
    cmd: "bash-guard",
    host,
    outcome: isCodex || verdict.level === "deny" ? "denied" : "asked",
    durationMs: performance.now() - started,
    repoRoot: cwd,
    metrics: { decision: isCodex && verdict.level === "ask" ? "deny" : verdict.level, tool: toolName.toLowerCase() }
  }, { env });
  if (isAntigravity) {
    return { decision: verdict.level, reason };
  }
  const permissionDecision = isCodex && verdict.level === "ask" ? "deny" : verdict.level;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision,
      permissionDecisionReason: reason
    }
  };
}
async function main() {
  let options;
  try {
    options = parseArgs(process2.argv);
  } catch (error) {
    log(error instanceof UsageError ? error.message : String(error));
    process2.exitCode = 2;
    return;
  }
  if (options.help) {
    printUsage();
    return;
  }
  try {
    const input = await readInput(options.payload);
    emit(decide(input || {}, { root: options.root, host: options.host }));
  } catch (error) {
    log(`hook \u9519\u8BEF\uFF0Cfail-open: ${error && error.message ? error.message : error}`);
    emit(options.host === "antigravity" ? {} : { continue: true });
  }
}
main();
