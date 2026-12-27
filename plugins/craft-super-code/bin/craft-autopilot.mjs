#!/usr/bin/env node

// craft-super-code/scripts/autopilot.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { spawnSync as spawnSync2 } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs2 from "node:fs";
import path2 from "node:path";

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
function sha(text, len = 8) {
  return createHash("sha256").update(String(text)).digest("hex").slice(0, len);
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

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path2.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path2.relative(dataRoot, worktreeTmpDir).split(path2.sep)) {
    dir = path2.join(dir, part);
    if (fs2.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function resolveRuntimeStatePath(root, ...parts) {
  return path2.join(resolveRuntimeTmpDir(root), ...parts);
}
function legacyRepoStatePath(root, ...parts) {
  return path2.join(path2.resolve(root || process.cwd()), ...parts);
}
function findRuntimeStateFile(root, runtimeParts, legacyParts = runtimeParts) {
  const primary = resolveRuntimeStatePath(root, ...runtimeParts);
  if (fs2.existsSync(primary)) return primary;
  const legacy = legacyRepoStatePath(root, ...legacyParts);
  return fs2.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/autopilot.mjs
var SCHEMA = "super-code.autopilot.v1";
var DEFAULT_MAX_ROUNDS = 20;
var STATE_REL = ["autopilot", "state.json"];
var REPORT_REL = ["autopilot", "report.md"];
var DEFAULT_WORKSPACE_REL = ["orchestration"];
var CHILD_TIMEOUT_MS = 3e5;
var CHILD_MAX_BUFFER = 32 * 1024 * 1024;
var here = path3.dirname(fileURLToPath(import.meta.url));
var UsageError = class extends Error {
};
var RefusedError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code autopilot] ${message}
`);
  } catch {
  }
}
function usage() {
  return `autopilot.mjs \u2014 \u65E0\u4EBA\u503C\u5B88\u8FD0\u884C\u7684\u8584\u72B6\u6001\u673A\uFF08\u590D\u7528 orchestrate.mjs\uFF09

\u7528\u6CD5\uFF1A
  node scripts/autopilot.mjs start  --root DIR --plan PATH [--workspace DIR]
         [--budget-tokens N] [--max-rounds N] [--force]
  node scripts/autopilot.mjs status --root DIR [--json]
  node scripts/autopilot.mjs next   --root DIR [--json]
  node scripts/autopilot.mjs record --root DIR --task ID [--owner NAME] --result done|failed
         [--handoff PATH] [--changed-files a,b] [--note TEXT] [--json]
  node scripts/autopilot.mjs ruling --root DIR --text TEXT --why TEXT [--cost TEXT] [--json]
  node scripts/autopilot.mjs defer  --root DIR --text TEXT [--json]
  node scripts/autopilot.mjs budget --root DIR [--spent N | --add N] [--json]
  node scripts/autopilot.mjs stop   --root DIR --reason TEXT [--json]
  node scripts/autopilot.mjs final  --root DIR [--json]
  node scripts/autopilot.mjs report --root DIR [--json]
  node scripts/autopilot.mjs --help

\u8BF4\u660E\uFF1A
  \u72B6\u6001\u6587\u4EF6\uFF1A<root>/.super-code/autopilot/state.json\uFF08schema ${SCHEMA}\uFF09
  \u62A5\u544A\u6587\u4EF6\uFF1A\u5DE5\u4F5C\u6811\u8FD0\u884C\u65F6\u76EE\u5F55\u4E0B\u7684 autopilot/report.md
  start \u7684\u524D\u7F6E\u786C\u95E8\u4F9D\u6B21\u4E3A\uFF1Aorchestrate validate\u3001
  \u672A\u95ED\u73AF\u7684 rework \u72B6\u6001\u3001\u4EE5\u53CA\u5DF2\u6709 running \u72B6\u6001\uFF08\u9700 --force\uFF09\u3002

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u62D2\u7EDD/\u524D\u7F6E\u95E8\u5931\u8D25\uFF0C2 \u7528\u6CD5\u6216 IO \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return {
      command: null,
      root: process.cwd(),
      plan: null,
      workspace: null,
      budgetTokens: null,
      maxRounds: DEFAULT_MAX_ROUNDS,
      force: false,
      task: null,
      result: null,
      handoff: null,
      changedFiles: null,
      note: null,
      text: null,
      why: null,
      cost: null,
      spent: null,
      add: null,
      reason: null,
      json: false,
      help: true
    };
  }
  const [command, ...rest] = argv;
  const args = {
    command,
    root: process.cwd(),
    plan: null,
    workspace: null,
    budgetTokens: null,
    maxRounds: DEFAULT_MAX_ROUNDS,
    force: false,
    task: null,
    result: null,
    handoff: null,
    changedFiles: null,
    note: null,
    text: null,
    why: null,
    cost: null,
    spent: null,
    add: null,
    reason: null,
    json: false,
    help: false
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    switch (arg) {
      case "--root":
        args.root = rest[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--plan":
        args.plan = rest[++i];
        if (!args.plan) throw new UsageError("--plan \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--workspace":
        args.workspace = rest[++i];
        if (!args.workspace) throw new UsageError("--workspace \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--budget-tokens": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value) || value < 0) {
          throw new UsageError("--budget-tokens \u5FC5\u987B\u662F\u5927\u4E8E\u7B49\u4E8E 0 \u7684\u6574\u6570");
        }
        args.budgetTokens = value;
        break;
      }
      case "--max-rounds": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value) || value < 1) {
          throw new UsageError("--max-rounds \u5FC5\u987B\u662F\u5927\u4E8E\u7B49\u4E8E 1 \u7684\u6574\u6570");
        }
        args.maxRounds = value;
        break;
      }
      case "--force":
        args.force = true;
        break;
      case "--owner":
        args.owner = rest[++i];
        if (!args.owner) throw new UsageError("--owner \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--task":
        args.task = rest[++i];
        if (!args.task) throw new UsageError("--task \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--result":
        args.result = rest[++i];
        if (!args.result) throw new UsageError("--result \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--handoff":
        args.handoff = rest[++i];
        if (!args.handoff) throw new UsageError("--handoff \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--changed-files":
        args.changedFiles = rest[++i];
        if (!args.changedFiles) throw new UsageError("--changed-files \u9700\u8981\u4E00\u4E2A\u503C");
        args.changedFiles = args.changedFiles.split(",").map((file) => file.trim()).filter(Boolean);
        break;
      case "--note":
        args.note = rest[++i];
        if (!args.note) throw new UsageError("--note \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--text":
        args.text = rest[++i];
        if (!args.text) throw new UsageError("--text \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--why":
        args.why = rest[++i];
        if (!args.why) throw new UsageError("--why \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--cost":
        args.cost = rest[++i];
        if (!args.cost) throw new UsageError("--cost \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--spent": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value) || value < 0) {
          throw new UsageError("--spent \u5FC5\u987B\u662F\u5927\u4E8E\u7B49\u4E8E 0 \u7684\u6574\u6570");
        }
        args.spent = value;
        break;
      }
      case "--add": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value) || value < 0) {
          throw new UsageError("--add \u5FC5\u987B\u662F\u5927\u4E8E\u7B49\u4E8E 0 \u7684\u6574\u6570");
        }
        args.add = value;
        break;
      }
      case "--reason":
        args.reason = rest[++i];
        if (!args.reason) throw new UsageError("--reason \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879\uFF1A${arg}`);
        throw new UsageError(`\u591A\u4F59\u7684\u53C2\u6570\uFF1A${arg}`);
    }
  }
  return args;
}
function emit(args, value, humanText) {
  if (args.json) {
    process.stdout.write(`${JSON.stringify(value)}
`);
    return;
  }
  if (typeof humanText === "string") {
    process.stdout.write(humanText.endsWith("\n") ? humanText : `${humanText}
`);
    return;
  }
  process.stdout.write(`${JSON.stringify(value, null, 2)}
`);
}
function resolveRoot(args) {
  const root = path3.resolve(args.root || process.cwd());
  if (!fs3.existsSync(root) || !fs3.statSync(root).isDirectory()) {
    throw new UsageError(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55\uFF1A${root}`);
  }
  return root;
}
function resolvePluginRoot() {
  const env = process.env.CLAUDE_PLUGIN_ROOT;
  if (typeof env === "string" && env.trim()) return path3.resolve(env.trim());
  return path3.resolve(here, "..");
}
function pluginScript(pluginRoot, name) {
  const filePath = path3.basename(process.argv[1]) === "craft-autopilot.mjs" ? path3.join(here, "craft-orchestrate.mjs") : path3.join(pluginRoot, "scripts", name);
  if (!fs3.existsSync(filePath)) throw new UsageError(`\u63D2\u4EF6\u811A\u672C\u4E0D\u5B58\u5728\uFF1A${filePath}`);
  return filePath;
}
function resolveFromRoot(root, value) {
  const text = String(value);
  return path3.isAbsolute(text) ? path3.normalize(text) : path3.resolve(root, text);
}
function statePath(root) {
  return resolveRuntimeStatePath(root, ...STATE_REL);
}
function reportPath(root) {
  return resolveRuntimeStatePath(root, ...REPORT_REL);
}
function findStatePath(root) {
  return findRuntimeStateFile(root, STATE_REL, [".super-code", "autopilot", "state.json"]);
}
function readJsonSafe(filePath) {
  try {
    const parsed = JSON.parse(fs3.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, value) {
  fs3.mkdirSync(path3.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs3.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, "utf8");
    fs3.renameSync(temp, filePath);
  } finally {
    try {
      fs3.rmSync(temp, { force: true });
    } catch {
    }
  }
}
function normalizeState(raw) {
  return {
    ...raw,
    rulings: Array.isArray(raw.rulings) ? raw.rulings : [],
    deferred: Array.isArray(raw.deferred) ? raw.deferred : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    rounds: Number.isInteger(raw.rounds) ? raw.rounds : 0,
    spent_tokens: Number.isInteger(raw.spent_tokens) ? raw.spent_tokens : 0,
    max_rounds: Number.isInteger(raw.max_rounds) && raw.max_rounds >= 1 ? raw.max_rounds : DEFAULT_MAX_ROUNDS,
    final_reviewed: raw.final_reviewed === true
  };
}
function readState(root) {
  const filePath = findStatePath(root);
  if (!fs3.existsSync(filePath)) return null;
  const raw = readJsonSafe(filePath);
  if (!raw || raw.schema !== SCHEMA) return null;
  return normalizeState(raw);
}
function needState(root) {
  const state = readState(root);
  if (!state) throw new RefusedError("\u6CA1\u6709 autopilot \u72B6\u6001\uFF1B\u8BF7\u5148\u8FD0\u884C start");
  return state;
}
function saveState(root, state) {
  writeJsonAtomic(statePath(root), state);
}
function runNode(scriptPath, argv, cwd) {
  const result = spawnSync2(process.execPath, [scriptPath, ...argv], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: CHILD_TIMEOUT_MS,
    maxBuffer: CHILD_MAX_BUFFER,
    windowsHide: true
  });
  return {
    status: typeof result.status === "number" ? result.status : null,
    signal: result.signal || null,
    stdout: String(result.stdout || ""),
    stderr: String(result.stderr || ""),
    error: result.error ? String(result.error.message) : null
  };
}
function formatChildFailure(child) {
  const stderr = child.stderr.trim();
  if (stderr) return stderr;
  if (child.error) return child.error;
  const stdout = child.stdout.trim();
  if (!stdout) return `\u5B50\u8FDB\u7A0B\u9000\u51FA\u7801 ${child.status === null ? "unknown" : child.status}`;
  try {
    const parsed = JSON.parse(stdout);
    if (parsed && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      return parsed.errors.map((item) => typeof item === "string" ? item : [item.file, item.field, item.message].filter(Boolean).join(":")).join("; ");
    }
  } catch {
  }
  return stdout.split(/\r?\n/).slice(0, 12).join("\n");
}
function gateFailure(args, gate, reason) {
  if (args.json) {
    emit(args, { ok: false, gate, reason });
  } else {
    log(`\u524D\u7F6E\u68C0\u67E5\u5931\u8D25\uFF08${gate}\uFF09\uFF1A${reason}`);
  }
  return 1;
}
function refuse(args, reason) {
  if (args.json) {
    emit(args, { ok: false, reason });
  } else {
    log(`\u62D2\u7EDD\uFF1A${reason}`);
  }
  return 1;
}
function budgetText(state) {
  if (state.budget_tokens === null || state.budget_tokens === void 0) {
    return `${state.spent_tokens}\uFF08\u672A\u8BBE\u7F6E\u4E0A\u9650\uFF09`;
  }
  return `${state.spent_tokens} / ${state.budget_tokens}`;
}
function loadOrchestration(state) {
  const workspace = state.workspace;
  return {
    plan: readJsonSafe(path3.join(workspace, "plan.json")),
    orch: readJsonSafe(path3.join(workspace, "state.json"))
  };
}
function taskIds(plan, orch) {
  if (plan && Array.isArray(plan.tasks)) {
    return plan.tasks.map((task) => task.id).filter((id) => typeof id === "string");
  }
  if (orch && orch.tasks && typeof orch.tasks === "object") return Object.keys(orch.tasks);
  return [];
}
function taskStatus(orch, taskId) {
  const status = orch?.tasks?.[taskId]?.status;
  return typeof status === "string" ? status : "pending";
}
function taskHandoff(orch, taskId) {
  const handoff = orch?.tasks?.[taskId]?.handoff;
  return typeof handoff === "string" && handoff ? handoff : null;
}
function taskCounts(state) {
  const { plan, orch } = loadOrchestration(state);
  const ids = taskIds(plan, orch);
  const counts = { pending: 0, running: 0, done: 0, failed: 0 };
  for (const id of ids) {
    const status = taskStatus(orch, id);
    counts[status] = (counts[status] || 0) + 1;
  }
  return { ids, counts };
}
function singleLine(value) {
  return String(value === null || value === void 0 ? "" : value).replace(/\r?\n/g, " ").trim();
}
function cmdStart(args, root) {
  if (!args.plan || !String(args.plan).trim()) return gateFailure(args, "plan", "start \u9700\u8981 --plan PATH");
  const pluginRoot = resolvePluginRoot();
  const orchestrate = pluginScript(pluginRoot, "orchestrate.mjs");
  const planPath = resolveFromRoot(root, args.plan);
  if (!fs3.existsSync(planPath) || !fs3.statSync(planPath).isFile()) {
    return gateFailure(args, "validate", `plan \u6587\u4EF6\u4E0D\u5B58\u5728\uFF1A${planPath}`);
  }
  const validate = runNode(orchestrate, ["validate", "--plan", planPath], root);
  if (validate.status !== 0) return gateFailure(args, "validate", formatChildFailure(validate));
  const reworkStateFile = findRuntimeStateFile(root, ["rework", "state.json"], [".super-code", "rework", "state.json"]);
  if (fs3.existsSync(reworkStateFile)) {
    const rework = readJsonSafe(reworkStateFile);
    const status = rework && typeof rework.status === "string" ? rework.status : "unreadable";
    if (status !== "resolved") {
      return gateFailure(args, "rework", `\u5B58\u5728\u672A\u95ED\u73AF\u7684\u91CD\u4FEE\u72B6\u6001\uFF08status=${status}\uFF09\uFF1B\u8BF7\u5148\u7528 rework.mjs verify/resolve \u95ED\u73AF`);
    }
  }
  const existing = readState(root);
  if (existing && existing.status === "running" && !args.force) {
    return refuse(args, "autopilot \u5DF2\u5728 running\uFF1B\u5982\u786E\u9700\u91CD\u542F\u8BF7\u52A0 --force");
  }
  const workspace = args.workspace ? resolveFromRoot(root, args.workspace) : resolveRuntimeStatePath(root, ...DEFAULT_WORKSPACE_REL);
  if (!fs3.existsSync(path3.join(workspace, "state.json"))) {
    const init = runNode(orchestrate, ["init", "--plan", planPath, "--root", root, "--workspace", workspace], root);
    if (init.status !== 0) return gateFailure(args, "init", formatChildFailure(init));
  }
  const at = (/* @__PURE__ */ new Date()).toISOString();
  const state = {
    schema: SCHEMA,
    status: "running",
    phase: "dispatch",
    plan: planPath,
    workspace,
    budget_tokens: args.budgetTokens,
    spent_tokens: 0,
    rounds: 0,
    max_rounds: args.maxRounds,
    rulings: [],
    deferred: [],
    notes: [],
    final_reviewed: false,
    started_at: at,
    updated_at: at
  };
  saveState(root, state);
  emit(args, { ok: true, ...state }, [
    "autopilot: \u5DF2\u542F\u52A8",
    `  plan: ${planPath}`,
    `  workspace: ${workspace}`,
    `  budget: ${budgetText(state)}`,
    `  max_rounds: ${state.max_rounds}`
  ].join("\n"));
  return 0;
}
function cmdStatus(args, root) {
  const state = readState(root);
  if (!state) {
    emit(args, null, "autopilot: \u5C1A\u65E0\u72B6\u6001");
    return 0;
  }
  const { ids, counts } = taskCounts(state);
  const { plan } = loadOrchestration(state);
  const lines = [
    `autopilot: ${state.status}`,
    ...plan && typeof plan.goal === "string" && plan.goal.trim() ? [`  goal: ${plan.goal}`] : [],
    `  phase: ${state.phase || "-"}`,
    `  plan: ${state.plan}`,
    `  workspace: ${state.workspace}`,
    `  rounds: ${state.rounds} / ${state.max_rounds}`,
    `  budget: ${budgetText(state)}`,
    `  final_reviewed: ${state.final_reviewed}`
  ];
  if (state.stopped_reason) lines.push(`  stopped_reason: ${state.stopped_reason}`);
  if (ids.length > 0) {
    lines.push(`  tasks: ${ids.length}\uFF08pending ${counts.pending} / running ${counts.running} / done ${counts.done} / failed ${counts.failed}\uFF09`);
  }
  emit(args, state, lines.join("\n"));
  return 0;
}
function nextHuman(result) {
  switch (result.action) {
    case "done":
      return "\u4E0B\u4E00\u6B65\uFF1A\u5DF2\u5B8C\u6210";
    case "stopped":
      return `\u5DF2\u505C\u6B62\uFF1A${result.reason}`;
    case "stop":
      return `\u5EFA\u8BAE\u505C\u6B62\uFF1A${result.reason}`;
    case "rework":
      return `\u9700\u8981\u91CD\u4FEE\uFF1A${result.task}\uFF08${result.reason}\uFF09`;
    case "dispatch":
      return `\u4E0B\u4E00\u6B65\uFF1A\u6D3E\u53D1 ${result.tasks.join("\u3001")}`;
    case "monitor":
      return `\u7B49\u5F85\uFF1A\u76D1\u63A7 ${result.tasks.join("\u3001")}`;
    case "final-review":
      return "\u4E0B\u4E00\u6B65\uFF1A\u6700\u7EC8\u8BC4\u5BA1";
    case "blocked":
      return `\u53D7\u963B\uFF1A${result.reason}`;
    default:
      return JSON.stringify(result);
  }
}
function cmdNext(args, root) {
  const state = needState(root);
  if (state.status !== "running") {
    const result2 = state.status === "done" ? { action: "done" } : { action: "stopped", reason: state.stopped_reason || state.status };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  if (typeof state.budget_tokens === "number" && state.spent_tokens >= state.budget_tokens) {
    const result2 = { action: "stop", reason: "budget exceeded" };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  if (state.rounds >= state.max_rounds) {
    const result2 = { action: "stop", reason: "max rounds" };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const { plan, orch } = loadOrchestration(state);
  const ids = taskIds(plan, orch);
  if (ids.length === 0) {
    const result2 = { action: "blocked", reason: "orchestration plan/state \u4E0D\u5B58\u5728\u6216\u6CA1\u6709\u4EFB\u52A1" };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const failed = ids.filter((id) => taskStatus(orch, id) === "failed");
  if (failed.length > 0) {
    const taskId = failed[0];
    const note = orch?.tasks?.[taskId]?.note;
    const result2 = {
      action: "rework",
      task: taskId,
      reason: typeof note === "string" && note ? note : "task failed"
    };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const pluginRoot = resolvePluginRoot();
  const orchestrate = pluginScript(pluginRoot, "orchestrate.mjs");
  const scheduled = runNode(orchestrate, ["next", "--workspace", state.workspace], root);
  if (scheduled.status !== 0) {
    const result2 = { action: "blocked", reason: `orchestrate next \u5931\u8D25\uFF1A${formatChildFailure(scheduled)}` };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(scheduled.stdout);
  } catch {
    const result2 = { action: "blocked", reason: "orchestrate next \u8F93\u51FA\u4E0D\u662F\u5408\u6CD5 JSON" };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const runnable = Array.isArray(parsed.runnable) ? parsed.runnable.map((item) => item.id) : [];
  if (runnable.length > 0) {
    const result2 = { action: "dispatch", tasks: runnable };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const running = ids.filter((id) => taskStatus(orch, id) === "running");
  if (running.length > 0) {
    const result2 = { action: "monitor", tasks: running };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const allDone = ids.every((id) => taskStatus(orch, id) === "done");
  if (allDone) {
    if (!state.final_reviewed) {
      const result3 = { action: "final-review" };
      emit(args, result3, nextHuman(result3));
      return 0;
    }
    state.status = "done";
    state.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    saveState(root, state);
    const result2 = { action: "done" };
    emit(args, result2, nextHuman(result2));
    return 0;
  }
  const result = { action: "blocked", reason: "\u6CA1\u6709\u53EF\u8C03\u5EA6\u7684\u4EFB\u52A1\uFF0C\u4E14\u6CA1\u6709\u8FD0\u884C\u4E2D\u7684\u4EFB\u52A1" };
  emit(args, result, nextHuman(result));
  return 0;
}
function cmdRecord(args, root) {
  if (!args.task || !String(args.task).trim()) throw new UsageError("record \u9700\u8981 --task ID");
  if (!["done", "failed"].includes(args.result)) throw new UsageError("--result \u5FC5\u987B\u662F done \u6216 failed");
  const state = needState(root);
  if (state.status !== "running") return refuse(args, `autopilot \u5F53\u524D\u72B6\u6001\u4E3A ${state.status}\uFF0C\u4E0D\u80FD\u8BB0\u5F55\u7ED3\u679C`);
  const pluginRoot = resolvePluginRoot();
  const orchestrate = pluginScript(pluginRoot, "orchestrate.mjs");
  const argv = ["record", "--root", root, "--workspace", state.workspace, "--task", args.task, "--status", args.result];
  if (args.owner) argv.push("--owner", args.owner);
  if (args.handoff) {
    let handoffPath = resolveFromRoot(root, args.handoff);
    if (!fs3.existsSync(handoffPath)) {
      const inWorkspace = path3.resolve(state.workspace, args.handoff);
      if (fs3.existsSync(inWorkspace)) handoffPath = inWorkspace;
    }
    argv.push("--handoff", handoffPath);
  }
  if (Array.isArray(args.changedFiles) && args.changedFiles.length > 0) {
    argv.push("--changed-files", args.changedFiles.join(","));
  }
  if (args.note) argv.push("--note", args.note);
  const child = runNode(orchestrate, argv, root);
  if (child.status !== 0) {
    const reason = formatChildFailure(child);
    if (args.json) emit(args, { ok: false, reason });
    else log(`orchestrate record \u88AB\u62D2\u7EDD\uFF1A${reason}`);
    return 1;
  }
  const at = (/* @__PURE__ */ new Date()).toISOString();
  state.rounds += 1;
  state.updated_at = at;
  if (args.result === "failed") {
    const text = args.note ? String(args.note) : "\u4EFB\u52A1\u5931\u8D25\uFF0C\u5F85\u91CD\u4FEE";
    state.notes.push({ kind: "task-failed", task: args.task, text, at });
    state.deferred.push({ kind: "task-failed", task: args.task, text: `\u4EFB\u52A1 ${args.task} \u5931\u8D25\uFF1A${text}`, at });
  }
  saveState(root, state);
  emit(args, {
    ok: true,
    task: args.task,
    result: args.result,
    rounds: state.rounds,
    updated_at: at
  }, `\u5DF2\u8BB0\u5F55\uFF1A${args.task} -> ${args.result}\uFF08rounds=${state.rounds}\uFF09`);
  return 0;
}
function cmdRuling(args, root) {
  if (!args.text || !String(args.text).trim()) throw new UsageError("ruling \u9700\u8981 --text");
  if (!args.why || !String(args.why).trim()) throw new UsageError("ruling \u9700\u8981 --why");
  const state = needState(root);
  const entry = {
    text: String(args.text),
    why: String(args.why),
    cost: args.cost === null ? null : String(args.cost),
    at: (/* @__PURE__ */ new Date()).toISOString()
  };
  state.rulings.push(entry);
  state.updated_at = entry.at;
  saveState(root, state);
  emit(args, { ok: true, ruling: entry, total: state.rulings.length }, `\u5DF2\u8BB0\u5F55\u88C1\u51B3\uFF1A${entry.text}`);
  return 0;
}
function cmdDefer(args, root) {
  if (!args.text || !String(args.text).trim()) throw new UsageError("defer \u9700\u8981 --text");
  const state = needState(root);
  const entry = { text: String(args.text), at: (/* @__PURE__ */ new Date()).toISOString() };
  state.deferred.push(entry);
  state.updated_at = entry.at;
  saveState(root, state);
  emit(args, { ok: true, deferred: entry, total: state.deferred.length }, `\u5DF2\u8BB0\u5F55\u6682\u7F13\uFF1A${entry.text}`);
  return 0;
}
function cmdBudget(args, root) {
  if (args.spent !== null && args.add !== null) throw new UsageError("--spent \u4E0E --add \u53EA\u80FD\u4E8C\u9009\u4E00");
  const state = needState(root);
  if (args.spent !== null) state.spent_tokens = args.spent;
  else if (args.add !== null) state.spent_tokens += args.add;
  state.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveState(root, state);
  emit(args, {
    ok: true,
    budget_tokens: state.budget_tokens,
    spent_tokens: state.spent_tokens
  }, `\u9884\u7B97\uFF1A${budgetText(state)}`);
  return 0;
}
function cmdStop(args, root) {
  if (!args.reason || !String(args.reason).trim()) throw new UsageError("stop \u9700\u8981 --reason");
  const state = needState(root);
  state.status = "stopped";
  state.stopped_reason = String(args.reason);
  state.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveState(root, state);
  emit(args, {
    ok: true,
    status: state.status,
    stopped_reason: state.stopped_reason
  }, `autopilot: \u5DF2\u505C\u6B62\uFF08${state.stopped_reason}\uFF09`);
  return 0;
}
function cmdFinal(args, root) {
  const state = needState(root);
  state.final_reviewed = true;
  state.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveState(root, state);
  emit(args, { ok: true, final_reviewed: true }, "autopilot: \u6700\u7EC8\u8BC4\u5BA1\u5DF2\u6807\u8BB0\u5B8C\u6210");
  return 0;
}
function cmdReport(args, root) {
  const state = needState(root);
  const { plan, orch } = loadOrchestration(state);
  const ids = taskIds(plan, orch);
  const tasks = ids.map((id) => ({
    id,
    status: taskStatus(orch, id),
    handoff: taskHandoff(orch, id)
  }));
  const goal = plan && typeof plan.goal === "string" && plan.goal.trim() ? plan.goal : "(\u672A\u77E5)";
  const generatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const lines = [
    "# Autopilot Report",
    "",
    `- Goal: ${singleLine(goal)}`,
    `- Status: ${state.status}`,
    `- Phase: ${state.phase || "-"}`,
    `- Budget: ${budgetText(state)}`,
    `- Rounds: ${state.rounds} / ${state.max_rounds}`,
    `- Final reviewed: ${state.final_reviewed}`,
    `- Started: ${state.started_at}`,
    `- Updated: ${state.updated_at}`,
    `- Generated: ${generatedAt}`,
    "",
    "## Tasks",
    "",
    "| ID | Status | Handoff |",
    "| --- | --- | --- |",
    ...tasks.map((task) => `| ${singleLine(task.id)} | ${singleLine(task.status)} | ${singleLine(task.handoff || "-")} |`),
    "",
    "## Rulings",
    "",
    ...state.rulings.length > 0 ? state.rulings.map((ruling) => `- ${singleLine(ruling.text)}\uFF08why: ${singleLine(ruling.why || "-")}\uFF1Bcost: ${singleLine(ruling.cost === null || ruling.cost === void 0 ? "-" : ruling.cost)}\uFF09@ ${singleLine(ruling.at)}`) : ["- \uFF08\u65E0\uFF09"],
    "",
    "## Deferred",
    "",
    ...state.deferred.length > 0 ? state.deferred.map((item) => `- ${singleLine(item.text)} @ ${singleLine(item.at)}`) : ["- \uFF08\u65E0\uFF09"],
    ""
  ];
  const filePath = reportPath(root);
  fs3.mkdirSync(path3.dirname(filePath), { recursive: true });
  fs3.writeFileSync(filePath, lines.join("\n"), "utf8");
  const payload = {
    ok: true,
    path: filePath,
    status: state.status,
    tasks,
    rulings: state.rulings,
    deferred: state.deferred,
    budget: {
      budget_tokens: state.budget_tokens,
      spent_tokens: state.spent_tokens
    }
  };
  emit(args, payload, `report: ${filePath}`);
  return 0;
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    throw err;
  }
  if (args.help || !args.command) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  try {
    const root = resolveRoot(args);
    switch (args.command) {
      case "start":
        return cmdStart(args, root);
      case "status":
        return cmdStatus(args, root);
      case "next":
        return cmdNext(args, root);
      case "record":
        return cmdRecord(args, root);
      case "ruling":
        return cmdRuling(args, root);
      case "defer":
        return cmdDefer(args, root);
      case "budget":
        return cmdBudget(args, root);
      case "stop":
        return cmdStop(args, root);
      case "final":
        return cmdFinal(args, root);
      case "report":
        return cmdReport(args, root);
      default:
        throw new UsageError(`\u672A\u77E5\u5B50\u547D\u4EE4\uFF1A${args.command}`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    if (err instanceof RefusedError) {
      log(`\u62D2\u7EDD\uFF1A${err.message}`);
      return 1;
    }
    if (err instanceof SyntaxError) {
      log(`JSON \u89E3\u6790\u5931\u8D25\uFF1A${err.message}`);
      return 2;
    }
    log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
    return 2;
  }
}
var invokedDirectly = Boolean(process.argv[1]) && path3.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = main();
}
export {
  main,
  reportPath,
  statePath
};
