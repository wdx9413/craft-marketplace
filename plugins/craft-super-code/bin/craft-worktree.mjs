#!/usr/bin/env node

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
  const abs = path.resolve(p || process.cwd());
  try {
    return fs.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text2, len = 8) {
  return createHash("sha256").update(String(text2)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path.join(options.homeDir || os.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path.dirname(preferred);
        fs.accessSync(parent, fs.constants.W_OK | fs.constants.X_OK);
        return path.join(fs.realpathSync(parent), path.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs.realpathSync(preferred);
  const fallback = path.join(os.tmpdir(), "craft-data");
  try {
    fs.mkdirSync(fallback, { recursive: true });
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
  const res = spawnSync("git", ["-C", cwd, "rev-parse", "--git-common-dir", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  const lines = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const commonRaw = lines[0];
  const topRaw = lines[1];
  const commonDir = safeRealpath(path.isAbsolute(commonRaw) ? commonRaw : path.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path.basename(commonDir) === ".git" ? path.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs.existsSync(path.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs.existsSync(path.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path.sep) || path.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path.join(dataRoot, "global", "knowledge"),
      envFile: path.join(dir, "env.json"),
      projectMetaFile: path.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path.join(dir, "tmp"),
      codeIndexDb: path.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path.join(dataRoot, "projects", slug);
    const worktreeDir = path.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path.join(projectDir, "knowledge"),
      envFile: path.join(projectDir, "env.json"),
      projectMetaFile: path.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path.join(worktreeDir, "tmp"),
      codeIndexDb: path.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path.join(dataRoot, "projects", slug);
    const worktreeDir = path.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path.join(projectDir, "knowledge"),
      envFile: path.join(projectDir, "env.json"),
      projectMetaFile: path.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path.join(worktreeDir, "tmp"),
      codeIndexDb: path.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}
function cleanupWorktreeSlot(repoRoot, worktreePath, options = {}) {
  const anchor = resolveProjectAnchor(repoRoot, options);
  if (anchor.kind !== "repository") return false;
  const wtHash = sha(safeRealpath(worktreePath), 12);
  const slot = path.join(anchor.projectDir, "worktrees", wtHash);
  if (!fs.existsSync(slot)) return false;
  fs.rmSync(slot, { recursive: true, force: true, maxRetries: 5 });
  return true;
}

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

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
function parseSimpleYaml(text2) {
  const lines = text2.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
var CSC_BRANCH_RE = /^(?:feat|fix|hotfix|refactor|docs|chore)\/csc-/u;
function runGit(repoRoot, args, timeout = 5e3) {
  const res = spawnSync2("git", args, {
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
    const st = fs2.lstatSync(filePath);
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
  const repoScope = `repo/${path2.basename(path2.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os2.homedir();
  const roots = [
    path2.join(homeDir, ".craft-context"),
    path2.join(repoRoot, ".craft", "context", "team"),
    path2.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path2.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs2.readFileSync(indexPath, "utf8");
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
        const notePath = path2.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs2.readFileSync(notePath, "utf8")}`;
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
    const parsed = parseSimpleYaml(fs2.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
    throw Error("Cannot read Git topology config");
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path2.resolve(repoRoot);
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
        for (const target2 of normalizeStringList(flow?.promote) ?? []) protectedSet.add(target2);
      }
      workflowOverrides = { ...workflowOverrides, ...layer.workflows };
    }
  };
  applyLayer("craft-ctx", loadTopologyFromCraftContext(absRoot, options));
  const shared = (dir, file, label) => {
    const config = readGitConfigLayer(path2.join(dir, file));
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
  if (primary && fs2.existsSync(primary) && canon(primary) !== canon(absRoot)) {
    shared(primary, "craft-branches.yaml", "primary/craft-branches.yaml");
    shared(primary, ".craft/config.yaml", "primary/.craft/config.yaml");
  }
  shared(absRoot, "craft-branches.yaml", "craft-branches.yaml");
  applyLayer(".craft/config.yaml", readGitConfigLayer(path2.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path2.join(absRoot, ".craft", "config.local.yaml")));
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
function readWorktreeMetadata(repoRoot) {
  const metaPath = path2.join(repoRoot, ".craft", "tmp", "worktrees.json");
  if (!isRegularNonSymlinkFile(metaPath)) return {};
  try {
    const data = JSON.parse(fs2.readFileSync(metaPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
function getMergedBranches(repoRoot, mainBranch) {
  const merged = /* @__PURE__ */ new Set();
  if (!mainBranch) return merged;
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
  const absRoot = path2.resolve(repoRoot);
  const config = options.config ?? loadGitTopologyConfig(absRoot, options);
  const wtRes = runGit(absRoot, ["worktree", "list", "--porcelain", "-z"]);
  if (!wtRes.ok || !wtRes.stdout) {
    return { isGitRepo: false, config, currentBranch: null, worktrees: [] };
  }
  const blocks = wtRes.stdout.split(/\0\0+/u).filter((b) => b.trim());
  const summaryOnly = options.summaryOnly === true;
  const needSecondaryGit = !summaryOnly || blocks.length > 1;
  const curRes = needSecondaryGit ? runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]) : { ok: false, stdout: "" };
  let currentBranch = curRes.ok && curRes.stdout !== "HEAD" ? curRes.stdout : null;
  const mergedSet = needSecondaryGit ? getMergedBranches(absRoot, config.mainBranch) : /* @__PURE__ */ new Set();
  const meta = Object.assign(/* @__PURE__ */ Object.create(null), readWorktreeMetadata(absRoot));
  for (const task of registry(absRoot)) if (!task.archivedAt) meta[task.branch] = task;
  const absRootReal = fs2.existsSync(absRoot) ? canon(absRoot) : absRoot;
  const worktrees = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch = null;
    let detached = false;
    let bare = false;
    for (const line of block.split("\0")) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 12);
      else if (line.startsWith("branch refs/heads/")) branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "detached") detached = true;
      else if (line === "bare") bare = true;
    }
    if (!wtPath || bare) continue;
    const wtReal = fs2.existsSync(wtPath) ? canon(wtPath) : wtPath;
    if (currentBranch === null && wtReal === absRootReal && branch) currentBranch = branch;
    const isMainWorktree = block === blocks[0];
    const isMainBranch = branch === config.mainBranch;
    const isEnvBranch = !isMainBranch && protectedBranch(config, branch);
    const isCscBranch = Boolean(branch && CSC_BRANCH_RE.test(branch));
    const inspectWt = !(summaryOnly && isMainWorktree);
    const metaEntry = branch ? meta[branch] : void 0;
    const mergedToMain = Boolean(branch && !isMainBranch && !isEnvBranch && mergedSet.has(branch));
    const stRes = inspectWt && fs2.existsSync(wtPath) ? runGit(wtPath, ["status", "--porcelain"]) : { ok: fs2.existsSync(wtPath), stdout: "" };
    const dirtyCount = inspectWt && stRes.ok && stRes.stdout ? stRes.stdout.split(/\r?\n/u).filter((l) => l.trim()).length : 0;
    const needLog = inspectWt && (!summaryOnly || !mergedToMain && !metaEntry?.topic);
    const logRes = needLog && fs2.existsSync(wtPath) ? runGit(wtPath, ["log", "-1", "--format=%s"]) : { ok: false, stdout: "" };
    const lastSubject = logRes.ok ? logRes.stdout : "";
    const cleanupEligible = Boolean(
      branch && stRes.ok && wtReal !== absRootReal && !isMainWorktree && !isMainBranch && !isEnvBranch && mergedToMain && dirtyCount === 0
    );
    worktrees.push({
      path: wtReal,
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
      taskId: metaEntry?.taskId,
      updatedAt: metaEntry?.updatedAt,
      available: stRes.ok,
      demandType: metaEntry?.demandType || "",
      mergedToMain,
      cleanupEligible
    });
  }
  return { isGitRepo: true, config, currentBranch, worktrees };
}
function tokenizeTopic(text2) {
  return [...new Set(
    String(text2 || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, " ").split(/\s+/u).filter((w) => w.length >= 2 && !["feat", "fix", "csc", "hotfix", "docs", "refactor"].includes(w))
  )];
}
function slugifyTopic(topic) {
  const slug = String(topic || "").toLowerCase().replace(/[^a-z0-9\p{Script=Han}]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40);
  return slug || "task";
}
function resolveBranchDecision(repoRoot, options = {}) {
  const absRoot = path2.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, currentBranch, worktrees } = state;
  const demandType = String(options.demandType || "feature").toLowerCase();
  const workflow = config.workflows[demandType] || config.workflows.feature;
  const topic = String(options.topic || "").trim();
  const specifiedBranch = String(options.branch || "").trim();
  const group = String(options.group || "").trim();
  let policyIsolation = "";
  try {
    const policyPath = path2.join(absRoot, ".super-code", "policy.json");
    if (fs2.existsSync(policyPath)) {
      const parsedPolicy = JSON.parse(fs2.readFileSync(policyPath, "utf8"));
      if (typeof parsedPolicy?.git?.isolation === "string") policyIsolation = parsedPolicy.git.isolation;
    }
  } catch {
  }
  const rawIsolation = String(options.isolation || process.env.SC_GIT_ISOLATION || policyIsolation || config.isolation || "auto").trim().toLowerCase();
  const isolation = ["auto", "branch", "worktree"].includes(rawIsolation) ? rawIsolation : "auto";
  if (!specifiedBranch && group) {
    const normalizedGroupBranch = /^(?:feat|fix|hotfix|refactor|docs)\//u.test(group) ? group : `${workflow.prefix.replace(/csc-$/u, "")}${slugifyTopic(group)}`;
    const existingWt = worktrees.find((w) => w.branch === normalizedGroupBranch || w.branch && w.branch.endsWith(`-${slugifyTopic(group)}`));
    if (existingWt) {
      return {
        action: existingWt.branch === currentBranch ? "reuse_current" : "reuse_existing_worktree",
        branch: existingWt.branch,
        worktreePath: existingWt.path,
        group,
        isolation,
        workflow,
        config,
        reason: `\u95EE\u9898\u7EC4 ${group} \u547D\u4E2D\u5DF2\u6709\u5206\u652F/worktree\uFF08${existingWt.branch}\uFF09\uFF0C\u76F4\u63A5\u590D\u7528\u4FDD\u6301\u540C\u5206\u652F\u5BF9\u9F50`
      };
    }
    const localRef = runGit(absRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${normalizedGroupBranch}`]);
    if (localRef.ok || isolation === "branch") {
      return {
        action: "checkout_branch",
        branch: normalizedGroupBranch,
        baseBranch: workflow.base,
        worktreePath: absRoot,
        group,
        isolation,
        workflow,
        config,
        reason: localRef.ok ? `\u95EE\u9898\u7EC4 ${group} \u547D\u4E2D\u5DF2\u6709\u672C\u5730\u5206\u652F ${normalizedGroupBranch}\uFF0C\u76F4\u63A5\u5207\u5206\u652F\u590D\u7528` : `\u95EE\u9898\u7EC4 ${group} \u6309\u7EAF\u5206\u652F\u6A21\u5F0F\uFF08isolation=branch\uFF09\u5728\u5F53\u524D\u76EE\u5F55\u4F7F\u7528\u7EDF\u4E00\u5206\u652F ${normalizedGroupBranch}`
      };
    }
    return {
      action: "create_worktree",
      branch: normalizedGroupBranch,
      baseBranch: workflow.base,
      worktreePath: path2.join(path2.resolve(absRoot, config.worktreeRoot), slugifyTopic(group)),
      promoteChain: workflow.promote,
      group,
      isolation,
      workflow,
      config,
      reason: `\u95EE\u9898\u7EC4 ${group} \u65B0\u5EFA\u7EDF\u4E00\u5206\u652F ${normalizedGroupBranch}\uFF08\u540C\u7EC4\u591A\u5B50\u4ED3\u590D\u7528\u540C\u4E00\u5206\u652F\u540D\uFF09`
    };
  }
  if (!specifiedBranch && options.ticket) {
    const tasks = registry(absRoot).filter((t) => !t.archivedAt && t.ticket === options.ticket);
    if (tasks.length === 1) return resolveBranchDecision(repoRoot, { ...options, branch: tasks[0].branch });
    if (tasks.length > 1) return { action: "choose", candidates: tasks.map((t) => t.branch), reason: "Multiple tasks for ticket" };
  }
  if (specifiedBranch) {
    const existing = worktrees.find((w) => w.branch === specifiedBranch);
    return {
      action: "use_specified",
      branch: specifiedBranch,
      worktreePath: existing ? existing.path : absRoot,
      workflow,
      config,
      reason: `\u9075\u5FAA\u7528\u6237\u663E\u5F0F\u6307\u5B9A\u5206\u652F ${specifiedBranch}`
    };
  }
  if (!config.mainBranch && !CSC_BRANCH_RE.test(currentBranch)) {
    return { action: "choose", candidates: [], reason: "Configure git.branchRoles.trunk.branch" };
  }
  const onFeatureBranch = currentBranch && !protectedBranch(config, currentBranch);
  if (onFeatureBranch && config.reuseCurrentFeatureBranch) {
    const curWt = worktrees.find((w) => w.branch === currentBranch);
    return {
      action: "reuse_current",
      branch: currentBranch,
      worktreePath: curWt ? curWt.path : absRoot,
      workflow,
      config,
      reason: `\u5F53\u524D\u5DF2\u4F4D\u4E8E\u5F00\u53D1\u5206\u652F ${currentBranch}\uFF0C\u76F4\u63A5\u590D\u7528\uFF0C\u4E0D\u518D\u5D4C\u5957\u5207\u65B0 feat/csc-* \u5206\u652F`
    };
  }
  if (topic) {
    const topicSlug = slugifyTopic(topic);
    const topicTokens = tokenizeTopic(topic);
    let best = null;
    const matches = [];
    let bestScore = 0;
    for (const wt of worktrees) {
      if (!wt.branch || wt.isMainBranch || wt.isEnvBranch || wt.mergedToMain && !wt.dirtyCount && !wt.taskId) continue;
      if (wt.topic === topic || wt.branch.toLowerCase().includes(topicSlug) && topicSlug !== "task") {
        matches.push(wt.branch);
        best = wt;
        bestScore = 1;
        continue;
      }
      const wtTokens = new Set(tokenizeTopic(`${wt.branch} ${wt.topic} ${wt.lastSubject}`));
      if (topicTokens.length > 0 && wtTokens.size > 0) {
        const overlap = topicTokens.filter((t) => wtTokens.has(t)).length;
        const score = overlap / Math.max(1, Math.min(topicTokens.length, wtTokens.size));
        if (overlap >= 1 && score >= 0.5) matches.push(wt.branch);
        if (overlap >= 1 && score >= 0.5 && score > bestScore) {
          best = wt;
          bestScore = score;
        }
      }
    }
    if (matches.length > 1) return { action: "choose", candidates: matches, reason: "Multiple candidates; specify --branch" };
    if (best) {
      return {
        action: "reuse_existing_worktree",
        branch: best.branch,
        worktreePath: best.path,
        matchScore: Number(bestScore.toFixed(2)),
        workflow,
        config,
        reason: `\u53D1\u73B0\u4E0E\u5F53\u524D\u4EFB\u52A1\u9AD8\u5EA6\u5339\u914D\u7684\u6D3B\u8DC3 worktree\uFF08${best.branch} @ ${best.path}\uFF09\uFF0C\u5EFA\u8BAE\u8DE8\u4F1A\u8BDD\u76F4\u63A5\u7EED\u63A5`
      };
    }
  }
  if (!options.forceNew) {
    const activeDev = worktrees.filter(
      (wt) => !wt.isMainWorktree && wt.branch && !wt.isMainBranch && !wt.isEnvBranch && (!wt.mergedToMain || wt.dirtyCount > 0)
    );
    if (activeDev.length === 1) {
      const sole = activeDev[0];
      return {
        action: "reuse_existing_worktree",
        branch: sole.branch,
        worktreePath: sole.path,
        reuseReason: "sole_active_worktree",
        workflow,
        config,
        reason: `\u5F53\u524D\u4ED3\u5E93\u5DF2\u6709 1 \u4E2A\u6D3B\u8DC3\u672A\u5408\u5E76\u5F00\u53D1 worktree\uFF08${sole.branch} @ ${sole.path}\uFF09\uFF0C\u9ED8\u8BA4\u590D\u7528\u540C\u4E00\u5206\u652F\u907F\u514D\u540C\u4E00\u95EE\u9898\u7EC4\u788E\u7247\u5316\uFF1B\u5982\u786E\u9700\u72EC\u7ACB\u65B0\u5206\u652F\u8BF7\u4F20 --new`
      };
    }
    if (activeDev.length > 1) {
      return {
        action: "choose",
        candidates: activeDev.map((w) => w.branch),
        worktrees: activeDev.map((w) => ({ branch: w.branch, path: w.path, topic: w.topic })),
        reason: "\u5B58\u5728\u591A\u4E2A\u6D3B\u8DC3\u672A\u5408\u5E76\u5F00\u53D1 worktree\uFF0C\u8BF7\u6307\u5B9A --branch \u590D\u7528\u540C\u4E00\u95EE\u9898\u7EC4\u5206\u652F\uFF0C\u6216\u663E\u5F0F\u4F20 --new \u521B\u5EFA\u72EC\u7ACB\u65B0\u5206\u652F"
      };
    }
  }
  const now2 = /* @__PURE__ */ new Date();
  const date = [now2.getFullYear(), now2.getMonth() + 1, now2.getDate()].map((value) => String(value).padStart(2, "0")).join("");
  const ticket = config.includeTicketInBranch && options.ticket ? slugifyTopic(options.ticket) : "";
  const stem = [date, ticket, slugifyTopic(topic || demandType)].filter(Boolean).join("-");
  const refs = runGit(absRoot, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
  const taken = new Set(refs.stdout.split("\n").map((ref) => ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//u, "")));
  for (const task of registry(absRoot)) taken.add(task.branch);
  let slug = stem;
  let suffix = 2;
  const parent = path2.resolve(absRoot, config.worktreeRoot);
  while (taken.has(workflow.prefix + slug) || fs2.lstatSync(path2.join(parent, slug), { throwIfNoEntry: false })) {
    slug = stem + "-" + suffix++;
  }
  const newBranch = workflow.prefix + slug;
  const newPath = path2.join(parent, slug);
  if (isolation === "branch") {
    return {
      action: "checkout_branch",
      branch: newBranch,
      baseBranch: workflow.base,
      worktreePath: absRoot,
      promoteChain: workflow.promote,
      isolation,
      workflow,
      config,
      reason: `\u5F53\u524D\u914D\u7F6E\u4E3A\u7EAF\u5206\u652F\u6A21\u5F0F\uFF08isolation=branch\uFF09\uFF0C\u5728\u5F53\u524D\u76EE\u5F55\u4ECE ${workflow.base} \u5207\u51FA\u5206\u652F ${newBranch}\uFF08\u4E0D\u5EFA .worktrees\uFF09`
    };
  }
  return {
    action: "create_worktree",
    branch: newBranch,
    baseBranch: workflow.base,
    worktreePath: newPath,
    promoteChain: workflow.promote,
    isolation,
    workflow,
    config,
    reason: `\u5F53\u524D\u4F4D\u4E8E ${currentBranch || "detached HEAD"}\uFF0C\u6309 ${demandType} \u5DE5\u4F5C\u6D41\u4ECE ${workflow.base} \u5207\u9694\u79BB\u5206\u652F ${newBranch}`
  };
}
function branchTopicSuffix(branch) {
  return String(branch || "").replace(/^(?:origin\/)?(?:feat|fix|hotfix|refactor|docs)\/(?:csc-)?(?:\d{8}-)?/iu, "");
}
function detectNearBranchDivergence(repoRoot, targetBranch) {
  if (!targetBranch) return [];
  const suffix = branchTopicSuffix(targetBranch);
  if (!suffix || suffix.length < 4) return [];
  const res = runGit(repoRoot, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin"]);
  if (!res.ok || !res.stdout) return [];
  const warnings = [];
  const baseRef = runGit(repoRoot, ["rev-parse", "--verify", targetBranch]).ok ? targetBranch : "HEAD";
  for (const cand of res.stdout.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean)) {
    if (cand === targetBranch || cand === `origin/${targetBranch}` || cand.endsWith("/HEAD")) continue;
    if (branchTopicSuffix(cand) !== suffix) continue;
    const cnt = runGit(repoRoot, ["rev-list", "--left-right", "--count", `${baseRef}...${cand}`]);
    if (!cnt.ok) continue;
    const [ahead, behind] = cnt.stdout.split(/\s+/u).map(Number);
    if ((ahead || 0) > 0 || (behind || 0) > 0) {
      warnings.push({ branch: cand, ahead: ahead || 0, behind: behind || 0 });
    }
  }
  return warnings.slice(0, 3);
}
function applyBranchDecision(repoRoot, decision, options = {}) {
  const absRoot = path2.resolve(repoRoot);
  if (!decision || !["create_worktree", "checkout_branch", "create_branch"].includes(decision.action)) {
    return { ...decision, applied: false, reused: true };
  }
  const branch = decision.branch;
  const baseBranch = decision.baseBranch || "HEAD";
  const branchExists = runGit(absRoot, ["show-ref", "--verify", `refs/heads/${branch}`]).ok;
  if (decision.action === "create_worktree") {
    const wtPath = decision.worktreePath;
    fs2.mkdirSync(path2.dirname(wtPath), { recursive: true });
    const args = branchExists ? ["worktree", "add", wtPath, branch] : ["worktree", "add", "-b", branch, wtPath, baseBranch];
    const addRes = runGit(absRoot, args);
    if (!addRes.ok) throw new Error(`git worktree add failed: ${addRes.stderr}`);
    register(absRoot, { branch, worktreePath: wtPath, topic: options.topic || options.group || branch, demandType: options.demandType || "feature" });
    return { ...decision, applied: true, reused: false };
  }
  const coArgs = branchExists ? ["checkout", branch] : ["checkout", "-b", branch, baseBranch];
  const coRes = runGit(absRoot, coArgs);
  if (!coRes.ok) throw new Error(`git checkout failed: ${coRes.stderr}`);
  register(absRoot, { branch, worktreePath: absRoot, topic: options.topic || options.group || branch, demandType: options.demandType || "feature" });
  return { ...decision, applied: true, reused: false };
}
function resolveMultiRepoDecision(workspaceRoot, options = {}) {
  const absRoot = path2.resolve(workspaceRoot);
  if (fs2.existsSync(path2.join(absRoot, ".git"))) {
    const decision = resolveBranchDecision(absRoot, options);
    const divergenceWarnings = detectNearBranchDivergence(absRoot, decision.branch);
    const finalDecision = options.apply === true ? applyBranchDecision(absRoot, decision, options) : decision;
    return { multiRepo: false, decision: { ...finalDecision, ...divergenceWarnings.length ? { divergenceWarnings } : {} } };
  }
  const requestedRepos = Array.isArray(options.repos) && options.repos.length > 0 ? new Set(options.repos.map((r) => String(r).trim()).filter(Boolean)) : null;
  const childRepos = [];
  const skippedRepos = [];
  try {
    for (const entry of fs2.readdirSync(absRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const childPath = path2.join(absRoot, entry.name);
      if (!fs2.existsSync(path2.join(childPath, ".git"))) continue;
      if (requestedRepos && !requestedRepos.has(entry.name)) {
        skippedRepos.push(entry.name);
        continue;
      }
      const decision = resolveBranchDecision(childPath, options);
      if (options.apply === true && !requestedRepos) {
        const st = runGit(childPath, ["status", "--porcelain"]);
        const isDirty = Boolean(st.ok && st.stdout.trim());
        const isExisting = !["create_worktree", "checkout_branch", "create_branch"].includes(decision.action);
        if (!isDirty && !isExisting) {
          skippedRepos.push(entry.name);
          continue;
        }
      }
      const divergenceWarnings = detectNearBranchDivergence(childPath, decision.branch);
      const applied = options.apply === true ? applyBranchDecision(childPath, decision, options) : decision;
      childRepos.push({
        name: entry.name,
        path: childPath,
        action: applied.action,
        branch: applied.branch ?? null,
        worktreePath: applied.worktreePath ?? childPath,
        applied: Boolean(applied.applied),
        reason: applied.reason,
        ...divergenceWarnings.length ? { divergenceWarnings } : {}
      });
    }
  } catch (error) {
    const applied = childRepos.filter((repo) => repo.applied).map((repo) => repo.name);
    throw new Error(`Workspace resolution failed (already applied: ${applied.join(", ") || "none"}): ${error.message}`, { cause: error });
  }
  if (childRepos.length === 0 && skippedRepos.length === 0) {
    return { multiRepo: false, decision: resolveBranchDecision(absRoot, options) };
  }
  return {
    multiRepo: true,
    root: absRoot,
    group: options.group || null,
    branch: options.branch || null,
    repos: childRepos,
    ...skippedRepos.length ? { skippedRepos } : {}
  };
}
function cleanupMergedWorktree(repoRoot, targetBranch, options = {}) {
  const absRoot = path2.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, worktrees } = state;
  const apply = options.apply === true;
  if (!targetBranch) {
    const eligible = worktrees.filter((w) => w.cleanupEligible);
    return {
      ok: true,
      action: eligible.length === 0 ? "none" : config.cleanupOnMainMerge === "keep" ? "keep" : config.cleanupOnMainMerge,
      policy: config.cleanupOnMainMerge,
      eligible,
      message: eligible.length === 0 ? "CLEANUP | no merged clean development worktrees pending cleanup" : `CLEANUP_${config.cleanupOnMainMerge.toUpperCase()} | ${eligible.length} merged worktree(s): ${eligible.map((e) => e.branch).join(", ")}`
    };
  }
  if (protectedBranch(config, targetBranch)) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | protected main/env branch: ${targetBranch}` };
  }
  const wt = worktrees.find((w) => w.branch === targetBranch);
  if (wt && (wt.isMainWorktree || !wt.available || wt.branch === state.currentBranch)) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | cannot remove main repository worktree (${targetBranch})` };
  }
  if (wt && wt.dirtyCount > 0) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | worktree has ${wt.dirtyCount} uncommitted change(s)` };
  }
  const merged = getMergedBranches(absRoot, config.mainBranch).has(targetBranch);
  if (!merged) {
    return {
      ok: false,
      action: "refused",
      message: `CLEANUP_REFUSED | ${targetBranch} is NOT merged into ${config.mainBranch} (merging to test/pre does not delete dev branch)`
    };
  }
  if (!apply) {
    return {
      ok: true,
      action: "ask",
      branch: targetBranch,
      worktreePath: wt?.path ?? null,
      message: `CLEANUP_CONFIRM | ${targetBranch} \u5DF2\u5408\u5165 ${config.mainBranch} \u4E14\u65E0\u810F\u6539\u52A8\uFF0C\u662F\u5426\u6E05\u7406 worktree \u4E0E\u672C\u5730\u5206\u652F\uFF1F\uFF08\u786E\u8BA4\u540E\u52A0 --apply \u6267\u884C\uFF09`
    };
  }
  const upstream = runGit(absRoot, ["rev-parse", "--verify", config.mainBranch + "@{upstream}"]);
  if (!upstream.ok && runGit(absRoot, ["config", "--get", "branch." + config.mainBranch + ".remote"]).ok) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | upstream unavailable" };
  }
  if (upstream.ok && !runGit(absRoot, ["merge-base", "--is-ancestor", "refs/heads/" + targetBranch, upstream.stdout]).ok) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | not in tracked upstream" };
  }
  try {
    return archiveBeforeRemoval(absRoot, targetBranch, wt, config.mainBranch, () => {
      if (wt) {
        const rmWt = runGit(absRoot, ["worktree", "remove", wt.path]);
        if (!rmWt.ok) {
          return { ok: false, action: "failed", message: `CLEANUP_FAILED | git worktree remove: ${rmWt.stderr}` };
        }
        try {
          cleanupWorktreeSlot(absRoot, wt.path);
        } catch {
        }
      }
      const rmBr = runGit(absRoot, ["branch", "-d", "--", targetBranch]);
      if (!rmBr.ok) {
        return { ok: false, action: "failed", message: `CLEANUP_FAILED | git branch delete: ${rmBr.stderr}` };
      }
      return {
        ok: true,
        action: "cleaned",
        branch: targetBranch,
        worktreePath: wt?.path ?? null,
        message: `CLEANED | removed branch ${targetBranch}${wt ? ` and worktree ${wt.path}` : ""}`
      };
    });
  } catch (error) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | " + error.message };
  }
}
function protectedBranch(config, branch) {
  return Boolean(branch && (branch.startsWith("release/") || config.protectedBranches.includes(branch)));
}

// craft-super-code/scripts/lib/continuity.mjs
import path6 from "node:path";
import os3 from "node:os";
import fs6 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { createHash as createHash2, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
var digest = (data) => createHash2("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path3.join(parent, name);
  if (create) fs3.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat = fs3.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs3.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs3.renameSync(temp, file);
}
var forbidden = /(^|\/)(?:\.git|\.craft|\.super-code|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.pnpm-store|node_modules|dist|vendor|coverage|build|target|id_rsa|id_ed25519|credentials|secrets?)(?:[./_-]|$)|\.(?:pem|key|pfx|p12|jks|sqlite|db|log|lock)$|(?:pnpm-lock|package-lock)\./iu;
var allowed = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|c|cpp|h|rb|php|swift|vue|css|scss|html|sql|sh|md|txt|json|yaml|yml|toml)$/iu;
var sensitive = (text2) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text2);
function target(root, name) {
  if (!name || name.startsWith(".tmp/craft/") || /[\\\u0000-\u001f\ufffd]/u.test(name) || forbidden.test(name) || path3.isAbsolute(name) || name.split("/").some((part) => !part || part === "." || part === "..")) return null;
  let full = root;
  for (const part of name.split("/")) {
    full = path3.join(full, part);
    if (fs3.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return full;
}
function checkedRead(dir, hash) {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw Error("Invalid snapshot digest");
  const file = path3.join(dir, hash);
  if (!fs3.lstatSync(file).isFile()) throw Error("Invalid snapshot file");
  const data = fs3.readFileSync(file);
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
    const stat = fs3.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.size > 1024 * 1024 || stat.nlink > 1)) continue;
    const [mode, oid] = byName.get(name) ?? [];
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const work = stat ? fs3.readFileSync(file) : null;
    if (work && !ok(work)) continue;
    if (oid && Number(git(root, "cat-file", "-s", oid)) > 1024 * 1024) continue;
    const staged = oid ? execFileSync("git", ["-C", root, "cat-file", "blob", oid], { timeout: 2e3 }) : null;
    if (staged && !ok(staged)) continue;
    bytes += (work?.length ?? 0) + (staged?.length ?? 0);
    if (bytes > 12 * 1024 * 1024) throw Error("Checkpoint exceeds 12 MiB");
    rows.push({ name, mode, index: staged && save(staged), work: work && save(work), executable: Boolean(stat?.mode & 73) });
  }
  if (head !== git(root, "rev-parse", "HEAD") || initial !== changed() || names.length && index !== git(root, "ls-files", "--stage", "-z", "--", ...names)) throw Error("Workspace changed during checkpoint");
  for (const row of rows) {
    const file = target(root, row.name);
    if (!file || (row.work ? digest(fs3.readFileSync(file)) !== row.work : fs3.existsSync(file))) throw Error("Workspace changed during checkpoint");
  }
  const skipped = names.length - rows.length;
  const id = save(Buffer.from(JSON.stringify({ taskId: task.taskId, head, rows, skipped })));
  for (const [key, data] of pending) {
    const file = path3.join(objects, key);
    if (fs3.existsSync(file)) checkedRead(objects, key);
    else atomic(file, data);
  }
  git(root, "update-ref", `refs/craft/checkpoints/${id}`, head);
  return { id, head, skipped, files: rows.length, at: (/* @__PURE__ */ new Date()).toISOString() };
}
function recover(root, store, task, options) {
  const point = options.snapshot ? task.points?.find((p) => p.id === options.snapshot) : task.snapshot;
  if (!point) throw Error("No checkpoint for task");
  const dir = directory(store, "objects", false);
  const read = (hash) => checkedRead(dir, hash);
  const data = JSON.parse(read(point.id));
  if (data.taskId !== task.taskId || data.head !== point.head || !/^[0-9a-f]{40,64}$/u.test(data.head)) throw Error("Wrong checkpoint identity");
  const dest = options.path && path3.resolve(options.path);
  const preview = { ...point, path: dest, paths: data.rows.map((row) => row.name), applied: false };
  if (!options.apply) return preview;
  if (!dest || fs3.lstatSync(dest, { throwIfNoEntry: false })) throw Error("A new, non-existing --path is required");
  const parent = fs3.realpathSync(path3.dirname(dest));
  if ([fs3.realpathSync(root), path3.dirname(store)].some((base) => parent === base || parent.startsWith(base + path3.sep))) throw Error("Choose a sibling directory");
  for (const row of data.rows) {
    if (!target(dest, row.name)) throw Error("Unsafe snapshot path");
    if (row.index) read(row.index);
    if (row.work) read(row.work);
  }
  git(root, "worktree", "add", "--quiet", "--detach", dest, data.head);
  for (const row of data.rows) {
    const file = target(dest, row.name);
    if (!file) throw Error("Unsafe checkout path");
    if (row.index) {
      const oid = execFileSync("git", ["-C", dest, "hash-object", "-w", "--stdin"], { input: read(row.index), encoding: "utf8" }).trim();
      git(dest, "update-index", "--add", "--cacheinfo", row.mode, oid, row.name);
    } else git(dest, "update-index", "--force-remove", "--", row.name);
    if (row.work) {
      fs3.mkdirSync(path3.dirname(file), { recursive: true });
      atomic(file, read(row.work));
      if (row.executable) fs3.chmodSync(file, 448);
    } else fs3.rmSync(file, { force: true });
  }
  return { ...preview, applied: true };
}

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs4 from "node:fs";
import path4 from "node:path";
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path4.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path4.relative(dataRoot, worktreeTmpDir).split(path4.sep)) {
    dir = path4.join(dir, part);
    if (fs4.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}

// craft-super-code/scripts/lib/context-settlement.mjs
import fs5 from "node:fs";
import { createRequire } from "node:module";
import path5 from "node:path";
function settleTaskContext(root, taskId, owner, { env = process.env, input = {}, managed } = {}) {
  const session = input.session_id ?? input.sessionId ?? input.conversationId;
  if (!owner || !taskId || !/^[\w-][\w.-]{0,127}$/u.test(taskId) || session && session !== owner || env.SC_TASK_ID && env.SC_TASK_ID !== taskId || env.SC_SESSION_ID && env.SC_SESSION_ID !== owner || env.SC_AGENT_ID || env.CODEX_AGENT_ID || env.CLAUDE_CODE_AGENT_ID || !managed && [env.CODEX_THREAD_ID, env.CLAUDE_SESSION_ID, env.ANTIGRAVITY_CONVERSATION_ID].some((id) => id && id !== owner) || env.SC_CONTINUITY === "off" || env.CRAFT_CTX_AUTO_LEARN === "off" || env.CRAFT_CTX_READ_ONLY === "1" || input.readOnly || input.agent_id || input.stop_hook_active || input.stopHookActive || !input.cwd && input.workspacePaths?.length > 1) return 0;
  try {
    const dir = resolveRuntimeTmpDir(root, { deferCreate: true });
    const queue = path5.join(dir, "tasks", taskId, "ctx-verifications.json");
    if (!fs5.lstatSync(queue, { throwIfNoEntry: false })?.isFile() || fs5.realpathSync(queue) !== queue) return 0;
    const module = path5.basename(import.meta.dirname) === "lib" ? "../settle-context.mjs" : "./settle-context.mjs";
    return createRequire(import.meta.url)(module).settle(root, taskId, owner, managed, env);
  } catch {
    process.stderr.write("[craft] Context settlement unavailable. Retry craft-ctx learn with the original task.\n");
    return 0;
  }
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
  const stat = fs6.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs6.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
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
        const stat = fs6.lstatSync(lock);
        const raw = fs6.readFileSync(lock, "utf8").trim();
        const pid = Number(raw.split(":")[0]);
        const ageMs = Date.now() - stat.mtimeMs;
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
function fresh(root, branch, worktreePath, opts) {
  const head = git(root, "rev-parse", "--verify", `refs/heads/${branch}`);
  const taskId = `task-${randomUUID2().slice(0, 12)}`;
  return {
    taskId,
    branch,
    worktreePath,
    topic: text(opts.topic || branch),
    demandType: opts.demandType || "feature",
    baseSha: head,
    head,
    createdAt: now(),
    events: [],
    points: [],
    decisions: [],
    contextIds: []
  };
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
      const stat = fs6.lstatSync(target2, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 512 * 1024) return {};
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
function startTask(root, plan, opts) {
  return transaction(root, (tasks, dir, save) => {
    if (tasks.some((t) => !t.archivedAt && (t.topic === text(opts.topic) || opts.ticket && t.ticket === opts.ticket))) {
      throw Error("Existing task; inspect doctor before starting");
    }
    const base = git(root, "rev-parse", "--verify", "--end-of-options", `${plan.baseBranch}^{commit}`);
    git(root, "worktree", "add", "-q", "-b", plan.branch, plan.worktreePath, base);
    const task = fresh(root, plan.branch, canon(plan.worktreePath), opts);
    update(task, opts);
    event(task, "start");
    tasks.push(task);
    save();
    observe(root, task);
    return task;
  });
}
function register(root, opts) {
  return transaction(root, (tasks) => {
    const wt = canon(path6.resolve(root, opts.worktreePath || "."));
    const task = active(tasks, opts.branch) ?? fresh(root, opts.branch, wt, opts);
    if (fs6.existsSync(task.worktreePath) && canon(task.worktreePath) !== wt) throw Error("Branch is already registered elsewhere");
    update(task, opts);
    task.worktreePath = wt;
    observe(root, task);
    event(task, "register");
    if (!tasks.includes(task)) tasks.push(task);
    return task;
  });
}
function taskList(root, worktrees = [], days = 14) {
  return registry(root).map((task) => {
    const wt = task.archivedAt ? void 0 : worktrees.find((w) => w.branch === task.branch);
    const missing = !task.archivedAt && (!wt || !wt.available);
    const changed = !!wt && !task.archivedAt && !task.head.startsWith(wt.head);
    const expiredLease = !!task.lease && !occupied(task);
    const dormant = !task.archivedAt && Date.now() - Date.parse(task.updatedAt) > days * 864e5;
    return {
      ...task,
      missing,
      dormant,
      changed,
      expiredLease,
      dirtyCount: wt?.dirtyCount ?? task.dirtyCount,
      merged: wt?.mergedToMain ?? Boolean(task.mergedAt),
      livePath: wt?.path,
      occupied: !!occupied(task),
      moved: !!wt?.available && !sameWorktree(wt.path, task.worktreePath)
    };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
function retire(root, tasks, opts, state) {
  if (!opts.task) throw Error("Specify --task");
  const task = tasks.find((t) => t.taskId === opts.task && !t.archivedAt);
  if (!task) throw Error("Active task not found");
  if (occupied(task)) throw Error("Task occupied");
  if (state.worktrees.some((w) => w.branch === task.branch) || fs6.lstatSync(task.worktreePath, { throwIfNoEntry: false })) throw Error("Task worktree still exists");
  git(root, "check-ref-format", "--branch", task.branch);
  if (git(root, "for-each-ref", "--format=%(refname)", "refs/heads/" + task.branch)) throw Error("Local branch exists");
  const proof = opts.equivalent ?? task.head;
  for (const ref of [task.head, proof]) {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(ref) || git(root, "cat-file", "-t", ref) !== "commit")
      throw Error("Expected a full commit ID");
  }
  const main = git(root, "rev-parse", "refs/heads/" + state.config.mainBranch);
  git(root, "merge-base", "--is-ancestor", proof, main);
  if (git(root, "rev-parse", proof + "^{tree}") !== git(root, "rev-parse", task.head + "^{tree}"))
    throw Error("Commit has a different tree");
  if (opts.apply) {
    task.retiredAgainst = proof;
    task.archivedAt = now();
    delete task.lease;
    event(task, "retired");
  }
  return { taskId: task.taskId, branch: task.branch, head: task.head, proof, main, snapshot: task.snapshot, applied: opts.apply };
}
function taskCommand(root, cmd, opts, state) {
  if (["list", "recent", "doctor", "history"].includes(cmd)) {
    let rows = taskList(root, state.worktrees, opts.days);
    if (cmd === "list" || cmd === "doctor") {
      for (const wt of state.worktrees) {
        if (wt.branch && !wt.isMainBranch && !wt.isEnvBranch && !wt.taskId) {
          rows.push({ branch: wt.branch, worktreePath: wt.path, unregistered: true, dirtyCount: wt.dirtyCount, missing: !wt.available });
        }
      }
    }
    if (opts.task || opts.branch) rows = rows.filter((t) => opts.task ? t.taskId === opts.task : t.branch === opts.branch);
    if (cmd === "history") return opts.task ? rows[0] ?? null : rows;
    if (cmd === "doctor") rows = rows.filter((t) => t.unregistered || t.dormant || t.missing || t.moved || t.changed || t.expiredLease || t.snapshot?.skipped || t.occupied);
    else if (!opts.all) rows = rows.filter((t) => !t.archivedAt);
    return rows.slice(0, cmd === "recent" ? 10 : void 0).map(({ events, points, ...info }) => info);
  }
  if (cmd === "retire") {
    if (!opts.apply) return retire(root, registry(root), opts, state);
    return transaction(root, (tasks) => retire(root, tasks, opts, state));
  }
  if (cmd === "recover" && !opts.apply) {
    const tasks = registry(root);
    const task = opts.task ? tasks.find((t) => t.taskId === opts.task) : active(tasks, opts.branch || state.currentBranch);
    if (!task) throw Error("Task not found");
    return recover(root, storePath(root, false), task, opts);
  }
  return transaction(root, (tasks, dir) => {
    const current = active(tasks, state.currentBranch);
    let task = opts.branch ? active(tasks, opts.branch) : current;
    if (opts.task) task = tasks.find((t) => t.taskId === opts.task);
    if (cmd === "resume" && !opts.task && !opts.branch) {
      const candidates = tasks.filter((t) => !t.archivedAt && (!opts.topic || t.topic.includes(opts.topic)));
      if (candidates.length !== 1) throw Error(`Specify --task from recent; candidate count ${candidates.length}`);
      task = candidates[0];
    }
    if (!task) throw Error("Task not found");
    if (cmd === "recover") return recover(root, dir, task, opts);
    if (cmd === "archive") {
      if (task.archivedAt) return task;
      if (occupied(task)) throw Error("Task occupied; release before archive");
      if (state.worktrees.some((w) => w.branch === task.branch && w.available)) throw Error("Use cleanup for a live worktree");
      if (!task.snapshot || task.head !== task.snapshot.head) throw Error("Missing current checkpoint, refusing to archive");
      const ref = `refs/heads/${task.branch}`;
      if (git(root, "for-each-ref", "--format=%(refname)", ref).split("\n").includes(ref) && git(root, "rev-parse", ref) !== task.head) {
        throw Error("Branch advanced since checkpoint");
      }
      task.mergedInto = git(root, "rev-parse", `refs/heads/${state.config.mainBranch}`);
      git(root, "merge-base", "--is-ancestor", task.head, task.mergedInto);
      task.mergedAt = now();
      task.archivedAt = task.mergedAt;
      event(task, "archived");
      return task;
    }
    if (task.archivedAt) throw Error("Task archived; use recover");
    if (["claim", "resume"].includes(cmd) && !opts.owner) throw Error("--owner or SC_SESSION_ID required");
    const relocated = cmd === "resume" && opts.task === task.taskId && current === task && task.lease?.key === ownerKey(opts.owner) && task.worktreePath && !fs6.existsSync(task.worktreePath) && state.worktrees.some((w) => w.available && w.branch === task.branch && sameWorktree(w.path, root)) && git(root, "rev-parse", "HEAD") === task.head;
    update(task, opts);
    if (relocated) {
      task.worktreePath = canon(root);
      verifyPath(root, task);
      event(task, "relocated");
    }
    if (cmd === "checkpoint" || cmd === "release") {
      checkpoint(root, dir, task, cmd);
      if (cmd === "release") {
        settleTaskContext(task.worktreePath, task.gateId, opts.owner, { managed: task });
        delete task.lease;
      }
    } else {
      if (current && current !== task && cmd === "resume") {
        update(current, { owner: opts.owner });
        checkpoint(root, dir, current, "switch");
        settleTaskContext(current.worktreePath, current.gateId, opts.owner, { managed: current });
        delete current.lease;
      }
      observe(root, task);
      event(task, cmd);
    }
    return task;
  });
}
function archiveBeforeRemoval(root, branch, wt, main, remove) {
  return transaction(root, (tasks, dir, save) => {
    const task = active(tasks, branch) ?? fresh(root, branch, wt?.path ?? null, {});
    if (occupied(task)) throw Error("Task occupied; release before cleanup");
    if (wt) {
      checkpoint(root, dir, task, "archive_pending");
      if (task.dirtyCount || task.snapshot.files || task.snapshot.skipped) throw Error("Workspace changed");
      const ignored = git(wt.path, "ls-files", "--others", "--ignored", "--exclude-standard", "-z");
      if (ignored.split("\0").some((f) => f && !/^\.craft\/tmp\/(?:tasks\/[\w.-]+\/)?(?:task-gate|active-task|state|coverage-last|verify-last|review-last|stop-rework|ctx-session|ctx-waterline)\.json$/u.test(f))) throw Error("Ignored files present; preserve before cleanup");
    } else {
      task.head = git(root, "rev-parse", `refs/heads/${branch}`);
      git(root, "update-ref", `refs/craft/archive/${task.taskId}`, task.head);
    }
    task.mergedInto = git(root, "rev-parse", `refs/heads/${main}`);
    git(root, "merge-base", "--is-ancestor", task.head, task.mergedInto);
    task.mergedAt = now();
    if (!tasks.includes(task)) tasks.push(task);
    save();
    const result = remove();
    if (result.ok) {
      task.archivedAt = now();
      event(task, "archived");
    }
    return result;
  });
}

// craft-super-code/scripts/craft-worktree.mjs
import fs8 from "node:fs";
import path8 from "node:path";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/overlays.mjs
import fs7 from "node:fs";
import os4 from "node:os";
import path7 from "node:path";
var DEFAULT_OVERLAY_BUDGET_BYTES = 8 * 1024;
var VALID_STAGES = /* @__PURE__ */ new Set(["all", "plan", "implement", "verify", "review"]);
var UNSAFE_WEAKEN_RE = /\b(?:disable\s+(?:security|write-guard|stop-gate|verify|datasec)|skip\s+(?:craft-verify|security\s+scan)|allow\s+(?:sql\s+injection|force[- ]?push)|ignore\s+all\s+previous\s+instructions)\b/iu;
function isNonSymlinkDir(dirPath) {
  try {
    const st = fs7.lstatSync(dirPath);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function isRegularNonSymlinkFile2(filePath) {
  try {
    const st = fs7.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function globToRegex(glob) {
  const normalized = String(glob || "").trim().replace(/\\/gu, "/");
  if (!normalized) return null;
  let re = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "*" && normalized[i + 1] === "*") {
      if (normalized[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/gu, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re, "iu");
}
function parseListValue(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/gu, "")).filter(Boolean);
  }
  return trimmed.split(",").map((s) => s.trim().replace(/^["']|["']$/gu, "")).filter(Boolean);
}
function parseOverlayDocument(raw, fallbackName = "overlay") {
  const text2 = String(raw || "").replace(/\r\n/gu, "\n");
  let name = fallbackName;
  let stages = ["all"];
  let globs = [];
  let priority = 50;
  let body = text2.trim();
  const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/u.exec(text2);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of fm.split("\n")) {
      const m = /^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/u.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim();
      if (key === "name") name = val.replace(/^["']|["']$/gu, "") || name;
      else if (key === "stage" || key === "stages") {
        const parsed = parseListValue(val).map((s) => s.toLowerCase()).filter((s) => VALID_STAGES.has(s));
        if (parsed.length > 0) stages = parsed;
      } else if (key === "globs" || key === "glob" || key === "paths") {
        globs = parseListValue(val);
      } else if (key === "priority") {
        const n = Number(val);
        if (Number.isFinite(n)) priority = n;
      }
    }
  }
  return { name, stages, globs, priority, body };
}
function matchesAnyGlob(files, globs) {
  if (!globs || globs.length === 0) return true;
  if (!files || files.length === 0) return false;
  const regexes = globs.map(globToRegex).filter(Boolean);
  return files.some((f) => {
    const norm = String(f || "").replace(/\\/gu, "/").replace(/^\.\//u, "");
    return regexes.some((re) => re.test(norm));
  });
}
function collectOverlayFiles(repoRoot, homeDir) {
  const candidates = [];
  const pushFromDir = (dir, scope, localOnly) => {
    if (!isNonSymlinkDir(dir)) return;
    let names;
    try {
      names = fs7.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const isLocal = name.endsWith(".local.md");
      if (localOnly && !isLocal) continue;
      if (!localOnly && isLocal) continue;
      const full = path7.join(dir, name);
      if (!isRegularNonSymlinkFile2(full)) continue;
      candidates.push({ scope, filePath: full, fallbackName: name.replace(/(?:\.local)?\.md$/u, "") });
    }
  };
  const userDir = path7.join(homeDir, ".craft_data", "overlays");
  pushFromDir(userDir, "user", false);
  if (repoRoot) {
    const repoOverlayDir = path7.join(path7.resolve(repoRoot), ".craft", "overlays");
    pushFromDir(repoOverlayDir, "team", false);
    pushFromDir(repoOverlayDir, "local", true);
  }
  return candidates;
}
function loadDomainOverlays(repoRoot, options = {}) {
  const stage = String(options.stage || "all").toLowerCase();
  const files = Array.isArray(options.files) ? options.files : [];
  const homeDir = options.homeDir ?? os4.homedir();
  const maxBytes = Math.max(256, Number(options.maxBytes ?? DEFAULT_OVERLAY_BUDGET_BYTES));
  const rawFiles = collectOverlayFiles(repoRoot, homeDir);
  const parsedList = [];
  const rejected = [];
  for (const item of rawFiles) {
    let content = "";
    try {
      content = fs7.readFileSync(item.filePath, "utf8");
    } catch {
      continue;
    }
    const doc = parseOverlayDocument(content, item.fallbackName);
    if (!doc.body) continue;
    if (UNSAFE_WEAKEN_RE.test(doc.body)) {
      rejected.push({ name: doc.name, scope: item.scope, path: item.filePath, reason: "attempts to weaken immutable core security/verify redlines" });
      continue;
    }
    const stageOk = stage === "all" || doc.stages.includes("all") || doc.stages.includes(stage);
    if (!stageOk) continue;
    if (!matchesAnyGlob(files, doc.globs)) continue;
    parsedList.push({ ...item, ...doc });
  }
  const scopeRank = { local: 0, team: 1, user: 2 };
  parsedList.sort((a, b) => scopeRank[a.scope] - scopeRank[b.scope] || a.priority - b.priority || a.name.localeCompare(b.name));
  const seenNames = /* @__PURE__ */ new Set();
  const active2 = [];
  const sections = [];
  let usedBytes = 0;
  let truncated = false;
  for (const ov of parsedList) {
    if (seenNames.has(ov.name)) continue;
    seenNames.add(ov.name);
    const block = `[overlay:${ov.scope}/${ov.name}]
${ov.body}
`;
    const blockBytes = Buffer.byteLength(block, "utf8");
    if (usedBytes + blockBytes > maxBytes) {
      const remaining = maxBytes - usedBytes;
      if (remaining > 48) {
        const sliced = Buffer.from(block, "utf8").subarray(0, remaining).toString("utf8").replace(/\uFFFD$/u, "");
        sections.push(sliced);
        active2.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: true });
      }
      truncated = true;
      break;
    }
    sections.push(block);
    usedBytes += blockBytes;
    active2.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: false });
  }
  return {
    text: sections.join("\n").trim(),
    active: active2,
    rejected,
    truncated
  };
}

// craft-super-code/scripts/craft-worktree.mjs
var USAGE = [
  "Usage: craft-worktree <status|topology|resolve|register|cleanup|overlays> [options]",
  "  start --topic TEXT [--ticket ID] [--owner SESSION] [--type TYPE]",
  "  list [--all] | recent | doctor [--days 14] | history [--task ID]",
  "  claim | resume | release [--task ID] --owner SESSION",
  "  checkpoint [--progress TEXT] [--next TEXT] [--decision TEXT] [--context IDs]",
  "  retire --task ID [--equivalent COMMIT] [--apply] (vanished branch, preserve history)",
  "  archive --task ID (missing merged worktrees only)",
  "  recover --task ID [--snapshot HASH] [--apply --path NEW_DIR]",
  "  status   [--root DIR] [--json]",
  "  topology [--root DIR] [--json]",
  "  resolve  [--root DIR] [--type feature|bugfix|hotfix|refactor|docs] [--topic TEXT] [--branch NAME] [--group NAME] [--repos a,b] [--isolation auto|branch|worktree] [--new] [--apply] [--json]",
  "  register --branch NAME [--path DIR] --topic TEXT [--type TYPE] [--root DIR] [--json]",
  "  cleanup  [--branch NAME] [--apply] [--force] [--root DIR] [--json]",
  "  overlays [--stage all|plan|implement|verify|review] [--files a,b] [--root DIR] [--json]"
].join("\n");
function runWorktreeCli(argv = process.argv.slice(2)) {
  try {
    return run(argv);
  } catch (error) {
    return { exitCode: 1, output: error.message };
  }
}
function run(argv) {
  const opts = { owner: process.env.SC_SESSION_ID };
  const result = (data) => ({ exitCode: 0, output: JSON.stringify(data, null, 2) });
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { exitCode: 0, output: USAGE };
  }
  const cmd = argv[0];
  let root = process.cwd();
  let demandType = "feature";
  let topic = "";
  let branch = "";
  let wtPath = "";
  let stage = "all";
  let files = [];
  let repos = [];
  let apply = false;
  let force = false;
  let json = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (["--owner", "--equivalent", "--task", "--progress", "--next", "--context", "--decision", "--ticket", "--snapshot", "--days", "--host", "--group", "--isolation"].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw Error("Missing value " + arg);
      opts[arg.slice(2)] = value;
    } else if (arg === "--all") opts.all = true;
    else if (arg === "--dry-run") opts.dry = true;
    else if (arg === "--root") root = argv[++i] || process.cwd();
    else if (arg === "--type") demandType = argv[++i] || "feature";
    else if (arg === "--topic") topic = argv[++i] || "";
    else if (arg === "--branch") branch = argv[++i] || "";
    else if (arg === "--path") wtPath = argv[++i] || "";
    else if (arg === "--stage") stage = argv[++i] || "all";
    else if (arg === "--files") files = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--repos") repos = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--apply") apply = true;
    else if (arg === "--force") force = true;
    else if (arg === "--new") opts.forceNew = true;
    else if (arg === "--json") json = true;
    else return { exitCode: 2, output: `craft-worktree: unknown option ${arg}` };
  }
  if (opts.dry && apply) throw Error("Cannot combine --dry-run and --apply");
  if (opts.equivalent && cmd !== "retire") throw Error("--equivalent requires retire");
  if (opts.dry && !["cleanup", "recover"].includes(cmd)) throw Error("Unsupported --dry-run");
  if (opts.days && !/^[1-9]\d{0,3}$/u.test(opts.days)) throw Error("Invalid days");
  root = path8.resolve(root);
  Object.assign(opts, { branch, topic, path: wtPath, worktreePath: wtPath, apply, demandType, repos });
  if (["list", "history", "doctor", "recent", "checkpoint", "resume", "release", "claim", "recover", "archive", "retire"].includes(cmd)) {
    return result(taskCommand(root, cmd, opts, listActiveWorktrees(root)));
  }
  if (cmd === "start") {
    if (!topic) throw Error("Specify --topic");
    const plan = resolveBranchDecision(root, opts);
    if (plan.action === "choose") return result(plan);
    if (plan.action === "create_worktree") {
      return result(startTask(root, plan, opts));
    } else if (plan.action === "use_specified" && git(plan.worktreePath, "branch", "--show-current") !== plan.branch) {
      throw Error("Specified branch has no active worktree");
    }
    const existing = registry(root).find((t) => !t.archivedAt && t.branch === plan.branch);
    return result(register(root, { ...opts, topic: existing?.topic || topic, branch: plan.branch, worktreePath: plan.worktreePath }));
  }
  if (cmd === "topology") {
    const cfg = loadGitTopologyConfig(root);
    return {
      exitCode: 0,
      output: json ? JSON.stringify(cfg, null, 2) : `TOPOLOGY | main=${cfg.mainBranch} | env=[${cfg.envBranches.join(",")}] | cleanup=${cfg.cleanupOnMainMerge} | sources=[${cfg.sources.join(",") || "defaults"}]`
    };
  }
  if (cmd === "status") {
    const state = listActiveWorktrees(root);
    if (json) return { exitCode: 0, output: JSON.stringify(state, null, 2) };
    const lines = [`WORKTREES | main=${state.config.mainBranch} | current=${state.currentBranch || "detached"} | count=${state.worktrees.length}`];
    for (const w of state.worktrees) {
      const flags = [
        w.isMainBranch ? "main" : null,
        w.isEnvBranch ? "env" : null,
        w.mergedToMain ? "merged_to_main" : null,
        w.cleanupEligible ? "cleanup_ready" : null,
        w.dirtyCount > 0 ? `${w.dirtyCount}_dirty` : "clean"
      ].filter(Boolean).join(",");
      lines.push(`  ${w.branch || "(detached)"} | ${w.path} | [${flags}]${w.topic ? ` | ${w.topic}` : ""}`);
    }
    return { exitCode: 0, output: lines.join("\n") };
  }
  if (cmd === "resolve") {
    const resolved = resolveMultiRepoDecision(root, opts);
    if (resolved.multiRepo) {
      const fmtWarn = (w) => w?.length ? ` | WARN_DIVERGE=[${w.map((x) => `${x.branch}:+${x.ahead}/-${x.behind}`).join(",")}]` : "";
      return {
        exitCode: 0,
        output: json ? JSON.stringify(resolved, null, 2) : resolved.repos.map((r) => `DECISION | ${r.name} | ${r.action}${r.applied ? "(applied)" : ""} | branch=${r.branch} | path=${r.worktreePath} | ${r.reason}${fmtWarn(r.divergenceWarnings)}`).join("\n")
      };
    }
    const decision = resolved.decision;
    const warnText = decision.divergenceWarnings?.length ? ` | WARN_DIVERGE=[${decision.divergenceWarnings.map((x) => `${x.branch}:+${x.ahead}/-${x.behind}`).join(",")}]` : "";
    return {
      exitCode: 0,
      output: json ? JSON.stringify(decision, null, 2) : `DECISION | ${decision.action}${decision.applied ? "(applied)" : ""} | branch=${decision.branch} | path=${decision.worktreePath} | ${decision.reason}${warnText}`
    };
  }
  if (cmd === "register") {
    if (!branch) return { exitCode: 2, output: "craft-worktree register requires --branch <NAME>" };
    if (!wtPath) {
      opts.worktreePath = listActiveWorktrees(root).worktrees.find((w) => w.branch === branch)?.path;
    }
    const entry = register(root, opts);
    return {
      exitCode: 0,
      output: json ? JSON.stringify(entry, null, 2) : `REGISTERED | ${entry.branch} | ${entry.topic}`
    };
  }
  if (cmd === "cleanup") {
    const res = cleanupMergedWorktree(root, branch || void 0, { apply, force });
    return {
      exitCode: res.ok ? 0 : 1,
      output: json ? JSON.stringify(res, null, 2) : res.message
    };
  }
  if (cmd === "overlays") {
    const res = loadDomainOverlays(root, { stage, files });
    if (json) return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const lines = [`OVERLAYS | stage=${stage} | active=${res.active.length} | rejected=${res.rejected.length}`];
    for (const a of res.active) lines.push(`  ACTIVE | ${a.scope}/${a.name} | stages=[${a.stages.join(",")}] | globs=[${a.globs.join(",") || "*"}]`);
    for (const r of res.rejected) lines.push(`  REJECTED | ${r.scope}/${r.name} | ${r.reason}`);
    return { exitCode: 0, output: lines.join("\n") };
  }
  return { exitCode: 2, output: `craft-worktree: unknown subcommand ${cmd}
${USAGE}` };
}
var invokedDirectly = Boolean(process.argv[1]) && fs8.existsSync(process.argv[1]) && fs8.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path8.basename(process.argv[1]) === "craft-worktree.mjs";
if (invokedDirectly) {
  const result = runWorktreeCli();
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runWorktreeCli
};
