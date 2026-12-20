#!/usr/bin/env node

// craft-super-code/scripts/classify.mjs
import fs12 from "node:fs";

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
import { pathToFileURL } from "node:url";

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

// craft-super-code/scripts/lib/assertion-evidence.mjs
function assertionOffsets(file) {
  const stat3 = fs4.statSync(file);
  if (!stat3.isFile() || stat3.size > 1024 * 1024) return [];
  const ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
  const body = fs4.readFileSync(file, "utf8").replace(ignored, (token) => (token.startsWith("/") ? " " : "0").repeat(token.length));
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  if (/\bassert(?:\.ok)?\s*\(\s*true\s*[,)]/u.test(body)) return [];
  const assertion = /\b(?:assert(?:\.\w+)?|strictEqual|deepStrictEqual)\s*\(\s*[^)\s]|\bexpect\s*\(\s*[^)\s][^;]*?\)\s*\.\w+/gu;
  return [...body.matchAll(assertion)].map((match) => match.index);
}

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash2 } from "node:crypto";

// craft-usage/pricing.ts
import fs5 from "node:fs";
import os3 from "node:os";
import path5 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path9 from "node:path";
import fs9 from "node:fs";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs6 from "node:fs";
import path6 from "node:path";
import { createHash as createHash3, randomUUID } from "node:crypto";
import { execFileSync as execFileSync2 } from "node:child_process";
var digest = (data) => createHash3("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync2("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path6.join(parent, name);
  if (create) fs6.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat3 = fs6.lstatSync(dir, { throwIfNoEntry: false });
  if (stat3 && !stat3.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs7 from "node:fs";
import path7 from "node:path";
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
      const digest2 = createHash4("sha256").update(`SYMLINK\0${target}`).digest("hex");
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
    const digest2 = createHash4("sha256").update(buf).digest("hex");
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
  const hasher = createHash4("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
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
  const fsOps = options.fsOps || fs7;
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
  const hasher = createHash4("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path7.join(root, entry.path);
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
    const base = path7.posix.basename(rel);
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
var ACTIVE_TASK_SCHEMA = "super-code.active-task.v1";
var TASK_GATE_SCHEMA = "super-code.task-gate.v1";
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
  if (!fs8.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs8.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, data) {
  fs8.mkdirSync(path8.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs8.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}
`, "utf8");
  fs8.renameSync(tmpPath, filePath);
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
    cursor = path8.join(cursor, part);
    if (fs8.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
}
function computePlanHash({
  planSummary = "",
  files = [],
  keywords = [],
  recommendedTier = "L1",
  constraints = [],
  acceptanceItems = [],
  publicApiChange = false,
  stateOrConcurrency = false
} = {}) {
  const canonical = {
    ...constraints.length ? { constraints: [...new Set(constraints)].sort() } : {},
    planSummary: String(planSummary || "").trim(),
    files: [...new Set((Array.isArray(files) ? files : []).map((f) => String(f).replace(/\\/gu, "/").trim()).filter(Boolean))].sort(),
    keywords: [...new Set((Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim().toLowerCase()).filter(Boolean))].sort(),
    recommendedTier: String(recommendedTier || "L1"),
    acceptanceItems: [...new Set((Array.isArray(acceptanceItems) ? acceptanceItems : []).map((a) => String(a).trim()).filter(Boolean))].sort(),
    publicApiChange: publicApiChange === true,
    stateOrConcurrency: stateOrConcurrency === true
  };
  return createHash5("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 16);
}
function generateTaskId(root, branch, seed = "") {
  const payload = `${path8.resolve(root)}\0${branch || "detached"}\0${seed || "task"}`;
  return `task-${createHash5("sha256").update(payload).digest("hex").slice(0, 10)}`;
}
function hasCoverageTooling(root) {
  for (const name of COVERAGE_TOOLING_FILES) {
    if (fs8.existsSync(path8.join(root, name))) return true;
  }
  try {
    const entries = fs8.readdirSync(root);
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
  const resolvedRoot = path8.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path8.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(path8.join(tmpDir, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path8.join(tmpDir, "task-gate.json"));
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
function writeTaskState(root, input, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const nowIso = options.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const branch = input.branch !== void 0 ? input.branch : getCurrentBranch(resolvedRoot);
  const currentHead = input.baseSha !== void 0 ? input.baseSha : getHeadSha(resolvedRoot);
  const tmpDir = path8.join(resolvedRoot, ".craft", "tmp");
  const existingActive = !input.taskId ? readTaskState(resolvedRoot, { currentBranch: branch }) : null;
  let taskId;
  if (input.taskId) {
    taskId = sanitizeTaskId(input.taskId);
  } else if (existingActive && existingActive.exists && existingActive.taskId && !existingActive.stale) {
    taskId = existingActive.taskId;
  } else {
    taskId = generateTaskId(resolvedRoot, branch, input.planHash || input.planSummary || (input.scopeFiles || []).join(","));
  }
  const taskDir = getTaskDir(resolvedRoot, taskId);
  const prev = readJsonSafe(path8.join(taskDir, "state.json"));
  const nextPlanHash = input.planHash || computePlanHash({
    planSummary: input.planSummary,
    files: input.scopeFiles || input.files || [],
    keywords: input.keywords || [],
    recommendedTier: input.recommendedTier || prev?.recommendedTier || "L1",
    constraints: input.constraints ?? prev?.constraints ?? [],
    acceptanceItems: input.acceptanceItems || [],
    publicApiChange: input.publicApiChange,
    stateOrConcurrency: input.stateOrConcurrency
  });
  const planChanged = Boolean(prev && prev.planHash && prev.planHash !== nextPlanHash);
  const planVersion = prev ? planChanged ? (prev.planVersion || 1) + 1 : prev.planVersion || 1 : 1;
  let approved;
  let approvedPlanHash = prev?.approvedPlanHash || null;
  if (options.approvePlan === true || input.approved === true) {
    approved = true;
    approvedPlanHash = nextPlanHash;
  } else if (planChanged) {
    approved = false;
  } else if (input.approved === false) {
    approved = false;
  } else {
    approved = Boolean(prev?.approved && approvedPlanHash === nextPlanHash);
  }
  const state = {
    schema: TASK_STATE_SCHEMA,
    taskId,
    planVersion,
    planHash: nextPlanHash,
    approvedPlanHash,
    approvedAt: approved ? nowIso : null,
    gate: input.gate || prev?.gate || "plan",
    mode: input.mode || prev?.mode || "manual",
    action: input.action || prev?.action || (approved ? "IMPLEMENT" : "WAIT_PLAN"),
    recommendedTier: input.recommendedTier || prev?.recommendedTier || "L1",
    approved,
    scopeFiles: Array.isArray(input.scopeFiles) ? input.scopeFiles : Array.isArray(input.files) ? input.files : prev?.scopeFiles || [],
    acceptanceItems: Array.isArray(input.acceptanceItems) ? input.acceptanceItems : prev?.acceptanceItems || [],
    originalObjective: prev?.originalObjective || prev?.planSummary || input.planSummary || "",
    constraints: input.constraints ?? prev?.constraints ?? [],
    planSummary: input.planSummary !== void 0 ? String(input.planSummary) : prev?.planSummary || "",
    branch,
    baseSha: prev?.baseSha || currentHead || null,
    requireCoverage: input.requireCoverage !== void 0 ? Boolean(input.requireCoverage) : Boolean(prev?.requireCoverage),
    deliveryStatus: input.deliveryStatus || prev?.deliveryStatus || "pending",
    evidence: prev?.evidence || { verify: null, coverage: null, review: null },
    updatedAt: nowIso
  };
  writeJsonAtomic(path8.join(taskDir, "state.json"), state);
  writeJsonAtomic(path8.join(tmpDir, "active-task.json"), {
    schema: ACTIVE_TASK_SCHEMA,
    taskId,
    branch,
    updatedAt: nowIso
  });
  writeJsonAtomic(path8.join(tmpDir, "task-gate.json"), {
    schema: TASK_GATE_SCHEMA,
    at: nowIso,
    updatedAt: nowIso,
    taskId,
    planVersion: state.planVersion,
    planHash: state.planHash,
    approvedPlanHash: state.approvedPlanHash,
    gate: state.gate,
    mode: state.mode,
    action: state.action,
    recommendedTier: state.recommendedTier,
    approved: state.approved,
    branch: state.branch,
    baseSha: state.baseSha,
    files: state.scopeFiles,
    acceptanceItems: state.acceptanceItems,
    requireCoverage: state.requireCoverage,
    deliveryStatus: state.deliveryStatus
  });
  return state;
}
function updateDeliveryStatus(root, deliveryStatus, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const stateInfo = readTaskState(resolvedRoot, { taskId: options.taskId });
  if (!stateInfo.exists) return null;
  const nowIso = options.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const nextTask = { ...stateInfo.task, deliveryStatus, updatedAt: nowIso };
  const tmpDir = path8.join(resolvedRoot, ".craft", "tmp");
  if (stateInfo.source === "task" && stateInfo.taskId) {
    writeJsonAtomic(path8.join(getTaskDir(resolvedRoot, stateInfo.taskId), "state.json"), nextTask);
  }
  const legacyPath = path8.join(tmpDir, "task-gate.json");
  const legacy = readJsonSafe(legacyPath);
  if (legacy && (!stateInfo.taskId || !legacy.taskId || legacy.taskId === stateInfo.taskId)) {
    writeJsonAtomic(legacyPath, { ...legacy, deliveryStatus, updatedAt: nowIso });
  }
  return nextTask;
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path8.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path8.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(path8.join(resolvedRoot, ".craft", "tmp", `${kind}-last.json`));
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
  const resolvedRoot = path8.resolve(root);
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

// craft-super-code/scripts/lib/delivery.mjs
import fs10 from "node:fs";
import path10 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
function load(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = path10.join(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs10.existsSync(file) ? JSON.parse(fs10.readFileSync(safePath(root, file), "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read = (kind) => {
    const receipt = readTaskEvidence(root, kind, state);
    return receipt?.diffHash === fp.digest && !receipt.mutatedDuringRun ? receipt : null;
  };
  return { items, file, data, verify: read("verify"), review: read("review") };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token) => token.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)));
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review } = load(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify));
  const fresh = tested && data.verification === hash(verify);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, verification, ready: rows.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows };
}

// craft-super-code/scripts/lib/continuity.mjs
import path11 from "node:path";
import fs11 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var common = (root) => fs11.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load2(dir) {
  const file = path11.join(dir, "worktrees.json");
  const stat3 = fs11.lstatSync(file, { throwIfNoEntry: false });
  if (!stat3) return [];
  if (!stat3.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs11.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function currentTaskId(root, branch) {
  if (!branch || !fs11.existsSync(path11.join(root, ".git"))) return null;
  const task = active(registry(root), branch);
  return task?.worktreePath === fs11.realpathSync(root) ? task.taskId : null;
}
function registry(root) {
  return load2(storePath(root, false));
}

// craft-super-code/scripts/classify.mjs
import path12 from "node:path";
import { fileURLToPath } from "node:url";
var UsageError = class extends Error {
};
var SCHEMA = "super-code.classify.v1";
var DEFAULT_PROTECTED = ["infra/**", "schema/**", "migrations/**", ".github/workflows/**"];
var DEFAULT_RISK_TOPICS = ["auth", "permissions", "tenant-isolation", "public-api", "pii", "untrusted-input"];
var CORE_ARTIFACTS = ["CONTEXT.md", "CONTEXT-MAP.md"];
var ARTIFACT_KEYS = [
  "CONTEXT.md",
  "docs/adr",
  "docs/domain/aggregates.md",
  "docs/data/*.md",
  "CONTEXT-MAP.md",
  ".scratch/*/spec.md",
  ".scratch/*/issues/"
];
var CI_PATHS = [
  ".github/workflows",
  ".gitlab-ci.yml",
  "Jenkinsfile",
  ".travis.yml",
  ".circleci",
  "circle.yml",
  "azure-pipelines.yml",
  "bitbucket-pipelines.yml"
];
var TEST_DIRS = ["test", "tests"];
var TEST_CONFIG_PREFIXES = ["jest.config.", "vitest.config.", "pytest.ini"];
var STAGE_SIGNALS = [
  { stage: "sc-grill", re: /(模糊|不清|不明|澄清|发散|探讨|ambiguous|vague|unclear|clarify|clarification)/i },
  { stage: "sc-model", re: /(schema|entity|entities|实体|模型|model|domain|领域|聚合|aggregate|er图|表结构)/i },
  { stage: "sc-tdd", re: /(bug|test|测试|修复|fix|缺陷|回归|red|green)/i },
  { stage: "sc-review", re: /(review|审查|评审|audit)/i }
];
var BROWSER_EXPLICIT_RE = /\b(?:ego-browser|playwright(?:-cli)?|chrome-devtools|puppeteer|selenium|headless|e2e|end-to-end|web\s*automation|browser\s*automation|screenshot|localstorage|devtools)\b|(?:浏览器|登录态|网页|截图|端到端测试|抓包|控制台报错|录屏)/iu;
var BROWSER_DOM_RE = /\b(?:dom|cookie|cookies)\b/iu;
var BROWSER_SURFACE_RE = /(?:页面|后台|控制台|网站|url|\bpage\b|\bweb\b|\bsite\b)/iu;
var BROWSER_ACTION_RE = /(?:打开|访问|抓取|点击|填表|填写|操作|实测|复现|爬虫|自动登录|\bopen\b|\bvisit\b|\bnavigate\b|\bclick\b|\bfill\b|\bscrape\b|\bcrawl\b|\bbrowse\b|\bautomate\b)/iu;
var COPY_OR_STYLE_EDIT_RE = /(?:文案|标题|错别字|翻译|措辞|字样|提示语|占位符|样式|颜色|间距|边距|字体|布局|\btypo\b|\bcopy\b|\blabel\b|\bwording\b|\bcss\b|\bstyle\b)/iu;
var BROWSER_REGRESSION_RE = /\b(?:playwright|e2e|end-to-end|regression)\b|(?:回归测试|端到端|自动化回归)/iu;
var DESKTOP_GUI_RE = /\b(?:cua-driver|desktop\s*(?:app|gui|automation)|mac\s*app|native\s*app|accessibility\s*tree|gui\s*automation)\b|(?:原生桌面|桌面应用|桌面客户端|桌面软件|操作桌面|操控桌面|桌面窗口|微信窗口|点击菜单栏|模拟键鼠|原生客户端)/iu;
var GH_PLATFORM_RE = /\b(?:github|gh\s+(?:pr|issue|run|release)|pull\s*request|github\s*actions?)\b|(?:查\s*PR|拉取\s*PR|查看\s*Issue|GitHub\s*仓库)/iu;
var CONTEXT7_RE = /\b(?:context7|library\s*docs?|framework\s*docs?|official\s*docs?)\b|(?:查官方文档|最新\s*API\s*文档|三方库文档)/iu;
var SENTRY_RE = /\b(?:sentry)\b|(?:线上异常监控|Sentry\s*报错|错误监控平台)/iu;
function detectEcosystemHints({ keywords = [], files = [], planSummary = "" } = {}) {
  const text = [...keywords, planSummary].filter(Boolean).join(" ").trim();
  const hints = [];
  if (!text) return hints;
  const hasExplicitBrowser = BROWSER_EXPLICIT_RE.test(text) || BROWSER_DOM_RE.test(text);
  const hasInteractivePage = BROWSER_SURFACE_RE.test(text) && BROWSER_ACTION_RE.test(text) && !COPY_OR_STYLE_EDIT_RE.test(text);
  if (hasExplicitBrowser || hasInteractivePage) {
    const isRegression = BROWSER_REGRESSION_RE.test(text);
    const recommended = isRegression ? ["playwright", "ego-browser"] : ["ego-browser", "playwright", "chrome-devtools"];
    hints.push({
      category: "browser",
      recommended,
      matchedBy: isRegression ? "browser_regression" : "browser_interaction",
      guidance: isRegression ? "\u81EA\u52A8\u5316\u7F51\u9875\u56DE\u5F52\u4F18\u5148\u4F7F\u7528 playwright / playwright-cli\uFF1B\u9700\u590D\u7528\u7528\u6237\u767B\u5F55\u6001\u534F\u4F5C\u65F6\u4F7F\u7528 ego-browser\u3002" : "\u7F51\u9875\u4EA4\u4E92\u3001\u767B\u5F55\u6001\u64CD\u4F5C\u6216\u9875\u9762\u8BCA\u65AD\u4F18\u5148\u4F7F\u7528 ego-browser\uFF08\u590D\u7528\u767B\u5F55\u6001\uFF09\uFF0C\u81EA\u52A8\u5316\u56DE\u5F52\u4F7F\u7528 playwright\uFF1B\u82E5\u5F53\u524D\u73AF\u5883\u672A\u5B89\u88C5\u8BF7\u5148\u63D0\u793A\u7528\u6237\u3002",
      requiresUserAuthorization: false,
      reference: "references/ecosystem-routing.md"
    });
  }
  if (DESKTOP_GUI_RE.test(text)) {
    hints.push({
      category: "desktop",
      recommended: ["cua-driver"],
      matchedBy: "desktop_gui",
      guidance: "\u539F\u751F\u684C\u9762 GUI \u81EA\u52A8\u5316\u8BF7\u4F7F\u7528 cua-driver\uFF08\u9AD8\u98CE\u9669\u80FD\u529B\u3001\u9ED8\u8BA4\u4E0D\u5B89\u88C5\uFF0C\u6267\u884C\u524D\u987B\u83B7\u7528\u6237\u660E\u786E\u6388\u6743\uFF09\u3002",
      requiresUserAuthorization: true,
      risk: "high_risk_not_default",
      reference: "references/ecosystem-routing.md"
    });
  }
  const externalTools = [];
  if (GH_PLATFORM_RE.test(text)) externalTools.push("gh");
  if (CONTEXT7_RE.test(text)) externalTools.push("context7");
  if (SENTRY_RE.test(text)) externalTools.push("sentry");
  if (externalTools.length > 0) {
    hints.push({
      category: "external_platform",
      recommended: externalTools,
      matchedBy: "external_platform",
      guidance: `\u5916\u90E8\u4EE3\u7801\u6258\u7BA1/\u6587\u6863/\u76D1\u63A7\u4EFB\u52A1\u4F18\u5148\u4F7F\u7528\u5DF2\u914D\u7F6E\u7684\u53EA\u8BFB CLI/MCP\uFF1A${externalTools.join(", ")}\uFF1B\u7F3A\u5931\u65F6\u7ED9\u51FA\u6309\u9700\u5B89\u88C5\u6216\u6388\u6743\u5F15\u5BFC\u3002`,
      requiresUserAuthorization: false,
      reference: "references/ecosystem-routing.md"
    });
  }
  void files;
  return hints;
}
function detectContractHints({ files = [], publicApiChange = false } = {}) {
  const hints = [];
  const sqlFiles = files.filter((f) => /\.sql$/iu.test(String(f).trim()));
  if (sqlFiles.length > 0) {
    hints.push({
      kind: "ddl",
      files: sqlFiles,
      command: "craft-contract --root .",
      reason: `\u53D8\u66F4\u5305\u542B SQL/DDL \u6587\u4EF6\uFF08${sqlFiles.join(", ")}\uFF09\uFF0C\u5EFA\u8BAE\u8FD0\u884C craft-contract \u6267\u884C DDL \u4E0E\u5951\u7EA6\u68C0\u67E5\u3002`
    });
  }
  if (publicApiChange === true) {
    hints.push({
      kind: "public-api",
      files: [],
      command: "craft-contract --root .",
      reason: "\u53D8\u66F4\u6D89\u53CA\u516C\u5171 API\uFF0C\u5EFA\u8BAE\u8FD0\u884C craft-contract \u68C0\u67E5\u5BFC\u51FA\u7B7E\u540D\u517C\u5BB9\u6027\u4E0E\u6587\u6863\u6F02\u79FB\u3002"
    });
  }
  return hints;
}
function usage() {
  return `classify.mjs \u2014 \u4EFB\u52A1\u5224\u6863\u548C\u9636\u6BB5\u95E8\u7981

\u7528\u6CD5\uFF1A
  node scripts/classify.mjs [--root DIR] [--json] [--files "a.ts,b.py"] [--keywords "auth,pii"]
  node scripts/classify.mjs --help

\u9009\u9879\uFF1A
  --root DIR       \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --json           stdout \u4EC5\u8F93\u51FA\u5355\u884C JSON
  --files LIST     \u9017\u53F7\u5206\u9694\u7684\u5F85\u6539\u6587\u4EF6\u8DEF\u5F84\uFF0C\u7528\u4E8E\u53D7\u4FDD\u62A4\u8DEF\u5F84\u547D\u4E2D
  --keywords LIST  \u9017\u53F7\u5206\u9694\u7684\u9700\u6C42\u5173\u952E\u8BCD\uFF0C\u7528\u4E8E\u98CE\u9669\u4E3B\u9898\u4E0E\u9636\u6BB5\u5EFA\u8BAE
  --mode manual|auto  \u9ED8\u8BA4\u624B\u52A8\u786E\u8BA4\uFF0C\u660E\u786E\u8981\u6C42\u81EA\u52A8\u5B8C\u6210\u65F6\u7528 auto\u3002L5 \u662F\u81EA\u52A8\u5B8C\u6210\u5E76\u4E25\u683C\u68C0\u67E5\u7684\u517C\u5BB9\u5199\u6CD5
  --min-tier L1|L2|L3  \u5185\u90E8\u68C0\u67E5\u5F3A\u5EA6\uFF0C\u81EA\u52A8\u9009\u62E9\u3002\u5355\u72EC\u6307\u5B9A L5 \u7B49\u540C\u4E25\u683C\u68C0\u67E5\uFF0C\u4E0D\u4F1A\u6388\u4E88\u81EA\u52A8\u6267\u884C\u6743\u9650
  --gate plan|acceptance  \u5F00\u5DE5\u6216\u9A8C\u6536\u95E8\u7981\u3002\u7701\u7565\u65F6\u53EA\u91C7\u96C6\u5224\u6863\u4FE1\u53F7
  --verify-exit 0|1|2|3  \u5F53\u524D\u6539\u52A8\u7684\u5B9E\u9645\u9A8C\u8BC1\u9000\u51FA\u7801
  --review-verdict VALUE  \u53D6\u81EA craft-review --json \u7684 verdict\uFF0CL3 \u53EA\u63A5\u53D7 LGTM
  --callers N      \u76F4\u63A5\u8C03\u7528\u65B9\u6570\u91CF
  --public-api-change / --state-or-concurrency  \u6807\u660E\u63A5\u53E3\u53D8\u66F4\u6216\u6838\u5FC3\u72B6\u6001\u5E76\u53D1\u98CE\u9669
  --task-id ID     \u7ED1\u5B9A\u6216\u6307\u5B9A\u4EFB\u52A1 ID\uFF08\u9ED8\u8BA4\u590D\u7528\u540C\u5206\u652F\u6D3B\u52A8\u4EFB\u52A1\u6216\u81EA\u52A8\u751F\u6210\uFF09
  --reject TEXT      \u660E\u786E\u5426\u51B3\u9879\uFF0C\u53EF\u91CD\u590D\u6307\u5B9A\uFF0C\u968F\u4EFB\u52A1\u7EA6\u675F\u4FDD\u7559
  --constraint TEXT  \u53EF\u91CD\u590D\u6307\u5B9A\u7528\u6237\u7EA6\u675F\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --plan-summary TEXT  \u5F53\u524D\u65B9\u6848\u6458\u8981\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --acceptance LIST  \u9017\u53F7\u5206\u9694\u7684\u9A8C\u6536\u9879\u5217\u8868\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --require-coverage  \u6807\u8BB0\u672C\u6B21\u4EFB\u52A1\u5FC5\u987B\u6267\u884C\u589E\u91CF\u8986\u76D6\u7387\u95E8\u7981
  --help           \u663E\u793A\u672C\u5E2E\u52A9

\u8F93\u51FA\uFF1Astack\u3001artifacts\u3001ci\u3001tests\u3001protectedHits\u3001riskHits\u3001tierFloor\u3001
reasonCodes\u3001nextStageSuggestion\u3001human_confirmation_required\u3002
\u6309 recommendedTier \u6267\u884C\u3002\u95E8\u7981\u7ED3\u679C\u89C1 action\uFF0CREADY \u53EA\u8868\u793A\u672C\u5730\u53EF\u4EA4\u4ED8\uFF0C\u4E0D\u6388\u4E88\u5916\u90E8\u64CD\u4F5C\u6743\u9650\u3002

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u68C0\u67E5\u5931\u8D25/\u62D2\u7EDD\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
var FLOW_OPTIONS = /* @__PURE__ */ new Map([
  ["--mode", ["manual", "auto", "L5"]],
  ["--min-tier", ["L1", "L2", "L3", "L5"]],
  ["--gate", ["plan", "acceptance"]],
  ["--verify-exit", ["0", "1", "2", "3"]],
  ["--review-verdict", ["LGTM", "FINDINGS", "EMPTY", "DRY_RUN", "TRUNCATED", "UNCONFIGURED"]]
]);
function parseArgs2(argv) {
  const args = { root: process.cwd(), json: false, files: [], keywords: [], acceptance: [], planSummary: "", taskId: null, requireCoverage: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLOW_OPTIONS.has(arg)) {
      const key = arg.slice(2);
      const value = argv[++i];
      if (Object.hasOwn(args, key) || !FLOW_OPTIONS.get(arg).includes(value)) {
        throw new UsageError(`invalid or duplicate ${arg}`);
      }
      args[key] = value;
      continue;
    }
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--json":
        args.json = true;
        break;
      case "--files": {
        const value = argv[++i];
        if (!value) throw new UsageError("--files requires a value");
        args.files = value.split(",").map((f) => f.trim()).filter(Boolean);
        break;
      }
      case "--keywords": {
        const value = argv[++i];
        if (!value) throw new UsageError("--keywords requires a value");
        args.keywords = value.split(",").map((k) => k.trim()).filter(Boolean);
        break;
      }
      case "--task-id": {
        const value = argv[++i];
        if (!value) throw new UsageError("--task-id requires a value");
        args.taskId = sanitizeTaskId(value);
        break;
      }
      case "--reject":
      case "--constraint": {
        const value = argv[++i]?.trim();
        if (!value) throw new UsageError("--constraint requires a value");
        (args.constraints ??= []).push(arg === "--reject" ? "REJECT " + value : value);
        break;
      }
      case "--plan-summary": {
        const value = argv[++i];
        if (!value) throw new UsageError("--plan-summary requires a value");
        args.planSummary = value;
        break;
      }
      case "--acceptance": {
        const value = argv[++i];
        if (!value) throw new UsageError("--acceptance requires a value");
        args.acceptance = value.split(",").map((a) => a.trim()).filter(Boolean);
        break;
      }
      case "--require-coverage":
        args.requireCoverage = true;
        break;
      case "--callers": {
        const value = Number(argv[++i]);
        if (!Number.isSafeInteger(value) || value < 0) throw new UsageError("--callers requires a non-negative integer");
        args.callers = value;
        break;
      }
      case "--public-api-change":
        args.publicApiChange = true;
        break;
      case "--state-or-concurrency":
        args.stateOrConcurrency = true;
        break;
      case "--approve-plan":
        args.approvePlan = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
        throw new UsageError(`unexpected argument: ${arg}`);
    }
  }
  if (args.gate !== "acceptance" && (args["verify-exit"] || args["review-verdict"])) {
    throw new UsageError("check results require --gate acceptance");
  }
  if (args.approvePlan && args.gate !== "plan") {
    throw new UsageError("--approve-plan requires --gate plan");
  }
  if (args.mode === "L5") {
    args.mode = "auto";
    args["min-tier"] = "L3";
  }
  if (args["min-tier"] === "L5") args["min-tier"] = "L3";
  return args;
}
function exists(p) {
  try {
    return fs12.existsSync(p);
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return fs12.existsSync(p) && fs12.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function readJsonSafe2(p) {
  try {
    return JSON.parse(fs12.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/^\.\//, "");
}
function globToRegExp(glob) {
  const escaped = normalizePath(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}
function matchesGlobFlexible(file, glob) {
  const normalized = normalizePath(file);
  const re = globToRegExp(glob);
  if (re.test(normalized)) return true;
  const parts = normalized.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    if (re.test(parts.slice(i).join("/"))) return true;
  }
  return false;
}
function hasMarkdown(dir) {
  if (!isDir(dir)) return false;
  return fs12.readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && /\.md$/i.test(entry.name));
}
function scratchHas(scratchRoot, predicate) {
  if (!isDir(scratchRoot)) return false;
  return fs12.readdirSync(scratchRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).some((entry) => predicate(path12.join(scratchRoot, entry.name)));
}
function hasConfigWithPrefix(root, prefixes) {
  if (!isDir(root)) return false;
  return fs12.readdirSync(root, { withFileTypes: true }).some((entry) => entry.isFile() && prefixes.some((prefix) => entry.name.startsWith(prefix)));
}
function topicMatches(keyword, topic) {
  const k = String(keyword).trim().toLowerCase();
  const t = String(topic).trim().toLowerCase();
  if (!k || !t) return false;
  return t === k || t.includes(k) || k.includes(t);
}
function suggestStage(keywords) {
  for (const keyword of keywords) {
    for (const signal of STAGE_SIGNALS) {
      if (signal.re.test(String(keyword))) return signal.stage;
    }
  }
  return "sc-classify";
}
function collectSignals2(root, options = {}) {
  const files = Array.isArray(options.files) ? options.files : [];
  const keywords = Array.isArray(options.keywords) ? options.keywords : [];
  const policy = readJsonSafe2(path12.join(root, ".super-code", "policy.json"));
  const stack = policy && policy.stack && typeof policy.stack === "object" && !Array.isArray(policy.stack) ? policy.stack : null;
  const artifacts = {};
  for (const key of ARTIFACT_KEYS) artifacts[key] = false;
  artifacts["CONTEXT.md"] = exists(path12.join(root, "CONTEXT.md"));
  artifacts["CONTEXT-MAP.md"] = exists(path12.join(root, "CONTEXT-MAP.md"));
  artifacts["docs/adr"] = isDir(path12.join(root, "docs", "adr"));
  artifacts["docs/domain/aggregates.md"] = exists(path12.join(root, "docs", "domain", "aggregates.md"));
  artifacts["docs/data/*.md"] = hasMarkdown(path12.join(root, "docs", "data"));
  const scratchRoot = path12.join(root, ".scratch");
  artifacts[".scratch/*/spec.md"] = scratchHas(scratchRoot, (dir) => exists(path12.join(dir, "spec.md")));
  artifacts[".scratch/*/issues/"] = scratchHas(scratchRoot, (dir) => isDir(path12.join(dir, "issues")));
  const ci = CI_PATHS.some((p) => exists(path12.join(root, p)));
  const pkg = readJsonSafe2(path12.join(root, "package.json"));
  const hasTestScript = Boolean(pkg && pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim());
  const tests = TEST_DIRS.some((dir) => isDir(path12.join(root, dir))) || hasTestScript || hasConfigWithPrefix(root, TEST_CONFIG_PREFIXES);
  const policyProtected = Array.isArray(policy?.protectedPaths) ? policy.protectedPaths.filter((p) => typeof p === "string" && p.trim()) : [];
  const protectedPatterns = [.../* @__PURE__ */ new Set([...DEFAULT_PROTECTED, ...policyProtected])];
  const protectedHits = [...new Set(files.filter((file) => protectedPatterns.some((glob) => matchesGlobFlexible(file, glob))))];
  const policyTopics = Array.isArray(policy?.riskOverrides?.topics) ? policy.riskOverrides.topics.filter((t) => typeof t === "string" && t.trim()) : [];
  const riskTopics = [.../* @__PURE__ */ new Set([...DEFAULT_RISK_TOPICS, ...policyTopics])];
  const riskHits = [...new Set(keywords.filter((keyword) => riskTopics.some((topic) => topicMatches(keyword, topic))))];
  const tierFloor = protectedHits.length > 0 || riskHits.length > 0 ? "L1" : null;
  const callers = Number.isSafeInteger(options.callers) ? options.callers : 0;
  const publicApiChange = options.publicApiChange === true;
  const stateOrConcurrency = options.stateOrConcurrency === true;
  let recommendedTier = "L1";
  if (files.length > 8 || stateOrConcurrency || protectedHits.length > 0) {
    recommendedTier = "L3";
  } else if (files.length >= 3 || publicApiChange || riskHits.length > 0) {
    recommendedTier = "L2";
  }
  const escalationRequired = callers > 5 && recommendedTier !== "L3";
  if (escalationRequired) {
    recommendedTier = recommendedTier === "L1" ? "L2" : "L3";
  }
  const reasonCodes = [];
  if (options.minTier > recommendedTier) {
    recommendedTier = options.minTier;
    reasonCodes.push("TASK_TIER_FLOOR");
  }
  if (protectedHits.length > 0) reasonCodes.push("RISK_PATH");
  if (riskHits.length > 0) reasonCodes.push("RISK_TOPIC");
  if (escalationRequired) reasonCodes.push("IMPACT_ESCALATION");
  const contractHints = detectContractHints({ files, publicApiChange });
  const ecosystemHints = detectEcosystemHints({
    keywords,
    files,
    planSummary: options.planSummary || ""
  });
  if (contractHints.length > 0) reasonCodes.push("CONTRACT_CHECK");
  if (CORE_ARTIFACTS.some((key) => !artifacts[key])) reasonCodes.push("ARTIFACT_GAP");
  const resolvedRoot = path12.resolve(root);
  const branch = getCurrentBranch(resolvedRoot);
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const acceptanceItems = Array.isArray(options.acceptanceItems) ? options.acceptanceItems : [];
  const planHash = computePlanHash({
    constraints: options.constraints,
    planSummary: options.planSummary || "",
    files,
    keywords,
    recommendedTier,
    acceptanceItems,
    publicApiChange,
    stateOrConcurrency
  });
  const active2 = options.taskId ? null : readTaskState(resolvedRoot, { currentBranch: branch });
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : active2 && active2.exists && active2.taskId && !active2.stale ? active2.taskId : currentTaskId(resolvedRoot, branch) ?? generateTaskId(resolvedRoot, branch, planHash);
  return {
    schema: SCHEMA,
    root: resolvedRoot,
    ok: true,
    taskId,
    planHash,
    branch,
    updatedAt,
    stack,
    artifacts,
    ci,
    tests,
    protectedHits,
    riskHits,
    tierFloor,
    recommendedTier,
    callers,
    escalationRequired,
    reasonCodes,
    ecosystemHints,
    contractHints,
    nextStageSuggestion: suggestStage(keywords),
    mode: options.mode === "auto" ? "auto" : "manual",
    human_confirmation_required: options.mode !== "auto"
  };
}
function gateAction(report, options) {
  const manual = report.human_confirmation_required;
  if (options.gate === "plan") return manual ? "WAIT_PLAN" : "IMPLEMENT";
  const verify = options["verify-exit"];
  const review = options["review-verdict"];
  if (verify === "3") return "STOP_BREAKER";
  if (verify === "1") return "REPAIR";
  if (verify !== "0") return "BLOCKED";
  if (review === "FINDINGS") return "REPAIR";
  if ((review || report.recommendedTier === "L3") && review !== "LGTM") return "BLOCKED";
  return manual ? "WAIT_ACCEPTANCE" : "READY";
}
function formatText(report) {
  const yesNo = (value) => value ? "YES" : "NO";
  const lines = [
    `classify: root=${report.root}`,
    `stack: ${report.stack ? JSON.stringify(report.stack) : "(none)"}`,
    `artifacts: ${ARTIFACT_KEYS.map((key) => `${key}=${yesNo(report.artifacts[key])}`).join("  ")}`,
    `ci: ${yesNo(report.ci)}  tests: ${yesNo(report.tests)}`,
    `protectedHits: ${report.protectedHits.join(", ") || "(none)"}`,
    `riskHits: ${report.riskHits.join(", ") || "(none)"}`,
    `reasonCodes: ${report.reasonCodes.join(", ") || "(none)"}`,
    `nextStageSuggestion: ${report.nextStageSuggestion}`,
    `\u6267\u884C\u65B9\u5F0F\uFF1A${report.mode === "auto" ? "\u81EA\u52A8\u5B8C\u6210" : "\u624B\u52A8\u786E\u8BA4"} \xB7 ${{ L1: "\u57FA\u7840\u68C0\u67E5", L2: "\u5E38\u89C4\u68C0\u67E5", L3: "\u4E25\u683C\u68C0\u67E5" }[report.recommendedTier]}`,
    `human_confirmation_required: ${report.human_confirmation_required}`
  ];
  if (report.ecosystemHints?.length > 0) {
    lines.push(`ecosystemHints: ${report.ecosystemHints.map((h) => `${h.category}->${h.recommended.join("/")}`).join("; ")}`);
  }
  if (report.contractHints?.length > 0) {
    lines.push(`contractHints: ${report.contractHints.map((h) => `${h.kind}(${h.command})`).join("; ")}`);
  }
  if (report.action) lines.push(`action: ${report.action}`);
  return lines.join("\n");
}
function persistTaskGate(root, report, options) {
  try {
    if (options.gate === "acceptance") {
      const evidence = evaluateDeliveryEvidence(root, { taskId: report.taskId });
      const task = evidence.taskState.task;
      const samePlan = evidence.taskState.effectiveApproved && task.planHash === report.planHash && task.mode === report.mode;
      report.approved = Boolean(samePlan);
      report.planVersion = task?.planVersion;
      report.deliveryStatus = samePlan ? evidence.deliveryStatus : "pending";
      report.blockingReason = samePlan ? evidence.blockingCheck?.reason : "plan_missing_or_changed";
      if (["READY", "WAIT_ACCEPTANCE"].includes(report.action) && (!samePlan || !evidence.ok)) {
        report.action = "BLOCKED";
        report.ok = false;
      }
      if (samePlan && evidence.ok && task.acceptanceItems.length && ["READY", "WAIT_ACCEPTANCE"].includes(report.action)) {
        report.product = productStatus(root, report.taskId, evidence.fingerprint);
        if (!report.product.ready) {
          report.action = "BLOCKED";
          report.ok = false;
          report.blockingReason = "product_acceptance_pending";
        }
      }
      if (samePlan) {
        const status = report.action === "READY" ? "passed" : report.action === "STOP_BREAKER" ? "handed_off" : report.action === "REPAIR" ? "failed" : "pending";
        updateDeliveryStatus(root, status, { taskId: report.taskId });
        report.deliveryStatus = status;
      }
      return;
    }
    const approved = report.action === "IMPLEMENT" || options.approvePlan === true;
    const deliveryStatus = "pending";
    const state = writeTaskState(
      root,
      {
        taskId: report.taskId,
        planHash: report.planHash,
        planSummary: options.planSummary || "",
        gate: options.gate,
        mode: report.mode,
        action: report.action,
        recommendedTier: report.recommendedTier,
        approved,
        scopeFiles: options.files,
        constraints: options.constraints,
        acceptanceItems: options.acceptance || [],
        branch: report.branch,
        requireCoverage: options.requireCoverage === true,
        deliveryStatus
      },
      {
        approvePlan: options.gate === "plan" && approved,
        nowIso: report.updatedAt
      }
    );
    report.planVersion = state.planVersion;
    report.approved = state.approved;
    report.approvedPlanHash = state.approvedPlanHash;
  } catch (error) {
    report.ok = false;
    report.action = "BLOCKED";
    report.blockingReason = error.message;
  }
}
function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs2(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`classify: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    throw err;
  }
  if (options.help) {
    console.log(usage());
    return 0;
  }
  const root = path12.resolve(options.root);
  if (!isDir(root)) {
    console.error(`classify: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55: ${root}`);
    return 2;
  }
  const started = performance.now();
  const selected = options.taskId || process.env.SC_TASK_ID;
  const prior = readTaskState(root, { taskId: selected });
  if (options.gate && prior.task && (selected || !prior.stale)) {
    options.constraints = [.../* @__PURE__ */ new Set([...prior.task.constraints || [], ...options.constraints || []])];
    if (!options.planSummary) options.planSummary = prior.task.planSummary;
    if (!options.acceptance.length) options.acceptance = prior.task.acceptanceItems;
  }
  const report = collectSignals2(root, {
    mode: options.mode,
    minTier: options["min-tier"],
    files: options.files,
    keywords: options.keywords,
    callers: options.callers,
    publicApiChange: options.publicApiChange,
    stateOrConcurrency: options.stateOrConcurrency,
    taskId: options.taskId || process.env.SC_TASK_ID,
    planSummary: options.planSummary,
    constraints: options.constraints,
    acceptanceItems: options.acceptance
  });
  if (options.gate) {
    report.action = gateAction(report, options);
    report.ok = ["IMPLEMENT", "READY"].includes(report.action);
    const previous = prior.task;
    if (previous && previous.taskId === report.taskId) {
      report.objectiveChanged = previous.planSummary !== options.planSummary;
      report.droppedAcceptance = previous.acceptanceItems.filter((item) => !options.acceptance.includes(item));
      if (options.gate === "plan" && !options.approvePlan && (report.objectiveChanged || report.droppedAcceptance.length)) {
        report.action = "WAIT_PLAN";
        report.ok = false;
      }
    }
    persistTaskGate(root, report, options);
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: "classify",
    outcome: "ok",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: {
      mode: report.mode,
      action: report.action ?? "CLASSIFY",
      tier: report.recommendedTier,
      file_count: options.files.length,
      callers: report.callers,
      impact_escalated: report.escalationRequired,
      risk_hits: report.riskHits.length
    }
  });
  if (options.json) console.log(JSON.stringify(report));
  else console.log(formatText(report));
  return report.ok ? 0 : 1;
}
var invokedDirectly = fs12.existsSync(process.argv[1]) && fs12.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(`classify: unexpected error: ${err && err.stack ? err.stack : err}`);
    process.exitCode = 2;
  }
}
export {
  collectSignals2 as collectSignals,
  detectContractHints,
  detectEcosystemHints,
  main
};
