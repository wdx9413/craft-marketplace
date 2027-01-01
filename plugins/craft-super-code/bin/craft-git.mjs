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
function sha(text3, len = 8) {
  return createHash("sha256").update(String(text3)).digest("hex").slice(0, len);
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
    const hash4 = sha(realCwd, 12);
    const dir = path.join(ephemeralRoot, hash4);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash4}`,
      name: path.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash4,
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
function parseSimpleYaml(text3) {
  const lines = text3.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
  const applyLayer = (label2, layer) => {
    if (!layer || Object.keys(layer).length === 0) return;
    sources.push(label2);
    if (typeof layer.mainBranch === "string") record("trunk", { branch: layer.mainBranch.trim() }, label2);
    const mapping = layer.branchRoles;
    if (mapping !== void 0 && (!mapping || typeof mapping !== "object" || Array.isArray(mapping))) {
      throw Error("Expected git.branchRoles mapping");
    }
    const roles = Object.entries(mapping ?? {});
    if (roles.length > 32) throw Error("Too many git.branchRoles entries");
    for (const [role, row] of roles) record(role, row, label2);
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
  const shared = (dir, file, label2) => {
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
    applyLayer(label2, layer);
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
function tokenizeTopic(text3) {
  return [...new Set(
    String(text3 || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, " ").split(/\s+/u).filter((w) => w.length >= 2 && !["feat", "fix", "csc", "hotfix", "docs", "refactor"].includes(w))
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
var sensitive = (text3) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text3);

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
function findRuntimeFile(root, ...parts) {
  const primary = path4.join(resolveRuntimeTmpDir(root, { deferCreate: true }), ...parts);
  if (fs4.existsSync(primary)) return primary;
  const legacy = path4.join(path4.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs4.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/lib/context-settlement.mjs
import fs5 from "node:fs";
import { createRequire } from "node:module";
import path5 from "node:path";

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
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id2) => /^[\w-]{1,80}$/u.test(id2))])];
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
  const read3 = (name) => {
    try {
      const file = name + ".json";
      const runtime = path6.join(tmp, file);
      const current = fs6.existsSync(runtime);
      const target = current ? runtime : path6.join(wt, ".craft", "tmp", file);
      const expected = current ? canon(tmp) : path6.join(canon(wt), ".craft", "tmp");
      if (canon(target) !== path6.join(expected, file)) return {};
      const stat = fs6.lstatSync(target, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 512 * 1024) return {};
      return JSON.parse(fs6.readFileSync(target, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const gate = read3("task-gate");
  if (gate.taskId && gate.branch === task.branch) {
    task.gateId = text(gate.taskId);
    task.delivery = text(gate.deliveryStatus);
    const state = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/u.test(gate.taskId) ? read3(`tasks/${gate.taskId}/state`) : {};
    if (!task.progress) task.progress = text(state.planSummary);
    if (!task.next && Array.isArray(state.acceptanceItems)) task.next = text(state.acceptanceItems.join(", "));
    const verify = read3("verify-last");
    const review = read3("review-last");
    if (verify.taskId === gate.taskId && verify.planHash === gate.planHash) {
      task.verification = verify.ok === true ? "pass" : "fail";
      task.verifiedAt = text(verify.at);
    }
    if (review.taskId === gate.taskId && review.planHash === gate.planHash) task.review = text(review.verdict);
  }
  return wt;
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

// craft-super-code/scripts/craft-git.mjs
import path26 from "node:path";
import fs28 from "node:fs";
import { createHash as createHash14 } from "node:crypto";
import { execFileSync as execFileSync5, spawnSync as spawnSync7 } from "node:child_process";

// craft-super-code/scripts/lib/project-policy.mjs
import fs7 from "node:fs";
import path7 from "node:path";
import { createHash as createHash3 } from "node:crypto";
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
var criticalPath = /\b(?:auth(?:n|z|entication|ori[sz](?:e|ation))?|oauth2?|permissions?|rbac|acl|access control|grants?|tenants?|isolation|rls|billing|payments?|pay|refunds?|wallets?|money|funds?|transfers?|ledger|payouts?|withdrawals?|balances?|delet(?:e|ion)s?|purge|erase|drop|truncate|outbound|egress|webhooks?|exports?|pii|exfiltration)\b|授权|鉴权|权限|租户|隔离|支付|退款|资金|转账|删除|外发|导出/iu;
var highPath = /\b(?:state machine|workflow|migrations?|schema|contracts?|security|secrets?|tokens?|guard|polic(?:y|ies))\b|状态机|迁移|核心契约/iu;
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
function coverageForPath(config, file) {
  const normalized = file.replaceAll("\\", "/");
  const words = normalized.replace(/([A-Z])([A-Z][a-z])/gu, "$1 $2").replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[_-]/gu, " ");
  const policy = config.riskPolicy;
  if (!policy) return { thresholds: config.thresholds, sources: config.sources };
  let risk = policy.risk;
  for (const [pattern, tier] of Object.entries(policy.paths)) {
    if (path7.posix.matchesGlob(normalized, pattern)) risk = stronger(risk, tier);
  }
  if (criticalPath.test(words)) risk = "critical";
  else if (highPath.test(words)) risk = stronger(risk, "high");
  return { ...resolveThresholds(config, risk), risk: risk ?? "normal" };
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
  const digest2 = createHash3("sha256").update(raw).digest("hex");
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
  const docs2 = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs7.existsSync(path7.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs2)) if (Object.hasOwn(policy.docs ?? {}, key)) docs2[key] = policy.docs[key];
  for (const dir of Object.values(docs2)) {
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
  const authoritative = Object.keys(docs2).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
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
    docs: docs2,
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
import path12 from "node:path";
import fs11 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs10 from "node:fs";
import path11 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash5 } from "node:crypto";
import path9 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash4, randomUUID as randomUUID3 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";
import { StringDecoder } from "node:string_decoder";
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
function read(file, limit) {
  if (!path8.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs8.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs8.readFileSync(file, "utf8");
}
function applyEventToBucket(bucket, event2) {
  const m = event2.metrics ?? {};
  const bump = (role, metric, n) => {
    if (typeof n !== "number" || !valid(n))
      return;
    const map = bucket[role] ?? {};
    const next = (map[metric] ?? 0) + n;
    if (!valid(next)) {
      bucket.incomplete = true;
      return;
    }
    map[metric] = next;
    bucket[role] = map;
  };
  switch (event2.plugin) {
    case "craft-context":
      if (event2.cmd === "hook-recall")
        bump("recall", "displayed", m.displayed_count);
      if (event2.cmd === "use")
        bump("recall", "adoptions", Number(m.adopted === true));
      break;
    case "craft-codebase":
      if (event2.cmd === "impact") {
        bump("impact", "callers", m.callers);
        bump("impact", "truncated", Number(m.truncated === true));
      }
      break;
    case "craft-slim":
      if (event2.cmd === "expand") {
        bump("compression", "expansions", 1);
        if (!bucket.unknownExpansionCost) {
          const map = bucket.compression;
          const amount = m.expanded_chars;
          if (typeof amount === "number" && valid(amount) && valid((map.expandedChars ?? 0) + amount)) {
            bump("compression", "expandedChars", amount);
          } else {
            bucket.unknownExpansionCost = true;
            delete map.expandedChars;
          }
        }
      }
      bump("compression", "rawChars", m.raw_chars);
      bump("compression", "savedChars", m.saved_chars);
      break;
    case "craft-datasec":
      bump("protection", "denials", Number(event2.outcome === "denied"));
      bump("protection", "stopRequests", Number(m.decision === "stop_requested"));
      bump("protection", "redactions", Number(m.decision === "redacted"));
      break;
    case "craft-super-code":
      if (event2.cmd === "verify")
        bump("verification", event2.outcome === "ok" ? "passes" : "failures", 1);
      break;
  }
}
function updateDailySummary(dir, dayStr, jsonlPath, event2, appendedBytes) {
  const th = typeof event2.metrics?.task_hash === "string" ? event2.metrics.task_hash : "";
  const summaryPath = path8.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs8.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs8.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs8.existsSync(summaryPath)) {
    try {
      const parsed = JSON.parse(read(summaryPath, MAX_SUMMARY_BYTES));
      if (parsed.schema === DAILY_SUMMARY_SCHEMA && parsed.day === dayStr && parsed.tasks && typeof parsed.tasks === "object" && jsonlStat.size === parsed.jsonlBytes + appendedBytes) {
        data = parsed;
      } else {
        invalidate();
        return;
      }
    } catch {
      invalidate();
      return;
    }
  } else {
    if (jsonlStat.size !== appendedBytes)
      return;
    data = { schema: DAILY_SUMMARY_SCHEMA, day: dayStr, jsonlBytes: 0, tasks: {} };
  }
  const atMs = event2.at ? Date.parse(event2.at) : NaN;
  if (Number.isFinite(atMs)) {
    data.minAtMs = data.minAtMs === void 0 ? atMs : Math.min(data.minAtMs, atMs);
    data.maxAtMs = data.maxAtMs === void 0 ? atMs : Math.max(data.maxAtMs, atMs);
  }
  if (th) {
    const bucket = data.tasks[th] ?? {};
    applyEventToBucket(bucket, event2);
    if (Object.keys(bucket).length > 0)
      data.tasks[th] = bucket;
  }
  data.jsonlBytes = jsonlStat.size;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > MAX_SUMMARY_BYTES) {
    invalidate();
    return;
  }
  const tmp = `${summaryPath}.${randomUUID3()}.tmp`;
  try {
    fs8.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs8.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs8.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path8.resolve(root), taskId];
  return createHash4("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash5("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event2) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path9.resolve(root)).slice(0, 24);
  const session = input.sessionId || env.SC_SESSION_ID || host === "codex" && env.CODEX_THREAD_ID;
  const sessionKey = session && scope ? opaque("session", scope, host, session).slice(0, 24) : void 0;
  const mismatch = host === "codex" && env.CODEX_THREAD_ID && session !== env.CODEX_THREAD_ID;
  const conflict = Boolean(mismatch || input.sessionId && env.SC_SESSION_ID && input.sessionId !== env.SC_SESSION_ID);
  const explicit = input.taskId === null ? void 0 : input.taskId || env.SC_TASK_ID;
  const local = root && explicit ? taskHash(root, explicit) : void 0;
  const existing = metrics.task_hash;
  if (input.taskId === null || conflict)
    delete metrics.task_hash;
  else if (local && (!id(existing, 24) || existing === local || input.taskId))
    metrics.task_hash = taskHash(root, explicit, env.CRAFT_TASK_GROUP);
  const task = id(metrics.task_hash, 24) ? metrics.task_hash : void 0;
  const run = task && env.CRAFT_RUN_ID ? opaque("run", task, env.CRAFT_RUN_ID).slice(0, 24) : void 0;
  const parent = env.CRAFT_TRACEPARENT?.match(/^00-((?!0{32})[a-f0-9]{32})-((?!0{16})[a-f0-9]{16})-[a-f0-9]{2}$/u);
  const linked = task && !conflict && (!env.SC_TASK_ID || !root || task === taskHash(root, env.SC_TASK_ID, env.CRAFT_TASK_GROUP));
  const link = {
    scope,
    session: sessionKey,
    run: linked ? run : void 0,
    traceId: linked && parent ? parent[1] : opaque("trace", task, linked && run || event2).slice(0, 32),
    spanId: opaque("span", event2).slice(0, 16),
    parentSpanId: linked && parent ? parent[2] : void 0,
    goal: linked && env.CRAFT_GOAL_ID ? opaque("goal", env.CRAFT_GOAL_ID).slice(0, 24) : void 0,
    environment: linked && id(env.CRAFT_ENV_DIGEST, 64) ? env.CRAFT_ENV_DIGEST : void 0,
    binding: conflict ? "conflict" : task ? "task" : sessionKey ? "session" : "unbound"
  };
  for (const key of Object.keys(link)) {
    if (link[key] === void 0)
      Reflect.deleteProperty(link, key);
  }
  return { metrics, link };
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash6, randomUUID as randomUUID4 } from "node:crypto";
import fs9 from "node:fs";
import os4 from "node:os";
import path10 from "node:path";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path10.join(env.CRAFT_DATA_DIR?.trim() || path10.join(os4.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path10.resolve(/^~[\\/]/u.test(rawPrimary) ? path10.join(os4.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path10.resolve(options.repoRoot);
  const scope = createHash6("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path10.resolve(os4.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative2 = path10.relative(repo, fallbackDir);
  const outside = path10.isAbsolute(relative2) || relative2.split(path10.sep)[0] === "..";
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
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs9.rmSync(path10.join(dir, name), { force: true });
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
    const target = path10.join(dir, filename);
    const isNewFile = !fs9.existsSync(target);
    fs9.appendFileSync(target, `${line}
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
  const now2 = input.now ?? /* @__PURE__ */ new Date();
  const repoRoot = input.repoRoot ?? options.repoRoot;
  const eventId = randomUUID4();
  const host = input.host ?? detectTraceHost(env);
  const event2 = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now2.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path10.basename(path10.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    ...linkEvent(input, env, repoRoot, host, eventId)
  };
  const day = formatDayUtc(now2);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event2);
  const appendedBytes = Buffer.byteLength(`${line}
`, "utf8");
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now2.getTime());
  if (primaryWritten) {
    try {
      updateDailySummary(primaryDir, day, primaryWritten, event2, appendedBytes);
    } catch {
    }
    return { written: true, path: primaryWritten, event: event2 };
  }
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now2.getTime());
    if (fallbackWritten) {
      try {
        updateDailySummary(fallbackDir, day, fallbackWritten, event2, appendedBytes);
      } catch {
      }
      return { written: true, path: fallbackWritten, event: event2 };
    }
  }
  return { written: false, path: null, event: event2 };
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
    root = fs10.realpathSync(values.root || root);
    const git2 = (...args) => execFileSync2("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref) => git2("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
    result = await handler({ root, git: git2, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  if (name === "delivery" && result?.recorded === true && (result.runId || result.observation || result.decisionId)) return;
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
  const full = path11.resolve(root, file);
  const rel = path11.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path11.isAbsolute(rel) && !rel.split(path11.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path11.sep)) {
    cursor = path11.join(cursor, part);
    requireInput(!fs10.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/source-baseline.mjs
function repositoryPath(root, file) {
  const full = safePath(root, file);
  requireInput(path12.relative(root, full).split(path12.sep).join("/") === file, "\u4F7F\u7528\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84");
  return full;
}
function text2(value) {
  return typeof value === "string" && value.length && value.trim() === value;
}
function collect(values, target) {
  requireInput(Array.isArray(values) && values.length && values.every(text2) && new Set(values).size === values.length, "\u9700\u6C42\u6E05\u5355\u7684\u573A\u666F\u548C\u8303\u56F4\u987B\u4E3A\u975E\u7A7A\u3001\u65E0\u91CD\u590D\u7684\u5B57\u7B26\u4E32\u6570\u7EC4");
  for (const value of values) target.add(value);
}
function match(label2, source, planned) {
  const selected = new Set(planned);
  const missing = [...source].filter((name) => !selected.has(name)).length;
  const extra = [...selected].filter((name) => !source.has(name)).length;
  requireInput(!missing && !extra, `\u8BA1\u5212\u4E0E\u539F\u59CB\u9700\u6C42\u7684${label2}\u4E0D\u4E00\u81F4\uFF0C\u9057\u6F0F ${missing} \u9879\uFF0C\u989D\u5916 ${extra} \u9879`);
}
function loadSource(root, file) {
  let rows;
  let raw;
  try {
    const full = repositoryPath(root, file);
    const stat = fs11.statSync(full);
    requireInput(stat.isFile() && stat.size <= 262144, "\u6587\u4EF6\u8FC7\u5927\u6216\u7C7B\u578B\u9519\u8BEF");
    raw = fs11.readFileSync(full);
    rows = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u68C0\u67E5\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84\u3001\u6587\u4EF6\u7C7B\u578B\u3001\u5927\u5C0F\u548C JSON \u683C\u5F0F");
  }
  return { rows, fingerprint: digest(raw) };
}
function compareBaseline(root, rows, acceptance, files) {
  requireInput(Array.isArray(rows) && rows.length, "\u539F\u59CB\u9700\u6C42\u6E05\u5355\u987B\u4E3A\u975E\u7A7A\u6570\u7EC4");
  const ids = /* @__PURE__ */ new Set();
  const cases = /* @__PURE__ */ new Set();
  const scope = /* @__PURE__ */ new Set();
  for (const row of rows) {
    requireInput(text2(row?.id) && !ids.has(row.id), "\u539F\u59CB\u9700\u6C42\u6807\u8BC6\u7F3A\u5931\u6216\u91CD\u590D");
    ids.add(row.id);
    collect(row.acceptance, cases);
    collect(row.scopeFiles, scope);
  }
  for (const name of scope) repositoryPath(root, name);
  match("\u573A\u666F", cases, acceptance);
  match("\u8303\u56F4", scope, files);
  return ids.size;
}
function matchesBaselineMap(rows, mapping) {
  return mapping.every(({ item, files, tests }) => {
    const matches = rows.filter((row) => row.acceptance.includes(item));
    const scope = new Set(matches.flatMap((row) => row.scopeFiles));
    return [...files, ...tests].every((file) => scope.has(file));
  });
}
function baselineProblem(root, task, mapping) {
  const baseline = task.requirementsBaseline;
  try {
    const { rows, fingerprint } = loadSource(root, baseline.file);
    if (fingerprint !== baseline.digest) throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u5DF2\u6539\u53D8\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u8BA1\u5212");
    compareBaseline(root, rows, task.acceptanceItems, task.scopeFiles);
    if (mapping && !matchesBaselineMap(rows, mapping)) {
      return { name: "map", reason: "\u5B9E\u73B0\u6216\u6D4B\u8BD5\u4E0E\u539F\u59CB\u9700\u6C42\u7684\u573A\u666F\u8303\u56F4\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u6620\u5C04" };
    }
  } catch (error) {
    return { name: "requirements_source", reason: error.message };
  }
}

// craft-super-code/scripts/lib/repair-budget.mjs
import { createHash as createHash7 } from "node:crypto";

// craft-super-code/scripts/lib/report.mjs
import fs12 from "node:fs";
function readEvidence(root, file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs12.constants;
  const fd = fs12.openSync(safePath(root, file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs12.fstatSync(fd);
    requireInput(stat.isFile() && stat.size <= limit, "Expected bounded evidence");
    const bytes = Buffer.alloc(stat.size + 1);
    const size = fs12.readSync(fd, bytes);
    requireInput(size === stat.size, "Incomplete evidence");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    fs12.closeSync(fd);
  }
}

// craft-super-code/scripts/lib/progress.mjs
import fs21 from "node:fs";

// craft-super-code/scripts/lib/evidence-integrity.mjs
var testPath = /(?:^|\/)(?:tests?\/|__tests__\/|test[-_.])|(?:[.-](?:spec|test)\.|Test\.java$|_test\.)/iu;
function linksImplementation(files, tests, verify) {
  const sources = files.filter((f) => /\.[cm]?[jt]sx?$/u.test(f) && !testPath.test(f));
  const measured = verify.testCommands.some((cmd) => cmd.startsWith("node --test ") && cmd.split(/[\s'"]+/u).some((token) => tests.includes(token.replace(/^\.\//u, ""))));
  if (!sources.length || !measured) return true;
  const reached = /* @__PURE__ */ new Set();
  for (const group of verify.nodeExecution ?? []) {
    if (group.truncated) continue;
    for (const worker of group.workers) {
      if (tests.includes(worker.test)) {
        for (const file of worker.files) reached.add(file);
      }
    }
    if (group.workers.length && group.workers.every((worker) => tests.includes(worker.test))) {
      for (const file of group.unassigned) reached.add(file);
    }
  }
  return sources.every((f) => reached.has(f));
}

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash8 } from "node:crypto";
import fs13 from "node:fs";
import path13 from "node:path";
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
  const res = spawnSync3("git", args, {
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
function gitTrim(runGit2, root, args) {
  const res = runGit2(root, args);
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
      const digest2 = createHash8("sha256").update(`SYMLINK\0${target}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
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
    const digest2 = createHash8("sha256").update(buf).digest("hex");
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
function computeRawScopedFingerprint({ runGit: runGit2, root, scope, baseSha, targetSha, headSha, treeSha, branch, rawArgs, numstatArgs }) {
  const rawRes = runGit2(root, rawArgs);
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
  const numRes = runGit2(root, numstatArgs);
  const binaryFiles = numRes.status === 0 ? parseBinaryNumstatZ(numRes.stdout) : [];
  const hasher = createHash8("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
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
  const runGit2 = options.runGit || defaultRunGit;
  const fsOps = options.fsOps || fs13;
  if (!VALID_SCOPES.includes(scope)) {
    return makeUnknownResult({ scope, unknownReasons: [`invalid_scope:${scope}`] });
  }
  const branch = gitTrim(runGit2, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = gitTrim(runGit2, root, ["rev-parse", "--verify", "HEAD"]);
  const treeSha = headSha ? gitTrim(runGit2, root, ["rev-parse", "--verify", "HEAD^{tree}"]) : null;
  if (scope === "staged") {
    const baseSha2 = headSha || EMPTY_TREE_SHA;
    return computeRawScopedFingerprint({
      runGit: runGit2,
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
    const resolvedTarget = gitTrim(runGit2, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedTarget) {
      return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_target_ref:${targetRef}`] });
    }
    let resolvedBase;
    if (options.baseRef) {
      resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", options.baseRef]);
      if (!resolvedBase) {
        return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_base_ref:${options.baseRef}`] });
      }
    } else {
      resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", `${resolvedTarget}~1`]) || EMPTY_TREE_SHA;
    }
    return computeRawScopedFingerprint({
      runGit: runGit2,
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
    const resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", baseRef]);
    const resolvedTarget = gitTrim(runGit2, root, ["rev-parse", "--verify", targetRef]);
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
    const mt = runGit2(root, ["merge-tree", "--write-tree", resolvedBase, resolvedTarget]);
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
      runGit: runGit2,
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
  const statusRes = runGit2(root, ["status", "--porcelain=v1", "-z", "-uall"]);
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
    const lsRes = runGit2(root, ["ls-files", "-s", "-z", "--", ...trackedPaths]);
    if (lsRes.status === 0) indexBlobs = parseIndexBlobsZ(lsRes.stdout);
  }
  const untrackedHashed = [];
  const binaryFiles = [];
  const unknownReasons = [];
  const hasher = createHash8("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path13.join(root, entry.path);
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
    const base = path13.posix.basename(rel);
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

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs15 from "node:fs";
import os5 from "node:os";
import path15 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// craft-super-code/scripts/test-quality-check.mjs
import fs14 from "node:fs";
import path14 from "node:path";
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
    full = path14.join(full, part);
    if (fs14.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text3) => text3.replace(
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
  for (const match2 of body.matchAll(call)) {
    const first = argumentsAt(body, match2.index + match2[0].length - 1);
    if (!first) continue;
    let method = match2[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match2.index, call: match2[1], method, operands, rule: weakness(method, operands, literal, mocks) });
    if (rows.length > 2048) break;
  }
  return rows;
}
function duplicateTests(raw, body, seen, emit) {
  for (const m of body.matchAll(/\b(?:it|test)\s*\(/gu)) {
    const callback = argumentsAt(body, m.index + m[0].length - 1)?.args.at(-1);
    if (!callback) continue;
    const key = normalize(raw.slice(...callback));
    if (!/=>|function/u.test(key)) continue;
    if (seen.has(key)) emit(m.index, "duplicate-test");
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
    const stat = fs14.statSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat.size;
    if (!stat.isFile() || stat.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs14.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id2, re] of rules) if (re.test(line)) emit(i + 1, id2);
      } else if (strategy.protectProductionCode !== false && /\b(?:if|when|unless|case)\b|\?|&&|\|\|/u.test(line) && (testBranch.test(line) || /\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b/u.test(line) && testBranch.test(original[i]))) emit(i + 1, "production-test-branch");
    }
    if (test && /\.[cm]?[jt]sx?$/u.test(file)) {
      const at = (offset, rule) => emit(body.slice(0, offset).split("\n").length, rule);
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
  const root = path14.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs14.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync3("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path14.basename(process.argv[1]) === "test-quality-check.mjs" && path14.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
function assertionOffsets(file) {
  const stat = fs15.statSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) return [];
  const raw = fs15.readFileSync(file, "utf8");
  const body = maskCode(raw);
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  const rows = inspectAssertions(raw, body);
  return rows.length > 2048 || rows.some((row) => row.rule) ? [] : rows.map((row) => row.offset);
}
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/gate-edit-check.mjs
import fs16 from "node:fs";
import path16 from "node:path";
import { spawnSync as spawnSync4 } from "node:child_process";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage() {
  return `gate-edit-check.mjs \u2014 \u68C0\u6D4B"\u653E\u5BBD\u8D28\u91CF\u95E8"\u5F0F\u6539\u52A8

\u7528\u6CD5\uFF1A
  node scripts/gate-edit-check.mjs [--root DIR] [--base REF] [--patch FILE]
                                   [--strict] [--fail-on high|medium] [--json] [--help]

\u8F93\u5165\u6765\u6E90\uFF08\u4E8C\u9009\u4E00\uFF09\uFF1A
  --base REF     \u4E0E REF\uFF08\u9ED8\u8BA4 HEAD\uFF09\u6BD4\u8F83\uFF0C\u8BFB\u53D6 git diff --unified=0
  --patch FILE   \u76F4\u63A5\u8BFB\u53D6\u7EDF\u4E00 diff \u6587\u672C

\u89C4\u5219\u6458\u8981\uFF1A
  high    \u65B0\u589E skip/only\u3001\u5220\u9664\u65AD\u8A00\u3001\u964D\u4F4E\u9608\u503C
  medium  \u65B0\u589E lint/type ignore\u3001\u541E\u9519\u914D\u7F6E\u3001\u5220\u6D4B\u8BD5\u3001skip \u914D\u7F6E

\u9000\u51FA\u7B56\u7565\uFF1A
  --strict            \u4EFB\u610F\u547D\u4E2D \u2192 exit 1
  --fail-on LEVEL     \u547D\u4E2D\u8FBE\u5230 high|medium \u7EA7\u522B \u2192 exit 1
  \u9ED8\u8BA4                \u53EA\u62A5\u544A\uFF0Cexit 0

\u9000\u51FA\u7801\uFF1A0 \u65E0\u547D\u4E2D\u6216\u672A\u8FBE\u9608\u503C\uFF0C1 \u547D\u4E2D\u5E76\u89E6\u53D1\u9000\u51FA\u7B56\u7565\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs3(argv) {
  const args = {
    root: process.cwd(),
    base: "HEAD",
    patch: null,
    strict: false,
    failOn: null,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError("--fail-on \u5FC5\u987B\u662F high|medium");
        break;
      }
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
var SEVERITY_RANK = { medium: 1, high: 2 };
var ADDED_RULES = [
  [/\bit\.skip\s*\(/, "added_it_skip", "high"],
  [/\bdescribe\.skip\s*\(/, "added_describe_skip", "high"],
  [/\btest\.skip\s*\(/, "added_test_skip", "high"],
  [/\bxit\s*\(/, "added_xit", "high"],
  [/\.only\s*\(/, "added_test_only", "high"],
  [/eslint-disable/, "added_eslint_disable", "medium"],
  [/@ts-ignore/, "added_ts_ignore", "medium"],
  [/@ts-expect-error/, "added_ts_expect_error", "medium"],
  [/#\s*type:\s*ignore/, "added_py_type_ignore", "medium"],
  [/\/\/\s*nolint|\/\*\s*nolint/i, "added_nolint", "medium"],
  [/noinspection\b/, "added_noinspection", "medium"],
  [/pylint:\s*disable/, "added_pylint_disable", "medium"],
  [/\|\|\s*true\b/, "added_or_true", "medium"],
  [/continue-on-error:\s*true/, "added_continue_on_error", "medium"],
  [/if:\s*always\(\)/, "added_if_always", "medium"],
  [/set\s*\+\s*e\b/, "added_set_plus_e", "medium"],
  [/allow_failure:\s*true/, "added_allow_failure", "medium"],
  [/\bskip:\s*true\b/, "added_skip_true", "medium"],
  [/--passWithNoTests\b/, "added_pass_with_no_tests", "medium"],
  [/--no-verify\b/, "added_no_verify", "medium"]
];
var THRESHOLD_KEYS = [
  [/--threshold[=\s]/, "lowered_threshold"],
  [/coverageThreshold/, "lowered_coverage_threshold"],
  [/--min-[a-z-]+[=\s]/i, "lowered_min_flag"],
  [/fail_under[=\s:]/, "lowered_fail_under"]
];
function firstNumber(text3) {
  const match2 = String(text3).match(/-?\d+(?:\.\d+)?/);
  return match2 === null ? null : Number(match2[0]);
}
function parseUnifiedDiff(text3) {
  const lines = String(text3).split(/\r?\n/);
  const files = [];
  let current = null;
  let original;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines) {
    if (line === "") continue;
    if (line.startsWith("--- a/")) original = line.slice(6);
    const fileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (fileMatch) {
      if (original && fileMatch[1] === "/dev/null") fileMatch[1] = original;
      original = null;
      current = { file: fileMatch[1].replace(/^"|"$/g, ""), hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    const hunkMatch = line.match(/^@@\s*-(\d+)(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/);
    if (hunkMatch && current) {
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      hunk = { lines: [], newFileStart: Number(hunkMatch[2]) === 0 };
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      hunk = null;
      continue;
    }
    if (line.startsWith("+")) {
      hunk.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return files;
}
function analyzeDiff(parsedFiles) {
  const findings = [];
  for (const parsed of parsedFiles) {
    const file = parsed.file;
    const isTestFile2 = /(?:^|\/)test[-_]|(^|[/\\])(test|tests|spec|__tests__)([/\\.]|$)|\.(test|spec)\.[a-z]+$/i.test(file);
    const parsedLines = parsed.hunks.flatMap((hunk) => hunk.lines);
    const deleted = parsedLines.filter((entry) => entry.type === "del");
    const added = parsedLines.filter((entry) => entry.type === "add");
    const wholeFileDeleted = parsed.hunks.length > 0 && parsed.hunks.every((hunk) => hunk.newFileStart) && deleted.length > 0;
    if (isTestFile2 && wholeFileDeleted) {
      findings.push({
        file,
        line: deleted[0].oldNo ?? 1,
        rule: "deleted_test_file",
        severity: "medium",
        evidence: `\u6D4B\u8BD5\u6587\u4EF6\u88AB\u6574\u4F53\u5220\u9664\uFF08${deleted.length} \u884C\u5220\u9664\uFF0C0 \u884C\u65B0\u589E\uFF09`
      });
      continue;
    }
    for (const entry of added) {
      for (const [regex, rule, severity] of ADDED_RULES) {
        const definition = `[${regex}, "${rule}", "${severity}"]`;
        if (entry.text.trim().replace(/,$/u, "") === definition) continue;
        if (regex.test(entry.text)) {
          findings.push({
            file,
            line: entry.newNo ?? 0,
            rule,
            severity,
            evidence: `+ ${entry.text.trim().slice(0, 200)}`
          });
        }
      }
    }
    const removedLines = deleted.map((entry) => entry.text);
    const addedTexts = added.map((entry) => entry.text);
    for (const [keyRegex, rule] of THRESHOLD_KEYS) {
      const oldValues = [];
      for (const text3 of removedLines) {
        if (keyRegex.test(text3)) {
          const value = firstNumber(text3);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text3 of addedTexts) {
        if (!keyRegex.test(text3)) continue;
        const value = firstNumber(text3);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text3)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text3.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text3) => /\b(expect\(|assert\.)\b/.test(text3) && !/^\s*(\/\/|#|\/\*)/.test(text3)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text3) => /^\s*(\/\/|#|\/\*)/.test(text3) && text3.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
        );
        const reAdded = hunkAdded.includes(entry.text.trim());
        if (hunkAddedAssertions >= hunkDeletedAssertions && !commentedInAdd) continue;
        if (!reAdded) {
          findings.push({
            file,
            line: entry.oldNo ?? 0,
            rule: "removed_assertion",
            severity: "high",
            evidence: commentedInAdd ? `\u65AD\u8A00\u88AB\u6CE8\u91CA\uFF1A- ${entry.text.trim().slice(0, 160)}\uFF08\u65B0\u884C\u4E3A\u6CE8\u91CA\uFF09` : `\u65AD\u8A00\u88AB\u5220\u9664\uFF1A- ${entry.text.trim().slice(0, 160)}`
          });
        }
      }
    }
    for (const entry of deleted) {
      if (/\b(test|it)\s*\(\s*["'`]/.test(entry.text)) {
        findings.push({
          file,
          line: entry.oldNo ?? 0,
          rule: "removed_test_definition",
          severity: "medium",
          evidence: `- ${entry.text.trim().slice(0, 200)}`
        });
      }
    }
  }
  return findings;
}
function readPatchOrGitDiff(args, root) {
  if (args.patch) {
    const patchPath = path16.isAbsolute(args.patch) ? args.patch : path16.resolve(root, args.patch);
    try {
      return fs16.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe = spawnSync4("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe.status !== 0 || String(probe.stdout).trim() !== "true") {
    log("\u5F53\u524D\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93\uFF0C\u89C6\u4E3A\u65E0\u6539\u52A8");
    return "";
  }
  const diff = spawnSync4("git", ["diff", "--unified=0", args.base, "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (diff.error || diff.status === null) {
    log(`git diff \u6267\u884C\u5931\u8D25: ${diff.error ? diff.error.message : "\u65E0\u72B6\u6001"}`);
    process.exit(2);
  }
  if (diff.status !== 0) {
    log(`git diff \u5931\u8D25 (exit ${diff.status}): ${String(diff.stderr || "").trim().slice(0, 200)}`);
    process.exit(2);
  }
  return String(diff.stdout || "");
}
function main2(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs3(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  const root = path16.resolve(args.root);
  if (!fs16.existsSync(root) || !fs16.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const diffText = readPatchOrGitDiff(args, root);
  const parsedFiles = parseUnifiedDiff(diffText);
  const findings = analyzeDiff(parsedFiles);
  let failed = false;
  let reason = "";
  if (args.strict && findings.length > 0) {
    failed = true;
    reason = `--strict\uFF1A\u547D\u4E2D ${findings.length} \u6761`;
  } else if (args.failOn && findings.some((finding) => (SEVERITY_RANK[finding.severity] ?? 0) >= SEVERITY_RANK[args.failOn])) {
    failed = true;
    reason = `\u547D\u4E2D\u8FBE\u5230 --fail-on ${args.failOn} \u7EA7\u522B`;
  }
  const ok = !failed;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, findings })}
`);
  } else {
    console.log(`gate-edit-check: root=${root} \u68C0\u51FA ${parsedFiles.length} \u4E2A\u6587\u4EF6\uFF0C\u547D\u4E2D ${findings.length} \u6761`);
    for (const finding of findings) {
      console.log(`  ${finding.severity.toUpperCase().padEnd(6)} ${finding.file}:${finding.line} [${finding.rule}] ${finding.evidence}`);
    }
    if (failed) console.log(`\u7ED3\u8BBA: FAIL \u2014 ${reason}`);
    else console.log(`\u7ED3\u8BBA: PASS`);
  }
  return failed ? 1 : 0;
}
var invokedDirectly = Boolean(process.argv[1]) && path16.resolve(process.argv[1]) === fileURLToPath3(import.meta.url) && path16.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly) {
  try {
    process.exitCode = main2();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/lib/steering.mjs
import fs17 from "node:fs";
import path17 from "node:path";

// craft-usage/transcripts.ts
import { createReadStream, existsSync as existsSync2 } from "node:fs";
import { readdir, readFile, lstat } from "node:fs/promises";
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
    cache_read_tokens: read3,
    cache_write_tokens: write,
    reasoning_tokens: reasoning
  } = rawTokens(record.usage);
  const separateCache = record.host === "claude" || record.inputKind === "separate";
  const totalInput = separateCache ? sum(input, read3, write) : input;
  const cached = write === null ? read3 : sum(read3, write);
  const uncached = separateCache ? input : input === null || cached === null ? null : count(input - cached);
  const visibleOnly = record.outputKind === "visible";
  const totalOutput = visibleOnly ? sum(output, reasoning) : output;
  const visible = visibleOnly ? output : output === null || reasoning === null ? null : count(output - reasoning);
  return {
    total_input_tokens: totalInput,
    uncached_input_tokens: uncached,
    cache_read_tokens: read3,
    cache_write_tokens: write,
    total_output_tokens: totalOutput,
    reasoning_tokens: reasoning,
    visible_output_tokens: visible,
    total_tokens: sum(totalInput, totalOutput)
  };
}
var dimensions = Object.keys(normalizeTokens({ host: "codex", usage: {} }));

// craft-usage/request-metadata.ts
import { createHash as createHash9 } from "node:crypto";

// craft-usage/transcripts.ts
import { join as join2, relative, sep } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, lstat as lstat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash11 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash10 } from "node:crypto";
import fs18 from "node:fs";
import os6 from "node:os";
import path18 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync as readFileSync2 } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path19 from "node:path";
import fs19 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs20 from "node:fs";
import path20 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
function load2(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = safePath(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs20.existsSync(file) ? JSON.parse(fs20.readFileSync(file, "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read3 = (kind) => {
    const receipt = readTaskEvidence(root, kind, state);
    if (kind === "verify" && fp.scope === "commit" && receipt?.cleanHead !== fp.headSha) return null;
    return receipt?.diffHash === fp.digest && !receipt.mutatedDuringRun ? receipt : null;
  };
  const verify = read3("verify");
  const review = read3("review");
  const evidence = hash([verify, review, read3("coverage"), data.rows, data.author]);
  return { items, file, data, verify, review, evidence, managed: task.lifecycle };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token) => token.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify, managed) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)) && (!managed || linksImplementation(
    row.files.filter((f) => fs20.existsSync(safePath(root, f))),
    row.tests,
    verify
  )));
}
var downstream = ["deployment", "runtime", "reproduction", "followUp"];
function followUp(observations) {
  const rows = downstream.map((stage) => observations[stage]).filter(Boolean);
  const missing = downstream.filter((stage) => observations[stage]?.result !== "pass");
  const mixed = new Set(rows.map((row) => row.target)).size > 1;
  const state = !rows.length ? "unobserved" : mixed ? "mixed-targets" : rows.some((row) => row.result === "fail") ? "failed" : rows.some((row) => row.result === "paused") ? "paused" : missing.length ? "pending" : "reported";
  return { state, missing, authorized: false };
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review, evidence, managed } = load2(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify, managed));
  const fresh2 = tested && data.verification === hash([evidence, data.qa, data.reviewer]);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh2 && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh2 && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, followUp: followUp(observations), verification, ready: rows.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows };
}

// craft-super-code/scripts/lib/progress.mjs
function implementationFiles(root, files) {
  const { docFiles } = classifyChangedFiles(root, { files });
  return files.filter((file) => !docFiles.includes(file) && !testPath.test(file));
}
function targets(root, files) {
  const behavior = implementationFiles(root, files);
  if (behavior.length) return behavior;
  const classified = classifyChangedFiles(root, { files });
  return classified.isPureDocs ? classified.docFiles : classified.executableFiles;
}
function localProof(root, task, fp, item, verify) {
  const expected = targets(root, item.files);
  const changed = expected.filter((f) => fp.files.includes(f));
  if (!changed.length || changed.length !== expected.length) return { reason: "missing_implementation", expected };
  if (classifyChangedFiles(root, { files: item.files }).isPureDocs) return { changed };
  const tests = new Set(item.files.filter((f) => testPath.test(f)));
  const fresh2 = verify?.ok && verify.status === "pass" && verify.antiGaming === true && checkReceiptFreshness(verify, { fp, taskId: task.taskId, currentBranch: task.branch }).fresh;
  if (fresh2 && verify.retirement) {
    for (const decision of verify.retirement.decisions) {
      for (const deleted of decision.deleted) {
        if (tests.delete(deleted)) tests.add(decision.replacement);
      }
    }
  }
  return {
    changed,
    tests: [...tests],
    reason: fresh2 ? "select_executed_tests" : "verify_current_diff",
    verification: fresh2 ? verify : null
  };
}

// craft-context/verification-receipts.ts
import { createHash as createHash12 } from "node:crypto";
import { spawnSync as spawnSync5 } from "node:child_process";
import fs23 from "node:fs";
import path22 from "node:path";

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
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
var TOKEN_PATTERN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");

// craft-context/fs-lock.ts
import fs22 from "node:fs";
import { randomUUID as randomUUID5 } from "node:crypto";
import path21 from "node:path";
var DEFAULT_LOCK_STALE_MS = 10 * 60 * 1e3;

// craft-context/verification-receipts.ts
var VERIFY_FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_BYTES = 256 * 1024;

// craft-super-code/scripts/lib/document-impact.mjs
import fs24 from "node:fs";
import path23 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";
var rules2 = [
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
  const targets2 = /* @__PURE__ */ new Set();
  for (const file of sources) {
    for (const [pattern, keys] of rules2) if (pattern.test(file) || pattern.test(goal)) keys.forEach((k) => targets2.add(k));
  }
  return { sources, targets: [...targets2] };
}

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs25 from "node:fs";
var hash2 = (value) => digest(JSON.stringify(value));
var unique = (list) => Array.isArray(list) && new Set(list).size === list.length;
var label = (s) => typeof s === "string" && s.trim().length > 0 && s.length <= 500 && !sensitive(s);
function suggest({ acceptanceItems, scopeFiles }) {
  const combined = () => [{
    id: "main",
    goal: acceptanceItems.length === 1 ? acceptanceItems[0] : `\u8054\u5408\u9A8C\u8BC1 ${acceptanceItems.length} \u4E2A\u9A8C\u6536\u573A\u666F`,
    scenarios: acceptanceItems,
    files: scopeFiles,
    needs: [],
    check: "\u9010\u9879\u9A8C\u8BC1\u5B9E\u9645\u5165\u53E3\u4E0E\u9884\u671F\u7ED3\u679C"
  }];
  if (acceptanceItems.length === 1 || acceptanceItems.length > 64) return combined();
  const mentions = acceptanceItems.map((s) => new Set(s.split(/[\s`，。、,]+/u)));
  const shared = scopeFiles.filter((f) => !mentions.some((words) => words.has(f)));
  const plan = acceptanceItems.map((goal, i) => {
    const files = scopeFiles.filter((f) => mentions[i].has(f) || shared.includes(f));
    return {
      id: `result-${i + 1}`,
      goal,
      scenarios: [goal],
      files: files.length ? files : scopeFiles,
      needs: [],
      check: `\u4ECE\u5B9E\u9645\u5165\u53E3\u6838\u9A8C\u300C${goal}\u300D\u53CA\u5F02\u5E38\u53CD\u4F8B`.slice(0, 500)
    };
  });
  return JSON.stringify(plan).length > 32e3 ? combined() : plan;
}
function assess(items) {
  const ancestors = /* @__PURE__ */ new Map();
  const writers = /* @__PURE__ */ new Map();
  const signatures = /* @__PURE__ */ new Map();
  const notices = /* @__PURE__ */ new Set();
  for (const { id: id2, goal, scenarios, files, needs, check } of items) {
    if (/(?:新增|新建|引入).{0,12}(?:页面|模块|入口|规则库|插件|平台)/u.test(goal)) {
      notices.add(`${id2} \u6838\u5B9E\u5DF2\u6709\u80FD\u529B\u3001\u914D\u7F6E\u548C\u6570\u636E\u80FD\u5426\u590D\u7528\uFF0C\u8BF4\u660E\u65B0\u589E\u6982\u5FF5\u7684\u5FC5\u8981\u6027\u3002`);
    }
    if (/跳转|绕开|绕过|改用其他/u.test(goal)) notices.add(`${id2} \u4ECE\u539F\u5165\u53E3\u9A8C\u6536\u7528\u6237\u76EE\u6807\uFF0C\u786E\u8BA4\u662F\u5426\u5141\u8BB8\u6539\u53D8\u64CD\u4F5C\u8DEF\u5F84\u3002`);
    if (scenarios.length > 1) notices.add(`${id2} \u542B\u591A\u4E2A\u573A\u666F\uFF0C\u786E\u8BA4\u80FD\u5426\u72EC\u7ACB\u9A8C\u6536\u5E76\u5206\u522B\u4EA4\u4ED8\u3002`);
    if ([goal, check].some((value) => /^(?:todo|待定|待补充|通过)$/iu.test(value.trim()))) {
      notices.add(`${id2} \u8BF7\u5199\u660E\u53EF\u89C2\u5BDF\u7ED3\u679C\u3001\u5B9E\u9645\u5165\u53E3\u548C\u5931\u8D25\u6761\u4EF6\u3002`);
    }
    const indirect = new Set(needs.flatMap((dep) => [...ancestors.get(dep)]));
    for (const dep of needs) {
      if (indirect.has(dep)) notices.add(`${id2} \u5DF2\u95F4\u63A5\u4F9D\u8D56 ${dep}\uFF0C\u68C0\u67E5\u662F\u5426\u9700\u8981\u76F4\u63A5\u4F9D\u8D56\u3002`);
    }
    const upstream = /* @__PURE__ */ new Set([...indirect, ...needs]);
    ancestors.set(id2, upstream);
    const signature = hash2([[...scenarios].sort(), [...files].sort()]);
    if (signatures.has(signature)) {
      notices.add(`${id2} \u548C ${signatures.get(signature)} \u573A\u666F\u4E0E\u5199\u5165\u8303\u56F4\u76F8\u540C\uFF0C\u8003\u8651\u5408\u5E76\u6216\u660E\u786E\u5404\u81EA\u7ED3\u679C\u3002`);
    }
    signatures.set(signature, id2);
    for (const file of files) {
      const others = writers.get(file) ?? [];
      const conflict = others.find((other) => !upstream.has(other));
      if (conflict) notices.add(`${id2} \u548C ${conflict} \u5171\u4EAB\u5199\u5165\u6587\u4EF6\uFF0C\u9700\u4E32\u884C\u6267\u884C\u6216\u5212\u5206\u6587\u4EF6\u8303\u56F4\u3002`);
      writers.set(file, [...others, id2]);
    }
  }
  return [...notices];
}
function organize(task, input) {
  requireInput(Array.isArray(input) && input.length > 0 && input.length <= 64, "\u5B9E\u65BD\u8BA1\u5212\u9700\u8981 1 \u81F3 64 \u4E2A\u4EA4\u4ED8\u9879");
  const ids = /* @__PURE__ */ new Set();
  const covered = /* @__PURE__ */ new Set();
  const writes = /* @__PURE__ */ new Set();
  const pending = input.map((item) => {
    requireInput(item && typeof item.id === "string" && /^[a-zA-Z][\w-]{0,39}$/u.test(item.id) && !ids.has(item.id), "\u4EA4\u4ED8\u9879\u6807\u8BC6\u65E0\u6548\u6216\u91CD\u590D");
    const { id: id2, goal, scenarios, files, needs, check } = item;
    ids.add(id2);
    requireInput(label(goal) && label(check) && unique(needs), "\u8BF7\u8865\u5145\u76EE\u6807\u3001\u9A8C\u8BC1\u65B9\u5F0F\u548C\u4E0D\u91CD\u590D\u7684\u4F9D\u8D56");
    requireInput(
      unique(scenarios) && scenarios.length && scenarios.every((s) => task.acceptanceItems.includes(s)),
      "\u9A8C\u6536\u573A\u666F\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    requireInput(
      unique(files) && files.length && files.every((file) => task.scopeFiles.includes(file)),
      "\u5199\u5165\u6587\u4EF6\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    for (const s of scenarios) covered.add(s);
    for (const f of files) writes.add(f);
    return { id: id2, goal, scenarios, files, needs, check };
  });
  requireInput(task.acceptanceItems.every((s) => covered.has(s)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u9A8C\u6536\u573A\u666F");
  requireInput(task.scopeFiles.every((f) => writes.has(f)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u8303\u56F4\u5185\u6587\u4EF6");
  const ordered = [];
  const done = /* @__PURE__ */ new Set();
  while (pending.length) {
    const index = pending.findIndex((item2) => item2.needs.every((id2) => done.has(id2)));
    requireInput(index >= 0, "\u4EA4\u4ED8\u4F9D\u8D56\u672A\u77E5\u6216\u6210\u73AF");
    const [item] = pending.splice(index, 1);
    done.add(item.id);
    ordered.push(item);
  }
  requireInput(JSON.stringify(ordered).length <= 32e3, "\u5B9E\u65BD\u8BA1\u5212\u8FC7\u957F\uFF0C\u8BF7\u6309\u91CC\u7A0B\u7891\u7F29\u5C0F\u8303\u56F4");
  return ordered;
}
function snapshot(root, file) {
  const name = safePath(root, file);
  const stat = fs25.statSync(name, { throwIfNoEntry: false });
  if (!stat) return null;
  requireInput(stat.isFile() && stat.size <= 16777216, "\u4EA4\u4ED8\u9879\u9700\u8981\u53EF\u6838\u9A8C\u7684\u666E\u901A\u6587\u4EF6");
  return digest(fs25.readFileSync(name));
}
function testSnapshot(root, tests) {
  return hash2(tests.map((file) => [file, snapshot(root, file)]));
}
function schedule(root, ordered, saved, key, changed) {
  const completed = /* @__PURE__ */ new Map();
  const occupied2 = /* @__PURE__ */ new Set();
  const parallel = [];
  const waiting = [];
  let next;
  for (const item of ordered) {
    const { id: id2, files, needs } = item;
    if (!needs.every((dep) => completed.has(dep))) {
      waiting.push(id2);
      continue;
    }
    const binding = hash2([
      key,
      id2,
      needs.map((dep) => completed.get(dep)),
      files.map((f) => snapshot(root, f))
    ]);
    const receipt = saved[`deliver-${id2}`];
    const fresh2 = receipt?.binding === binding && (!receipt.tests || testSnapshot(root, receipt.tests) === receipt.testSnapshot);
    const status = fresh2 ? receipt.result : "unverified";
    if (status === "pass") {
      completed.set(id2, hash2(receipt));
      continue;
    }
    if (files.some((file) => occupied2.has(file))) {
      waiting.push(id2);
      continue;
    }
    for (const file of files) occupied2.add(file);
    if (next && next.status === "blocked" && status !== "blocked") {
      waiting.push(next.current.id);
      next = void 0;
    }
    if (!next) {
      next = {
        stage: "deliver",
        title: "\u5B9E\u73B0\u5E76\u9A8C\u8BC1\u4EA4\u4ED8\u9879",
        current: item,
        binding,
        status,
        criteria: ["\u5B9E\u73B0\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u9488\u5BF9\u6027\u6D4B\u8BD5\u548C\u53CD\u4F8B\u8BC1\u636E"],
        changed: files.some((f) => changed.includes(f))
      };
    } else if (status === "blocked") waiting.push(id2);
    else parallel.push(id2);
  }
  return {
    next,
    progress: { items: ordered, completed: [...completed.keys()], parallel, waiting },
    binding: hash2([...completed])
  };
}

// craft-super-code/scripts/lib/lifecycle.mjs
import fs26 from "node:fs";
import path24 from "node:path";
var criteria = {
  requirements: ["\u7528\u6237\u76EE\u6807\u4E0E\u6210\u529F\u6307\u6807", "\u975E\u76EE\u6807\u4E0E\u7EA6\u675F", "\u6B63\u5E38\u8DEF\u5F84\u548C\u5F02\u5E38\u573A\u666F"],
  model: ["\u9886\u57DF\u672F\u8BED\u4E0E\u5DF2\u6709\u5B9A\u4E49", "\u4E1A\u52A1\u4E0D\u53D8\u91CF\u4E0E\u8FB9\u754C"],
  design: ["\u7528\u6237\u8DEF\u5F84\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u5907\u9009\u65B9\u6848\u53CA\u53D6\u820D", "\u517C\u5BB9\u6027\u4E0E\u5931\u8D25\u6062\u590D"],
  design_review: ["\u72EC\u7ACB\u590D\u8FF0\u76EE\u6807", "\u53CD\u4F8B\u4E0E\u9057\u6F0F\u68C0\u67E5", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  outcomes: ["\u53EF\u72EC\u7ACB\u9A8C\u6536\u7684\u5207\u7247", "\u4F9D\u8D56\u987A\u5E8F\u548C\u56DE\u5F52\u8303\u56F4"],
  implement: ["\u5148\u89C2\u5BDF\u5931\u8D25", "\u6700\u5C0F\u5B9E\u73B0\u4E0E\u56DE\u5F52"],
  verify: ["\u5B9E\u9645\u9879\u76EE\u547D\u4EE4\u548C\u65AD\u8A00\u6709\u6548\u6027"],
  coverage: ["\u589E\u91CF\u5355\u5143\u6D4B\u8BD5\u884C\u3001\u5206\u652F\u5206\u522B\u8FBE\u5230\u8BA1\u5212\u9608\u503C"],
  review: ["\u5F53\u524D\u589E\u91CF\u72EC\u7ACB\u8BC4\u5BA1\u901A\u8FC7"],
  audit: ["\u5206\u652F\u57FA\u7EBF\u4E0E\u8303\u56F4", "\u98CE\u9669\u4E0E\u5F02\u5E38\u8DEF\u5F84", "\u53EF\u7EF4\u62A4\u6027\u4E0E\u4F9D\u8D56\u65B9\u5411", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  documentation: ["\u6309\u53D8\u66F4\u8BF4\u660E\u6587\u6863\u5F71\u54CD\u6216\u65E0\u9700\u66F4\u65B0\u7684\u7406\u7531", "\u6838\u5BF9\u6743\u5A01\u6765\u6E90\u3001\u4EE3\u7801\u3001\u56DE\u5F52\u7ED3\u679C\u4E0E\u53D7\u5F71\u54CD\u7684\u5386\u53F2\u77E5\u8BC6"],
  qa: ["\u72EC\u7ACB\u9A8C\u6536\u6BCF\u4E2A\u573A\u666F\u53CA\u53EF\u89C2\u5BDF\u7ED3\u679C"],
  retro: ["\u95EE\u9898\u6216\u65E0\u5F02\u5E38\u7684\u8BC1\u636E", "\u6839\u56E0\u4E0E\u53CD\u4F8B", "\u9884\u9632\u63AA\u65BD\u6216\u65E0\u9700\u6C89\u6DC0\u7684\u4F9D\u636E"],
  learn: ["\u9002\u7528\u8303\u56F4", "\u590D\u9A8C\u65B9\u5F0F", "\u5931\u6548\u6761\u4EF6"],
  acceptance_gate: ["\u9A8C\u6536\u9879\u5168\u90E8\u901A\u8FC7\u4E14\u8BC1\u636E\u4ECD\u6709\u6548"]
};
var titles = {
  requirements: "\u9700\u6C42\u8BF4\u660E",
  model: "\u4E1A\u52A1\u6A21\u578B",
  design: "\u6280\u672F\u65B9\u6848",
  design_review: "\u65B9\u6848\u8BC4\u5BA1",
  outcomes: "\u5B9E\u65BD\u8BA1\u5212",
  implement: "\u7F16\u7801\u5B9E\u73B0",
  verify: "\u6D4B\u8BD5\u9A8C\u8BC1",
  coverage: "\u589E\u91CF\u8986\u76D6\u7387",
  review: "\u4EE3\u7801\u8BC4\u5BA1",
  audit: "\u5206\u652F\u5BA1\u8BA1",
  documentation: "\u6587\u6863\u7EF4\u62A4",
  qa: "\u72EC\u7ACB\u9A8C\u6536",
  retro: "\u590D\u76D8",
  learn: "\u7ECF\u9A8C\u6C89\u6DC0",
  acceptance_gate: "\u6574\u4F53\u9A8C\u6536"
};
var native = /* @__PURE__ */ new Set(["implement", "verify", "coverage", "review", "qa", "acceptance_gate"]);
var independent = /* @__PURE__ */ new Set(["audit", "design_review"]);
var hash3 = (value) => digest(JSON.stringify(value));
var docs = /\.(?:mdx?|rst|adoc|txt)$/iu;
function lifecyclePlan(checks, files) {
  const high = checks.some((c) => ["\u63A5\u53E3\u517C\u5BB9", "\u72B6\u6001\u4E0E\u5E76\u53D1", "\u5B89\u5168\u8FB9\u754C", "\u8C03\u7528\u65B9\u56DE\u5F52"].includes(c));
  const light = !high && files.length > 0 && files.every((f) => /\.(?:mdx?|rst|adoc|css|scss)$/iu.test(f));
  const stages = [
    ...light ? [] : ["requirements", ...high ? ["model", "design", "design_review", "outcomes"] : ["design", "outcomes"]],
    "implement",
    "verify",
    "coverage",
    "review",
    ...high ? ["audit"] : [],
    "documentation",
    "qa",
    "retro",
    "learn",
    "acceptance_gate"
  ];
  return stages.map((stage) => ({
    stage,
    title: titles[stage],
    criteria: criteria[stage],
    independent: independent.has(stage),
    native: native.has(stage),
    conditional: stage === "learn" || stage === "retro" && !high
  }));
}
function read2(root, file) {
  const target = safePath(root, file);
  const stat = fs26.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return {};
  requireInput(stat.isFile() && stat.size <= 262144, "Invalid stage evidence");
  return JSON.parse(fs26.readFileSync(target, "utf8"));
}
var planning = ["requirements", "design", "outcomes"];
var standardChecks = ["\u9A8C\u8BC1", "\u589E\u91CF\u8986\u76D6\u7387", "\u72EC\u7ACB\u8BC4\u5BA1", "\u4EA7\u54C1\u9A8C\u6536"];
var riskSignal = /(?:^|[^a-z\d])(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|schema|hook|guard|policy|prisma|dbproxy|tenant|concurren|read[-_ ]only)|权限|鉴权|授权|认证|租户|隐私|敏感|资金|支付|退款|迁移|状态机|并发|只读|禁止写入/iu;
function concrete(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  const text3 = value.replace(/\[L[0-5]\]/giu, "").trim();
  return text3.length >= 4 && !sensitive(value) && !riskSignal.test(value) && !/^(?:todo|tbd|none|pass|passed|skip|done|ok|通过|待补充|符合预期|已完成)?$/iu.test(text3.replace(/[\s\p{P}\p{S}]/gu, ""));
}
function smallWorkspace(root, fp, limit) {
  if (fp.clean) return true;
  let lines = 0;
  const pending = new Set(fp.files);
  for (const row of git(root, "diff", "--numstat", "--no-renames", "-z", fp.baseSha, "--").split("\0")) {
    if (!row) continue;
    const match2 = /^(\d+)\t(\d+)\t(.+)$/u.exec(row);
    if (!match2 || !pending.delete(match2[3])) return false;
    lines += Number(match2[1]) + Number(match2[2]);
  }
  for (const file of fp.untrackedHashed) {
    if (!pending.delete(file)) return false;
    const text3 = fs26.readFileSync(safePath(root, file), "utf8");
    if (text3) lines += text3.split("\n", limit + 2).length - Number(text3.endsWith("\n"));
  }
  return !pending.size && lines > 0 && lines <= limit;
}
function canReusePlan(root, task, fp, saved) {
  const { configuration, scopeFiles: files, planSummary, acceptanceItems, checks } = task;
  if (task.mode !== "auto" || task.strictLifecycle !== false || process.env.SC_STRICT_LIFECYCLE === "1" || task.requirementsBaseline || planning.some((stage) => Object.hasOwn(saved, stage)) || task.gate !== "plan" || task.action !== "IMPLEMENT" || task.approved !== true || !task.planHash || task.planHash !== task.approvedPlanHash) return false;
  if (checks.length !== standardChecks.length || !standardChecks.every((check) => checks.includes(check)) || task.constraints?.some((rule) => rule !== "scope-only") || acceptanceItems.length !== 1 || !concrete(planSummary) || !concrete(acceptanceItems[0])) return false;
  const review = configuration?.review;
  if (configuration?.invalid !== false || !review || review.maxSmallLines <= 0 || !files.length || files.length > Math.min(2, review.maxSmallFiles) || fp.scope !== "workspace" || !fp.ok || !task.baseSha || fp.baseSha !== task.baseSha || fp.binaryFiles.length || fp.files.some((file) => !files.includes(file))) return false;
  const scope = classifyChangedFiles(root, { files });
  const impact = documentImpact(files, `${planSummary}
${acceptanceItems[0]}`);
  if (scope.files.length !== files.length || scope.configOrCiFiles.length || scope.otherFiles.length || !scope.executableFiles.some((file) => !testPath.test(file)) || impact.targets.some((key) => ["domain", "contracts"].includes(key) || configuration.authoritative.includes(key))) return false;
  try {
    for (const file of files) {
      if (coverageForPath(configuration, file).risk !== "low" || riskSignal.test(file) || /[*?\[\]{}]/u.test(file)) return false;
      const full = safePath(root, file);
      if (path24.relative(root, full).split(path24.sep).join("/") !== file || fp.files.includes(file) && !fs26.statSync(full).isFile()) return false;
    }
    return smallWorkspace(root, fp, Math.min(80, review.maxSmallLines));
  } catch {
    return false;
  }
}
function inspectStages(root, dir, task, fp, receipts, product, { strictLifecycle } = {}) {
  const plan = lifecyclePlan(task.checks, task.scopeFiles);
  const high = plan.some((r) => r.stage === "audit");
  const file = path24.join(dir, "stages.json");
  const saved = read2(dir, file);
  const correction = read2(dir, path24.join(dir, "correction.json"));
  const reasons = [.../* @__PURE__ */ new Set([
    ...task.retrospective ?? [],
    ...correction.plan === task.planHash ? ["correction"] : [],
    ...receipts.verify?.recoveredFromFailure ? ["recovery"] : []
  ])];
  let key = hash3([task.taskId, task.branch, task.planVersion, task.planHash, task.baseSha]);
  const completed = [];
  let progress;
  const reuse = !high && !strictLifecycle && !reasons.includes("replan") && canReusePlan(root, task, fp, saved);
  if (reuse) {
    const items = organize(task, [{ ...suggest(task)[0], goal: task.planSummary, check: task.acceptanceItems[0] }]);
    progress = { items, assessment: assess(items) };
    key = hash3([key, items]);
  }
  let candidate = false;
  let before = true;
  for (const row of plan) {
    const { stage } = row;
    if (reuse && planning.includes(stage)) continue;
    if (stage === "implement") {
      before = false;
      key = hash3([key, fp.scope, fp.digest, fp.headSha, receipts]);
    }
    if (stage === "qa") key = hash3([key, product?.rows, reasons]);
    if (row.native || stage === "retro" && !high && !reasons.length || stage === "learn" && !candidate) continue;
    const entry = saved[stage];
    if (entry?.binding !== key || entry.result !== "pass") {
      const status = entry?.binding === key ? entry.result : "unverified";
      const next = {
        ...row,
        binding: key,
        before,
        status,
        reasons,
        completed,
        documents: fp.files.filter((f) => docs.test(f)),
        impact: documentImpact(fp.files, task.planSummary),
        requiresDocument: task.checks.includes("\u63A5\u53E3\u517C\u5BB9") || documentImpact(fp.files, task.planSummary).targets.some((key2) => ["contracts", "domain"].includes(key2) || task.configuration?.authoritative?.includes(key2)),
        documentTargets: task.scopeFiles.filter((f) => docs.test(f)),
        scenarios: task.acceptanceItems
      };
      if (stage === "design" || stage === "requirements") {
        next.guidance = [
          ...task.acceptanceItems.length > 1 ? ["\u9010\u9879\u6838\u5BF9\u6210\u529F\u4E0E\u5931\u8D25\u573A\u666F\uFF0C\u627E\u51FA\u8DE8\u573A\u666F\u7EA6\u675F"] : [],
          ...high ? ["\u5217\u51FA\u5173\u952E\u4F9D\u8D56\u3001\u6062\u590D\u8DEF\u5F84\u548C\u72EC\u7ACB\u8BC4\u5BA1\u6240\u9700\u7684\u8BBE\u8BA1\u4F9D\u636E"] : [],
          ...next.requiresDocument && !next.documentTargets.length ? ["\u5C06\u516C\u5F00\u63A5\u53E3\u6587\u6863\u7EB3\u5165\u8BA1\u5212\u540E\u518D\u5F00\u59CB\u5B9E\u73B0"] : []
        ];
      }
      if (stage === "outcomes") {
        next.suggested = suggest(task);
        next.assessment = assess(next.suggested);
      }
      return { next, file, saved, progress, author: product?.author };
    }
    completed.push(stage);
    key = hash3([key, entry]);
    if (stage === "outcomes") {
      const items = organize(task, entry.outcomes);
      if (items.length > 1) {
        const work = schedule(root, items, saved, key, fp.files);
        progress = work.progress;
        if (work.next) {
          const proof = localProof(root, task, fp, work.next.current, receipts.verify);
          const required = { ...proof };
          delete required.verification;
          return { next: { ...work.next, progress, required, completed }, progress, file, saved, proof };
        }
        key = hash3([key, work.binding]);
      } else progress = { items };
      progress.assessment = assess(items);
    }
    if (stage === "retro") candidate = Boolean(entry.lesson);
  }
  return { completed, progress, saved };
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync6 } from "node:child_process";
import { createHash as createHash13 } from "node:crypto";
import fs27 from "node:fs";
import path25 from "node:path";
function meetsThreshold(covered, total, threshold) {
  return total === 0 || covered * 100 / total >= threshold;
}
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
var TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:^|\/)test-[^/]+$|\.(?:test|spec)\.[^.]+$|_test\.go$|Test\.java$/iu;
var HIGH_RISK_PATH_RE = /(?:^|\/)(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|migrations|schema|hook|hooks|guard|policy|prisma|dbproxy)[^/]*|(?:^|\/).*\.sql$/iu;
function countChangedLines(root, fp) {
  let args;
  if (fp.scope === "staged") {
    args = ["diff", "--cached", "--numstat", fp.baseSha || "HEAD"];
  } else if (fp.scope === "commit") {
    args = ["diff", "--numstat", fp.baseSha || "HEAD~1", fp.targetRef || "HEAD"];
  } else {
    args = ["diff", "--numstat", "HEAD"];
  }
  const res = spawnSync6("git", args, { cwd: root, encoding: "utf8", timeout: 3e3, windowsHide: true });
  if (res.error || res.status !== 0) return Number.POSITIVE_INFINITY;
  let total = 0;
  const seen = /* @__PURE__ */ new Set();
  for (const line of String(res.stdout || "").split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const parts = line.split("	");
    if (parts.length < 3) continue;
    const add = Number(parts[0]);
    const del = Number(parts[1]);
    if (Number.isFinite(add)) total += add;
    if (Number.isFinite(del)) total += del;
    seen.add(parts.slice(2).join("	"));
  }
  for (const rel of fp.files || []) {
    if (seen.has(rel)) continue;
    try {
      const full = path25.join(root, rel);
      const stat = fs27.lstatSync(full, { throwIfNoEntry: false });
      if (stat && stat.isFile() && stat.size <= 512 * 1024) {
        total += fs27.readFileSync(full, "utf8").split(/\r?\n/u).length;
      }
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }
  return total;
}
function readJsonSafe(filePath) {
  if (!fs27.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs27.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id2 = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id2)) throw new Error("invalid task id");
  return id2;
}
function getCurrentBranch(root) {
  const res = spawnSync6("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId, { deferCreate = false } = {}) {
  const base = resolveRuntimeTmpDir(root, { deferCreate });
  let cursor = base;
  for (const part of ["tasks", sanitizeTaskId(taskId)]) {
    cursor = path25.join(cursor, part);
    if (fs27.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path25.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path25.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path25.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path25.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path25.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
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
function readTaskFile(dir, name) {
  const info = fs27.lstatSync(path25.join(dir, name), { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1) throw new Error("Unsafe task file");
  const data = readEvidence(dir, name, 8 * 1024 * 1024);
  try {
    return JSON.parse(data);
  } catch {
    throw new Error("Invalid task JSON");
  }
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path25.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const dir = getTaskDir(resolvedRoot, taskId, { deferCreate: true });
    const before = fs27.lstatSync(dir, { bigint: true, throwIfNoEntry: false });
    if (!before) return null;
    const perTask = readTaskFile(dir, `${kind}-last.json`);
    if (perTask?.taskId !== taskId) return null;
    const task = readTaskFile(dir, "state.json");
    if (!task) {
      if (kind !== "verify" || perTask.standalone !== true || perTask.planHash !== void 0 || perTask.planVersion !== void 0) return null;
    } else if (task.taskId !== taskId || !task.planHash || !Number.isSafeInteger(task.planVersion) || task.planVersion < 1 || task.planHash !== perTask.planHash || task.planVersion !== perTask.planVersion) return null;
    if (dir !== getTaskDir(resolvedRoot, taskId, { deferCreate: true })) return null;
    const after = fs27.lstatSync(dir, { bigint: true });
    return before.dev === after.dev && before.ino === after.ino ? perTask : null;
  }
  const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function resolveCoverageBase(root, ref) {
  const result = spawnSync6(
    "git",
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
    { cwd: root, encoding: "utf8", windowsHide: true, timeout: 3e3 }
  );
  return result.status === 0 ? result.stdout.trim() : null;
}
function checkReceiptFreshness(receipt, { fp, currentBranch, taskId, root }) {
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
  const customBase = receipt.base && receipt.base !== "HEAD" && receipt.base !== fp.baseSha;
  if (receipt.baseSha !== void 0 && receipt.baseSha !== fp.baseSha || receipt.base === null || customBase && fp.scope !== "commit" && (!root || resolveCoverageBase(root, receipt.base) !== fp.baseSha)) {
    reasons.push("base_mismatch");
  }
  const recordedHash = receipt.diffHash ?? receipt.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}
var coverageMetrics = ["lines", "branches"];
function validCounts(row) {
  return coverageMetrics.every((key) => {
    const item = row[key];
    return Number.isSafeInteger(item?.total) && Number.isSafeInteger(item.covered) && item.covered >= 0 && item.covered <= item.total && item.status !== "unverified";
  }) && row.lines.total > 0;
}
function meetsPair(row, thresholds) {
  return meetsThreshold(row.lines.covered, row.lines.total, thresholds.lineThreshold) && meetsThreshold(row.branches.covered, row.branches.total, thresholds.branchThreshold);
}
function hasBehavior(verify, taskState, fp) {
  return taskState.effectiveApproved && verify?.taskId === taskState.taskId && verify.ok === true && verify.diffHash === fp.digest && verify.status === "pass" && verify.exitCode === 0 && verify.checks?.tests === "pass" && verify.checks.behavior === "pass" && verify.scope === fp.scope && verify.branch === fp.branch && verify.baseSha === fp.baseSha && fp.baseSha === taskState.task.baseSha && checkReceiptFreshness(verify, { fp, currentBranch: fp.branch, taskId: taskState.taskId }).fresh;
}
function coverageDecision(report, config, { fp, taskState, verify }) {
  const incomplete = { status: "unverified", reason: "incomplete_coverage" };
  if (report.status === "unverified" || report.missingDiffFiles?.length || report.missingFiles?.length || report.staleReports?.length || report.missingLineData?.length || report.missingBranchData?.length) return incomplete;
  const files = classifyChangedFiles(null, { fingerprint: fp }).executableFiles;
  const excluded = new Set(Array.isArray(report.excluded) ? report.excluded : []);
  if (report.executedTests?.length && (!hasBehavior(verify, taskState, fp) || !Array.isArray(verify.behaviorLinks) || !report.executedTests.every((test) => verify.behaviorLinks.some((link) => link.test === test && !excluded.has(link.file))))) return incomplete;
  if (report.status === "not_applicable" && report.lines?.total === 0 && report.branches?.total === 0 && files.every((file) => excluded.has(file))) {
    return { status: "not_applicable", reason: "no_executable_changes" };
  }
  if (!validCounts(report)) return incomplete;
  const groups = report.groups;
  const failed = { status: "fail", reason: "coverage_below_threshold" };
  const passed = { status: "pass", reason: "ok" };
  if (groups === void 0) {
    if (report.thresholdMet !== void 0 || config.riskPolicy.risk || Object.keys(config.riskPolicy.paths).length) return incomplete;
    return files.every((file) => meetsPair(report, coverageForPath(config, file).thresholds)) ? passed : failed;
  }
  if (!Array.isArray(groups) || !groups.length || groups.some((g) => !g || !validCounts(g) || !Array.isArray(g.files) || !g.files.length)) return incomplete;
  const measured = new Set(groups.flatMap((group) => group.files));
  if (report.base !== null && files.some((file) => !measured.has(file) && !excluded.has(file))) return incomplete;
  if (coverageMetrics.some((key) => !Array.isArray(report[key].uncovered)) || [...measured].some((file) => typeof file !== "string")) return incomplete;
  if (coverageMetrics.some((key) => ["total", "covered"].some((field) => groups.reduce((n, group) => n + group[key][field], 0) !== report[key][field]))) return incomplete;
  let thresholdMet = true, low = true;
  for (const group of groups) {
    for (const file of group.files) {
      const policy = coverageForPath(config, file);
      if (policy.risk !== group.risk) return incomplete;
      thresholdMet &&= meetsPair(group, policy.thresholds);
      low &&= policy.risk === "low";
    }
  }
  const { smallChangeLines, smallChangeBranches } = config.testStrategy;
  const lines = report.lines.total < smallChangeLines;
  const branches = report.branches.total < smallChangeBranches;
  const { project, floor } = config.riskPolicy;
  const hard = (key) => Math.max(project[key] ?? 0, floor[key] ?? 0, config.overrides[key] ?? 0);
  const minimums = { lineThreshold: hard("lineThreshold"), branchThreshold: hard("branchThreshold") };
  const reason = thresholdMet ? "threshold_met" : !low ? "not_low_risk" : !lines || !branches ? "not_small" : !meetsPair(report, minimums) ? "explicit_floor" : !report.lines.covered || report.branches.total && !report.branches.covered ? "missing_hits" : report.base === null || !hasBehavior(verify, taskState, fp) ? "missing_behavior" : "verified_low_risk";
  const applied = reason === "verified_low_risk";
  const items = [...lines ? report.lines.uncovered : [], ...branches ? report.branches.uncovered : []].map((item) => ({ ...item, reason }));
  if (applied && items.length !== report.lines.total - report.lines.covered + report.branches.total - report.branches.covered) return incomplete;
  const smallChange = { lines, branches, smallChangeLines, smallChangeBranches, applied, reason, items };
  return { ...thresholdMet || applied ? passed : failed, thresholdMet, smallChange };
}
function evaluateDeliveryEvidence(root, options = {}) {
  const resolvedRoot = path25.resolve(root);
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
    const fresh2 = checkReceiptFreshness(verifyRec, { fp, currentBranch, taskId });
    if (verifyRec.checks?.behavior === "fail") {
      verify = { status: "fail", reason: "behavior_failed", receipt: verifyRec };
    } else if (verifyRec.status === "unverified" || fileClasses.requiresCoverage && verifyRec.ok && verifyRec.checks && verifyRec.checks.tests !== "pass") {
      verify = { status: "unverified", reason: verifyRec.reason || "missing_test_results", receipt: verifyRec };
    } else if (verifyRec.ok !== true || verifyRec.status === "fail") {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else if (!fresh2.fresh) {
      verify = { status: "unverified", reason: fresh2.reasons[0] || "unverified", reasons: fresh2.reasons, receipt: verifyRec };
    } else {
      verify = { status: "pass", reason: "ok", diffHash: fresh2.recordedHash, receipt: verifyRec };
    }
  }
  const covRequired = hasChanges && fileClasses.requiresCoverage;
  const config = task?.configuration ?? projectPolicy(resolvedRoot, task?.thresholds, void 0, true);
  let coverage;
  if (!hasChanges) {
    coverage = { status: "not_applicable", reason: "no_changes", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    coverage = { status: "not_applicable", reason: "pure_docs", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && !fileClasses.requiresCoverage) {
    coverage = { status: "not_applicable", reason: "no_executable_source", required: false, receipt: covRec };
  } else if (fp.status === "unknown") {
    coverage = { status: "unverified", reason: "target_unknown", required: covRequired, reasons: fp.unknownReasons, receipt: covRec };
  } else if (task?.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    coverage = { status: "unverified", reason: "configuration_changed", required: true, receipt: covRec };
  } else if (!covRec) {
    coverage = { status: "unverified", reason: "missing_coverage", required: true, receipt: null };
  } else if (covRec.status !== "unverified" && (covRec.ok !== true || covRec.status === "fail")) {
    coverage = { status: "fail", reason: "coverage_below_threshold", required: covRequired, receipt: covRec };
  } else {
    const fresh2 = checkReceiptFreshness(covRec, { fp, currentBranch, taskId, root: resolvedRoot });
    if (!fresh2.fresh) {
      coverage = { status: "unverified", reason: fresh2.reasons[0] || "stale_diff_hash", reasons: fresh2.reasons, required: covRequired, receipt: covRec };
    } else {
      const decision = coverageDecision(covRec, config, { fp, taskState, verify: verifyRec });
      coverage = { ...decision, required: covRequired, diffHash: fresh2.recordedHash, receipt: covRec };
    }
  }
  let policyReview = { mode: "smart", maxSmallFiles: 2, maxSmallLines: 80 };
  try {
    policyReview = projectPolicy(resolvedRoot, {}, task?.configuration, true).review ?? policyReview;
  } catch {
  }
  const rawReviewMode = String(options.autoReviewMode ?? env.SC_AUTO_REVIEW ?? policyReview.mode ?? "smart").trim().toLowerCase();
  const autoReviewMode = rawReviewMode === "auto" ? "smart" : rawReviewMode;
  let review;
  if (autoReviewMode === "off") {
    review = { status: "not_applicable", reason: "review_disabled", receipt: reviewRec };
  } else if (!hasChanges) {
    review = { status: "not_applicable", reason: "no_changes", receipt: reviewRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs && autoReviewMode !== "always") {
    review = { status: "not_applicable", reason: "pure_docs", receipt: reviewRec };
  } else if (fp.status === "unknown") {
    review = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: reviewRec };
  } else {
    const nonDocFiles = fileClasses.files.filter((f) => !fileClasses.docFiles.includes(f));
    const isPureTests = nonDocFiles.length > 0 && nonDocFiles.every((f) => TEST_FILE_RE.test(f));
    const hasHighRiskPath = nonDocFiles.some((f) => HIGH_RISK_PATH_RE.test(f) || coverageForPath(config, f).risk === "critical") || task?.publicApiChange === true || task?.stateOrConcurrency === true;
    const isSmartExempt = autoReviewMode === "smart" && !task?.strictLifecycle && (isPureTests || !hasHighRiskPath && nonDocFiles.length <= policyReview.maxSmallFiles && countChangedLines(resolvedRoot, fp) <= policyReview.maxSmallLines);
    if (isSmartExempt) {
      const fresh2 = reviewRec ? checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId }) : null;
      if (fresh2?.fresh && (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail")) {
        review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
      } else {
        review = { status: "not_applicable", reason: isPureTests ? "pure_tests" : "low_risk_small_diff", receipt: reviewRec };
      }
    } else if (!reviewRec) {
      review = { status: "unverified", reason: "missing_review", receipt: null };
    } else {
      const fresh2 = checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId });
      if (!fresh2.fresh || reviewRec.status === "unverified") {
        review = { status: "unverified", reason: fresh2.reasons[0] || "stale_diff_hash", reasons: fresh2.reasons, receipt: reviewRec };
      } else if (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail") {
        review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
      } else if (reviewRec.verdict !== "LGTM") {
        review = { status: "unverified", reason: "review_not_lgtm", verdict: reviewRec.verdict || "UNKNOWN", receipt: reviewRec };
      } else {
        review = { status: "pass", reason: "ok", verdict: "LGTM", diffHash: fresh2.recordedHash, receipt: reviewRec };
      }
    }
  }
  const checks = { verify, coverage, review };
  const breakerTripped = verify.breakerTripped === true;
  const ordered = [
    ["verify", verify],
    ["coverage", coverage],
    ["review", review]
  ];
  let lifecycle;
  let mapping;
  if (task?.lifecycle && !task.acceptanceItems.length) {
    ordered.push(["acceptance", { status: "unverified", reason: "missing_acceptance_items" }]);
  }
  if (task?.lifecycle && taskState.effectiveApproved && fp.ok && task.acceptanceItems.length) {
    const product = hasChanges && !fileClasses.isPureDocs ? productStatus(resolvedRoot, taskId, fp) : { ready: true };
    if (product.author) mapping = product.rows;
    lifecycle = inspectStages(
      resolvedRoot,
      getTaskDir(resolvedRoot, taskId),
      task,
      fp,
      { verify: verifyRec, coverage: covRec, review: reviewRec },
      product,
      { strictLifecycle: options.strictLifecycle }
    );
    const next = lifecycle.next;
    const items = lifecycle.progress?.items;
    if (product.author && review.status === "pass" && (!reviewRec.actor || reviewRec.actor === product.author)) {
      ordered.unshift(["review", { status: "unverified", reason: "independent_review_required" }]);
    }
    if (product.author && items && product.rows.some((row) => items.some((item) => item.scenarios.includes(row.item) && !targets(resolvedRoot, item.files).some((f) => row.files.includes(f))))) {
      ordered.unshift(["map", { status: "unverified", reason: "scenario_files_mismatch" }]);
    }
    if (product.author && ordered[0][0] !== "map" && targets(resolvedRoot, fp.files).some((file) => !product.rows.some((row) => row.files.includes(file)))) {
      ordered.unshift(["map", { status: "unverified", reason: "unmapped_implementation" }]);
    }
    const missing = targets(resolvedRoot, task.scopeFiles).filter((file) => !fp.files.includes(file));
    if (hasChanges && missing.length) {
      ordered.unshift(["implement", { status: "unverified", reason: "missing_implementation", missing }]);
    }
    if (next?.before || next?.stage === "deliver") ordered.unshift([next.stage, { status: "unverified", reason: next.stage }]);
    else if (hasChanges) {
      if (next && ["audit", "documentation"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
      if (!product.ready) ordered.push(["qa", { status: "unverified", reason: "product_acceptance_pending" }]);
      else if (next && ["retro", "learn"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
    }
  }
  if (lifecycle && fp.files.some((file) => !task.scopeFiles.includes(file))) {
    ordered.unshift(["scope", { status: "unverified", reason: "revise_scope" }]);
  }
  if (task?.lifecycle && fp.clean && task.acceptanceItems.length) {
    ordered.push(["implement", { status: "unverified", reason: "no_changes" }]);
  }
  if (task?.requirementsBaseline) {
    const issue = baselineProblem(resolvedRoot, task, mapping);
    if (issue) ordered.unshift([issue.name, { status: "unverified", reason: issue.reason }]);
  }
  if (lifecycle && options.inspect) options.inspect(lifecycle);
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
    maintenance: lifecycle?.completed?.includes("documentation") ? lifecycle.saved.documentation.maintenance : lifecycle?.next?.stage === "documentation" && lifecycle.next.status !== "blocked" ? "pending" : "unknown",
    stage: lifecycle?.next,
    progress: lifecycle?.progress,
    blockingCheck: blockingEntry ? { name: blockingEntry[0], ...blockingEntry[1] } : null
  };
}

// craft-super-code/scripts/craft-git.mjs
runTool("git", ["base", "branch", "type", "files", "limit", "out", "scope", "expected-digest"], ["preview", "allow-lockfile", "local"], ({ root, git: git2, resolveRef, args, opts }) => {
  const [cmd, target] = args;
  const usage2 = "craft-git worktree <slug> | stage --files a,b (--preview or --expected-digest HASH) | merge-preview <target> | evidence | history <file[:start-end]>";
  if (opts.help) return { text: usage2 };
  requireInput(canon(git2("rev-parse", "--show-toplevel")) === canon(root), "run at repository root");
  if (cmd === "worktree") {
    const type = opts.type ?? "feat";
    requireInput(["feat", "fix"].includes(type) && target && /^[a-z0-9][a-z0-9-]*$/i.test(target), "invalid type or slug");
    const matches = registry(root).filter((t) => !t.archivedAt && t.topic === target && t.branch.startsWith(type + "/csc-"));
    requireInput(matches.length <= 1, "ambiguous topic; use craft-worktree resume");
    const plan = matches[0] ?? resolveBranchDecision(root, { demandType: type === "feat" ? "feature" : "bugfix", topic: target });
    requireInput(plan.branch && plan.worktreePath && plan.action !== "choose", "ambiguous worktree");
    const branch = plan.branch;
    const dir = plan.worktreePath;
    const existing = git2("worktree", "list", "--porcelain", "-z").split("\0\0").find((r) => r.split("\0").includes("branch refs/heads/" + branch));
    const base = resolveRef(opts.base ?? "HEAD");
    if (existing) {
      const listed = existing.split("\0")[0].slice("worktree ".length);
      requireInput(!existing.includes("\0locked") && sameWorktree(listed, dir), "branch occupied");
      requireInput(!git2("-C", dir, "status", "--porcelain") && git2("merge-base", base, branch) === base, "worktree dirty or base mismatch");
    } else git2("worktree", "add", "-b", branch, dir, base);
    const task = register(root, { branch, worktreePath: dir, topic: target, owner: process.env.SC_SESSION_ID });
    return { branch, dir, base, taskId: task.taskId, reused: Boolean(existing) };
  }
  if (cmd === "stage") {
    requireInput(opts.files && !git2("diff", "--cached", "--name-only"), "explicit files and empty index diff required");
    const files = [...new Set(opts.files.split(","))];
    for (const file of files) {
      const full = safePath(root, file);
      requireInput(path26.relative(root, full).split(path26.sep).join("/") === file && !/[\r\n]/.test(file), "non-canonical path");
      requireInput(!/(^|\/)\.env|\.(pem|key|p12|pfx)$|(^|\/)id_(rsa|ed25519)/i.test(file), "sensitive path");
      requireInput(opts["allow-lockfile"] || !/(?:lock\.(?:json|yaml)|\.lock|go\.sum)$/i.test(file), "lockfile requires authorization");
      const stat = fs28.statSync(full, { throwIfNoEntry: false });
      requireInput(!stat || stat.isFile() && stat.size <= 2 * 1024 * 1024, "directory or oversized file");
      const changes = git2("--literal-pathspecs", "diff", "--unified=0", "--", file);
      requireInput(!changes.includes("\nBinary files") && (changes.match(/^@@ /gm) ?? []).length <= 1, "review mixed hunks first");
    }
    const index = path26.resolve(root, git2("rev-parse", "--git-path", "index"));
    const lock = index + ".lock";
    const candidate = (...args2) => execFileSync5("git", args2, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_INDEX_FILE: lock }
    });
    fs28.copyFileSync(index, lock, fs28.constants.COPYFILE_EXCL);
    let installed = false;
    try {
      const head = resolveRef("HEAD");
      requireInput(!candidate("diff", "--cached", "--name-only", head), "index changed");
      candidate("--literal-pathspecs", "add", "--", ...files);
      const selected = candidate("diff", "--cached", "--no-renames", "--name-only", "-z", head).split("\0").filter(Boolean);
      requireInput(selected.length === files.length && files.every((file) => selected.includes(file)), "unexpected staged paths");
      const patch = candidate("diff", "--cached", "--no-ext-diff", "--no-textconv", "--full-index", "--binary", head);
      const digest2 = createHash14("sha256").update(head).update(patch).digest("hex");
      if (opts.preview) return { files, digest: digest2, patch };
      requireInput(opts["expected-digest"] === digest2, "review stage --preview and supply matching --expected-digest");
      const staged = candidate("diff", "--cached", "--stat", head).trimEnd();
      requireInput(resolveRef("HEAD") === head, "HEAD changed");
      fs28.renameSync(lock, index);
      installed = true;
      return { files, digest: digest2, staged };
    } finally {
      if (!installed) fs28.unlinkSync(lock);
    }
  }
  if (cmd === "merge-preview") {
    requireInput(target && !target.startsWith("-"), "target required");
    git2("check-ref-format", "refs/heads/" + target);
    const head = resolveRef(opts.branch ?? "HEAD");
    if (!opts.local) git2("fetch", "--no-tags", "origin", "refs/heads/" + target);
    const base = resolveRef(opts.local ? target : "FETCH_HEAD");
    const r = spawnSync7("git", ["merge-tree", "--write-tree", "--name-only", base, head], { cwd: root, encoding: "utf8", timeout: 3e4 });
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
    const match2 = target?.match(/^(.+?)(?::(\d+)-(\d+))?$/);
    const limit = Number(opts.limit ?? 5);
    requireInput(match2 && Number.isSafeInteger(limit) && limit > 0 && limit <= 100, "file and limit 1..100 required");
    safePath(root, match2[1]);
    const spec = match2[2] ? ["-L", match2[2] + "," + match2[3] + ":" + match2[1]] : ["--", match2[1]];
    return { text: git2("--literal-pathspecs", "log", "--no-patch", "--oneline", "-n", String(limit), ...spec) };
  }
  requireInput(cmd === "evidence", usage2);
  const report = evaluateDeliveryEvidence(root, { taskId: opts["task-id"], scope: opts.scope, baseRef: opts.base });
  const { deliveryStatus, taskId, checks, fingerprint: fp } = report;
  const summary = Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { status: v.status, reason: v.reason }]));
  const text3 = [
    "## Delivery " + (taskId ? deliveryStatus : "unbound"),
    "Task " + (taskId ?? "unbound"),
    fp.headSha,
    fp.digest,
    ...Object.entries(summary).map(([k, v]) => "- " + k + " " + v.status + " (" + v.reason + ")"),
    git2("diff", "--stat", fp.baseSha || "HEAD")
  ].join("\n");
  const result = { code: report.ok && taskId ? 0 : 3, taskId, deliveryStatus: taskId ? deliveryStatus : "unbound", checks: summary, digest: fp.digest, text: text3 };
  if (opts.out) fs28.writeFileSync(safePath(root, opts.out), opts.json ? JSON.stringify(result) : text3, { flag: "wx", mode: 384 });
  return result;
});
