#!/usr/bin/env node

// craft-super-code/scripts/lib/rollover.mjs
import fs24 from "node:fs";
import path21 from "node:path";
import os6 from "node:os";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
var digest = (data) => createHash("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path.join(parent, name);
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat3 = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat3 && !stat3.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs.renameSync(temp, file);
}
var forbidden = /(^|\/)(?:\.git|\.craft|\.super-code|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.pnpm-store|node_modules|dist|vendor|coverage|build|target|id_rsa|id_ed25519|credentials|secrets?)(?:[./_-]|$)|\.(?:pem|key|pfx|p12|jks|sqlite|db|log|lock)$|(?:pnpm-lock|package-lock)\./iu;
var allowed = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|c|cpp|h|rb|php|swift|vue|css|scss|html|sql|sh|md|txt|json|yaml|yml|toml)$/iu;
var sensitive = (text2) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text2);
function target(root, name) {
  if (!name || name.startsWith(".tmp/craft/") || /[\\\u0000-\u001f\ufffd]/u.test(name) || forbidden.test(name) || path.isAbsolute(name) || name.split("/").some((part) => !part || part === "." || part === "..")) return null;
  let full = root;
  for (const part of name.split("/")) {
    full = path.join(full, part);
    if (fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return full;
}
function checkedRead(dir, hash) {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw Error("Invalid snapshot digest");
  const file = path.join(dir, hash);
  if (!fs.lstatSync(file).isFile()) throw Error("Invalid snapshot file");
  const data = fs.readFileSync(file);
  if (digest(data) !== hash) throw Error("Corrupt snapshot");
  return data;
}
function capture(root, store, task) {
  const head = git(root, "rev-parse", "HEAD");
  const split = (raw) => raw.split("\0").filter(Boolean);
  const changed = () => `${git(root, "diff", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "ls-files", "--others", "--exclude-standard", "-z")}`;
  const initial = changed();
  const names = [...new Set(split(initial))];
  const objects = directory(store, "objects");
  const rows = [];
  let bytes = 0;
  const pending = /* @__PURE__ */ new Map();
  const save = (data) => {
    const key = digest(data);
    pending.set(key, data);
    return key;
  };
  const ok = (data) => data.length <= 1024 * 1024 && !data.includes(0) && !sensitive(data.toString()) && Buffer.from(data.toString()).equals(data);
  if (names.length > 250 || git(root, "ls-files", "-u")) throw Error("Checkpoint blocked by bulk changes or unmerged index");
  const index = names.length ? git(root, "ls-files", "--stage", "-z", "--", ...names) : "";
  const byName = new Map(split(index).map((line) => [line.slice(line.indexOf("	") + 1), line.split(" ")]));
  for (const name of names) {
    const file = target(root, name);
    if (!file || !allowed.test(name)) continue;
    const stat3 = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat3 && (!stat3.isFile() || stat3.size > 1024 * 1024 || stat3.nlink > 1)) continue;
    const [mode, oid] = byName.get(name) ?? [];
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const work = stat3 ? fs.readFileSync(file) : null;
    if (work && !ok(work)) continue;
    if (oid && Number(git(root, "cat-file", "-s", oid)) > 1024 * 1024) continue;
    const staged = oid ? execFileSync("git", ["-C", root, "cat-file", "blob", oid], { timeout: 2e3 }) : null;
    if (staged && !ok(staged)) continue;
    bytes += (work?.length ?? 0) + (staged?.length ?? 0);
    if (bytes > 12 * 1024 * 1024) throw Error("Checkpoint exceeds 12 MiB");
    rows.push({ name, mode, index: staged && save(staged), work: work && save(work), executable: Boolean(stat3?.mode & 73) });
  }
  if (head !== git(root, "rev-parse", "HEAD") || initial !== changed() || names.length && index !== git(root, "ls-files", "--stage", "-z", "--", ...names)) throw Error("Workspace changed during checkpoint");
  for (const row of rows) {
    const file = target(root, row.name);
    if (!file || (row.work ? digest(fs.readFileSync(file)) !== row.work : fs.existsSync(file))) throw Error("Workspace changed during checkpoint");
  }
  const skipped = names.length - rows.length;
  const id = save(Buffer.from(JSON.stringify({ taskId: task.taskId, head, rows, skipped })));
  for (const [key, data] of pending) {
    const file = path.join(objects, key);
    if (fs.existsSync(file)) checkedRead(objects, key);
    else atomic(file, data);
  }
  git(root, "update-ref", `refs/craft/checkpoints/${id}`, head);
  return { id, head, skipped, files: rows.length, at: (/* @__PURE__ */ new Date()).toISOString() };
}

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.tmp\/craft)\//u;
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
      const target2 = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash2("sha256").update(`SYMLINK\0${target2}`).digest("hex");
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
    const digest2 = createHash2("sha256").update(buf).digest("hex");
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
  const hasher = createHash2("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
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
  const fsOps = options.fsOps || fs2;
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
  const hasher = createHash2("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path2.join(root, entry.path);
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

// shared/project-anchor.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
var BLACKLIST_SEGMENTS = /* @__PURE__ */ new Set([
  ".scratch",
  "backups",
  "node_modules",
  "target",
  "dist"
]);
var BLACKLIST_SEGMENT_RE = /(?:^worktree-backup|^backup-)/iu;
var CONTAINER_NAMES = /* @__PURE__ */ new Set([
  "project",
  "projects",
  "work",
  "works",
  "workspace",
  "workspaces",
  "code",
  "repos",
  "git",
  "src"
]);
var WORKSPACE_MARKERS = [
  "AGENTS.md",
  "CLAUDE.md",
  "pnpm-workspace.yaml",
  "settings.gradle",
  "settings.gradle.kts",
  ".worktrees",
  "craft-workspace.json"
];
var EPHEMERAL_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
function safeRealpath(p) {
  const abs = path3.resolve(p || process.cwd());
  try {
    return fs3.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text2, len = 8) {
  return createHash3("sha256").update(String(text2)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs3.mkdirSync(dir, { recursive: true });
    fs3.accessSync(dir, fs3.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path3.join(options.homeDir || os.homedir(), ".craft_data");
  if (isWritableDir(preferred)) return fs3.realpathSync(preferred);
  const fallback = path3.join(os.tmpdir(), "craft-data");
  try {
    fs3.mkdirSync(fallback, { recursive: true });
  } catch {
  }
  return fallback;
}
function isBlacklistedPath(realPath, homeDir = os.homedir()) {
  const norm = realPath.replace(/\\/gu, "/");
  const homeReal = safeRealpath(homeDir).replace(/\\/gu, "/");
  const tmpReal = safeRealpath(os.tmpdir()).replace(/\\/gu, "/");
  if (norm === "/" || norm === homeReal) return true;
  if (norm === tmpReal || norm.startsWith(`${tmpReal}/`)) return true;
  if (norm === "/tmp" || norm.startsWith("/tmp/") || norm === "/private/tmp" || norm.startsWith("/private/tmp/")) return true;
  if (norm.startsWith("/var/folders/") || norm.startsWith("/private/var/folders/")) return true;
  if (norm === `${homeReal}/Downloads` || norm.startsWith(`${homeReal}/Downloads/`)) return true;
  if (norm === `${homeReal}/Desktop` || norm.startsWith(`${homeReal}/Desktop/`)) return true;
  const parts = norm.split("/").filter(Boolean);
  for (const part of parts) {
    if (BLACKLIST_SEGMENTS.has(part) || BLACKLIST_SEGMENT_RE.test(part)) return true;
  }
  return false;
}
function gitRevParse(cwd) {
  const res = spawnSync2("git", ["-C", cwd, "rev-parse", "--git-common-dir", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  const lines2 = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines2.length < 2) return null;
  const commonRaw = lines2[0];
  const topRaw = lines2[1];
  const commonDir = safeRealpath(path3.isAbsolute(commonRaw) ? commonRaw : path3.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path3.basename(commonDir) === ".git" ? path3.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path3.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs3.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs3.existsSync(path3.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs3.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs3.existsSync(path3.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path3.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path3.sep) || path3.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path3.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path3.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path3.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path3.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path3.join(dataRoot, "global", "knowledge"),
      envFile: path3.join(dir, "env.json"),
      projectMetaFile: path3.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path3.join(dir, "tmp"),
      codeIndexDb: path3.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path3.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path3.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path3.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path3.join(dataRoot, "projects", slug);
    const worktreeDir = path3.join(projectDir, "worktrees", wtHash);
    return {
      kind: "repository",
      slug,
      name,
      anchorPath: gitInfo.commonDir,
      primaryRoot: gitInfo.primaryRoot,
      worktreeRoot: gitInfo.toplevel,
      wtHash,
      parentWorkspaceSlug,
      dataRoot,
      projectDir,
      knowledgeDir: path3.join(projectDir, "knowledge"),
      envFile: path3.join(projectDir, "env.json"),
      projectMetaFile: path3.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path3.join(worktreeDir, "tmp"),
      codeIndexDb: path3.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path3.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path3.join(dataRoot, "projects", slug);
    const worktreeDir = path3.join(projectDir, "worktrees", wtHash);
    return {
      kind: "workspace",
      slug,
      name,
      anchorPath: wsReal,
      primaryRoot: wsReal,
      worktreeRoot: wsReal,
      wtHash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir,
      knowledgeDir: path3.join(projectDir, "knowledge"),
      envFile: path3.join(projectDir, "env.json"),
      projectMetaFile: path3.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path3.join(worktreeDir, "tmp"),
      codeIndexDb: path3.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// craft-super-code/scripts/lib/continuity.mjs
import path6 from "node:path";
import fs6 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs5 from "node:fs";
import path5 from "node:path";
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path5.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path5.relative(dataRoot, worktreeTmpDir).split(path5.sep)) {
    dir = path5.join(dir, part);
    if (fs5.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path5.join(resolveRuntimeTmpDir(root), ...parts);
  if (fs5.existsSync(primary)) return primary;
  const legacy = path5.join(path5.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs5.existsSync(legacy) ? legacy : primary;
}
function resolveRuntimeStatePath(root, ...parts) {
  return path5.join(resolveRuntimeTmpDir(root), ...parts);
}

// craft-super-code/scripts/lib/continuity.mjs
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var text = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var canon = (p) => {
  try {
    return fs6.realpathSync.native(p);
  } catch {
    return fs6.realpathSync(p);
  }
};
function sameWorktree(a, b) {
  return Boolean(a && b && fs6.existsSync(a) && fs6.existsSync(b) && canon(a) === canon(b));
}
var common = (root) => canon(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load(dir) {
  const file = path6.join(dir, "worktrees.json");
  const stat3 = fs6.lstatSync(file, { throwIfNoEntry: false });
  if (!stat3) return [];
  if (!stat3.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs6.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function currentTaskId(root, branch) {
  if (!branch || !fs6.existsSync(path6.join(root, ".git"))) return null;
  const task = active(registry(root), branch);
  return sameWorktree(task?.worktreePath, root) ? task.taskId : null;
}
function registry(root) {
  return load(storePath(root, false));
}
var LOCK_STALE_MS = 15e3;
var LOCK_RETRIES = 5;
var LOCK_BACKOFF_MS = 30;
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms);
}
function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}
function acquireLock(lock) {
  const token = `${process.pid}:${Date.now()}:${randomUUID2().slice(0, 8)}`;
  let lastError;
  for (let attempt = 0; attempt <= LOCK_RETRIES; attempt += 1) {
    try {
      fs6.writeFileSync(lock, token, { flag: "wx", mode: 384 });
      return token;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      lastError = err;
      let recovered = false;
      try {
        const stat3 = fs6.lstatSync(lock);
        const raw = fs6.readFileSync(lock, "utf8").trim();
        const pid = Number(raw.split(":")[0]);
        const ageMs = Date.now() - stat3.mtimeMs;
        if (ageMs > LOCK_STALE_MS || Number.isSafeInteger(pid) && pid > 0 && !isPidAlive(pid)) {
          fs6.unlinkSync(lock);
          recovered = true;
        }
      } catch (inspectErr) {
        if (inspectErr?.code === "ENOENT") recovered = true;
      }
      if (recovered) {
        try {
          fs6.writeFileSync(lock, token, { flag: "wx", mode: 384 });
          return token;
        } catch (retryErr) {
          if (retryErr?.code !== "EEXIST") throw retryErr;
          lastError = retryErr;
        }
      }
      if (attempt < LOCK_RETRIES) sleepSync(LOCK_BACKOFF_MS * (attempt + 1));
    }
  }
  throw lastError || Error(`Failed to acquire lock: ${lock}`);
}
function releaseLock(lock, token) {
  try {
    if (fs6.readFileSync(lock, "utf8").trim() === token) fs6.unlinkSync(lock);
  } catch {
  }
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path6.join(dir, "writer.lock");
  const token = acquireLock(lock);
  try {
    const tasks = load(dir);
    const save = () => atomic(path6.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    releaseLock(lock, token);
  }
}
function event(task, kind) {
  task.updatedAt = now();
  task.events.push({
    kind,
    at: task.updatedAt,
    head: task.head,
    point: task.snapshot?.id,
    verification: task.verification,
    review: task.review,
    progress: task.progress,
    next: task.next
  });
}
function update(task, opts) {
  if (occupied(task, opts.owner)) throw Error(`Task occupied by another session until ${task.lease.until}`);
  if (opts.owner) task.lease = { key: ownerKey(opts.owner), host: text(opts.host || "cli"), until: new Date(Date.now() + 30 * 60 * 1e3).toISOString() };
  for (const key of ["progress", "next", "ticket", "topic"]) if (opts[key]) task[key] = text(opts[key]);
  if (opts.decision && !task.decisions.includes(text(opts.decision))) task.decisions.push(text(opts.decision));
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id) => /^[\w-]{1,80}$/u.test(id))])];
}
function verifyPath(root, task) {
  const wt = task.worktreePath;
  if (!wt || !fs6.existsSync(wt) || common(root) !== common(wt) || branchOf(wt) !== task.branch || canon(wt) !== canon(git(wt, "rev-parse", "--show-toplevel"))) throw Error("Worktree missing or branch changed; use doctor");
  return wt;
}
function observe(root, task) {
  const wt = verifyPath(root, task);
  task.head = git(wt, "rev-parse", "HEAD");
  task.lastCommitAt = git(wt, "log", "-1", "--format=%cI");
  task.dirtyCount = git(wt, "status", "--porcelain", "--untracked-files=all", "-z").split("\0").filter(Boolean).length;
  const tmp = resolveRuntimeTmpDir(wt);
  const read = (name) => {
    try {
      const file = name + ".json";
      const runtime = path6.join(tmp, file);
      const current = fs6.existsSync(runtime);
      const target2 = current ? runtime : path6.join(wt, ".craft", "tmp", file);
      const expected = current ? canon(tmp) : path6.join(canon(wt), ".craft", "tmp");
      if (canon(target2) !== path6.join(expected, file)) return {};
      const stat3 = fs6.lstatSync(target2, { throwIfNoEntry: false });
      if (!stat3?.isFile() || stat3.size > 512 * 1024) return {};
      return JSON.parse(fs6.readFileSync(target2, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const gate = read("task-gate");
  if (gate.taskId && gate.branch === task.branch) {
    task.gateId = text(gate.taskId);
    task.delivery = text(gate.deliveryStatus);
    const state = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/u.test(gate.taskId) ? read(`tasks/${gate.taskId}/state`) : {};
    if (!task.progress) task.progress = text(state.planSummary);
    if (!task.next && Array.isArray(state.acceptanceItems)) task.next = text(state.acceptanceItems.join(", "));
    const verify = read("verify-last");
    const review = read("review-last");
    if (verify.taskId === gate.taskId && verify.planHash === gate.planHash) {
      task.verification = verify.ok === true ? "pass" : "fail";
      task.verifiedAt = text(verify.at);
    }
    if (review.taskId === gate.taskId && review.planHash === gate.planHash) task.review = text(review.verdict);
  }
  return wt;
}
function checkpoint(root, dir, task, kind) {
  const wt = observe(root, task);
  if (kind === "switch" && process.env.SC_SNAPSHOT === "off") {
    event(task, kind);
    return;
  }
  const point = capture(wt, dir, task);
  task.snapshot = point;
  if (!task.points.some((p) => p.id === point.id)) task.points.push(point);
  event(task, kind);
}
function checkOwner(root, owner, renew = false) {
  if (!fs6.existsSync(path6.join(root, ".git"))) return;
  const tasks = registry(root);
  if (!tasks.length) return;
  const task = active(tasks, branchOf(root));
  if (occupied(task, owner)) throw Error(`Worktree occupied by another session until ${task.lease.until}`);
  if (renew && owner && task && (!task.lease || Date.parse(task.lease.until) - Date.now() < 15 * 60 * 1e3)) {
    transaction(root, (rows) => update(active(rows, task.branch), { owner }));
  }
}
function transferLeases(repos, source, owner, host, validate, consume) {
  const stores = /* @__PURE__ */ new Map();
  for (const repo of repos.filter((r) => r.taskId)) {
    const dir = storePath(repo.root, true);
    if (!stores.has(dir)) stores.set(dir, []);
    stores.get(dir).push(repo);
  }
  const locks = [];
  const originals = /* @__PURE__ */ new Map();
  try {
    for (const dir of [...stores.keys()].sort()) {
      const lock = path6.join(dir, "writer.lock");
      locks.push([lock, acquireLock(lock)]);
    }
    validate();
    for (const [dir, entries] of stores) {
      const tasks = load(dir);
      const file = path6.join(dir, "worktrees.json");
      const original = fs6.readFileSync(file);
      for (const repo of entries) {
        const task = active(tasks, repo.branch);
        if (task.lease && task.lease.key !== ownerKey(source)) throw Error("Lease changed");
        checkpoint(repo.root, dir, task, "handoff");
        delete task.lease;
        update(task, { owner, host });
      }
      atomic(file, JSON.stringify({ version: 1, tasks }));
      originals.set(file, original);
    }
    consume();
  } catch (error) {
    for (const [file, original] of originals) atomic(file, original);
    throw error;
  } finally {
    for (const [lock, token] of locks) releaseLock(lock, token);
  }
}

// craft-super-code/scripts/lib/project-policy.mjs
import fs7 from "node:fs";
import path7 from "node:path";
import { createHash as createHash4 } from "node:crypto";
var coverageRisks = {
  critical: { lineThreshold: 100, branchThreshold: 100 },
  high: { lineThreshold: 95, branchThreshold: 90 },
  normal: { lineThreshold: 90, branchThreshold: 85 },
  low: { lineThreshold: 85, branchThreshold: 75 }
};
var defaultTestStrategy = Object.freeze({
  maxRepairRounds: 2,
  maxRepairTokens: null,
  smallChangeLines: 20,
  smallChangeBranches: 5,
  requireBehaviorAssertions: true,
  mutationTesting: "high-risk",
  detectRedundantTests: true,
  protectProductionCode: true
});
function readStrategy(input) {
  const strategy = { ...defaultTestStrategy, ...input };
  for (const key of ["maxRepairRounds", "maxRepairTokens", "smallChangeLines", "smallChangeBranches"]) {
    const value = strategy[key];
    if (key === "maxRepairTokens" && value === null) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw Error(`Invalid testStrategy.${key}`);
  }
  for (const key of ["requireBehaviorAssertions", "detectRedundantTests", "protectProductionCode"]) {
    if (typeof strategy[key] !== "boolean") throw Error(`Invalid testStrategy.${key}`);
  }
  if (!["high-risk", "always", "off"].includes(strategy.mutationTesting)) throw Error("Invalid testStrategy.mutationTesting");
  return strategy;
}
function stronger(left, right) {
  return (coverageRisks[left]?.lineThreshold ?? 0) >= (coverageRisks[right]?.lineThreshold ?? 0) ? left : right;
}
function resolveThresholds({ riskPolicy: policy, overrides }, risk) {
  const thresholds = {}, sources = {};
  for (const [key, standard] of Object.entries(coverageRisks.normal)) {
    const base = risk ? coverageRisks[risk][key] : overrides[key] ?? policy.project[key] ?? standard;
    const value = Math.max(base, overrides[key] ?? 0, policy.project[key] ?? 0, policy.floor[key] ?? 0);
    thresholds[key] = value;
    sources[key] = value === policy.floor[key] ? "ci.coverage" : value === policy.project[key] ? ".super-code/policy.json" : value === overrides[key] ? "task" : risk ? `risk.${risk}` : "default";
  }
  return { thresholds, sources };
}
function projectPolicy(root, options = {}, previous, probe = false) {
  const file = path7.join(root, ".super-code", "policy.json");
  const raw = fs7.existsSync(file) ? fs7.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash4("sha256").update(raw).digest("hex");
  const overrides = {};
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.verify, policy.ci?.coverage, policy.testStrategy]) {
    if (section !== void 0 && (!section || typeof section !== "object" || Array.isArray(section)))
      throw Error("Invalid project policy");
  }
  for (const key of ["lineThreshold", "branchThreshold"]) {
    const project2 = policy.coverage?.[key];
    const floor = policy.ci?.coverage?.[key];
    const task = options[key] ?? previous?.overrides?.[key];
    for (const value of [task, project2, floor]) {
      if (value !== void 0 && (!Number.isFinite(value) || value < 0 || value > 100))
        throw Error("Invalid coverage." + key);
    }
    if (task !== void 0) overrides[key] = task;
  }
  const docs = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs7.existsSync(path7.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path7.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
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
  const git2 = {
    isolation: rawIsolation,
    reuseActiveBranch: policy.git?.reuseActiveBranch !== false
  };
  const rawVerifyScope = String(policy.verify?.scope ?? "incremental").trim().toLowerCase();
  if (!["incremental", "full"].includes(rawVerifyScope)) throw Error("Invalid verify.scope");
  const verify = {
    scope: rawVerifyScope,
    mavenDisableJacocoCheck: policy.verify?.mavenDisableJacocoCheck !== false
  };
  const authoritative = Object.keys(docs).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
  const testStrategy = readStrategy(policy.testStrategy);
  const { risk, paths = {}, ...project } = policy.coverage ?? {};
  const chosen = options.coverageRisk ?? previous?.overrides?.coverageRisk;
  if (!paths || typeof paths !== "object" || Array.isArray(paths) || Object.keys(paths).some((pattern) => !pattern.trim() || pattern.startsWith("/") || pattern.includes("\\") || pattern.split("/").includes(".."))) throw Error("Invalid coverage.paths");
  for (const value of [risk, chosen, ...Object.values(paths)]) {
    if (value !== void 0 && (typeof value !== "string" || !Object.hasOwn(coverageRisks, value))) throw Error("Invalid coverage.risk");
  }
  if (chosen) overrides.coverageRisk = chosen;
  const riskPolicy = { risk: stronger(chosen, risk), paths, project, floor: policy.ci?.coverage ?? {} };
  const base = resolveThresholds({ riskPolicy, overrides }, riskPolicy.risk);
  return {
    ...base,
    overrides,
    docs,
    docsLanguage,
    review,
    git: git2,
    verify,
    authoritative,
    digest: digest2,
    invalid,
    scope: "repository-diff",
    riskPolicy,
    testStrategy
  };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path11 from "node:path";
import fs11 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs10 from "node:fs";
import path10 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash5 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path8.resolve(root), taskId];
  return createHash5("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash6, randomUUID as randomUUID3 } from "node:crypto";
import fs9 from "node:fs";
import os3 from "node:os";
import path9 from "node:path";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path9.join(env.CRAFT_DATA_DIR?.trim() || path9.join(os3.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path9.resolve(/^~[\\/]/u.test(rawPrimary) ? path9.join(os3.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path9.resolve(options.repoRoot);
  const scope = createHash6("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path9.resolve(os3.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative = path9.relative(repo, fallbackDir);
  const outside = path9.isAbsolute(relative) || relative.split(path9.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs9.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs9.rmSync(path9.join(dir, name), { force: true });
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
    fs9.mkdirSync(dir, { recursive: true, mode: 448 });
    const target2 = path9.join(dir, filename);
    const isNewFile = !fs9.existsSync(target2);
    fs9.appendFileSync(target2, `${line}
`, { encoding: "utf8", mode: 384 });
    if (isNewFile)
      pruneOldTraces(dir, retentionDays, nowMs);
    return target2;
  } catch {
    return null;
  }
}
function recordTrace(input, options = {}) {
  const env = options.env ?? process.env;
  if (String(env.CRAFT_TRACE ?? "").trim().toLowerCase() === "off") {
    return { written: false, path: null, event: null };
  }
  const now2 = input.now ?? /* @__PURE__ */ new Date();
  const repoRoot = input.repoRoot ?? options.repoRoot;
  const event2 = {
    eventId: randomUUID3(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now2.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path9.basename(path9.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
  };
  const day = formatDayUtc(now2);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event2);
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now2.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event: event2 };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now2.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event: event2 };
  }
  return { written: false, path: null, event: event2 };
}

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
function safeRuntimePath(root, file) {
  return safePath(resolveRuntimeTmpDir(root), file);
}
function safePath(root, file) {
  const full = path10.resolve(root, file);
  const rel = path10.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path10.isAbsolute(rel) && !rel.split(path10.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path10.sep)) {
    cursor = path10.join(cursor, part);
    requireInput(!fs10.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/repair-budget.mjs
import { createHash as createHash7 } from "node:crypto";

// craft-super-code/scripts/lib/progress.mjs
import fs19 from "node:fs";

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs13 from "node:fs";
import os4 from "node:os";
import path13 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// craft-super-code/scripts/test-quality-check.mjs
import fs12 from "node:fs";
import path12 from "node:path";
import { execFileSync as execFileSync3 } from "node:child_process";
import { parseArgs as parseArgs2 } from "node:util";
import { fileURLToPath } from "node:url";
var rules = [
  ["disabled-test", /(?:\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(|@pytest\.mark\.skip|unittest\.skip)/u],
  ["vacuous-assertion", /\b(?:assert\s+(?:True|1)\b|(?:assertTrue|assertEqual[s]?)\s*\(\s*(?:true\s*\)|([\w.]+)\s*,\s*\1\s*\)))/u],
  ["sleep-in-test", /(?:\bThread\.sleep\s*\(|\btime\.sleep\s*\(|\bawait\s+sleep\s*\(|\bsetTimeout\s*\(\s*\d+\s*\)\s*\))/u],
  ["snapshot-only", /toMatchSnapshot\s*\(/u]
];
var codeFile = /\.(?:[cm]?[jt]sx?|java|kt|go|py)$/u;
function isTestFile(file) {
  return /(?:^|\/)(?:(?:__tests__|tests?|specs?)\/|test[-_.])|(?:\.(?:test|spec)\.|_test\.(?:py|go)$|(?:Tests?|IT)\.(?:java|kt)$)/u.test(file);
}
function projectFile(root, file) {
  let full = root;
  for (const part of file.split("/")) {
    if (!part || /[\\:\0-\x1f]|[. ]$|^(?:\.git|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part)) throw Error("unsafe project path");
    full = path12.join(full, part);
    if (fs12.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text2) => text2.replace(
  /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gu,
  (token) => /["'`]/u.test(token[0]) ? token : ""
);
function argumentsAt(body, open) {
  const args = [];
  let from = open + 1, depth = 0;
  for (let i = from; i < Math.min(body.length, open + 8192); i++) {
    const c = body[i];
    if (!depth && (c === "," || c === ")")) {
      args.push([from, i]);
      if (c === ")") return { args, end: i + 1 };
      from = i + 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
  }
}
var identifier = /[\p{L}$_]/u;
function dynamic(code) {
  return identifier.test(code.replace(/\b(?:true|false|null|undefined|NaN|Infinity|0x[\da-f]+|\d+(?:e[+-]?\d+)?n?)\b|\b\w+(?=\s*:)/giu, ""));
}
var comparison = /^(?:not)?(?:deep)?(?:strict)?equal[s]?$|^(?:doesNotMatch|match|to(?:Be|Equal|StrictEqual|Match|Contain|HaveLength|BeGreaterThan|BeLessThan))$/iu;
function weakness(method, operands, literal, mocks) {
  const [a, b] = operands;
  const left = a.code.trim();
  if (/^(.+?)\s*(?:===?|!==?|>=|<=)\s*\1$/u.test(a.text)) return "vacuous-assertion";
  if (/^toHaveBeen|^toBeCalled|^toReturn/u.test(method) || /\.mock\b|\b(?:jest|vi|sinon)\./u.test(left) || mocks.has(/^[\w$]+/u.exec(left)?.[0])) return "mock-only";
  if (/^(?:doesNotThrow|doesNotReject|ifError|fail|toBeDefined|toBeTruthy|toBeFalsy|not\.toThrow|expect)$/u.test(method) || !comparison.test(method) && !/^(?:assert|ok|throws|rejects|toThrow)$/u.test(method)) return "ineffective-assertion";
  if (!left || comparison.test(method) && !b?.code.trim() || b && a.text === b.text || /\|\|\s*(?:true|1)\b|\b(?:true|1)\s*\|\|/u.test(left) || !operands.some(({ code }) => dynamic(code) && !literal.has(code.trim()))) return "vacuous-assertion";
}
function inspectAssertions(raw, body = maskCode(raw)) {
  const literal = /* @__PURE__ */ new Set(), mocks = /* @__PURE__ */ new Set(), rows = [];
  for (const [, name, value] of body.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*([^;\n]+)/gu)) {
    if (!dynamic(value)) literal.add(name);
    if (/\b(?:mock(?:ito)?|jest|vi|sinon|spyOn|createMock|mockReturnValue|mockResolvedValue)\b/iu.test(value)) mocks.add(name);
  }
  const call = /(?<![\w$.])((?:assert(?:\.\w+)?|strictEqual|deepStrictEqual|expect))\s*\(/gu;
  for (const match of body.matchAll(call)) {
    const first = argumentsAt(body, match.index + match[0].length - 1);
    if (!first) continue;
    let method = match[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match.index, call: match[1], method, operands, rule: weakness(method, operands, literal, mocks) });
    if (rows.length > 2048) break;
  }
  return rows;
}
function duplicateTests(raw, body, seen, emit2) {
  for (const m of body.matchAll(/\b(?:it|test)\s*\(/gu)) {
    const callback = argumentsAt(body, m.index + m[0].length - 1)?.args.at(-1);
    if (!callback) continue;
    const key = normalize(raw.slice(...callback));
    if (!/=>|function/u.test(key)) continue;
    if (seen.has(key)) emit2(m.index, "duplicate-test");
    seen.add(key);
  }
}
var testBranch = /\b(?:isTest(?:ing|Mode|Env)?|testOnly|forTesting|skipAuth|bypassAuth|TESTING|TEST_MODE|JEST_WORKER_ID|NODE_TEST_CONTEXT|PYTEST_CURRENT_TEST|VITEST)\b|\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b\s*(?:===?|is)\s*['"]test['"]/iu;
function scanQuality(root, files, strategy = {}, changed) {
  const findings = [], seen = /* @__PURE__ */ new Set();
  const sources = [], scanned = [], incomplete = [];
  let bytes = 0;
  for (const file of new Set(files)) {
    if (!codeFile.test(file)) continue;
    const full = projectFile(root, file);
    const stat3 = fs12.statSync(full, { throwIfNoEntry: false });
    if (!stat3) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat3.size;
    if (!stat3.isFile() || stat3.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs12.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit2 = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id, re] of rules) if (re.test(line)) emit2(i + 1, id);
      } else if (strategy.protectProductionCode !== false && /\b(?:if|when|unless|case)\b|\?|&&|\|\|/u.test(line) && (testBranch.test(line) || /\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b/u.test(line) && testBranch.test(original[i]))) emit2(i + 1, "production-test-branch");
    }
    if (test && /\.[cm]?[jt]sx?$/u.test(file)) {
      const at = (offset, rule) => emit2(body.slice(0, offset).split("\n").length, rule);
      for (const row of inspectAssertions(raw, body)) if (row.rule) at(row.offset, row.rule);
      if (strategy.detectRedundantTests !== false) duplicateTests(raw, body, seen, at);
    }
  }
  return { scanned, sources, findings, incomplete, ok: !findings.length && !incomplete.length };
}
function main() {
  const { values } = parseArgs2({ options: {
    root: { type: "string" },
    base: { type: "string" },
    diff: { type: "string" },
    files: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log("test-quality-check.mjs [--root DIR] [--base REF | --diff FILE | --files a,b] [--strict] [--json]");
  const root = path12.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs12.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync3("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path12.basename(process.argv[1]) === "test-quality-check.mjs" && path12.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/lib/steering.mjs
import fs15 from "node:fs";
import path14 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs14 from "node:fs";

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";

// craft-usage/metering.ts
function count(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function sum(...parts) {
  let total = 0;
  for (const part of parts) {
    if (part === null) return null;
    total += part;
    if (!Number.isSafeInteger(total)) throw new RangeError("Unsafe token total");
  }
  return total;
}
function rawTokens(usage2) {
  return {
    input_tokens: count(usage2.input_tokens),
    output_tokens: count(usage2.output_tokens),
    cache_read_tokens: count(usage2.cache_read_tokens),
    cache_write_tokens: count(usage2.cache_write_tokens),
    reasoning_tokens: count(usage2.reasoning_tokens)
  };
}
function normalizeTokens(record) {
  const {
    input_tokens: input,
    output_tokens: output,
    cache_read_tokens: read,
    cache_write_tokens: write,
    reasoning_tokens: reasoning
  } = rawTokens(record.usage);
  const separateCache = record.host === "claude";
  const totalInput = separateCache ? sum(input, read, write) : input;
  const cached = write === null ? read : sum(read, write);
  const uncached = separateCache ? input : input === null || cached === null ? null : count(input - cached);
  const visibleOnly = record.outputKind === "visible";
  const totalOutput = visibleOnly ? sum(output, reasoning) : output;
  const visible = visibleOnly ? output : output === null || reasoning === null ? null : count(output - reasoning);
  return {
    total_input_tokens: totalInput,
    uncached_input_tokens: uncached,
    cache_read_tokens: read,
    cache_write_tokens: write,
    total_output_tokens: totalOutput,
    reasoning_tokens: reasoning,
    visible_output_tokens: visible,
    total_tokens: sum(totalInput, totalOutput)
  };
}
var dimensions = Object.keys(normalizeTokens({ host: "codex", usage: {} }));

// craft-usage/transcripts.ts
import { join as join2 } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash9 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash8 } from "node:crypto";
import fs16 from "node:fs";
import os5 from "node:os";
import path15 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync as readFileSync2 } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path16 from "node:path";
import fs17 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs18 from "node:fs";
import path17 from "node:path";

// craft-super-code/scripts/lib/document-impact.mjs
import fs20 from "node:fs";
import path18 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs21 from "node:fs";

// craft-super-code/scripts/lib/lifecycle.mjs
import fs22 from "node:fs";
import path19 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync4 } from "node:child_process";
import { createHash as createHash10 } from "node:crypto";
import fs23 from "node:fs";
import path20 from "node:path";
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs23.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs23.readFileSync(filePath, "utf8"));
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
  const res = spawnSync4("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId) {
  const base = resolveRuntimeTmpDir(root);
  let cursor = base;
  for (const part of ["tasks", sanitizeTaskId(taskId)]) {
    cursor = path20.join(cursor, part);
    if (fs23.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path20.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path20.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path20.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path20.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path20.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, "task-gate.json"));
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
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path20.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path20.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path20.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && task?.planVersion === perTask.planVersion && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}

// craft-super-code/scripts/lib/rollover.mjs
function rolloverPath(root, selected) {
  if (/^\.tmp\/craft\/super-code-handoff\/[a-f0-9]{24}\/[a-f0-9-]{36}\.md$/u.test(selected)) {
    return safePath(root, selected);
  }
  const { dataRoot, worktreeDir } = resolveProjectAnchor(root);
  const base = path21.join(worktreeDir, "handoff");
  if (!path21.isAbsolute(selected) || path21.resolve(selected) !== selected || !/^[a-f0-9]{24}[/\\][a-f0-9-]{36}\.md$/u.test(path21.relative(base, selected))) {
    throw Error("Unknown handoff location");
  }
  return safePath(dataRoot, selected);
}
function rolloverDir(env) {
  return path21.join(env.XDG_STATE_HOME || path21.join(os6.homedir(), ".local/state"), "craft", "rollover");
}
function sessionWorkspace(env, session, fallback, remember = false) {
  if (!session) return fallback;
  const dir = rolloverDir(env);
  const file = path21.join(dir, digest(session) + ".workspace");
  if (fs24.existsSync(file)) return fs24.readFileSync(file, "utf8");
  if (remember) {
    fs24.mkdirSync(dir, { recursive: true, mode: 448 });
    fs24.writeFileSync(file, fs24.realpathSync(fallback), { flag: "wx", mode: 384 });
  }
  return fallback;
}
function inventory(roots, session) {
  return [...new Set(roots.map((r) => fs24.realpathSync(r)))].map((root) => {
    const { ok, branch, headSha, digest: diff } = computeTargetFingerprint(root);
    if (!ok || !fs24.existsSync(path21.join(root, ".git"))) throw Error("Cannot verify repository: " + root);
    checkOwner(root, session);
    const state = readTaskState(root);
    return {
      root,
      branch,
      headSha,
      diff,
      taskId: currentTaskId(root, branch),
      gate: state.taskId,
      plan: state.task?.planHash,
      approved: state.effectiveApproved
    };
  });
}
function ticketFile(env, ticket) {
  if (!/^[a-f0-9-]{36}$/u.test(ticket)) throw Error("Invalid ticket");
  return path21.join(directory(rolloverDir(env), "tickets"), ticket + ".json");
}
function issue(env, ticket, data) {
  atomic(ticketFile(env, ticket), JSON.stringify({ ...data, expires: Date.now() + 30 * 6e4 }));
}
function ticketStatus(env, ticket) {
  const data = JSON.parse(fs24.readFileSync(ticketFile(env, ticket), "utf8"));
  const mode = data.consumed ? "accepted" : data.expires <= Date.now() ? "expired" : "pending";
  return { exitCode: 0, ok: true, mode };
}
function accept(env, ticket, cwd, owner, host) {
  const file = ticketFile(env, ticket);
  const lock = file + ".lock";
  fs24.writeFileSync(lock, "", { flag: "wx", mode: 384 });
  try {
    const data = JSON.parse(fs24.readFileSync(file, "utf8"));
    if (data.consumed || data.expires <= Date.now()) throw Error("Ticket consumed or expired");
    if (!owner || owner === data.sourceSession) throw Error("Requires a new session");
    if (fs24.realpathSync(cwd) !== data.workspaceRoot) throw Error("Wrong workspace");
    const snapshot = rolloverPath(data.workspaceRoot, data.handoffPath);
    const stat3 = fs24.lstatSync(snapshot);
    if (!stat3.isFile() || stat3.size > 512 * 1024 || digest(fs24.readFileSync(snapshot)) !== data.hash)
      throw Error("Handoff changed");
    const validate = () => {
      const fresh = inventory(data.repositories.map((r) => r.root), data.sourceSession);
      if (JSON.stringify(fresh) !== JSON.stringify(data.repositories)) throw Error("Repository changed");
    };
    transferLeases(
      data.repositories,
      data.sourceSession,
      owner,
      host,
      validate,
      () => atomic(file, JSON.stringify({ consumed: true }))
    );
    return {
      exitCode: 0,
      ok: true,
      mode: "accepted",
      handoffPath: data.handoffPath,
      repositories: data.repositories,
      activeRoot: data.activeRoot
    };
  } finally {
    fs24.unlinkSync(lock);
  }
}

// craft-super-code/scripts/craft-handoff.mjs
import { randomUUID as randomUUID4 } from "node:crypto";
import { spawnSync as spawnSync7 } from "node:child_process";
import fs29 from "node:fs";
import path26 from "node:path";
import { fileURLToPath as fileURLToPath5 } from "node:url";

// craft-super-code/scripts/craft-loop.mjs
import { spawnSync as spawnSync5 } from "node:child_process";
import { createHash as createHash11 } from "node:crypto";
import fs25 from "node:fs";
import path22 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var DEFAULT_MAX_ITERATIONS = 10;
var HARD_MAX_ITERATIONS = 50;
var LOOP_STATUS = Object.freeze({
  RUNNING: "running",
  DONE: "done",
  STOPPED: "stopped",
  EXHAUSTED: "exhausted"
});
var UsageError = class extends Error {
};
function loopStatePath(root) {
  return safeRuntimePath(root, "loop/state.json");
}
function loopLedgerPath(root) {
  return safeRuntimePath(root, "loop/ledger.md");
}
function loopSummaryPath(root) {
  return safeRuntimePath(root, "loop/summary.md");
}
function findLoopStatePath(root) {
  const current = loopStatePath(root);
  if (fs25.existsSync(current)) return current;
  const previous = safeRuntimePath(root, "ralph-loop/state.json");
  if (fs25.existsSync(previous)) return previous;
  const legacy = safePath(root, ".super-code/loop/state.json");
  return fs25.existsSync(legacy) ? legacy : current;
}
var VALID_CLAIM_STATUS = /* @__PURE__ */ new Set(["PROVED", "REFUTED", "OPEN", "RETRACT"]);
function appendLedgerClaim(root, { status, text: text2, locator = "", retractId = null }) {
  const normStatus = String(status || "").toUpperCase();
  if (!VALID_CLAIM_STATUS.has(normStatus)) {
    throw new UsageError(`--status must be one of PROVED, REFUTED, OPEN, RETRACT`);
  }
  const cleanText = String(text2 || "").replace(/\s+/gu, " ").trim();
  if (!cleanText) throw new UsageError("--text is required for ledger claim");
  if (normStatus === "RETRACT" && (!Number.isInteger(Number(retractId)) || Number(retractId) < 1)) {
    throw new UsageError("--retract-id must be a positive integer when --status RETRACT");
  }
  const file = loopLedgerPath(root);
  fs25.mkdirSync(path22.dirname(file), { recursive: true });
  const existing = fs25.existsSync(file) ? fs25.readFileSync(file, "utf8").split(/\r?\n/u).filter((l) => /^\d+\.\s/u.test(l)) : [];
  const id = existing.length + 1;
  const prefix = normStatus === "RETRACT" ? `${id}. RETRACT ${Number(retractId)}:` : `${id}. ${normStatus}:`;
  const loc = String(locator || "").trim();
  const line = loc ? `${prefix} ${cleanText} \u2014 ${loc}` : `${prefix} ${cleanText}`;
  fs25.appendFileSync(file, `${line}
`, "utf8");
  return { id, status: normStatus, line, path: file };
}
function writeLoopSummary(root, text2) {
  const clean = String(text2 || "").trim();
  if (!clean) throw new UsageError("--text is required for summary");
  const file = loopSummaryPath(root);
  fs25.mkdirSync(path22.dirname(file), { recursive: true });
  fs25.writeFileSync(file, `${clean}
`, "utf8");
  return { path: file, bytes: Buffer.byteLength(clean, "utf8") };
}
function checkAnswerSentinels(dir, stems, { floor = 0 } = {}) {
  const absDir = path22.resolve(dir);
  const results = [];
  let answered = 0;
  let partial = 0;
  let noAnswer = 0;
  for (const rawStem of stems) {
    const stem = String(rawStem || "").trim();
    if (!stem) continue;
    if (/[\\/:]/u.test(stem) || stem === "..") throw new UsageError("invalid answer stem");
    const answerFile = path22.join(absDir, `${stem}.answer.md`);
    const partialFile = path22.join(absDir, `${stem}.partial.md`);
    const sentinel = `=== END OF ANSWER ${stem} ===`;
    if (fs25.existsSync(answerFile)) {
      const content = fs25.readFileSync(answerFile, "utf8");
      const trimmedEnd = content.trimEnd();
      const lastLine = trimmedEnd.split(/\r?\n/u).at(-1)?.trim() || "";
      if (lastLine === sentinel) {
        answered += 1;
        results.push({ stem, status: "answered", file: answerFile });
        continue;
      }
      if (trimmedEnd.length > 0) {
        if (fs25.existsSync(partialFile)) {
          const prev = fs25.readFileSync(partialFile, "utf8");
          if (content.length >= prev.length) {
            fs25.renameSync(partialFile, path22.join(absDir, `${stem}.partial.prev.md`));
            fs25.renameSync(answerFile, partialFile);
          } else {
            fs25.renameSync(answerFile, path22.join(absDir, `${stem}.partial.prev.md`));
          }
        } else {
          fs25.renameSync(answerFile, partialFile);
        }
        partial += 1;
        results.push({ stem, status: "partial", file: partialFile });
        continue;
      }
      fs25.rmSync(answerFile, { force: true });
    }
    if (fs25.existsSync(partialFile) && fs25.readFileSync(partialFile, "utf8").trim().length > 0) {
      partial += 1;
      results.push({ stem, status: "partial", file: partialFile });
    } else {
      noAnswer += 1;
      results.push({ stem, status: "no_answer", file: null });
    }
  }
  const floorNum = Math.max(0, Number(floor) || 0);
  const floorTripped = floorNum > 0 && answered + partial < floorNum;
  return { total: results.length, answered, partial, noAnswer, floor: floorNum, floorTripped, results };
}
function readLoopState(root) {
  try {
    const file = findLoopStatePath(root);
    const stat3 = fs25.lstatSync(file, { throwIfNoEntry: false });
    if (!stat3?.isFile() || stat3.size > 256 * 1024) return null;
    const state = JSON.parse(fs25.readFileSync(file, "utf8"));
    if (!Number.isInteger(state?.maxIterations) || state.maxIterations < 1 || state.maxIterations > HARD_MAX_ITERATIONS || !Number.isInteger(state.iteration) || state.iteration < 0 || !Object.values(LOOP_STATUS).includes(state.status)) return null;
    state.features ??= [];
    return Array.isArray(state.features) && state.features.every((f) => typeof f?.id === "string") ? state : null;
  } catch {
    return null;
  }
}
function writeLoopState(root, state, action) {
  const file = loopStatePath(root);
  fs25.mkdirSync(path22.dirname(file), { recursive: true, mode: 448 });
  atomic(file, JSON.stringify(state, null, 2) + "\n");
  if (!action || process.env.CRAFT_LOOP_MCP !== "on") return;
  const local = path22.join(import.meta.dirname, "loop-tick-bridge.mjs");
  const bridge = fs25.existsSync(local) ? local : path22.resolve(import.meta.dirname, "../hooks/loop-tick-bridge.mjs");
  const result = spawnSync5(
    process.execPath,
    [bridge, action, state.runId, path22.resolve(root), String(state.maxIterations)],
    { timeout: 4e3, windowsHide: true, stdio: "ignore" }
  );
  if (result.status !== 0) process.stderr.write("craft-loop: optional MCP sync unavailable; local state saved\n");
}
function fingerprint(root) {
  const snapshot = computeTargetFingerprint(root);
  return snapshot.ok ? `${snapshot.headSha}:${snapshot.digest}` : null;
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) throw new UsageError("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash11("sha256").update(`${path22.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex")}`;
  const normalizedFeatures = features.map((text2) => String(text2).trim()).filter(Boolean).map((title, idx) => ({ id: `F${idx + 1}`, title, done: false }));
  const state = {
    schema: "super-code.loop.v1",
    runId,
    prompt: cleanPrompt,
    iteration: 0,
    maxIterations,
    completionPromise: promise ? String(promise).trim() : null,
    features: normalizedFeatures,
    fingerprint: fingerprint(root),
    noProgressCount: 0,
    status: LOOP_STATUS.RUNNING,
    startedAt: nowIso,
    updatedAt: nowIso
  };
  writeLoopState(root, state, "start");
  return state;
}
function tickLoop(root) {
  const state = readLoopState(root);
  if (!state || state.status !== LOOP_STATUS.RUNNING) {
    return { action: "stop", reason: "no active loop", state };
  }
  state.iteration += 1;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (state.iteration >= state.maxIterations) {
    state.status = LOOP_STATUS.EXHAUSTED;
    writeLoopState(root, state, "tick");
    return { action: "stop", reason: "max_iterations reached", state };
  }
  const current = fingerprint(root);
  state.noProgressCount = current !== null && current === state.fingerprint ? (state.noProgressCount ?? 0) + 1 : 0;
  state.fingerprint = current;
  if (state.noProgressCount >= 3) {
    state.status = LOOP_STATUS.STOPPED;
    state.stopReason = "no_progress";
    writeLoopState(root, state, "stop");
    return { action: "stop", reason: state.stopReason, state };
  }
  writeLoopState(root, state, "tick");
  return { action: "continue", reason: "next iteration", state };
}
function markFeatureDone(root, featureId) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const target2 = state.features.find((f) => f.id === featureId);
  if (!target2) return { ok: false, message: `feature not found: ${featureId}` };
  if (!target2.done) state.noProgressCount = 0;
  target2.done = true;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function completeLoop(root, { force = false, evidence, verifyCmd } = {}) {
  const state = readLoopState(root);
  if (state?.status !== LOOP_STATUS.RUNNING) return { ok: false, message: "no active loop" };
  const pending = state.features.filter((f) => !f.done);
  if (pending.length > 0 && !force) {
    return {
      ok: false,
      pending: pending.map((f) => f.id),
      message: `cannot mark done with pending features: ${pending.map((f) => f.id).join(", ")}`
    };
  }
  const text2 = evidence?.trim();
  if (verifyCmd !== void 0 && verifyCmd !== null) {
    if (!verifyCmd.trim()) return { ok: false, message: "--verify-cmd requires a command" };
    const result = spawnSync5(verifyCmd, { cwd: root, shell: true, timeout: 12e4, windowsHide: true, stdio: "ignore" });
    if (result.status !== 0) return { ok: false, message: `--verify-cmd failed (exit ${result.status ?? "error"})` };
    state.verifiedBy = "command";
    state.commandDigest = createHash11("sha256").update(verifyCmd).digest("hex");
  } else {
    if (!text2) return { ok: false, message: "done requires --evidence TEXT or --verify-cmd CMD" };
    state.verifiedBy = "declaration";
  }
  if (text2) state.evidence = text2.slice(0, 4e3);
  state.status = LOOP_STATUS.DONE;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state, "done");
  return { ok: true, state };
}
function stopLoop(root) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  state.status = LOOP_STATUS.STOPPED;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state, "stop");
  return { ok: true, state };
}
function parseArgs3(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return { command: "help" };
  }
  const [command, ...rest] = argv;
  const args = {
    command,
    root: process.cwd(),
    prompt: "",
    max: DEFAULT_MAX_ITERATIONS,
    promise: null,
    features: [],
    featureId: "",
    status: "",
    text: "",
    locator: "",
    retractId: null,
    dir: "",
    stems: [],
    floor: 0,
    force: false,
    json: false
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--root") args.root = rest[++i];
    else if (arg === "--prompt") args.prompt = rest[++i];
    else if (arg === "--max") args.max = Number(rest[++i]);
    else if (arg === "--promise") args.promise = rest[++i];
    else if (arg === "--features") args.features = rest[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--feature") args.featureId = rest[++i];
    else if (arg === "--status") args.status = rest[++i];
    else if (arg === "--text") args.text = rest[++i];
    else if (arg === "--locator") args.locator = rest[++i];
    else if (arg === "--retract-id") args.retractId = Number(rest[++i]);
    else if (arg === "--dir") args.dir = rest[++i];
    else if (arg === "--stems") args.stems = String(rest[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--floor") args.floor = Number(rest[++i]);
    else if (arg === "--evidence" || arg === "--verify-cmd") {
      const value = rest[++i];
      if (!value || value.startsWith("--")) throw new UsageError(`${arg} requires a value`);
      args[arg === "--evidence" ? "evidence" : "verifyCmd"] = value;
    } else if (arg === "--force") args.force = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") return { command: "help" };
    else throw new UsageError(`unknown option: ${arg}`);
  }
  return args;
}
function main2(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs3(argv);
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
  if (args.command === "help") {
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|claim|summary|check-answers|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--status PROVED|REFUTED|OPEN|RETRACT --text TEXT] [--dir DIR --stems a,b --floor N] [done: --evidence TEXT | --verify-cmd CMD] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path22.resolve(args.root);
  try {
    if (args.command === "start") {
      const state = startLoop(root, args);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "start", max: state.maxIterations, features: state.features.length } });
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STARTED | ${state.runId} | max=${state.maxIterations} features=${state.features.length}`}
`);
      return 0;
    }
    if (args.command === "status") {
      const state = readLoopState(root);
      if (!state) {
        process.stdout.write(`${args.json ? "null" : "LOOP_STATUS | none"}
`);
        return 1;
      }
      const doneCount = state.features.filter((f) => f.done).length;
      const totalCount = state.features.length;
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STATUS | ${state.status} | iter=${state.iteration}/${state.maxIterations} features=${doneCount}/${totalCount}`}
`);
      return 0;
    }
    if (args.command === "tick") {
      const res = tickLoop(root);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.action === "continue" ? "ok" : "skipped", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "tick", action: res.action, iteration: res.state ? res.state.iteration : 0 } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_TICK | action=${res.action} | ${res.reason}`}
`);
      return res.action === "continue" ? 0 : 1;
    }
    if (args.command === "feature") {
      const res = markFeatureDone(root, args.featureId);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_FEATURE_DONE | ${args.featureId}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "claim") {
      const res = appendLedgerClaim(root, { status: args.status, text: args.text, locator: args.locator, retractId: args.retractId });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_CLAIM | ${res.line}`}
`);
      return 0;
    }
    if (args.command === "summary") {
      const res = writeLoopSummary(root, args.text);
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_SUMMARY | ${res.bytes}B -> ${res.path}`}
`);
      return 0;
    }
    if (args.command === "check-answers") {
      if (!args.dir || args.stems.length === 0) throw new UsageError("--dir and --stems are required");
      const res = checkAnswerSentinels(args.dir, args.stems, { floor: args.floor });
      process.stdout.write(
        `${args.json ? JSON.stringify(res) : `LOOP_ANSWERS | total=${res.total} answered=${res.answered} partial=${res.partial} no_answer=${res.noAnswer}${res.floorTripped ? " | FLOOR_TRIPPED" : ""}`}
`
      );
      return res.floorTripped ? 3 : 0;
    }
    if (args.command === "done") {
      const res = completeLoop(root, args);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.ok ? "ok" : "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "done", forced: args.force } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_DONE | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "stop") {
      const res = stopLoop(root);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_STOPPED | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    process.stderr.write(`craft-loop: unknown command: ${args.command}
`);
    return 2;
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
}
var invokedDirectly = Boolean(process.argv[1]) && fs25.existsSync(process.argv[1]) && fs25.realpathSync(process.argv[1]) === fileURLToPath3(import.meta.url) && path22.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly) {
  process.exitCode = main2();
}

// craft-super-code/scripts/handoff.mjs
import fs28 from "node:fs";
import path25 from "node:path";
import { spawnSync as spawnSync6 } from "node:child_process";

// craft-super-code/scripts/lib/task-brief.mjs
import fs27 from "node:fs";
import path24 from "node:path";
import os7 from "node:os";

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs26 from "node:fs";
import path23 from "node:path";
function breakerStatePath(scope) {
  return typeof scope === "string" ? safeRuntimePath(scope, "verify-strikes.json") : safePath(getTaskDir(scope.root, scope.taskId), "verify-strikes.json");
}
function readBreakerState(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (!fs26.existsSync(file)) return { lastHash: null, strikes: 0, tripped: false, history: [] };
  try {
    const parsed = JSON.parse(fs26.readFileSync(file, "utf8"));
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

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var SSH_SCHEME = /(?:^|[^A-Za-z0-9+.-])(?:git\+)?ssh:\/\/$/i;
var OTHER_SCHEME = /(?::\/\/|mailto:)$/i;
var GIT_SSH_URL_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/;
var GIT_SSH_URL_DOTGIT_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
var GIT_SCP_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:(?:\/[A-Za-z0-9._+-]+)+(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])|\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-]))/i;
var GIT_SCP_DOTGIT_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
function isGitSshAddress(subject, start, end) {
  const local = subject.slice(start, subject.indexOf("@", start)).toLowerCase();
  const prefix = subject.slice(Math.max(0, start - 11), start);
  const after = subject.slice(end, end + 512);
  if (SSH_SCHEME.test(prefix)) {
    return (local === "git" ? GIT_SSH_URL_PATH : GIT_SSH_URL_DOTGIT_PATH).test(after);
  }
  if (OTHER_SCHEME.test(prefix))
    return false;
  return (local === "git" ? GIT_SCP_PATH : GIT_SCP_DOTGIT_PATH).test(after);
}
var EXTENDED_RULES = [
  { name: "phone", pattern: PHONE },
  { name: "identity", pattern: String.raw`(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`, enabled: false },
  { name: "email", pattern: EMAIL, flags: "i" },
  { name: "ipv4", pattern: String.raw`(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?![\d.])`, enabled: false },
  { name: "bank", pattern: String.raw`(?<!\d)(?:62|4|5[1-5])\d{14,17}(?!\d)`, enabled: false },
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1 },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1 },
  { name: "provider_key", pattern: String.raw`\b(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16})\b` },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` },
  // A private key block cannot contain another BEGIN marker. The negative lookahead stops
  // each attempt at the next BEGIN and the body is capped, so repeated BEGIN markers without
  // an END stay linear instead of backtracking quadratically over the whole text.
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S]){0,131072}?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
var DEFAULT_RULES = EXTENDED_RULES.map((rule) => rule.name === "phone" || rule.name === "email" ? rule : { ...rule, enabled: false });
var FULLWIDTH = /[０-９＠]/;
function fold(text2) {
  return text2.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
}
var TOKEN_PATTERN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");
var Sanitizer = class {
  rules;
  token;
  isProtected;
  bypass;
  count = 0;
  names = /* @__PURE__ */ new Set();
  /** Every replaced span, in order. Ask mode uses it to record per-value review digests. */
  values = [];
  constructor(rules2, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active2 = rules2.filter((rule) => rule.enabled !== false);
    for (const rule of DEFAULT_RULES) {
      if ((rule.name === "password" || rule.name === "api_key") && active2.some((item) => item.name === rule.name)) {
        const prefix = rule.pattern.split(String.raw`\s*[:=]`)[0];
        active2.push({ ...rule, pattern: prefix + String.raw`\s*[:=]\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`, group: 2 });
      }
    }
    this.rules = active2.map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0)
        throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length)
      throw new Error("No rules enabled");
  }
  text(text2) {
    if (text2.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text2)) {
      let decoded = text2;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded)
          break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded))
        throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous)
        return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text2) ? fold(text2) : text2;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt)
        continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1])
          matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    let protectedIndex = 0;
    for (const match of matches) {
      if (match.start < end)
        continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match.start)
        protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match.end > protectedRanges[protectedIndex][0])
        continue;
      const value = text2.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end))
        continue;
      if (match.name !== "email" && this.bypass?.(match.name, value))
        continue;
      const replacement = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text2.slice(end, match.start) + replacement;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text2.slice(end);
  }
  field(key, value, depth) {
    if (typeof value === "string" && /^(?:password|passwd|pwd|api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)$/i.test(key)) {
      const name = /^(?:password|passwd|pwd)$/i.test(key) ? "password" : "api_key";
      if (value && this.rules.some((rule) => rule.name === name)) {
        if (this.bypass?.(name, value))
          return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64)
      throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string")
      return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value))
      return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-super-code/scripts/lib/task-brief.mjs
var headings = ["\u76EE\u6807\u4E0E\u8FDB\u5EA6", "\u6838\u5FC3\u6587\u4EF6", "\u786C\u7EA6\u675F\u4E0E\u8E29\u5751", "\u4E0B\u4E00\u6B65"];
var fields = ["goal", "done", "files", "constraints", "decided", "watch_out", "dead_ends", "open", "next", "skills", "focus"];
var scrubBriefText = (raw) => {
  const clean = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`).text(String(raw || ""));
  return clean.replace(/\r?\n+/gu, " ").trim();
};
var lines = (value) => [value].flat().filter((item) => typeof item === "string" && item.trim()).map((item) => {
  const scrubbed = scrubBriefText(item);
  if (sensitive(scrubbed.normalize("NFKC"))) return "\u5DF2\u7701\u7565\u654F\u611F\u5185\u5BB9\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u539F\u59CB\u8981\u6C42";
  return scrubbed.length > 400 ? `${scrubbed.slice(0, 397)}...` : scrubbed;
});
var unique = (items) => [...new Set(items)];
function briefFile(root, state, session, env) {
  const key = digest(JSON.stringify([fs27.realpathSync(root), state.currentBranch, state.taskId, session]));
  return path24.join(env.XDG_STATE_HOME || path24.join(os7.homedir(), ".local/state"), "craft", "briefs", key + ".json");
}
function savedBrief(file) {
  if (!fs27.existsSync(file)) return {};
  const stat3 = fs27.lstatSync(file);
  if (!stat3.isFile() || stat3.size > 65536) throw Error("Unsafe task brief");
  return JSON.parse(fs27.readFileSync(file, "utf8"));
}
function repeatedFailure(root, state) {
  const breaker = readBreakerState(state.taskId ? { root, taskId: state.taskId } : root);
  const verify = readTaskEvidence(root, "verify", state);
  return breaker.strikes >= 2 && breaker.lastHash && verify?.ok === false && (verify.breakerTripped || verify.signature?.hash === breaker.lastHash);
}
function validBrief(content) {
  const parts = content.trim().split(/^## /mu);
  return parts.length === 5 && !parts[0] && headings.every((title, index) => parts[index + 1].startsWith(title + "\n- ") && parts[index + 1].slice(title.length + 3).trim());
}
function updateBrief({ root, session, env, state, snapshot, managed, data = {}, save = false }) {
  const file = briefFile(root, state, session, env);
  const previous = session ? savedBrief(file) : {};
  let adopted;
  if (session && state.taskId && !previous.notes && save) {
    const pending = briefFile(root, { ...state, taskId: null }, session, env);
    const seed = savedBrief(pending);
    if (seed.notes && !seed.adopted) {
      previous.notes = { ...seed.notes };
      adopted = { pending, seed };
    }
  }
  const notes = previous.notes || {};
  if (data.constraints && data.replaceConstraints === true) notes.constraints = [];
  for (const field of fields) {
    if (data[field] === void 0) continue;
    const items = lines(data[field]);
    notes[field] = field === "constraints" ? unique([...notes.constraints || [], ...items]) : items;
    if (notes[field].length > 12) throw Error("\u8BF7\u5148\u5408\u5E76\u540C\u7C7B\u4EA4\u63A5\u8981\u70B9\uFF0C\u6BCF\u9879\u6700\u591A 12 \u6761");
  }
  const task = state.stale ? null : state.task;
  const dirty = snapshot.uncommitted.split("\n").filter((s) => !["unavailable", "(clean)"].includes(s)).map((s) => s.replace(/^[ MADRCU?!]{1,2} /u, "")).filter((s) => !/^(?:\.tmp\/craft|\.craft|\.super-code|\.env)(?:[./]|$)/u.test(s));
  const files = unique(lines([...notes.files || [], ...dirty, ...lines(task?.scopeFiles)]));
  const repeated = !state.stale && repeatedFailure(root, state);
  const rollback = snapshot.head !== "unavailable" && snapshot.uncommitted !== "unavailable" && previous.head === snapshot.head && previous.dirty >= 4 && dirty.length * 4 <= previous.dirty;
  const goal = lines(notes.goal || task?.planSummary || managed?.topic);
  const progress = lines(notes.done || managed?.progress);
  if (rollback) notes.rollback = snapshot.head;
  const verify = readTaskEvidence(root, "verify", state);
  if (verify && !state.stale) {
    const status = verify.ok ? "\u901A\u8FC7" : "\u672A\u901A\u8FC7";
    progress.unshift("\u6700\u8FD1\u9A8C\u8BC1" + status + "\uFF0C\u9700\u6838\u5BF9\u5F53\u524D\u5DEE\u5F02");
  }
  const risks = unique(lines([
    ...notes.constraints || [],
    ...notes.decided || [],
    ...lines(managed?.decisions),
    ...(notes.dead_ends || []).map((d) => `\u5DF2\u6392\u9664: ${d}`),
    ...notes.watch_out || [],
    ...notes.open || []
  ]));
  if (state.stale || state.planChanged) risks.unshift("\u4EFB\u52A1\u8BA1\u5212\u6216\u5206\u652F\u5DF2\u53D8\uFF0C\u91CD\u65B0\u6838\u5BF9\u8303\u56F4\u548C\u6388\u6743");
  if (repeated) risks.unshift("\u9A8C\u8BC1\u8FDE\u7EED\u91CD\u590D\u540C\u4E00\u9519\u8BEF\uFF0C\u5148\u590D\u73B0\u5E76\u66F4\u6362\u6392\u67E5\u65B9\u5411");
  if (notes.rollback === snapshot.head) risks.unshift("\u540C\u4E00\u63D0\u4EA4\u4E0B\u6539\u52A8\u6587\u4EF6\u5927\u5E45\u51CF\u5C11\uFF0C\u5148\u6838\u5BF9\u662F\u5426\u56DE\u6EDA");
  if (task) progress.push(state.effectiveApproved ? "\u5DF2\u8BB0\u5F55\u8BA1\u5212\uFF0C\u9A8C\u6536\u548C\u53D1\u5E03\u9700\u5355\u72EC\u6838\u5B9E" : "\u5F85\u6838\u5BF9\u8BA1\u5212\u5BA1\u6279");
  if (task?.mode === "manual" && task.approved) risks.push("\u9A8C\u8BC1\u901A\u8FC7\u540E\u4ECD\u9700\u4EBA\u5DE5\u9A8C\u6536");
  const next = unique(lines([
    ...(notes.focus || []).map((f) => `\u4E0B\u8F6E\u805A\u7126: ${f}`),
    ...notes.next || managed?.next || task?.acceptanceItems || [],
    ...notes.skills?.length ? [`\u5EFA\u8BAE\u6280\u80FD: ${notes.skills.join(", ")}`] : []
  ]));
  if (state.stale || state.planChanged) next.unshift("\u91CD\u65B0\u786E\u8BA4\u76EE\u6807\u3001\u7EA6\u675F\u4E0E\u6388\u6743\u540E\u518D\u7EE7\u7EED");
  if (repeated) next.unshift("\u590D\u73B0\u5931\u8D25\u5E76\u9A8C\u8BC1\u65B0\u7684\u6839\u56E0\u5047\u8BBE\uFF0C\u907F\u514D\u91CD\u590D\u4FEE\u6539");
  const sections = [
    [...goal.slice(0, 2), ...progress.slice(0, 12), ...lines([`\u5206\u652F ${snapshot.branch}\uFF0CHEAD ${snapshot.head}`])],
    files.length ? files.slice(0, 16) : ["\u672A\u8BB0\u5F55\u6587\u4EF6\uFF0C\u5148\u770B git status \u548C git diff"],
    risks.length ? risks : ["\u65E0\u989D\u5916\u8BB0\u5F55\uFF0C\u6838\u5BF9\u9879\u76EE\u89C4\u5219\u548C\u672C\u6B21\u6388\u6743"],
    next.length ? next.slice(0, 12) : ["\u4ECE\u78C1\u76D8\u6838\u5BF9\u4EFB\u52A1\u8303\u56F4\u4E0E\u6700\u65B0\u5DEE\u5F02\uFF0C\u518D\u786E\u8BA4\u5269\u4F59\u9A8C\u6536\u9879"]
  ];
  if (!goal.length) sections[0].unshift("\u76EE\u6807\u672A\u8BB0\u5F55\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u7528\u6237\u8981\u6C42");
  const content = sections.map((items, i) => "## " + headings[i] + "\n- " + items.join("\n- ")).join("\n\n") + "\n";
  if (!validBrief(content) || content.length > 6400) throw Error("\u4EA4\u63A5\u5185\u5BB9\u8FC7\u957F\u6216\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5148\u7CBE\u7B80");
  if (save && session) {
    fs27.mkdirSync(path24.dirname(file), { recursive: true, mode: 448 });
    atomic(file, JSON.stringify({ notes, content, dirty: dirty.length, head: snapshot.head }));
    if (adopted) atomic(adopted.pending, JSON.stringify({ ...adopted.seed, adopted: state.taskId }));
  }
  return { content, file, repeated, rollback };
}

// craft-super-code/scripts/handoff.mjs
import { fileURLToPath as fileURLToPath4 } from "node:url";
var SCHEMA = "super-code.handoff.v1";
var DEFAULT_REASON = "manual";
var VALID_REASONS = ["context-threshold", "compact", "manual", "handover"];
var LEGACY_INDEX_PATH = path25.join(".super-code", "handoff-index.json");
function defaultOutputPath(root) {
  return resolveRuntimeStatePath(root, "handoff", "handoff.md");
}
function indexFilePathFor(root) {
  return resolveRuntimeStatePath(root, "handoff-index.json");
}
function archiveDirFor(root) {
  return resolveRuntimeStatePath(root, "handoff", "archive");
}
var FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var PLACEHOLDER = "- (\u5F85\u8865\u5145)";
var SECTION_HEADINGS = {
  goal: "Goal",
  done: "Done",
  next: "Next",
  decided: "Decided",
  open: "Open",
  watch_out: "Watch out"
};
var SECTION_ORDER = ["goal", "done", "next", "decided", "open", "watch_out"];
var REQUIRED_SECTIONS = ["Goal", "Done", "Next", "Decided", "Open", "Watch out", "Context snapshot"];
var FRONTMATTER_FIELDS = ["schema", "reason", "status", "generated_at", "branch", "head"];
var UsageError2 = class extends Error {
};
function usage() {
  return `handoff.mjs \u2014 \u8DE8 session \u4EA4\u63A5\u6E05\u5355\u5DE5\u5177

Usage:
  node scripts/handoff.mjs generate --root DIR [--reason REASON] [--data '<json>'] [--output PATH] [--json]
  node scripts/handoff.mjs validate --root DIR [--input PATH] [--json]
  node scripts/handoff.mjs resume --root DIR [--json]
  node scripts/handoff.mjs clear --root DIR [--json]
  node scripts/handoff.mjs --help

REASON: context-threshold | compact | manual | handover\uFF08\u9ED8\u8BA4 manual\uFF09
\u9ED8\u8BA4\u8F93\u51FA: <CRAFT_DATA_DIR>/projects/<slug>/worktrees/<wt>/tmp/handoff/handoff.md
\u7D22\u5F15:     <CRAFT_DATA_DIR>/projects/<slug>/worktrees/<wt>/tmp/handoff-index.json

Exit codes: 0 \u6210\u529F/pass, 1 \u68C0\u67E5\u5931\u8D25\u6216\u62D2\u7EDD, 2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs4(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return { command: null, root: process.cwd(), reason: DEFAULT_REASON, data: null, output: null, input: null, json: false, help: true };
  }
  const [command, ...rest] = argv;
  const args = { command, root: process.cwd(), reason: DEFAULT_REASON, data: null, output: null, input: null, json: false, help: false };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    switch (arg) {
      case "--root":
        args.root = rest[++i];
        if (!args.root) throw new UsageError2("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--reason":
        args.reason = rest[++i];
        if (!args.reason) throw new UsageError2("--reason \u9700\u8981\u4E00\u4E2A\u503C");
        if (!VALID_REASONS.includes(args.reason)) {
          throw new UsageError2(`--reason \u5FC5\u987B\u662F ${VALID_REASONS.join(" | ")} \u4E4B\u4E00`);
        }
        break;
      case "--data":
        args.data = rest[++i];
        if (args.data === void 0) throw new UsageError2("--data \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--output":
        args.output = rest[++i];
        if (!args.output) throw new UsageError2("--output \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--input":
        args.input = rest[++i];
        if (!args.input) throw new UsageError2("--input \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError2(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError2(`\u591A\u4F59\u7684\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
function parseData(raw) {
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new UsageError2(`--data \u4E0D\u662F\u5408\u6CD5 JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UsageError2("--data \u5FC5\u987B\u662F\u4E00\u4E2A JSON \u5BF9\u8C61");
  }
  return parsed;
}
function readJsonFile(filePath) {
  try {
    const parsed = JSON.parse(fs28.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonFile(filePath, value) {
  fs28.mkdirSync(path25.dirname(filePath), { recursive: true, mode: 448 });
  atomic(filePath, `${JSON.stringify(value, null, 2)}
`);
}
function gitValue(root, args) {
  try {
    const result = spawnSync6("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 5e3,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    if (result.error || result.status !== 0) return null;
    return String(result.stdout || "").trim();
  } catch {
    return null;
  }
}
function collectSnapshot(root) {
  let branch = "unavailable";
  let head = "unavailable";
  let uncommitted = "unavailable";
  const v2 = gitValue(root, ["status", "--porcelain=v2", "--branch"]);
  if (v2 !== null) {
    const dirtyLines = [];
    for (const line of v2.split(/\r?\n/u)) {
      if (!line) continue;
      if (line.startsWith("# branch.oid ")) {
        const oid = line.slice("# branch.oid ".length).trim();
        head = oid === "(initial)" ? "unavailable" : oid;
      } else if (line.startsWith("# branch.head ")) {
        const b = line.slice("# branch.head ".length).trim();
        branch = b === "(detached)" ? "HEAD" : b;
      } else if (line.startsWith("# ")) {
        continue;
      } else if (line.startsWith("? ")) {
        dirtyLines.push(`?? ${line.slice(2)}`);
      } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
        const parts = line.split(" ");
        const xy = (parts[1] || "??").replace(/\./gu, " ");
        const filePath = line.startsWith("2 ") ? parts.slice(9).join(" ").split("	")[0] : parts.slice(8).join(" ");
        dirtyLines.push(`${xy} ${filePath}`);
      } else if (line.startsWith("u ")) {
        const parts = line.split(" ");
        const xy = parts[1] || "UU";
        dirtyLines.push(`${xy} ${parts.slice(10).join(" ")}`);
      }
    }
    uncommitted = dirtyLines.length === 0 ? "(clean)" : dirtyLines.join("\n");
  }
  const loopState = readLoopState(root);
  const loop = loopState ? {
    status: loopState.status ?? "unavailable",
    iteration: loopState.iteration ?? "unavailable",
    promise: loopState.completionPromise ?? loopState.promise ?? "unavailable"
  } : { status: "unavailable", iteration: "unavailable", promise: "unavailable" };
  const task = readJsonFile(findRuntimeFile(root, "task-gate.json"));
  const mode = task?.mode === "manual" ? "manual" : "auto";
  return {
    branch,
    head,
    uncommitted,
    loop,
    mode
  };
}
function yamlScalar(value) {
  const text2 = value === null || value === void 0 ? "" : String(value);
  return `"${text2.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}
function renderSection(key) {
  const heading = SECTION_HEADINGS[key];
  return `## ${heading}

${PLACEHOLDER}`;
}
function bodyFromData(data = {}) {
  const sections = [];
  for (const key of SECTION_ORDER) {
    const value = data[key];
    if (value === void 0 || value === null || value === "" || Array.isArray(value) && value.length === 0) {
      sections.push(renderSection(key));
      continue;
    }
    const items = Array.isArray(value) ? value : [value];
    const lines2 = items.filter((item) => item !== null && item !== void 0 && String(item).trim() !== "").map((item) => String(item).replace(/\r?\n/g, " ").trim());
    const body = Array.isArray(value) ? lines2.map((line) => `- ${line}`).join("\n") : lines2.join("\n");
    sections.push(`## ${SECTION_HEADINGS[key]}

${body || PLACEHOLDER}`);
  }
  return sections.join("\n\n");
}
function renderSnapshot(snapshot) {
  const lines2 = [
    `- Git \u5206\u652F: ${snapshot.branch}`,
    `- Git HEAD: ${snapshot.head}`,
    `- \u672A\u63D0\u4EA4\u6587\u4EF6 (git status --porcelain): ${snapshot.uncommitted}`,
    `- Loop \u72B6\u6001: ${snapshot.loop.status}; \u8FED\u4EE3: ${snapshot.loop.iteration}; promise: ${snapshot.loop.promise}`,
    `- Mode: ${snapshot.mode}`
  ];
  return `## Context snapshot

${lines2.join("\n")}`;
}
function renderHandoff({ root, reason, data = {}, now: now2 = () => (/* @__PURE__ */ new Date()).toISOString() }) {
  const snapshot = collectSnapshot(root);
  const generatedAt = data.generated_at ? String(data.generated_at) : now2();
  const frontmatter = [
    "---",
    `schema: ${yamlScalar(SCHEMA)}`,
    `reason: ${yamlScalar(reason)}`,
    `status: ${yamlScalar("active")}`,
    `generated_at: ${yamlScalar(generatedAt)}`,
    `mode: ${yamlScalar(snapshot.mode)}`,
    `branch: ${yamlScalar(data.branch ?? snapshot.branch)}`,
    `head: ${yamlScalar(data.head ?? snapshot.head)}`,
    "---"
  ];
  return {
    content: `${frontmatter.join("\n")}

${bodyFromData(data)}

${renderSnapshot(snapshot)}
`,
    generatedAt,
    snapshot
  };
}
function parseFrontmatter(content) {
  const lines2 = String(content || "").split(/\r?\n/);
  if (lines2[0] !== "---") return null;
  const end = lines2.indexOf("---", 1);
  if (end === -1) return null;
  const result = {};
  for (const line of lines2.slice(1, end)) {
    const match = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    result[match[1]] = value;
  }
  return result;
}
function validateContent(content) {
  const errors = [];
  const text2 = String(content || "");
  if (validBrief(text2)) return { ok: true, errors: [] };
  if (/^#\s+\S/u.test(text2.trim()) && /生成时间|Timestamp/iu.test(text2) && /^##\s+\S/mu.test(text2)) {
    return { ok: true, errors: [] };
  }
  const frontmatter = parseFrontmatter(text2);
  if (!frontmatter) {
    errors.push("\u7F3A\u5C11 frontmatter\uFF08\u5FC5\u987B\u4EE5 --- \u5305\u88F9\uFF09");
  } else {
    for (const field of FRONTMATTER_FIELDS) {
      if (frontmatter[field] === void 0 || frontmatter[field] === "") {
        errors.push(`frontmatter \u7F3A\u5C11\u5B57\u6BB5: ${field}`);
      }
    }
    if (frontmatter.schema !== SCHEMA) errors.push(`frontmatter.schema \u5FC5\u987B\u4E3A ${SCHEMA}`);
    if (frontmatter.status !== "active") errors.push('frontmatter.status \u5FC5\u987B\u4E3A "active"');
    if (frontmatter.generated_at && Number.isNaN(Date.parse(frontmatter.generated_at))) {
      errors.push("frontmatter.generated_at \u4E0D\u662F\u5408\u6CD5 ISO \u65F6\u95F4");
    }
  }
  for (const section of REQUIRED_SECTIONS) {
    const match = new RegExp(`^##\\s+${section.replace(/ /g, "\\s+")}\\s*$`, "m").exec(text2);
    if (!match) {
      errors.push(`\u7F3A\u5C11\u5FC5\u9700\u8282: ## ${section}`);
      continue;
    }
    const after = text2.slice(match.index + match[0].length);
    const body = after.split(/^##\s+/m)[0].trim();
    if (!body) errors.push(`\u8282\u5185\u5BB9\u4E3A\u7A7A: ## ${section}`);
  }
  return { ok: errors.length === 0, errors };
}
function safeInside(baseDir, target2) {
  const base = path25.resolve(baseDir);
  const abs = path25.resolve(target2);
  if (!isWithin(abs, base)) return null;
  const rel = path25.relative(base, abs);
  let cursor = base;
  for (const part of rel.split(path25.sep).filter(Boolean)) {
    cursor = path25.join(cursor, part);
    if (fs28.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return abs;
}
function resolveHandoffTarget(root, target2) {
  const inside = safeInside(resolveRuntimeStatePath(root), target2);
  if (inside) return inside;
  if (!safeInside(root, target2)) return null;
  return safeInside(path25.join(root, ".tmp", "craft"), target2) || safeInside(path25.join(root, ".super-code"), target2);
}
function indexFilePath(index, root) {
  const raw = index?.path;
  const target2 = raw ? path25.isAbsolute(raw) ? path25.resolve(raw) : path25.resolve(root, raw) : defaultOutputPath(root);
  return resolveHandoffTarget(root, target2);
}
function readIndex(root) {
  const primary = indexFilePathFor(root);
  const file = fs28.lstatSync(primary, { throwIfNoEntry: false }) ? primary : safeInside(root, path25.join(root, LEGACY_INDEX_PATH));
  const stat3 = file && fs28.lstatSync(file, { throwIfNoEntry: false });
  return stat3?.isFile() && stat3.size <= 64 * 1024 ? readJsonFile(file) : null;
}
function writeIndex(root, entry) {
  writeJsonFile(indexFilePathFor(root), entry);
}
function readIndexedHandoff(root) {
  const index = readIndex(root);
  if (index?.status !== "active" || typeof index.path !== "string" || !index.path) return null;
  const filePath = indexFilePath(index, root);
  const stat3 = filePath && fs28.lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat3?.isFile() || stat3.size > 512 * 1024) return null;
  return { filePath, content: fs28.readFileSync(filePath, "utf8"), index };
}
function readActiveHandoff(root) {
  const active2 = readIndexedHandoff(root);
  if (!active2) return null;
  const frontmatter = parseFrontmatter(active2.content);
  if (frontmatter?.status !== "active") return null;
  return { ...active2, frontmatter };
}
function emit(result, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result)}
`);
    return;
  }
  if (result && result.ok === false) {
    for (const error of result.errors || []) console.error(`handoff: ${error}`);
    return;
  }
  if (result === null) {
    process.stdout.write("null\n");
    return;
  }
  process.stdout.write(`${result.text || JSON.stringify(result)}
`);
}
function cmdGenerate(args) {
  const data = parseData(args.data);
  const root = path25.resolve(args.root);
  if (!fs28.existsSync(root) || !fs28.statSync(root).isDirectory()) {
    console.error(`handoff: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const outputPath = args.output ? path25.resolve(args.output) : defaultOutputPath(root);
  if (!resolveHandoffTarget(root, outputPath)) {
    console.error("handoff: --output \u5FC5\u987B\u4F4D\u4E8E craft \u8FD0\u884C\u65F6\u72B6\u6001\u76EE\u5F55\uFF08~/.craft_data\uFF09\u6216 <root>/.tmp/craft|.super-code \u5143\u6570\u636E\u76EE\u5F55\u4E0B");
    return 2;
  }
  const { content, generatedAt } = renderHandoff({ root, reason: args.reason, data });
  const check = validateContent(content);
  if (!check.ok) {
    console.error(`handoff: \u751F\u6210\u7ED3\u679C\u5185\u90E8\u6821\u9A8C\u5931\u8D25: ${check.errors.join("; ")}`);
    return 2;
  }
  fs28.mkdirSync(path25.dirname(outputPath), { recursive: true, mode: 448 });
  atomic(outputPath, content);
  const insideRoot = isWithin(outputPath, path25.resolve(root));
  writeIndex(root, {
    schema: SCHEMA,
    path: insideRoot ? path25.relative(root, outputPath).split(path25.sep).join("/") : outputPath,
    status: "active",
    generated_at: generatedAt,
    reason: args.reason
  });
  const relative = path25.relative(root, outputPath).split(path25.sep).join("/");
  if (args.json) {
    emit({ ok: true, path: relative, generated_at: generatedAt, reason: args.reason, validation: check }, true);
  } else {
    console.log(`handoff: \u5DF2\u751F\u6210 ${relative}\uFF08generated_at=${generatedAt}, reason=${args.reason}\uFF09`);
  }
  return 0;
}
function isWithin(target2, dir) {
  const rel = path25.relative(dir, target2);
  return rel !== ".." && !rel.startsWith(`..${path25.sep}`) && !path25.isAbsolute(rel);
}
function cmdValidate(args) {
  const root = path25.resolve(args.root);
  const inputPath = args.input ? path25.resolve(args.input) : indexFilePath(readIndex(root), root);
  if (!inputPath || !fs28.existsSync(inputPath)) {
    const result2 = { ok: false, path: inputPath, errors: ["\u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728"] };
    emit(result2, args.json);
    if (!args.json) console.error(`handoff: \u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728: ${inputPath}`);
    return 1;
  }
  const content = fs28.readFileSync(inputPath, "utf8");
  const check = validateContent(content);
  const result = { ok: check.ok, path: path25.relative(root, inputPath).split(path25.sep).join("/"), errors: check.errors };
  if (args.json) {
    emit(result, true);
  } else if (check.ok) {
    console.log(`handoff: \u6821\u9A8C\u901A\u8FC7 ${result.path}`);
  } else {
    for (const error of check.errors) console.error(`handoff: ${error}`);
  }
  return check.ok ? 0 : 1;
}
function cmdResume(args) {
  const root = path25.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    emit(null, args.json);
    return 0;
  }
  const text2 = String(active2.content);
  const goal = sectionBody(text2, "Goal");
  const next = sectionBody(text2, "Next");
  const open = sectionBody(text2, "Open");
  const done = sectionBody(text2, "Done");
  const nextLines = next.split(/\r?\n/).filter((line) => line.trim()).slice(0, 3);
  const doneLines = done === PLACEHOLDER ? [] : done.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line));
  const openCount = open === PLACEHOLDER ? 0 : open.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line)).length;
  const resumePoint = String(nextLines[0] || "\u5F85\u5B9A").replace(/^\s*[-*]\s+/, "");
  const relPath = path25.relative(root, active2.filePath).split(path25.sep).join("/");
  const instruction = [
    `\u5148\u8BFB\u53D6 ${relPath} \u518D\u7EE7\u7EED\u5DE5\u4F5C\u3002`,
    `Goal: ${goal.replace(/\r?\n/g, " ")}`,
    `Done\uFF08\u7EE7\u627F\uFF0C\u4E0D\u8981\u91CD\u505A\uFF09: ${doneLines.length} \u9879${doneLines.length ? "\uFF1A" + doneLines.join(" ").replace(/\r?\n/g, " ") : ""}`,
    "Next:",
    ...nextLines.map((line) => `  ${line}`),
    `Open \u6570\u91CF: ${openCount}`,
    `Resume point: ${resumePoint}`,
    "\u7EE7\u627F\u7684\u58F0\u660E\u9700\u5728\u771F\u5B9E\u4EA7\u7269\u4E0A\u518D\u9A8C\u8BC1\uFF0C\u4E0D\u80FD\u53EA\u4FE1\u524D\u4E00\u4F1A\u8BDD\u7684\u81EA\u62A5\u3002"
  ].join("\n");
  if (args.json) {
    emit({
      instruction,
      path: relPath,
      goal,
      next: nextLines,
      done_inherited: doneLines,
      resume_point: nextLines[0] || null,
      open_count: openCount,
      generated_at: active2.frontmatter.generated_at,
      reason: active2.frontmatter.reason
    }, true);
  } else {
    process.stdout.write(`${instruction}
`);
  }
  return 0;
}
function sectionBody(content, heading) {
  const match = new RegExp(`^##\\s+${heading}\\s*$`, "m").exec(content);
  if (!match) return PLACEHOLDER;
  const after = content.slice(match.index + match[0].length);
  return after.split(/^##\s+/m)[0].trim() || PLACEHOLDER;
}
function cmdClear(args) {
  const root = path25.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    const result = { ok: false, errors: ["\u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863"] };
    emit(result, args.json);
    if (!args.json) console.error("handoff: \u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863");
    return 1;
  }
  const generatedAt = active2.frontmatter.generated_at || (/* @__PURE__ */ new Date()).toISOString();
  const safeStamp = generatedAt.replace(/[^A-Za-z0-9._-]/g, "-");
  const archivePath = path25.join(archiveDirFor(root), `${safeStamp}.md`);
  fs28.mkdirSync(path25.dirname(archivePath), { recursive: true, mode: 448 });
  atomic(archivePath, active2.content);
  if (fs28.readFileSync(archivePath, "utf8") !== active2.content) throw new Error("Archive readback failed");
  if (fs28.existsSync(path25.join(root, LEGACY_INDEX_PATH))) writeIndex(root, { status: "archived", generated_at: generatedAt });
  else fs28.rmSync(indexFilePathFor(root), { force: true });
  if (readActiveHandoff(root)) {
    console.error("handoff: \u6E05\u9664\u7D22\u5F15\u5931\u8D25");
    return 2;
  }
  const insideRoot = isWithin(archivePath, path25.resolve(root));
  const relative = insideRoot ? path25.relative(root, archivePath).split(path25.sep).join("/") : archivePath;
  if (args.json) {
    emit({ ok: true, archived: relative }, true);
  } else {
    console.log(`handoff: \u5DF2\u5F52\u6863\u81F3 ${relative} \u5E76\u6E05\u9664\u6D3B\u52A8\u7D22\u5F15`);
  }
  return 0;
}
function main3(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs4(argv);
  } catch (err) {
    if (err instanceof UsageError2) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    throw err;
  }
  if (args.help || !args.command) {
    console.log(usage());
    return 0;
  }
  try {
    switch (args.command) {
      case "generate":
        return cmdGenerate(args);
      case "validate":
        return cmdValidate(args);
      case "resume":
        return cmdResume(args);
      case "clear":
        return cmdClear(args);
      default:
        throw new UsageError2(`\u672A\u77E5\u5B50\u547D\u4EE4: ${args.command}`);
    }
  } catch (err) {
    if (err instanceof UsageError2) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    console.error(`handoff: \u610F\u5916\u9519\u8BEF: ${err && err.stack ? err.stack : err}`);
    return 2;
  }
}
var invokedDirectly2 = Boolean(process.argv[1]) && path25.resolve(process.argv[1]) === fileURLToPath4(import.meta.url) && path25.basename(process.argv[1]) === "handoff.mjs";
if (invokedDirectly2) {
  process.exitCode = main3();
}

// craft-super-code/scripts/craft-handoff.mjs
var PASSTHROUGH_COMMANDS = /* @__PURE__ */ new Set(["generate", "validate", "resume", "clear"]);
var VALID_HOSTS = /* @__PURE__ */ new Set(["auto", "antigravity", "claude", "codex"]);
function readJsonQuiet(file) {
  if (!fs29.existsSync(file)) return null;
  try {
    return JSON.parse(fs29.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function collectMultiRepoSummary(root, repoNames) {
  return repoNames.map((name) => {
    const dir = path26.isAbsolute(name) ? name : path26.resolve(root, name);
    if (!fs29.existsSync(dir)) return { repo: name, exists: false, branch: "", head: "", dirty: 0, verify: "missing", coverage: "missing", review: "missing" };
    const git2 = (args) => {
      const r = spawnSync7("git", args, { cwd: dir, encoding: "utf8", timeout: 3e3, windowsHide: true });
      return r.status === 0 ? r.stdout.trim() : "";
    };
    const branch = git2(["branch", "--show-current"]);
    const head = git2(["rev-parse", "--short", "HEAD"]);
    const porcelain = git2(["status", "--porcelain"]);
    const dirty = porcelain ? porcelain.split(/\r?\n/u).filter((l) => l.length >= 4 && !/^(?:\.craft|\.super-code|\.tmp\/craft)\//u.test(l.slice(3).trim())).length : 0;
    const v = readJsonQuiet(findRuntimeFile(dir, "verify-last.json"));
    const c = readJsonQuiet(findRuntimeFile(dir, "coverage-last.json"));
    const rv = readJsonQuiet(findRuntimeFile(dir, "review-last.json"));
    return {
      repo: name,
      exists: true,
      branch,
      head,
      dirty,
      verify: v ? v.ok ? "PASS" : `FAIL(${v.exitCode})` : "none",
      coverage: c ? c.ok ? "PASS" : "FAIL" : "none",
      review: rv?.verdict || "none"
    };
  });
}
function parseRolloverArgs(argv) {
  const args = {
    root: process.cwd(),
    reason: "manual",
    host: "auto",
    fromSession: "",
    repos: [],
    title: "",
    model: "",
    tags: [],
    archiveSource: false,
    data: null,
    markdown: null,
    markdownFile: null,
    focus: "",
    skills: [],
    dryRun: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") args.root = argv[++i];
    else if (arg === "--workspace") args.workspace = argv[++i];
    else if (arg === "--status") args.status = argv[++i] || "invalid";
    else if (arg === "--accept") args.accept = argv[++i] || "invalid";
    else if (arg === "--reason") args.reason = argv[++i];
    else if (arg === "--host") args.host = argv[++i] || "";
    else if (arg === "--from-session") args.fromSession = argv[++i] || "";
    else if (arg === "--repos") args.repos = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--title") args.title = argv[++i];
    else if (arg === "--model") args.model = argv[++i];
    else if (arg === "--tags") args.tags = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--launch") args.launch = true;
    else if (arg === "--archive-source") args.archiveSource = true;
    else if (arg === "--data") args.data = argv[++i];
    else if (arg === "--markdown") args.markdown = argv[++i];
    else if (arg === "--markdown-file") args.markdownFile = argv[++i];
    else if (arg === "--focus") args.focus = argv[++i] || "";
    else if (arg === "--skills") args.skills = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!VALID_REASONS.includes(args.reason)) throw Error("Invalid --reason");
  if (!VALID_HOSTS.has(args.host)) throw new Error(`invalid --host: ${args.host}`);
  return args;
}
function buildRolloverPrompt(relPath, sourceSession = "") {
  const lines2 = [
    `\u8BF7\u5148\u8BFB\u53D6 ${relPath} \u4EA4\u63A5\u6E05\u5355\uFF0C\u6838\u5BF9\u5F53\u524D\u5206\u652F\u3001\u5DE5\u4F5C\u533A\u72B6\u6001\u548C\u5DF2\u9A8C\u8BC1\u4EA7\u7269\uFF0C\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u5DE5\u4F5C\u3002`
  ];
  if (sourceSession) {
    lines2.push(`\u6765\u6E90\u4F1A\u8BDD\u5F15\u7528\uFF1A${sourceSession}`);
  }
  lines2.push("\u4EA4\u63A5\u53EA\u4F5C\u53C2\u8003\uFF0C\u5148\u8BFB\u78C1\u76D8\u6700\u65B0\u6587\u4EF6\u548C git diff\uFF0C\u6838\u5BF9\u4EFB\u52A1\u3001HEAD\u3001\u79DF\u7EA6\u4E0E\u6388\u6743\u3002\u65E7\u9A8C\u8BC1\u7ED3\u679C\u4E0D\u4EE3\u8868\u5F53\u524D\u5DEE\u5F02\u5DF2\u901A\u8FC7\u3002\u65E0\u51B2\u7A81\u518D\u6309\u4E0B\u4E00\u6B65\uFF08Next\uFF09\u63A8\u8FDB\u3002");
  return lines2.join("\n");
}
function shellQuoteSingle(text2) {
  return `'${String(text2).replace(/'/gu, `'"'"'`)}'`;
}
function buildResumeCommands(promptText, model = "") {
  const oneLine = promptText.replace(/\n+/gu, " ");
  const quoted = shellQuoteSingle(oneLine);
  const agModel = model ? ` --model ${shellQuoteSingle(model)}` : "";
  const clModel = model ? ` --model ${shellQuoteSingle(model)}` : "";
  const cxModel = model ? ` -m ${shellQuoteSingle(model)}` : "";
  return {
    antigravity: `agy${agModel} -i ${quoted}`,
    claude: `claude${clModel} ${quoted}`,
    codex: `codex${cxModel} ${quoted}`
  };
}
function buildRichMarkdownHandoff({ root, snapshot, multiRepo, focus, skills, markdown }) {
  const sanitizer = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const headerLines = [
    "# \u4F1A\u8BDD\u4EA4\u63A5\u6E05\u5355",
    "",
    `> **\u751F\u6210\u65F6\u95F4**\uFF1A${nowIso}\uFF08\u672C\u5730\u5FEB\u7167\u4EC5\u53CD\u6620\u751F\u6210\u65F6\u523B\u72B6\u6001\uFF1B\u78C1\u76D8\u4EE3\u7801\u3001\u5206\u652F\u6216\u9A8C\u8BC1\u7ED3\u679C\u53EF\u80FD\u5DF2\u53D8\u5316\uFF0C\u52A8\u624B\u524D\u8BF7\u5148\u6838\u5BF9 \`git status\` / \`git diff\` \u4E0E\u6700\u65B0\u6587\u4EF6\u3002\uFF09`,
    `- **\u5DE5\u4F5C\u533A**\uFF1A\`${root}\` | **\u5206\u652F**\uFF1A\`${snapshot.branch}\` | **HEAD**\uFF1A\`${snapshot.head}\` | **\u6A21\u5F0F**\uFF1A\`${snapshot.mode}\``
  ];
  if (multiRepo.length > 0) {
    headerLines.push(`- **\u591A\u4ED3\u72B6\u6001**\uFF1A${multiRepo.map((r) => `\`${r.repo}\`(${r.branch || "?"}@${r.head || "?"}, dirty=${r.dirty}, verify=${r.verify}, cov=${r.coverage}, review=${r.review})`).join("\uFF1B")}`);
  }
  if (focus) headerLines.push(`- **\u4E0B\u8F6E\u805A\u7126**\uFF1A${sanitizer.text(focus).trim()}`);
  if (skills.length > 0) headerLines.push(`- **\u5EFA\u8BAE\u6280\u80FD**\uFF1A${skills.map((s) => `\`${s}\``).join("\u3001")}`);
  const body = sanitizer.text(String(markdown || "")).trim();
  if (!body) throw Error("Markdown handoff body is empty");
  if (body.length > 32e3) throw Error("Markdown handoff exceeds 32000 chars; reference files/commits instead of pasting raw code");
  return `${headerLines.join("\n")}

${body}
`;
}
async function runRollover(options, deps = {}) {
  const started = performance.now();
  const root = path26.resolve(options.root);
  const env = deps.env || process.env;
  const fetchFn = deps.fetch || fetch;
  const hostPref = options.host || "auto";
  const multiRepo = Array.isArray(options.repos) && options.repos.length > 0 ? collectMultiRepoSummary(root, options.repos) : [];
  if (!fs29.existsSync(root) || !fs29.statSync(root).isDirectory()) {
    return { exitCode: 2, ok: false, message: "Invalid workspace" };
  }
  let targetHost = hostPref;
  if (targetHost === "auto") {
    targetHost = "claude";
    if (env.ANTIGRAVITY_CONVERSATION_ID || env.ANTIGRAVITY_LS_ADDRESS) targetHost = "antigravity";
    if (env.CODEX_THREAD_ID) targetHost = "codex";
  }
  const sourceSession = options.fromSession || env.SC_SESSION_ID || { codex: env.CODEX_THREAD_ID, claude: env.CLAUDE_SESSION_ID, antigravity: env.ANTIGRAVITY_CONVERSATION_ID }[targetHost] || "";
  if (!/^[a-zA-Z0-9_.:-]{0,128}$/u.test(sourceSession)) throw Error("Invalid session ID");
  if (options.status) return ticketStatus(env, options.status);
  if (options.accept) {
    if (options.dryRun || options.brief) throw Error("Invalid accept mode");
    return accept(env, options.accept, root, sourceSession, targetHost);
  }
  const data = JSON.parse(options.data || "{}");
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Expected --data JSON object");
  const list = (value) => value == null ? [] : [value].flat();
  if (data.done || data.completed || data.verified) {
    data.done = [...list(data.done ?? data.completed), ...list(data.verified)];
  }
  if (options.focus && !data.focus) data.focus = [options.focus];
  if (options.skills?.length && !data.skills) data.skills = options.skills;
  data.decided ??= data.decisions;
  data.dead_ends ??= data.deadEnds;
  if (data.generated_at && Number.isNaN(Date.parse(data.generated_at))) throw Error("Invalid generated_at");
  const snapshot = collectSnapshot(root);
  const state = readTaskState(root, { taskId: env.SC_TASK_ID });
  if (options.brief && !sourceSession) throw Error("Brief requires --from-session ID");
  const taskId = currentTaskId(root, snapshot.branch);
  const managed = taskId && registry(root).find((t) => t.taskId === taskId);
  if (managed?.lease) {
    if (!sourceSession) throw Error("Managed lease requires --from-session ID");
    checkOwner(root, sourceSession);
  }
  const rawMarkdown = options.markdownFile ? fs29.readFileSync(path26.resolve(root, options.markdownFile), "utf8") : options.markdown;
  let content;
  let briefPath;
  if (rawMarkdown) {
    content = buildRichMarkdownHandoff({
      root,
      snapshot,
      multiRepo,
      focus: options.focus || (Array.isArray(data.focus) ? data.focus[0] : data.focus) || "",
      skills: options.skills?.length ? options.skills : list(data.skills),
      markdown: rawMarkdown
    });
    briefPath = null;
  } else {
    const briefRes = updateBrief({
      root,
      session: sourceSession,
      env,
      state,
      snapshot,
      managed,
      data,
      save: options.brief && Boolean(options.data) && !options.dryRun
    });
    content = briefRes.content;
    briefPath = briefRes.file;
    if (multiRepo.length > 0 && !options.brief) {
      const repoLine = multiRepo.map((r) => `- ${r.repo}: branch=${r.branch || "?"} head=${r.head || "?"} dirty=${r.dirty} verify=${r.verify} cov=${r.coverage} review=${r.review}`).join("\n");
      content = `${content}
## \u591A\u4ED3\u72B6\u6001
${repoLine}
`;
    }
  }
  if (options.brief) return { exitCode: 0, ok: true, content, briefPath };
  const workspaceRoot = fs29.realpathSync(options.workspace || sessionWorkspace(env, sourceSession, root));
  const activeRoot = fs29.realpathSync(root);
  const roots = fs29.existsSync(path26.join(root, ".git")) ? [root] : [];
  for (const name of options.repos || []) roots.push(path26.resolve(root, name));
  const repositories = options.dryRun ? [] : inventory(roots, sourceSession);
  const scope = digest(JSON.stringify([workspaceRoot, activeRoot, taskId, state.taskId, sourceSession])).slice(0, 24);
  const ticket = randomUUID4();
  const handoffDir = path26.join(resolveProjectAnchor(workspaceRoot).worktreeDir, "handoff", scope);
  const relPath = rolloverPath(workspaceRoot, path26.join(handoffDir, `${ticket}.md`));
  const hasLease = Boolean(managed?.lease || repositories.some((r) => r.taskId));
  const promptText = hasLease ? buildRolloverPrompt(relPath, sourceSession) + `
\u5148\u53EA\u8BFB\u68C0\u67E5\u3002\u4F7F\u7528 craft-rollover \u5728\u539F\u5DE5\u4F5C\u533A\u6267\u884C craft-handoff.mjs rollover --accept ${ticket} --from-session \u65B0\u4F1A\u8BDD\u5B9E\u9645ID --json\u3002\u6210\u529F\u540E\u6309\u8FD4\u56DE\u7684 activeRoot \u548C repositories \u590D\u6838\u5E76\u7EE7\u7EED\uFF0C\u5931\u8D25\u505C\u6B62\u5199\u5165\u3002\u4EA4\u63A5\u4E0D\u589E\u52A0\u6388\u6743\u3002` : buildRolloverPrompt(relPath, sourceSession);
  const resumeCommands = buildResumeCommands(promptText, options.model);
  const prefix = "cd " + shellQuoteSingle(workspaceRoot) + " && SC_HANDOFF_FILE=" + shellQuoteSingle(relPath) + " ";
  for (const key of Object.keys(resumeCommands)) resumeCommands[key] = prefix + resumeCommands[key];
  const title = options.title || `Handoff rollover (${path26.basename(root)})`;
  const lsAddress = env.ANTIGRAVITY_LS_ADDRESS || "";
  const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN || "";
  const projectId = env.ANTIGRAVITY_PROJECT_ID || "";
  const antigravityReady = Boolean(lsAddress && csrfToken);
  if (options.dryRun) {
    recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "dry_run", antigravity_ready: antigravityReady, repos: multiRepo.length } }, { env });
    return { exitCode: 0, ok: true, mode: "dry_run", handoffPath: relPath, sourceSession, title, prompt: promptText, antigravityReady, resumeCommands, ...multiRepo.length > 0 ? { multiRepo } : {} };
  }
  fs29.mkdirSync(handoffDir, { recursive: true, mode: 448 });
  const file = relPath;
  atomic(file, content);
  if (fs29.readFileSync(file, "utf8") !== content) throw Error("Handoff readback failed");
  const context = { title, workspaceRoot, activeRoot, repositories, ticket };
  issue(env, ticket, { ...context, sourceSession, handoffPath: relPath, hash: digest(content) });
  if (options.launch && targetHost === "antigravity" && antigravityReady && !taskId && !repositories.some((r) => r.taskId)) {
    const mergedTags = [.../* @__PURE__ */ new Set(["handoff-rollover", ...Array.isArray(options.tags) ? options.tags : []])];
    const body = {
      title,
      tags: mergedTags,
      prompt: [{ text: promptText }],
      ...projectId ? { projectId } : {},
      ...options.model ? { model: options.model } : {}
    };
    try {
      const res = await fetchFn(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrfToken
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const response = await res.json();
      const conversationId = response?.conversation?.id || response?.conversation?.conversationId || "";
      if (!conversationId) throw Error("Missing conversation ID");
      const conversationLink = `conversation://${conversationId}`;
      let sourceArchived = false;
      if (options.archiveSource && sourceSession) {
        try {
          const arch = await fetchFn(`http://${lsAddress}/product.v1.ConversationService/UpdateConversation`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "x-antigravity-csrf-token": csrfToken
            },
            body: JSON.stringify({ conversationId: sourceSession, annotations: { archived: true, tags: ["rolled-over"] } })
          });
          sourceArchived = Boolean(arch?.ok);
        } catch {
          sourceArchived = false;
        }
      }
      recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: "antigravity", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "antigravity_created", conversation_id: conversationId, source_archived: sourceArchived } }, { env });
      return { exitCode: 0, ok: true, mode: "antigravity_created", ...context, handoffPath: relPath, sourceSession, sourceArchived, conversationId, conversationLink, prompt: promptText, resumeCommands };
    } catch (err) {
      const fallbackReason = err instanceof Error ? err.message : String(err);
      recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: "antigravity", outcome: "skipped", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "manual_resume", fallback: fallbackReason } }, { env });
      return { exitCode: 0, ok: true, mode: "manual_resume", ...context, targetHost, command: resumeCommands[targetHost], handoffPath: relPath, sourceSession, fallbackReason, prompt: promptText, resumeCommands };
    }
  }
  recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: targetHost, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "manual_resume", target_host: targetHost } }, { env });
  return {
    exitCode: 0,
    ok: true,
    mode: "manual_resume",
    ...context,
    targetHost,
    command: resumeCommands[targetHost],
    handoffPath: relPath,
    sourceSession,
    prompt: promptText,
    resumeCommands
  };
}
async function main4(argv = process.argv.slice(2), deps = {}) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    process.stdout.write("Usage: craft-handoff <generate|validate|resume|clear|brief|rollover> [--root DIR] [--workspace DIR] [--accept TICKET|--status TICKET] [--reason REASON] [--host auto|antigravity|claude|codex] [--from-session ID] [--title TEXT] [--model MODEL] [--data JSON] [--launch] [--dry-run] [--json]\n");
    return 0;
  }
  if (PASSTHROUGH_COMMANDS.has(cmd)) {
    return main3(argv);
  }
  if (cmd !== "rollover" && cmd !== "brief") {
    process.stderr.write(`craft-handoff: unknown command: ${cmd}
`);
    return 2;
  }
  let options;
  try {
    options = parseRolloverArgs(rest);
    options.brief = cmd === "brief";
  } catch (err) {
    process.stderr.write(`craft-handoff: ${err.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-handoff rollover [--root DIR] [--workspace DIR] [--accept TICKET|--status TICKET] [--reason manual] [--host auto|antigravity|claude|codex] [--from-session ID] [--title TEXT] [--model MODEL] [--data JSON] [--launch] [--dry-run] [--json]\n");
    return 0;
  }
  let result;
  try {
    result = await runRollover(options, deps);
  } catch (error) {
    result = { exitCode: 2, ok: false, message: error.message };
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  } else if (!result.ok) {
    process.stderr.write(result.message + "\n");
  } else if (options.accept || options.status) {
    process.stdout.write(JSON.stringify(result) + "\n");
  } else if (options.brief) {
    process.stdout.write(result.content);
  } else if (result.mode === "antigravity_created") {
    process.stdout.write(`ROLLOVER_STARTED | conversation=${result.conversationId} | handoff=${result.handoffPath}
`);
  } else {
    const cmdLine = result.command ? `
Run: ${result.command}` : "";
    process.stdout.write(`ROLLOVER_READY | mode=${result.mode} | handoff=${result.handoffPath}${cmdLine}
${result.prompt}
`);
  }
  return result.exitCode;
}
var invokedDirectly3 = Boolean(process.argv[1]) && fs29.existsSync(process.argv[1]) && fs29.realpathSync(process.argv[1]) === fileURLToPath5(import.meta.url) && path26.basename(process.argv[1]) === "craft-handoff.mjs";
if (invokedDirectly3) {
  process.exitCode = await main4();
}
export {
  buildResumeCommands,
  buildRolloverPrompt,
  collectMultiRepoSummary,
  main4 as main,
  parseRolloverArgs,
  runRollover
};
