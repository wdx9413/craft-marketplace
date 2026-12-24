#!/usr/bin/env node

// craft-super-code/scripts/lib/rollover.mjs
import fs23 from "node:fs";
import path20 from "node:path";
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
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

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
    return fs3.realpathSync(abs);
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
  if (isWritableDir(preferred)) return safeRealpath(preferred);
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
  const lines = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const commonRaw = lines[0];
  const topRaw = lines[1];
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
    throw Error("Cannot read Git topology config");
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path4.resolve(repoRoot);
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
    const config = readGitConfigLayer(path4.join(dir, file));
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
  if (primary && primary !== fs4.realpathSync(absRoot)) {
    shared(primary, "craft-branches.yaml", "primary/craft-branches.yaml");
    shared(primary, ".craft/config.yaml", "primary/.craft/config.yaml");
  }
  shared(absRoot, "craft-branches.yaml", "craft-branches.yaml");
  applyLayer(".craft/config.yaml", readGitConfigLayer(path4.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path4.join(absRoot, ".craft", "config.local.yaml")));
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
  const absRoot = path4.resolve(repoRoot);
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
  const absRootReal = fs4.existsSync(absRoot) ? fs4.realpathSync(absRoot) : absRoot;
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
    const wtReal = fs4.existsSync(wtPath) ? fs4.realpathSync(wtPath) : wtPath;
    if (currentBranch === null && wtReal === absRootReal && branch) currentBranch = branch;
    const isMainWorktree = block === blocks[0];
    const isMainBranch = branch === config.mainBranch;
    const isEnvBranch = !isMainBranch && protectedBranch(config, branch);
    const isCscBranch = Boolean(branch && CSC_BRANCH_RE.test(branch));
    const inspectWt = !(summaryOnly && isMainWorktree);
    const metaEntry = branch ? meta[branch] : void 0;
    const mergedToMain = Boolean(branch && !isMainBranch && !isEnvBranch && mergedSet.has(branch));
    const stRes = inspectWt && fs4.existsSync(wtPath) ? runGit(wtPath, ["status", "--porcelain"]) : { ok: fs4.existsSync(wtPath), stdout: "" };
    const dirtyCount = inspectWt && stRes.ok && stRes.stdout ? stRes.stdout.split(/\r?\n/u).filter((l) => l.trim()).length : 0;
    const needLog = inspectWt && (!summaryOnly || !mergedToMain && !metaEntry?.topic);
    const logRes = needLog && fs4.existsSync(wtPath) ? runGit(wtPath, ["log", "-1", "--format=%s"]) : { ok: false, stdout: "" };
    const lastSubject = logRes.ok ? logRes.stdout : "";
    const cleanupEligible = Boolean(
      branch && stRes.ok && wtReal !== absRootReal && !isMainWorktree && !isMainBranch && !isEnvBranch && mergedToMain && dirtyCount === 0
    );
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
function summarizeActiveWorktrees(repoRoot, options = {}) {
  const state = listActiveWorktrees(repoRoot, { ...options, summaryOnly: true });
  if (!state.isGitRepo) return "";
  const lines = [];
  const history = taskList(repoRoot, state.worktrees);
  const recent = history.filter((t) => !t.archivedAt).slice(0, 3);
  for (const t of recent) lines.push([
    t.taskId,
    t.branch,
    t.missing ? "missing" : t.dormant ? "dormant" : "active",
    t.occupied ? "leased" : "",
    t.progress,
    t.next,
    t.snapshot?.skipped ? "partial checkpoint" : ""
  ].filter(Boolean).join(" | ").slice(0, 230));
  const archived = history.filter((t) => t.archivedAt).slice(0, 2);
  for (const t of archived) lines.push(["Archived", t.taskId, t.branch, t.archivedAt].join(" | "));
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
function protectedBranch(config, branch) {
  return Boolean(branch && (branch.startsWith("release/") || config.protectedBranches.includes(branch)));
}

// craft-super-code/scripts/lib/continuity.mjs
import path5 from "node:path";
import fs5 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var text = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var common = (root) => fs5.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load(dir) {
  const file = path5.join(dir, "worktrees.json");
  const stat3 = fs5.lstatSync(file, { throwIfNoEntry: false });
  if (!stat3) return [];
  if (!stat3.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs5.readFileSync(file, "utf8"));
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
      fs5.writeFileSync(lock, token, { flag: "wx", mode: 384 });
      return token;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      lastError = err;
      let recovered = false;
      try {
        const stat3 = fs5.lstatSync(lock);
        const raw = fs5.readFileSync(lock, "utf8").trim();
        const pid = Number(raw.split(":")[0]);
        const ageMs = Date.now() - stat3.mtimeMs;
        if (ageMs > LOCK_STALE_MS || Number.isSafeInteger(pid) && pid > 0 && !isPidAlive(pid)) {
          fs5.unlinkSync(lock);
          recovered = true;
        }
      } catch (inspectErr) {
        if (inspectErr?.code === "ENOENT") recovered = true;
      }
      if (recovered) {
        try {
          fs5.writeFileSync(lock, token, { flag: "wx", mode: 384 });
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
    if (fs5.readFileSync(lock, "utf8").trim() === token) fs5.unlinkSync(lock);
  } catch {
  }
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path5.join(dir, "writer.lock");
  const token = acquireLock(lock);
  try {
    const tasks = load(dir);
    const save = () => atomic(path5.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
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
  if (!wt || !fs5.existsSync(wt) || common(root) !== common(wt) || branchOf(wt) !== task.branch || fs5.realpathSync(wt) !== fs5.realpathSync(git(wt, "rev-parse", "--show-toplevel"))) throw Error("Worktree missing or branch changed; use doctor");
  return wt;
}
function observe(root, task) {
  const wt = verifyPath(root, task);
  task.head = git(wt, "rev-parse", "HEAD");
  task.lastCommitAt = git(wt, "log", "-1", "--format=%cI");
  task.dirtyCount = git(wt, "status", "--porcelain", "--untracked-files=all", "-z").split("\0").filter(Boolean).length;
  const read = (name) => {
    const file = path5.join(wt, ".craft", "tmp", `${name}.json`);
    try {
      if (fs5.realpathSync(file) !== path5.join(fs5.realpathSync(wt), ".craft", "tmp", `${name}.json`) || fs5.statSync(file).size > 512 * 1024) return {};
      return JSON.parse(fs5.readFileSync(file, "utf8")) ?? {};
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
function ownerFor(input, env = process.env) {
  return env.SC_SESSION_ID || input?.session_id || input?.sessionId || input?.conversationId;
}
function hookTask(root, input, kind, env = process.env, protectedBranches = []) {
  if (env.SC_CONTINUITY === "off" || !fs5.existsSync(path5.join(root, ".git"))) return;
  const branch = branchOf(root);
  if (!branch || protectedBranches.includes(branch)) return;
  if (protectedBranch(loadGitTopologyConfig(root), branch)) return;
  const owner = ownerFor(input, env);
  return transaction(root, (tasks, dir) => {
    const task = active(tasks, branch) ?? fresh(root, branch, fs5.realpathSync(root), {});
    if (task.worktreePath !== fs5.realpathSync(root)) {
      if (fs5.existsSync(task.worktreePath)) throw Error("Worktree path changed; check doctor");
      task.worktreePath = fs5.realpathSync(root);
    }
    const host = env.CODEX_HOME ? "codex" : "cli";
    update(task, { owner, host: input?.hookEventName ? "antigravity" : host });
    if (kind === "open" || env.SC_SNAPSHOT === "off") {
      observe(root, task);
      event(task, kind);
    } else checkpoint(root, dir, task, kind);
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
      moved: !!wt && wt.path !== task.worktreePath
    };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// craft-super-code/scripts/lib/project-policy.mjs
import fs6 from "node:fs";
import path6 from "node:path";
import { createHash as createHash4 } from "node:crypto";
function projectPolicy(root, options = {}, previous, probe = false) {
  const file = path6.join(root, ".super-code", "policy.json");
  const raw = fs6.existsSync(file) ? fs6.readFileSync(file, "utf8") : "{}";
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
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.verify, policy.ci?.coverage]) {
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
    adr: fs6.existsSync(path6.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path6.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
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
  return { thresholds, sources, overrides, docs, docsLanguage, review, git: git2, verify, authoritative, digest: digest2, invalid, scope: "repository-diff" };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path10 from "node:path";
import fs10 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs9 from "node:fs";
import path9 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash5 } from "node:crypto";
import fs7 from "node:fs";
import path7 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path7.resolve(root), taskId];
  return createHash5("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID as randomUUID3 } from "node:crypto";
import fs8 from "node:fs";
import os3 from "node:os";
import path8 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path8.join(os3.homedir(), ".craft-traces");
  const primaryDir = path8.resolve(rawPrimary.startsWith("~/") ? path8.join(os3.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path8.join(path8.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs8.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs8.rmSync(path8.join(dir, name), { force: true });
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
    fs8.mkdirSync(dir, { recursive: true, mode: 448 });
    const target2 = path8.join(dir, filename);
    const isNewFile = !fs8.existsSync(target2);
    fs8.appendFileSync(target2, `${line}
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
    repo: repoRoot ? path8.basename(path8.resolve(repoRoot)) : "(unknown)",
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

// craft-super-code/scripts/lib/progress.mjs
import fs17 from "node:fs";

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs11 from "node:fs";
import os4 from "node:os";
import path11 from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/lib/steering.mjs
import fs13 from "node:fs";
import path12 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs12 from "node:fs";

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash6 } from "node:crypto";

// craft-usage/pricing.ts
import fs14 from "node:fs";
import os5 from "node:os";
import path13 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync as readFileSync2 } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path14 from "node:path";
import fs15 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs16 from "node:fs";
import path15 from "node:path";

// craft-super-code/scripts/lib/document-impact.mjs
import fs18 from "node:fs";
import path16 from "node:path";
import { execFileSync as execFileSync3 } from "node:child_process";

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs19 from "node:fs";

// craft-super-code/scripts/lib/lifecycle.mjs
import fs20 from "node:fs";
import path17 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync4 } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import fs22 from "node:fs";
import path19 from "node:path";

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs21 from "node:fs";
import path18 from "node:path";
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path18.resolve(root || process.cwd());
  if (process.env.CRAFT_LEGACY_REPO_TMP === "1") return path18.join(abs, ".craft", "tmp");
  return resolveProjectAnchor(abs, options).worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path18.join(resolveRuntimeTmpDir(root), ...parts);
  if (fs21.existsSync(primary)) return primary;
  const legacy = path18.join(path18.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs21.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs22.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs22.readFileSync(filePath, "utf8"));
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
function getHeadSha(root) {
  const res = spawnSync4("git", ["rev-parse", "--verify", "HEAD"], {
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
    cursor = path19.join(cursor, part);
    if (fs22.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path19.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = resolveRuntimeTmpDir(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path19.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path19.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path19.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path19.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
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

// craft-super-code/scripts/lib/rollover.mjs
function rolloverDir(env) {
  return path20.join(env.XDG_STATE_HOME || path20.join(os6.homedir(), ".local/state"), "craft", "rollover");
}
function sessionWorkspace(env, session, fallback, remember = false) {
  if (!session) return fallback;
  const dir = rolloverDir(env);
  const file = path20.join(dir, digest(session) + ".workspace");
  if (fs23.existsSync(file)) return fs23.readFileSync(file, "utf8");
  if (remember) {
    fs23.mkdirSync(dir, { recursive: true, mode: 448 });
    fs23.writeFileSync(file, fs23.realpathSync(fallback), { flag: "wx", mode: 384 });
  }
  return fallback;
}

// craft-super-code/scripts/lib/task-brief.mjs
import fs25 from "node:fs";
import path22 from "node:path";
import os7 from "node:os";

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs24 from "node:fs";
import path21 from "node:path";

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
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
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

// craft-super-code/scripts/lib/task-brief.mjs
function briefFile(root, state, session, env) {
  const key = digest(JSON.stringify([fs25.realpathSync(root), state.currentBranch, state.taskId, session]));
  return path22.join(env.XDG_STATE_HOME || path22.join(os7.homedir(), ".local/state"), "craft", "briefs", key + ".json");
}

// craft-super-code/hooks/session-start.mjs
import fs26 from "node:fs";
import path23 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var MAX_SUMMARY_CHARS = 900;
function readJsonSafe2(filePath) {
  if (!fs26.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs26.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function resolveWorkspaceRoot(payload) {
  if (typeof payload?.cwd === "string" && payload.cwd.trim()) return path23.resolve(payload.cwd);
  if (Array.isArray(payload?.workspacePaths) && typeof payload.workspacePaths[0] === "string" && payload.workspacePaths[0].trim()) {
    return path23.resolve(payload.workspacePaths[0]);
  }
  return process.cwd();
}
function hasExtraWorktreesOrTasks(root) {
  const gitPath = path23.join(root, ".git");
  const stat3 = fs26.lstatSync(gitPath, { throwIfNoEntry: false });
  if (!stat3 || stat3.isFile()) return true;
  if (!stat3.isDirectory()) return false;
  const wtDir = path23.join(gitPath, "worktrees");
  if (fs26.existsSync(wtDir)) {
    try {
      if (fs26.readdirSync(wtDir).length > 0) return true;
    } catch {
      return true;
    }
  }
  return fs26.existsSync(path23.join(gitPath, "craft", "worktrees.json")) || fs26.existsSync(path23.join(gitPath, "craft", "tasks.json"));
}
function buildRecoverySummary(root, nowMs = Date.now()) {
  const lines = [];
  const state = readTaskState(root, { taskId: process.env.SC_TASK_ID, nowMs });
  if (state.taskId && state.task) {
    const changed = state.task.baseSha && state.task.baseSha !== getHeadSha(root);
    lines.push(`Task ${state.taskId}, delivery ${state.task.deliveryStatus}. ${state.effectiveApproved ? "Plan approved." : "Recheck plan approval."}${changed ? " HEAD changed, recheck evidence." : ""}`);
  }
  const selected = process.env.SC_HANDOFF_FILE;
  const validRelHandoff = selected && /^\.tmp\/craft\/super-code-handoff\/[a-f0-9]{24}\/[a-f0-9-]{36}\.md$/u.test(selected);
  const validDataHandoff = selected && /[/\\]handoff[/\\][a-f0-9]{24}[/\\][a-f0-9-]{36}\.md$/u.test(selected);
  const selectedFile = validRelHandoff ? path23.join(root, selected) : validDataHandoff ? selected : null;
  if (selectedFile && fs26.existsSync(selectedFile)) {
    lines.push(`Handoff active: read ${selected} before restarting work.`);
  }
  const loopState = readJsonSafe2(path23.join(root, ".super-code", "loop", "state.json"));
  if (loopState && loopState.status === "running") {
    const pending = Array.isArray(loopState.features) ? loopState.features.filter((f) => !f.done).map((f) => f.id) : [];
    const pendingInfo = pending.length > 0 ? ` pending=[${pending.join(",")}]` : "";
    lines.push(`Loop running: iter=${loopState.iteration}/${loopState.maxIterations}${pendingInfo} (run craft-loop status).`);
  }
  const draftsPath = findRuntimeFile(root, "ctx-drafts.jsonl");
  if (fs26.existsSync(draftsPath)) {
    const count = fs26.readFileSync(draftsPath, "utf8").split(/\r?\n/u).filter((l) => l.trim()).length;
    if (count > 0) {
      lines.push(`Context drafts: ${count} recovered failure(s) pending (run craft-ctx maintain to review/upsert).`);
    }
  }
  if (hasExtraWorktreesOrTasks(root)) {
    try {
      const wtSummary = summarizeActiveWorktrees(root);
      if (wtSummary) lines.push(wtSummary);
    } catch {
    }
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
  let warning = "";
  try {
    if (!payload.agent_id && process.env.SC_CONTINUITY !== "off")
      sessionWorkspace(process.env, ownerFor(payload), root, true);
    if (hasExtraWorktreesOrTasks(root)) hookTask(root, payload, "open");
  } catch (error) {
    warning = "Continuity: " + error.message + "\n";
  }
  let summary = warning + buildRecoverySummary(root, nowMs);
  const session = ownerFor(payload);
  if (session && ["compact", "resume"].includes(payload.source) && process.env.SC_CONTINUITY !== "off") {
    const state = readTaskState(root, { taskId: process.env.SC_TASK_ID });
    const file = briefFile(root, state, session, process.env);
    if (fs26.existsSync(file)) {
      summary = warning + "\u8BFB\u53D6\u5F53\u524D\u4EFB\u52A1\u7684\u672C\u5730\u4EA4\u63A5\u8BB0\u5F55 " + file + " \u4E2D\u7684 content\u3002\u4EE5\u5F53\u524D\u78C1\u76D8\u3001git diff \u548C\u7528\u6237\u6388\u6743\u4E3A\u51C6\uFF0C\u91CD\u65B0\u6838\u5BF9\u9A8C\u8BC1\u7ED3\u679C\u3002";
    }
  }
  if (session && !payload.agent_id && process.env.SC_CONTINUITY !== "off" && /^[a-zA-Z0-9_.:-]{1,128}$/u.test(session) && payload.source !== "resume") {
    summary += "\nCraft \u5F53\u524D\u4F1A\u8BDD ID\uFF08\u4EC5\u4F9B\u672C\u5730\u4EA4\u63A5\uFF09 " + session;
  }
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
var invokedDirectly = Boolean(process.argv[1]) && fs26.existsSync(process.argv[1]) && fs26.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url);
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
