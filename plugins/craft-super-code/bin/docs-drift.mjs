#!/usr/bin/env node

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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

// craft-super-code/scripts/lib/project-policy.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { createHash as createHash2 } from "node:crypto";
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
  const file = path2.join(root, ".super-code", "policy.json");
  const raw = fs2.existsSync(file) ? fs2.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest = createHash2("sha256").update(raw).digest("hex");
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
    adr: fs2.existsSync(path2.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path2.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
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
    git,
    verify,
    authoritative,
    digest,
    invalid,
    scope: "repository-diff",
    riskPolicy,
    testStrategy
  };
}

// craft-super-code/scripts/lib/document-impact.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { execFileSync } from "node:child_process";
var rules = [
  [/domain|business|rules?|workflow|pricing|payment|业务|行为/i, ["domain", "requirements", "testing"]],
  [/(?:^|[^a-z])api(?:[^a-z]|$)|contract|openapi|event|\.proto$|接口|事件/i, ["contracts"]],
  [/schema|migration|\.sql$|数据结构/i, ["contracts", "data", "runbooks"]],
  [/architecture|module|架构|决策/i, ["architecture", "adr"]],
  [/docker|deploy|cron|monitor|发布|监控/i, ["runbooks"]],
  [/package\.json|pom\.xml|pyproject|build|构建/i, ["README.md", "AGENTS.md"]],
  [/bugfix|修复|缺陷/i, ["testing", "runbooks"]],
  [/refactor|重构/i, ["architecture"]]
];
function documentImpact(files, goal = "") {
  const sources = files.filter((f) => !/\.(?:mdx?|txt|rst|adoc|css|scss)$|(?:^|\/)(?:tests?|__tests__)\/|[.-]test\./i.test(f));
  const targets = /* @__PURE__ */ new Set();
  for (const file of sources) {
    for (const [pattern, keys] of rules) if (pattern.test(file) || pattern.test(goal)) keys.forEach((k) => targets.add(k));
  }
  return { sources, targets: [...targets] };
}
function substantive(root, file, base) {
  const normalize = (text) => text.replace(/^\s*(?:\*\*)?(?:last verified|updated|最后验证|更新时间)[:：].*$/gim, "").replace(/\s+/g, "");
  const current = normalize(fs3.readFileSync(path3.join(root, file), "utf8"));
  if (current.length < 4) return false;
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const ref = base || "HEAD";
  if (!git("ls-tree", "-z", ref, "--", file)) return true;
  return current !== normalize(git("show", ref + ":" + file));
}
function relevantDocument(file, impact, paths, authoritative = []) {
  const required = impact.targets.filter((key) => authoritative.includes(key));
  if (!impact.targets.length || file === "README.md" && !required.length) return true;
  return (required.length ? required : impact.targets).some((key) => {
    const dir = paths?.[key] || key;
    return file === dir || file.startsWith(dir + "/");
  });
}
function missingDocuments(files, impact, paths, authoritative = []) {
  return impact.targets.filter((key) => authoritative.includes(key) && !files.some((file) => relevantDocument(file, impact, paths, [key])));
}

// craft-super-code/scripts/docs-drift.mjs
import fs5 from "node:fs";
import path5 from "node:path";

// craft-super-code/scripts/lib/quality.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import fs4 from "node:fs";
import path4 from "node:path";
function walkFiles(root, options = {}) {
  const ignore = /* @__PURE__ */ new Set([".git", "node_modules", ".craft_data", "dist", "build", ".venv", "__pycache__"]);
  const files = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs4.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (ignore.has(entry.name)) continue;
      const full = path4.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  return files;
}
function relativePath(root, file) {
  return path4.relative(root, file).split(path4.sep).join("/");
}
function ageDays(iso, now = Date.now()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return (now - time) / 864e5;
}

// craft-super-code/scripts/docs-drift.mjs
var UsageError = class extends Error {
};
var STATUS_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Status:(?:\*\*)?\s*(current|stale|superseded)\b/im;
var VERIFIED_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Last verified:(?:\*\*)?\s*(\d{4}-\d{2}-\d{2})\b/im;
var OWNER_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Owner:(?:\*\*)?\s*([^\n]+)/im;
var LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;
function usage() {
  return `docs-drift.mjs \u2014 broken links, stale verification, missing ownership

Usage:
  node scripts/docs-drift.mjs [options]

Options:
  --root DIR        Project root (default: current directory)
  --max-age-days N  Stale threshold for Last verified (default: 90)
  --strict          Fail on broken links and stale documents
  --json            Print JSON
  --help            Show this help

Exit codes: 0 pass, 1 errors (or stale with --strict), 2 usage/IO.`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), maxAgeDays: 90, strict: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--max-age-days": {
        const value = Number(argv[++i]);
        if (!Number.isInteger(value) || value < 1) throw new UsageError("--max-age-days must be >= 1");
        args.maxAgeDays = value;
        break;
      }
      case "--strict":
        args.strict = true;
        break;
      case "--json":
        args.json = true;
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
  return args;
}
function isMarkdown(file) {
  return path5.extname(file).toLowerCase() === ".md";
}
function isExemptLinkTarget(target) {
  const value = String(target).trim();
  return !value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || /[<>{}*]/.test(value);
}
function checkLinks(root, file, text) {
  const findings = [];
  const dir = path5.dirname(path5.join(root, file));
  for (const match of text.matchAll(LINK_RE)) {
    const raw = match[1].split("#")[0].trim();
    if (isExemptLinkTarget(raw)) continue;
    const target = path5.resolve(dir, raw);
    if (!fs5.existsSync(target)) {
      findings.push({ kind: "broken-link", file, target: raw });
    }
  }
  return findings;
}
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`docs-drift: ${err.message}
`);
      console.error(usage());
      process.exit(2);
    }
    throw err;
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const root = path5.resolve(options.root);
  const { docs, authoritative } = projectPolicy(root);
  const fp = computeTargetFingerprint(root);
  const impact = documentImpact(fp.files);
  const files = walkFiles(root).filter((file) => isMarkdown(file)).map((file) => relativePath(root, file)).filter((file) => file === "CONTEXT.md" || file === "CONSTRAINTS.md" || file === "DOD.md" || file.startsWith("docs/") || ["AGENTS.md", "README.md"].includes(file) || Object.values(docs).some((dir) => file.startsWith(dir + "/")));
  const findings = [];
  for (const file of files) {
    const text = fs5.readFileSync(path5.join(root, file), "utf8");
    const head = text.split(/\r?\n/).slice(0, 40).join("\n");
    const status = head.match(STATUS_RE);
    const verified = head.match(VERIFIED_RE);
    const owner = head.match(OWNER_RE);
    for (const link of text.matchAll(LINK_RE)) {
      const raw = link[1].split("#")[0].trim();
      if (isExemptLinkTarget(raw)) continue;
      const target = path5.relative(root, path5.resolve(root, path5.dirname(file), raw));
      if (impact.sources.includes(target) && !fp.files.includes(file)) {
        findings.push({ kind: "source-changed", file, target, severity: "error" });
      }
    }
    if (["README.md", "AGENTS.md"].includes(file)) {
      findings.push(...checkLinks(root, file, text).map((f) => ({ ...f, severity: "error" })));
      continue;
    }
    if (!status) findings.push({ kind: "missing-status", severity: "warning", file });
    if (!owner) findings.push({ kind: "missing-owner", severity: "warning", file });
    if (!verified) {
      findings.push({ kind: "missing-last-verified", severity: "warning", file });
    } else {
      const age = ageDays(`${verified[1]}T00:00:00Z`);
      if (age !== null && age > options.maxAgeDays) {
        findings.push({ kind: "stale", severity: "warning", file, last_verified: verified[1], age_days: Math.round(age) });
      }
    }
    findings.push(...checkLinks(root, file, text).map((finding) => ({ ...finding, severity: "error" })));
  }
  const changedDocs = files.filter((f) => fp.files.includes(f) && relevantDocument(f, impact, docs, authoritative));
  const updated = fp.ok ? changedDocs.filter((file) => substantive(root, file, fp.baseSha)) : [];
  const missing = missingDocuments(updated, impact, docs, authoritative);
  const required = impact.targets.some((k) => ["domain", "contracts"].includes(k));
  if (fp.ok && (missing.length || required && !updated.length))
    findings.push({ kind: "missing-document-update", missing, file: impact.sources.join(", "), severity: "error" });
  const errors = findings.filter((finding) => finding.severity === "error");
  const stale = findings.filter((finding) => finding.kind === "stale");
  const warnings = findings.filter((finding) => finding.severity === "warning");
  const ok = errors.length === 0 && (!options.strict || stale.length === 0);
  const report = {
    schema: "super-code.docs-drift.v1",
    root,
    impact,
    updated,
    maintenance: !fp.ok ? "unknown" : errors.length ? "pending" : updated.length ? "updated-needs-review" : impact.sources.length ? "unknown" : "no-code-change",
    scanned: files.length,
    findings,
    summary: { errors: errors.length, stale: stale.length, warnings: warnings.length },
    ok
  };
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`docs-drift: ${files.length} markdown file(s)`);
    for (const finding of findings) {
      const detail = finding.target ? ` -> ${finding.target}` : finding.last_verified ? ` (${finding.last_verified}, ${finding.age_days}d)` : "";
      console.log(`  ${finding.severity.toUpperCase().padEnd(7)} ${finding.kind.padEnd(20)} ${finding.file}${detail}`);
    }
    console.log(`Summary: ${errors.length} error(s), ${stale.length} stale, ${warnings.length} warning(s) \u2014 ${ok ? "PASS" : "FAIL"}`);
  }
  process.exitCode = ok ? 0 : 1;
}
try {
  main();
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`docs-drift: ${err.message}
`);
    console.error(usage());
    process.exit(2);
  }
  console.error(`docs-drift: unexpected error: ${err && err.stack ? err.stack : err}`);
  process.exit(2);
}
