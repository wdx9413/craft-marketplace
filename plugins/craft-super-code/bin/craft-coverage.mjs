#!/usr/bin/env node

// craft-super-code/scripts/lib/marketplace-build.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
function read(root, relative) {
  const file = path.join(root, relative);
  const stat3 = fs.lstatSync(file);
  if (!stat3.isFile() || stat3.size > 8 * 1024 * 1024 || fs.realpathSync(file) !== file) {
    throw Error("Unsafe build input");
  }
  return fs.readFileSync(file);
}
function sourceCommit(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", timeout: 5e3 }).trim();
  if (git("status", "--porcelain", "--untracked-files=all")) throw Error("Source changed");
  return git("rev-parse", "HEAD");
}
function inventory(folder) {
  const hash = createHash("sha256");
  if (fs.realpathSync(folder) !== folder) throw Error("Linked build");
  const entries = fs.readdirSync(folder, { recursive: true, withFileTypes: true });
  if (entries.length > 1024) throw Error("Oversized package");
  const paths = entries.filter((entry) => !entry.isDirectory()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name))).sort();
  for (const rel of paths) hash.update(rel.split(path.sep).join("/")).update("\0").update(read(folder, rel));
  return [paths.length, hash.digest("hex")];
}
function buildPin(source, packages) {
  const commit = sourceCommit(source);
  const common = sourceCommit(path.resolve(source, "../craft-common"));
  const records = [...packages].sort().map((name) => {
    if (!/^craft-(?:context|codebase|super-code|usage|slim|datasec)$/u.test(name)) throw Error("Unexpected package");
    return [name, ...inventory(path.join(source, "dist/plugins", name))];
  });
  const pin = createHash("sha256").update(JSON.stringify([commit, common, records])).digest("hex");
  return { pin, commit, common, records };
}
function marketplaceBuild(directory, expected, changed) {
  const root = fs.realpathSync(directory);
  const release = JSON.parse(read(root, "release.json"));
  const source = path.resolve(root, "../craft-capability");
  const { pin, commit, common, records } = buildPin(source, Object.keys(release.cli_plugins));
  if (pin !== expected || release.marketplace !== "craft-marketplace" || release.source_state !== "committed" || release.source_commit !== commit) throw Error("Unexpected release");
  for (const [name, sha] of [["craft-capability", commit], ["craft-common", common]]) {
    const inputs = release.build_inputs.filter((item) => item.name === name);
    if (inputs.length !== 1 || inputs[0].state !== "committed" || inputs[0].commit !== sha) throw Error("Mismatched source");
  }
  const verified = /* @__PURE__ */ new Set();
  for (const [name, count, digest2] of records) {
    const manifest = release.cli_plugins[name];
    if (manifest.files !== count || manifest.payload_digest !== digest2) throw Error("Build digest mismatch");
    verified.add(name);
  }
  const files = [];
  for (const file of changed.keys()) {
    const match = /^plugins\/(craft-(?:context|codebase|super-code|usage|slim|datasec))\/bin\/[\w-]+\.mjs$/u.exec(file);
    const name = file === "plugins/craft-super-code/scripts/handoff.mjs" ? "craft-super-code" : match?.[1];
    if (!name) continue;
    if (!verified.has(name)) throw Error("Package missing from build");
    if (!read(root, file).equals(read(source, "dist/" + file))) throw Error("Changed generated file");
    files.push(file);
  }
  return { pin, commit, common, files };
}

// craft-super-code/scripts/craft-coverage.mjs
import { execFileSync as execFileSync5 } from "node:child_process";
import fs20 from "node:fs";
import path17 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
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
    eventId: randomUUID(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path3.basename(path3.resolve(repoRoot)) : "(unknown)",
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

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.tmp\/craft)\//u;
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
  let stat3;
  try {
    stat3 = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat3.isSymbolicLink()) {
    try {
      const target = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash3("sha256").update(`SYMLINK\0${target}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat3.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat3.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest2 = createHash3("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest: digest2, binary };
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
  const hasher = createHash3("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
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
  const fsOps = options.fsOps || fs4;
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
  const hasher = createHash3("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path4.join(root, entry.path);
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
    const base = path4.posix.basename(rel);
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

// craft-super-code/scripts/lib/project-policy.mjs
import fs5 from "node:fs";
import path5 from "node:path";
import { createHash as createHash4 } from "node:crypto";
function projectPolicy(root, options = {}, previous, probe = false) {
  const file = path5.join(root, ".super-code", "policy.json");
  const raw = fs5.existsSync(file) ? fs5.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash4("sha256").update(raw).digest("hex");
  const thresholds = {}, sources = {}, overrides = {};
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.ci?.coverage]) {
    if (section !== void 0 && (!section || typeof section !== "object" || Array.isArray(section)))
      throw Error("Invalid project policy");
  }
  for (const key of ["lineThreshold", "branchThreshold"]) {
    const project = policy.coverage?.[key];
    const floor = policy.ci?.coverage?.[key];
    const task = options[key] ?? previous?.overrides?.[key];
    for (const value of [task, project, floor]) {
      if (value !== void 0 && (!Number.isFinite(value) || value < 0 || value > 100))
        throw Error("Invalid coverage." + key);
    }
    if (task !== void 0) overrides[key] = task;
    const requested = task ?? project ?? 100;
    thresholds[key] = Math.max(requested, floor ?? 0);
    sources[key] = floor > requested ? "ci.coverage" : task !== void 0 ? "task" : project !== void 0 ? ".super-code/policy.json" : "default";
  }
  const docs = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs5.existsSync(path5.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path5.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
      throw Error("Expected repository-relative docs paths");
  }
  const rawLang = options.docsLanguage ?? process.env.SC_DOCS_LANGUAGE ?? policy.docs?.language ?? "zh-CN";
  if (typeof rawLang !== "string" || !rawLang.trim()) throw Error("Invalid docs.language");
  const docsLanguage = rawLang.trim();
  const rawReviewMode = String(policy.review?.mode ?? "smart").trim().toLowerCase();
  if (!["smart", "auto", "always", "off"].includes(rawReviewMode)) throw Error("Invalid review.mode");
  const maxSmallFiles = policy.review?.maxSmallFiles ?? 2;
  const maxSmallLines = policy.review?.maxSmallLines ?? 80;
  if (!Number.isInteger(maxSmallFiles) || maxSmallFiles < 0) throw Error("Invalid review.maxSmallFiles");
  if (!Number.isInteger(maxSmallLines) || maxSmallLines < 0) throw Error("Invalid review.maxSmallLines");
  const review = {
    mode: rawReviewMode === "auto" ? "smart" : rawReviewMode,
    maxSmallFiles,
    maxSmallLines
  };
  const rawIsolation = String(policy.git?.isolation ?? "auto").trim().toLowerCase();
  if (!["auto", "branch", "worktree"].includes(rawIsolation)) throw Error("Invalid git.isolation");
  const git = {
    isolation: rawIsolation,
    reuseActiveBranch: policy.git?.reuseActiveBranch !== false
  };
  const authoritative = Object.keys(docs).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
  return { thresholds, sources, overrides, docs, docsLanguage, review, git, authoritative, digest: digest2, invalid, scope: "repository-diff" };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path8 from "node:path";
import fs8 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs6 from "node:fs";
import path6 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs7 from "node:fs";
import path7 from "node:path";
import { createHash as createHash5, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync as execFileSync3 } from "node:child_process";

// craft-super-code/scripts/lib/progress.mjs
import fs15 from "node:fs";

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs9 from "node:fs";
import os2 from "node:os";
import path9 from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/lib/steering.mjs
import fs11 from "node:fs";
import path10 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs10 from "node:fs";

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash6 } from "node:crypto";

// craft-usage/pricing.ts
import fs12 from "node:fs";
import os3 from "node:os";
import path11 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path12 from "node:path";
import fs13 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs14 from "node:fs";
import path13 from "node:path";

// craft-super-code/scripts/lib/document-impact.mjs
import fs16 from "node:fs";
import path14 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs17 from "node:fs";

// craft-super-code/scripts/lib/lifecycle.mjs
import fs18 from "node:fs";
import path15 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import fs19 from "node:fs";
import path16 from "node:path";
function meetsThreshold(covered, total, threshold) {
  return total === 0 || covered * 100 / total >= threshold;
}
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs19.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs19.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, data) {
  fs19.mkdirSync(path16.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs19.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}
`, "utf8");
  fs19.renameSync(tmpPath, filePath);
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
    cursor = path16.join(cursor, part);
    if (fs19.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path16.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path16.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path16.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(path16.join(tmpDir, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path16.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path16.join(tmpDir, "task-gate.json"));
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
  if (task.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    freshness.planChanged = true;
    freshness.effectiveApproved = false;
    freshness.staleReasons.push("configuration_changed");
  }
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}
function recordTaskEvidence(root, kind, receipt, options = {}) {
  const resolvedRoot = path16.resolve(root);
  const tmpDir = path16.join(resolvedRoot, ".craft", "tmp");
  const activeState = readTaskState(resolvedRoot, { taskId: options.taskId });
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : activeState.taskId;
  const branch = receipt.branch !== void 0 ? receipt.branch : getCurrentBranch(resolvedRoot);
  const enriched = {
    ...receipt,
    planHash: activeState.task?.planHash,
    planVersion: activeState.task?.planVersion,
    ...taskId ? { taskId } : {},
    ...branch ? { branch } : {}
  };
  writeJsonAtomic(path16.join(tmpDir, `${kind}-last.json`), enriched);
  if (taskId) {
    const taskDir = getTaskDir(resolvedRoot, taskId);
    const taskFile = path16.join(taskDir, `${kind}-last.json`);
    writeJsonAtomic(taskFile, enriched);
    const statePath = path16.join(taskDir, "state.json");
    const taskState = readJsonSafe(statePath);
    if (taskState) {
      const evidence = { ...taskState.evidence || {}, [kind]: { path: path16.relative(resolvedRoot, taskFile).replace(/\\/gu, "/"), status: enriched.status || null, diffHash: enriched.diffHash || null, at: enriched.at || (/* @__PURE__ */ new Date()).toISOString() } };
      const deliveryStatus = kind === "verify" && enriched.exitCode === 3 ? "handed_off" : taskState.deliveryStatus;
      const retrospective = new Set(taskState.retrospective);
      if (receipt.ok === false || receipt.verdict === "FINDINGS") retrospective.add(kind);
      writeJsonAtomic(statePath, { ...taskState, retrospective: [...retrospective], evidence, deliveryStatus });
    }
  }
  return enriched;
}

// craft-super-code/scripts/craft-coverage.mjs
var UsageError = class extends Error {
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
  const ok = meetsThreshold(lineCovered, lineTotal, lineThreshold) && meetsThreshold(branchCovered, branchTotal, branchThreshold);
  return {
    ok,
    lineThreshold,
    branchThreshold,
    lines: { covered: lineCovered, total: lineTotal, rate: lineRate, uncovered: uncoveredLines },
    branches: { covered: branchCovered, total: branchTotal, rate: branchRate, uncovered: uncoveredBranches }
  };
}
function addUntrackedFiles(root, changedMap) {
  const out = execFileSync5("git", ["-C", root, "ls-files", "--others", "--exclude-standard"], { encoding: "utf8" });
  for (const rel of out.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean)) {
    if (isInternalMetaPath(rel)) continue;
    const abs = path17.join(root, rel);
    const totalLines = fs20.readFileSync(abs, "utf8").split(/\r?\n/u).length;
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
    scope: "workspace",
    taskId: null,
    diff: null,
    includeUntracked: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--coverage") args.coverage = argv[++i];
    else if (arg === "--marketplace-build") {
      const sha = argv[++i];
      if (args.marketplaceBuild || !/^[a-f0-9]{64}$/u.test(sha)) throw new UsageError("Expected one independent build digest");
      args.marketplaceBuild = sha;
    } else if (arg === "--root") args.root = argv[++i];
    else if (arg === "--base") args.base = argv[++i];
    else if (arg === "--scope") args.scope = argv[++i] || "";
    else if (arg === "--task-id") args.taskId = argv[++i] || null;
    else if (arg === "--diff") args.diff = argv[++i];
    else if (arg === "--include-untracked") args.includeUntracked = true;
    else if (arg === "--line-threshold") args.lineThreshold = Number(argv[++i]);
    else if (arg === "--branch-threshold") args.branchThreshold = Number(argv[++i]);
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new UsageError(`unknown option: ${arg}`);
  }
  if (!args.help) {
    if (!args.coverage) throw new UsageError("--coverage is required");
    if (!["workspace", "staged", "commit"].includes(args.scope)) {
      throw new UsageError(`invalid --scope: ${args.scope}`);
    }
    if (!Number.isFinite(args.lineThreshold ?? 100) || args.lineThreshold < 0 || args.lineThreshold > 100) {
      throw new UsageError("--line-threshold must be 0..100");
    }
    if (!Number.isFinite(args.branchThreshold ?? 100) || args.branchThreshold < 0 || args.branchThreshold > 100) {
      throw new UsageError("--branch-threshold must be 0..100");
    }
  }
  return args;
}
function runCoverageGate(options) {
  const started = performance.now();
  const root = path17.resolve(options.root);
  const scope = options.scope || "workspace";
  const baseRef = options.base || "HEAD";
  const taskId = options.taskId || process.env.SC_TASK_ID || readTaskState(root).taskId || null;
  const beforeFp = computeTargetFingerprint(root, { scope, baseRef });
  const coveragePath = path17.resolve(root, options.coverage);
  if (!fs20.existsSync(coveragePath)) {
    return { exitCode: 2, text: `craft-coverage: coverage file not found: ${coveragePath}` };
  }
  const rawCov = fs20.readFileSync(coveragePath, "utf8");
  const format = detectCoverageFormat(rawCov);
  let covMap;
  if (format === "lcov") covMap = parseLcov(rawCov);
  else if (format === "cobertura") covMap = parseCobertura(rawCov);
  else if (format === "jacoco") covMap = parseJacoco(rawCov);
  else if (format === "coveragepy-json") covMap = parseCoveragePyJson(rawCov);
  else return { exitCode: 2, text: "craft-coverage: unsupported coverage format (expected lcov, Cobertura XML, JaCoCo XML, or coverage.py JSON)" };
  const diffArgs = scope === "staged" ? ["-C", root, "diff", "--cached", "--unified=0", "--no-color", baseRef] : ["-C", root, "diff", "--unified=0", "--no-color", baseRef, ...scope === "commit" ? ["HEAD"] : []];
  const diffText = options.diff ? fs20.readFileSync(path17.resolve(root, options.diff), "utf8") : execFileSync5("git", diffArgs, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const changed = parseChangedLines(diffText);
  if (!options.diff && (options.includeUntracked || taskId) && scope === "workspace") addUntrackedFiles(root, changed);
  let generated;
  if (options.marketplaceBuild) {
    try {
      if (scope !== "workspace" || options.diff) throw Error("Workspace only");
      generated = marketplaceBuild(root, options.marketplaceBuild, changed);
      for (const file of generated.files) changed.delete(file);
    } catch {
      return { exitCode: 2, text: "Cannot verify generated plugin copies against the requested build" };
    }
  }
  const task = taskId ? readTaskState(root, { taskId }).task : null;
  const config = projectPolicy(root, task ? {} : options, task?.configuration);
  if (task?.configuration && JSON.stringify(config) !== JSON.stringify(task.configuration))
    return { exitCode: 2, text: "Configuration changed. Replan before verification." };
  const thresholds = task?.thresholds ?? config.thresholds;
  const evalRes = evaluateDiffCoverage(covMap, changed, thresholds);
  const afterFp = computeTargetFingerprint(root, { scope, baseRef });
  const mutatedDuringRun = Boolean(beforeFp.ok && afterFp.ok && beforeFp.digest !== afterFp.digest);
  const fileClasses = classifyChangedFiles(root, { fingerprint: afterFp });
  const missingFiles = fileClasses.executableFiles.filter((f) => changed.get(f)?.size && !lookupFileCoverage(covMap, f));
  let status;
  let ok = evalRes.ok;
  if (taskId && (options.diff || !beforeFp.ok || !afterFp.ok || missingFiles.length || fileClasses.requiresCoverage && !evalRes.lines.total && !evalRes.branches.total)) {
    status = "unverified";
    ok = false;
  } else if (mutatedDuringRun) {
    status = "unverified";
    ok = false;
  } else if (!evalRes.ok) {
    status = "fail";
  } else if (evalRes.lines.total === 0 && evalRes.branches.total === 0 && fileClasses.isPureDocs) {
    status = "not_applicable";
  } else {
    status = "pass";
  }
  const report = {
    schema: "super-code.coverage.v2",
    at: (/* @__PURE__ */ new Date()).toISOString(),
    root,
    missingFiles,
    generated,
    format,
    base: options.diff ? null : baseRef,
    scope,
    baseSha: afterFp.baseSha,
    branch: afterFp.branch,
    beforeDigest: beforeFp.digest,
    afterDigest: afterFp.digest,
    diffHash: afterFp.ok ? afterFp.digest : null,
    targetStatus: afterFp.status,
    mutatedDuringRun,
    status,
    ...taskId ? { taskId } : {},
    ...evalRes,
    ok
  };
  recordTaskEvidence(root, "coverage", report, { taskId });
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
function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseCoverageArgs(argv);
  } catch (err) {
    process.stderr.write(`craft-coverage: ${err.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-coverage --coverage FILE [--root DIR] [--base HEAD] [--diff FILE] [--include-untracked] [--marketplace-build DIGEST] [--line-threshold 100] [--branch-threshold 100] [--json]\n");
    return 0;
  }
  const result = runCoverageGate(options);
  process.stdout.write(`${options.json && result.report ? JSON.stringify(result.report, null, 2) : result.text}
`);
  return result.exitCode;
}
var invokedDirectly = Boolean(process.argv[1]) && fs20.existsSync(process.argv[1]) && fs20.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path17.basename(process.argv[1]) === "craft-coverage.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}
export {
  detectCoverageFormat,
  evaluateDiffCoverage,
  main,
  parseChangedLines,
  parseCobertura,
  parseCoverageArgs,
  parseCoveragePyJson,
  parseJacoco,
  parseLcov,
  runCoverageGate
};
