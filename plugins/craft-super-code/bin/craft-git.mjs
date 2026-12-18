#!/usr/bin/env node

// craft-super-code/scripts/craft-git.mjs
import path5 from "node:path";
import fs5 from "node:fs";
import { createHash as createHash3 } from "node:crypto";
import { execFileSync as execFileSync2, spawnSync as spawnSync3 } from "node:child_process";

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
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.scratch)\//u;
var DOC_EXT_RE = /\.(?:md|mdx|txt|rst|adoc)$/iu;
var DOC_BASENAME_RE = /^(?:LICENSE|NOTICE|AUTHORS|CONTRIBUTORS|CHANGELOG|HISTORY|README)(?:\.[A-Za-z0-9_-]+)?$/iu;
var EXECUTABLE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|java|kt|kts|go|rs|c|cc|cpp|h|hpp|cs|rb|php|swift|scala|sh|bash|zsh|vue|svelte)$/iu;
var CONFIG_CI_PATH_RE = /(?:^|\/)(?:\.github\/workflows\/|\.gitlab-ci\.yml$|Jenkinsfile$|\.circleci\/|Dockerfile(?:\..+)?$|docker-compose[^/]*\.ya?ml$|Makefile$|nginx[^/]*$|routes?\.[^/]+$|pom\.xml$|build\.gradle(?:\.kts)?$|\.(?:env)(?:\..+)?$)|\.(?:ya?ml|json|toml|ini|conf|cfg|sql|graphql|proto|xml)$/iu;
function normalizeRelPath(filePath) {
  return String(filePath).replace(/\\/gu, "/").replace(/^\.\//u, "");
}
function isInternalMetaPath(filePath) {
  return INTERNAL_META_RE.test(normalizeRelPath(filePath));
}
function defaultRunGit(root, args, { maxBuffer = 8 * 1024 * 1024, timeout = 5e3 } = {}) {
  const res = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout,
    maxBuffer,
    windowsHide: true
  });
  return {
    status: res.error ? 128 : res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || ""
  };
}
function gitTrim(runGit, root, args) {
  const res = runGit(root, args);
  if (res.status !== 0) return null;
  const trimmed = res.stdout.trim();
  return trimmed || null;
}
function parsePorcelainZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = normalizeRelPath(token.slice(3));
    let origPath = null;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const next = tokens[i + 1];
      if (next !== void 0) {
        origPath = normalizeRelPath(next);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({ xy, path: filePath, origPath });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.xy.localeCompare(b.xy));
  return entries;
}
function parseRawDiffZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const header = tokens[i];
    if (!header.startsWith(":")) continue;
    const parts = header.slice(1).split(" ");
    const status = parts[4] || "";
    const firstPath = tokens[i + 1];
    if (firstPath === void 0) break;
    i += 1;
    let filePath = normalizeRelPath(firstPath);
    let origPath = null;
    if (status.startsWith("R") || status.startsWith("C")) {
      const destPath = tokens[i + 1];
      if (destPath !== void 0) {
        origPath = filePath;
        filePath = normalizeRelPath(destPath);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({
      oldMode: parts[0],
      newMode: parts[1],
      oldSha: parts[2],
      newSha: parts[3],
      status,
      path: filePath,
      origPath
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.status.localeCompare(b.status));
  return entries;
}
function parseBinaryNumstatZ(stdout) {
  const binaries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("-	-	")) continue;
    let filePath = token.slice(4);
    if (!filePath) {
      const dest = tokens[i + 2];
      if (dest) filePath = dest;
      i += 2;
    }
    const norm = normalizeRelPath(filePath);
    if (norm && !isInternalMetaPath(norm)) binaries.push(norm);
  }
  return [...new Set(binaries)].sort();
}
function parseIndexBlobsZ(stdout) {
  const map = /* @__PURE__ */ new Map();
  for (const record of String(stdout || "").split("\0")) {
    if (!record) continue;
    const tabIdx = record.indexOf("	");
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(" ");
    const filePath = normalizeRelPath(record.slice(tabIdx + 1));
    map.set(filePath, `${meta[0]}:${meta[1]}`);
  }
  return map;
}
function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}
function hashWorktreeFile(absPath, maxBytes, fsOps) {
  let stat;
  try {
    stat = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat.isSymbolicLink()) {
    try {
      const target = fsOps.readlinkSync(absPath, "utf8");
      const digest = createHash("sha256").update(`SYMLINK\0${target}`).digest("hex");
      return { ok: true, kind: "symlink", digest, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest = createHash("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest, binary };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
function makeUnknownResult({ scope, baseSha = null, headSha = null, treeSha = null, branch = null, files = [], untrackedHashed = [], binaryFiles = [], unknownReasons }) {
  return {
    ok: false,
    status: "unknown",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: null,
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons
  };
}
function computeRawScopedFingerprint({ runGit, root, scope, baseSha, targetSha, headSha, treeSha, branch, rawArgs, numstatArgs }) {
  const rawRes = runGit(root, rawArgs);
  if (rawRes.status !== 0) {
    return makeUnknownResult({ scope, baseSha, headSha, treeSha, branch, unknownReasons: [`git_diff_failed:${scope}`] });
  }
  const entries = parseRawDiffZ(rawRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const numRes = runGit(root, numstatArgs);
  const binaryFiles = numRes.status === 0 ? parseBinaryNumstatZ(numRes.stdout) : [];
  const hasher = createHash("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
  for (const e of entries) {
    hasher.update(`${e.status}	${e.oldMode}	${e.newMode}	${e.oldSha}	${e.newSha}	${e.path}	${e.origPath || ""}\0`);
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files: entries.map((e) => e.path),
    untrackedHashed: [],
    binaryFiles,
    unknownReasons: []
  };
}
function computeTargetFingerprint(root, options = {}) {
  const scope = options.scope || "workspace";
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_FILE_BYTES;
  const runGit = options.runGit || defaultRunGit;
  const fsOps = options.fsOps || fs;
  if (!VALID_SCOPES.includes(scope)) {
    return makeUnknownResult({ scope, unknownReasons: [`invalid_scope:${scope}`] });
  }
  const branch = gitTrim(runGit, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD"]);
  const treeSha = headSha ? gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD^{tree}"]) : null;
  if (scope === "staged") {
    const baseSha2 = headSha || EMPTY_TREE_SHA;
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: baseSha2,
      targetSha: "INDEX",
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--cached", "--raw", "-z", baseSha2],
      numstatArgs: ["diff", "--cached", "--numstat", "-z", baseSha2]
    });
  }
  if (scope === "commit") {
    const targetRef = options.targetRef || "HEAD";
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedTarget) {
      return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_target_ref:${targetRef}`] });
    }
    let resolvedBase;
    if (options.baseRef) {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", options.baseRef]);
      if (!resolvedBase) {
        return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_base_ref:${options.baseRef}`] });
      }
    } else {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", `${resolvedTarget}~1`]) || EMPTY_TREE_SHA;
    }
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: resolvedTarget,
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, resolvedTarget],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, resolvedTarget]
    });
  }
  if (scope === "merge-preview") {
    const baseRef = options.baseRef || "HEAD";
    const targetRef = options.targetRef || "HEAD";
    const resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", baseRef]);
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedBase || !resolvedTarget) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["invalid_merge_refs"]
      });
    }
    const mt = runGit(root, ["merge-tree", "--write-tree", resolvedBase, resolvedTarget]);
    if (mt.status === 1) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_conflict"]
      });
    }
    if (mt.status !== 0) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_tree_failed"]
      });
    }
    const mergedTree = mt.stdout.trim().split(/\r?\n/u)[0].trim();
    const res = computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: mergedTree,
      headSha,
      treeSha: mergedTree,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, mergedTree],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, mergedTree]
    });
    return res;
  }
  const statusRes = runGit(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (statusRes.status !== 0) {
    return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: ["git_status_failed"] });
  }
  const baseSha = headSha || EMPTY_TREE_SHA;
  const entries = parsePorcelainZ(statusRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const trackedPaths = entries.filter((e) => e.xy !== "??").map((e) => e.path);
  let indexBlobs = /* @__PURE__ */ new Map();
  if (trackedPaths.length > 0) {
    const lsRes = runGit(root, ["ls-files", "-s", "-z", "--", ...trackedPaths]);
    if (lsRes.status === 0) indexBlobs = parseIndexBlobsZ(lsRes.stdout);
  }
  const untrackedHashed = [];
  const binaryFiles = [];
  const unknownReasons = [];
  const hasher = createHash("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path.join(root, entry.path);
    const fileRes = hashWorktreeFile(absPath, maxBytes, fsOps);
    if (!fileRes.ok) {
      unknownReasons.push(`${entry.xy === "??" ? "untracked" : "file"}_${fileRes.reason}:${entry.path}`);
      continue;
    }
    if (entry.xy === "??") untrackedHashed.push(entry.path);
    if (fileRes.binary) binaryFiles.push(entry.path);
    const indexBlob = indexBlobs.get(entry.path) || "NOINDEX";
    hasher.update(`${entry.xy}	${entry.path}	${entry.origPath || ""}	${indexBlob}	${fileRes.kind}	${fileRes.digest}\0`);
  }
  const files = entries.map((e) => e.path);
  if (unknownReasons.length > 0) {
    return makeUnknownResult({
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      files,
      untrackedHashed,
      binaryFiles,
      unknownReasons
    });
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons: []
  };
}
function classifyChangedFiles(root, options = {}) {
  let files;
  let status = "ok";
  let ok = true;
  if (Array.isArray(options.files)) {
    files = [...new Set(options.files.map(normalizeRelPath).filter((f) => f && !isInternalMetaPath(f)))].sort();
  } else {
    const fp = options.fingerprint || computeTargetFingerprint(root, options);
    ok = fp.ok;
    status = fp.status;
    files = fp.files;
  }
  const docFiles = [];
  const executableFiles = [];
  const configOrCiFiles = [];
  const otherFiles = [];
  for (const rel of files) {
    const base = path.posix.basename(rel);
    if (DOC_EXT_RE.test(rel) || DOC_BASENAME_RE.test(base)) {
      docFiles.push(rel);
    } else if (EXECUTABLE_EXT_RE.test(rel)) {
      executableFiles.push(rel);
    } else if (CONFIG_CI_PATH_RE.test(rel)) {
      configOrCiFiles.push(rel);
    } else {
      otherFiles.push(rel);
    }
  }
  const hasAnyChanges = files.length > 0;
  const isPureDocs = hasAnyChanges && docFiles.length === files.length;
  const hasExecutableChanges = executableFiles.length > 0;
  const requiresVerification = hasAnyChanges && !isPureDocs;
  const requiresCoverage = hasExecutableChanges;
  return {
    ok,
    status,
    files,
    docFiles,
    executableFiles,
    configOrCiFiles,
    otherFiles,
    hasAnyChanges,
    isPureDocs,
    hasExecutableChanges,
    requiresVerification,
    requiresCoverage
  };
}

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
var COVERAGE_TOOLING_FILES = [
  "package.json",
  "pyproject.toml",
  "pytest.ini",
  "pom.xml",
  "go.mod",
  "build.gradle",
  "build.gradle.kts"
];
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
function getTaskDir(root, taskId) {
  let cursor = root;
  for (const part of [".craft", "tmp", "tasks", sanitizeTaskId(taskId)]) {
    cursor = path2.join(cursor, part);
    if (fs2.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
}
function hasCoverageTooling(root) {
  for (const name of COVERAGE_TOOLING_FILES) {
    if (fs2.existsSync(path2.join(root, name))) return true;
  }
  try {
    const entries = fs2.readdirSync(root);
    return entries.some((name) => name.startsWith("jest.config.") || name.startsWith("vitest.config."));
  } catch {
    return false;
  }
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
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path2.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path2.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path2.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(path2.join(resolvedRoot, ".craft", "tmp", `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function checkReceiptFreshness(receipt, { fp, currentBranch, taskId }) {
  const reasons = [];
  if (receipt.mutatedDuringRun === true || receipt.beforeDigest && receipt.afterDigest && receipt.beforeDigest !== receipt.afterDigest) {
    reasons.push("mutated_during_run");
  }
  if (receipt.taskId && taskId && sanitizeTaskId(receipt.taskId) !== sanitizeTaskId(taskId)) {
    reasons.push("task_mismatch");
  }
  if (receipt.branch && currentBranch && receipt.branch !== currentBranch) {
    reasons.push("branch_mismatch");
  }
  if (receipt.scope && receipt.scope !== fp.scope) {
    reasons.push("scope_mismatch");
  }
  const recordedHash = receipt.diffHash ?? receipt.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}
function isCoverageRequired({ root, task, fileClasses, options, env }) {
  if (!fileClasses.requiresCoverage) return false;
  if (task?.recommendedTier === "L3" || options.requireCoverage === true) return true;
  if (options.requireCoverage === false) return false;
  const envVal = String(env.SC_REQUIRE_COVERAGE || "").trim().toLowerCase();
  if (envVal === "1" || envVal === "true") return true;
  if (envVal === "0" || envVal === "off" || envVal === "false") return false;
  if (task?.requireCoverage === true) return true;
  if (task?.recommendedTier === "L3") return true;
  if (task?.recommendedTier === "L2" && hasCoverageTooling(root)) return true;
  return false;
}
function evaluateDeliveryEvidence(root, options = {}) {
  const resolvedRoot = path2.resolve(root);
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  const requestedScope = options.scope || "workspace";
  const taskState = readTaskState(resolvedRoot, { taskId: options.taskId, nowMs });
  const task = taskState.task;
  const taskId = taskState.taskId;
  let fp = computeTargetFingerprint(resolvedRoot, {
    scope: requestedScope,
    baseRef: options.baseRef,
    targetRef: options.targetRef,
    maxBytes: options.maxBytes
  });
  if (requestedScope === "workspace" && fp.ok && fp.clean && options.checkCommittedOnClean !== false && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = computeTargetFingerprint(resolvedRoot, {
      scope: "commit",
      baseRef: task.baseSha,
      targetRef: "HEAD",
      maxBytes: options.maxBytes
    });
  }
  if (requestedScope === "workspace" && !fp.clean && fp.scope !== "commit" && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = { ...fp, ok: false, status: "unknown", digest: null, unknownReasons: ["mixed_committed_workspace"] };
  }
  const fileClasses = classifyChangedFiles(resolvedRoot, { fingerprint: fp });
  const currentBranch = fp.branch || taskState.currentBranch;
  const hasChanges = fp.status === "unknown" || !fp.clean && fileClasses.hasAnyChanges;
  const verifyRec = readTaskEvidence(resolvedRoot, "verify", { taskId });
  const covRec = readTaskEvidence(resolvedRoot, "coverage", { taskId });
  const reviewRec = readTaskEvidence(resolvedRoot, "review", { taskId });
  let verify;
  if (!hasChanges) {
    verify = { status: "not_applicable", reason: "no_changes", receipt: verifyRec };
  } else if (verifyRec && verifyRec.exitCode === 3) {
    verify = { status: "fail", reason: "circuit_breaker", breakerTripped: true, exitCode: 3, receipt: verifyRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    if (verifyRec && verifyRec.ok === false) {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else {
      verify = { status: "not_applicable", reason: "pure_docs", receipt: verifyRec };
    }
  } else if (fp.status === "unknown") {
    verify = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: verifyRec };
  } else if (!verifyRec) {
    verify = { status: "unverified", reason: "missing_verify", receipt: null };
  } else {
    const fresh = checkReceiptFreshness(verifyRec, { fp, currentBranch, taskId });
    if (verifyRec.ok !== true || verifyRec.status === "fail") {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else if (!fresh.fresh || verifyRec.status === "unverified") {
      verify = { status: "unverified", reason: fresh.reasons[0] || "unverified", reasons: fresh.reasons, receipt: verifyRec };
    } else {
      verify = { status: "pass", reason: "ok", diffHash: fresh.recordedHash, receipt: verifyRec };
    }
  }
  const covRequired = hasChanges && isCoverageRequired({ root: resolvedRoot, task, fileClasses, options, env });
  let coverage;
  if (!hasChanges) {
    coverage = { status: "not_applicable", reason: "no_changes", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    coverage = { status: "not_applicable", reason: "pure_docs", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && !fileClasses.requiresCoverage) {
    coverage = { status: "not_applicable", reason: "no_executable_source", required: false, receipt: covRec };
  } else if (fp.status === "unknown") {
    coverage = { status: "unverified", reason: "target_unknown", required: covRequired, reasons: fp.unknownReasons, receipt: covRec };
  } else if (!covRec) {
    coverage = covRequired ? { status: "unverified", reason: "missing_coverage", required: true, receipt: null } : { status: "not_applicable", reason: "coverage_optional", required: false, receipt: null };
  } else if (covRec.ok !== true || covRec.status === "fail" || [covRec.lines, covRec.branches].some(
    (item) => !Number.isSafeInteger(item?.total) || item.total < 0 || item.covered !== item.total
  ) || !(covRec.lines.total || covRec.branches.total)) {
    coverage = { status: "fail", reason: "coverage_below_threshold", required: covRequired, receipt: covRec };
  } else {
    const fresh = checkReceiptFreshness(covRec, { fp, currentBranch, taskId });
    if (!fresh.fresh || covRec.status === "unverified") {
      coverage = { status: "unverified", reason: fresh.reasons[0] || "stale_diff_hash", reasons: fresh.reasons, required: covRequired, receipt: covRec };
    } else {
      coverage = { status: "pass", reason: "ok", required: covRequired, diffHash: fresh.recordedHash, receipt: covRec };
    }
  }
  const autoReviewMode = String(options.autoReviewMode ?? env.SC_AUTO_REVIEW ?? "auto").trim().toLowerCase();
  const needsReview = task?.recommendedTier === "L3" || autoReviewMode === "always" || autoReviewMode !== "off" && task?.recommendedTier !== "L1";
  let review;
  if (!hasChanges) {
    review = { status: "not_applicable", reason: "no_changes", receipt: reviewRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs && autoReviewMode !== "always") {
    review = { status: "not_applicable", reason: "pure_docs", receipt: reviewRec };
  } else if (!needsReview) {
    review = { status: "not_applicable", reason: "review_not_required", receipt: reviewRec };
  } else if (fp.status === "unknown") {
    review = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: reviewRec };
  } else if (!reviewRec) {
    review = { status: "unverified", reason: "missing_review", receipt: null };
  } else {
    const fresh = checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId });
    if (!fresh.fresh || reviewRec.status === "unverified") {
      review = { status: "unverified", reason: fresh.reasons[0] || "stale_diff_hash", reasons: fresh.reasons, receipt: reviewRec };
    } else if (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail") {
      review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
    } else if (reviewRec.verdict !== "LGTM") {
      review = { status: "unverified", reason: "review_not_lgtm", verdict: reviewRec.verdict || "UNKNOWN", receipt: reviewRec };
    } else {
      review = { status: "pass", reason: "ok", verdict: "LGTM", diffHash: fresh.recordedHash, receipt: reviewRec };
    }
  }
  const checks = { verify, coverage, review };
  const breakerTripped = verify.breakerTripped === true;
  const ordered = [
    ["verify", verify],
    ["coverage", coverage],
    ["review", review]
  ];
  const blockingEntry = ordered.find(([, c]) => c.status === "fail" || c.status === "unverified") || null;
  const allSatisfied = ordered.every(([, c]) => c.status === "pass" || c.status === "not_applicable");
  const hasFailure = ordered.some(([, c]) => c.status === "fail");
  let deliveryStatus;
  if (breakerTripped) {
    deliveryStatus = "handed_off";
  } else if (hasFailure) {
    deliveryStatus = "failed";
  } else if (allSatisfied && (!taskState.exists || taskState.effectiveApproved)) {
    deliveryStatus = "passed";
  } else {
    deliveryStatus = "pending";
  }
  return {
    ok: deliveryStatus === "passed",
    deliveryStatus,
    breakerTripped,
    taskId,
    taskState,
    scope: fp.scope,
    fingerprint: fp,
    fileClasses,
    checks,
    blockingCheck: blockingEntry ? { name: blockingEntry[0], ...blockingEntry[1] } : null
  };
}

// craft-super-code/scripts/lib/tool-cli.mjs
import fs4 from "node:fs";
import path4 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";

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

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
function runTool(name, strings, flags, handler) {
  const start = performance.now();
  let root = process.cwd();
  let result;
  try {
    const options = {};
    for (const key of ["root", "task-id", ...strings]) options[key] = { type: "string" };
    for (const key of ["json", "help", ...flags]) options[key] = { type: "boolean" };
    const { values, positionals } = parseArgs({ options, allowPositionals: true });
    root = fs4.realpathSync(values.root || root);
    const git = (...args) => execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref) => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
    result = handler({ root, git, resolveRef, args: positionals, opts: values });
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
    metrics: { exit_code: process.exitCode }
  });
}
function safePath(root, file) {
  const full = path4.resolve(root, file);
  const rel = path4.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path4.isAbsolute(rel) && !rel.split(path4.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path4.sep)) {
    cursor = path4.join(cursor, part);
    requireInput(!fs4.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/craft-git.mjs
runTool("git", ["base", "branch", "type", "files", "limit", "out", "scope", "expected-digest"], ["preview", "allow-lockfile", "local"], ({ root, git, resolveRef, args, opts }) => {
  const [cmd, target] = args;
  const usage = "craft-git worktree <slug> | stage --files a,b (--preview or --expected-digest HASH) | merge-preview <target> | evidence | history <file[:start-end]>";
  if (opts.help) return { text: usage };
  requireInput(git("rev-parse", "--show-toplevel") === root, "run at repository root");
  if (cmd === "worktree") {
    const type = opts.type ?? "feat";
    requireInput(["feat", "fix"].includes(type) && target && /^[a-z0-9][a-z0-9-]*$/i.test(target), "invalid type or slug");
    const branch = type + "/csc-" + target;
    const dir = path5.join(path5.dirname(root), ".worktrees", path5.basename(root) + "-" + target);
    const existing = git("worktree", "list", "--porcelain", "-z").split("\0\0").find((r) => r.split("\0").includes("branch refs/heads/" + branch));
    const base = resolveRef(opts.base ?? "HEAD");
    if (existing) {
      requireInput(existing.split("\0")[0] === "worktree " + dir && !existing.includes("\0locked"), "branch occupied");
      requireInput(!git("-C", dir, "status", "--porcelain") && git("merge-base", base, branch) === base, "worktree dirty or base mismatch");
    } else git("worktree", "add", "-b", branch, dir, base);
    return { branch, dir, base, reused: Boolean(existing) };
  }
  if (cmd === "stage") {
    requireInput(opts.files && !git("diff", "--cached", "--name-only"), "explicit files and empty index diff required");
    const files = [...new Set(opts.files.split(","))];
    for (const file of files) {
      const full = safePath(root, file);
      requireInput(path5.relative(root, full) === file && !/[\r\n]/.test(file), "non-canonical path");
      requireInput(!/(^|\/)\.env|\.(pem|key|p12|pfx)$|(^|\/)id_(rsa|ed25519)/i.test(file), "sensitive path");
      requireInput(opts["allow-lockfile"] || !/(?:lock\.(?:json|yaml)|\.lock|go\.sum)$/i.test(file), "lockfile requires authorization");
      const stat = fs5.statSync(full, { throwIfNoEntry: false });
      requireInput(!stat || stat.isFile() && stat.size <= 2 * 1024 * 1024, "directory or oversized file");
      const changes = git("--literal-pathspecs", "diff", "--unified=0", "--", file);
      requireInput(!changes.includes("\nBinary files") && (changes.match(/^@@ /gm) ?? []).length <= 1, "review mixed hunks first");
    }
    const index = path5.resolve(root, git("rev-parse", "--git-path", "index"));
    const lock = index + ".lock";
    const candidate = (...args2) => execFileSync2("git", args2, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_INDEX_FILE: lock }
    });
    fs5.copyFileSync(index, lock, fs5.constants.COPYFILE_EXCL);
    let installed = false;
    try {
      const head = resolveRef("HEAD");
      requireInput(!candidate("diff", "--cached", "--name-only", head), "index changed");
      candidate("--literal-pathspecs", "add", "--", ...files);
      const selected = candidate("diff", "--cached", "--no-renames", "--name-only", "-z", head).split("\0").filter(Boolean);
      requireInput(selected.length === files.length && files.every((file) => selected.includes(file)), "unexpected staged paths");
      const patch = candidate("diff", "--cached", "--no-ext-diff", "--no-textconv", "--full-index", "--binary", head);
      const digest = createHash3("sha256").update(head).update(patch).digest("hex");
      if (opts.preview) return { files, digest, patch };
      requireInput(opts["expected-digest"] === digest, "review stage --preview and supply matching --expected-digest");
      const staged = candidate("diff", "--cached", "--stat", head).trimEnd();
      requireInput(resolveRef("HEAD") === head, "HEAD changed");
      fs5.renameSync(lock, index);
      installed = true;
      return { files, digest, staged };
    } finally {
      if (!installed) fs5.unlinkSync(lock);
    }
  }
  if (cmd === "merge-preview") {
    requireInput(target && !target.startsWith("-"), "target required");
    git("check-ref-format", "refs/heads/" + target);
    const head = resolveRef(opts.branch ?? "HEAD");
    if (!opts.local) git("fetch", "--no-tags", "origin", "refs/heads/" + target);
    const base = resolveRef(opts.local ? target : "FETCH_HEAD");
    const r = spawnSync3("git", ["merge-tree", "--write-tree", "--name-only", base, head], { cwd: root, encoding: "utf8", timeout: 3e4 });
    if (![0, 1].includes(r.status)) throw new Error(r.stderr || "merge preview failed");
    const [tree, ...details] = r.stdout.trim().split("\n");
    return {
      code: r.status,
      base,
      head,
      tree,
      local: Boolean(opts.local),
      conflicts: details.filter(Boolean),
      behavior: "unverified",
      push: "NEEDS_USER_PUSH_CONFIRMATION"
    };
  }
  if (cmd === "history") {
    const match = target?.match(/^(.+?)(?::(\d+)-(\d+))?$/);
    const limit = Number(opts.limit ?? 5);
    requireInput(match && Number.isSafeInteger(limit) && limit > 0 && limit <= 100, "file and limit 1..100 required");
    safePath(root, match[1]);
    const spec = match[2] ? ["-L", match[2] + "," + match[3] + ":" + match[1]] : ["--", match[1]];
    return { text: git("--literal-pathspecs", "log", "--no-patch", "--oneline", "-n", String(limit), ...spec) };
  }
  requireInput(cmd === "evidence", usage);
  const report = evaluateDeliveryEvidence(root, { taskId: opts["task-id"], scope: opts.scope, baseRef: opts.base });
  const { deliveryStatus, taskId, checks, fingerprint: fp } = report;
  const summary = Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { status: v.status, reason: v.reason }]));
  const text = [
    "## Delivery " + (taskId ? deliveryStatus : "unbound"),
    "Task " + (taskId ?? "unbound"),
    fp.headSha,
    fp.digest,
    ...Object.entries(summary).map(([k, v]) => "- " + k + " " + v.status + " (" + v.reason + ")"),
    git("diff", "--stat", fp.baseSha || "HEAD")
  ].join("\n");
  const result = { code: report.ok && taskId ? 0 : 3, taskId, deliveryStatus: taskId ? deliveryStatus : "unbound", checks: summary, digest: fp.digest, text };
  if (opts.out) fs5.writeFileSync(safePath(root, opts.out), opts.json ? JSON.stringify(result) : text, { flag: "wx", mode: 384 });
  return result;
});
