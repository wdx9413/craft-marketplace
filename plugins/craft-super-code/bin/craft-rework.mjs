#!/usr/bin/env node

// craft-super-code/scripts/rework.mjs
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

// craft-super-code/scripts/rework.mjs
var SCHEMA = "super-code.rework.v1";
var DEFAULT_MAX_ATTEMPTS = 3;
var VERIFY_TIMEOUT_MS = 12e4;
var STATE_REL = ["rework", "state.json"];
var UsageError = class extends Error {
};
var RefusedError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code rework] ${message}
`);
  } catch {
  }
}
function usage() {
  return `rework.mjs \u2014 \u62E6\u622A\u540E\u91CD\u4FEE\u72B6\u6001\u673A

\u7528\u6CD5\uFF1A
  node scripts/rework.mjs start   --root DIR --gate NAME --reason TEXT --command TEXT [--exit-code N] [--max-attempts 3] [--data JSON]
  node scripts/rework.mjs attempt --root DIR --note TEXT [--data JSON]
  node scripts/rework.mjs verify  --root DIR [--command TEXT] [--data JSON]
  node scripts/rework.mjs resolve --root DIR --verified --evidence TEXT [--data JSON]
  node scripts/rework.mjs status  --root DIR [--json]
  node scripts/rework.mjs --help

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u62D2\u7EDD/\u68C0\u67E5\u5931\u8D25\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseData(raw) {
  if (raw === null || raw === void 0) return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    throw new UsageError(`--data \u4E0D\u662F\u5408\u6CD5 JSON\uFF1A${err.message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UsageError("--data \u5FC5\u987B\u662F JSON \u5BF9\u8C61");
  }
  return value;
}
function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = {
    command,
    root: null,
    gate: null,
    reason: null,
    commandText: null,
    exitCode: null,
    maxAttempts: DEFAULT_MAX_ATTEMPTS,
    note: null,
    verified: false,
    evidence: null,
    data: null,
    json: false,
    help: false
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    switch (arg) {
      case "--root":
        args.root = rest[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--gate":
        args.gate = rest[++i];
        if (!args.gate) throw new UsageError("--gate requires a value");
        break;
      case "--reason":
        args.reason = rest[++i];
        if (!args.reason) throw new UsageError("--reason requires a value");
        break;
      case "--command":
        args.commandText = rest[++i];
        if (!args.commandText) throw new UsageError("--command requires a value");
        break;
      case "--exit-code": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value)) throw new UsageError("--exit-code must be an integer");
        args.exitCode = value;
        break;
      }
      case "--max-attempts": {
        const value = Number(rest[++i]);
        if (!Number.isInteger(value) || value < 1) throw new UsageError("--max-attempts must be an integer >= 1");
        args.maxAttempts = value;
        break;
      }
      case "--note":
        args.note = rest[++i];
        if (!args.note) throw new UsageError("--note requires a value");
        break;
      case "--verified":
        args.verified = true;
        break;
      case "--evidence":
        args.evidence = rest[++i];
        if (!args.evidence) throw new UsageError("--evidence requires a value");
        break;
      case "--data":
        args.data = rest[++i];
        if (!args.data) throw new UsageError("--data requires a value");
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
  if (command === "--help" || command === "-h") args.help = true;
  return args;
}
function statePath(root) {
  return resolveRuntimeStatePath(root, ...STATE_REL);
}
function archiveDir(root) {
  return resolveRuntimeStatePath(root, "rework", "archive");
}
function readState(root) {
  const p = findRuntimeStateFile(root, STATE_REL, [".super-code", "rework", "state.json"]);
  if (!fs3.existsSync(p)) return null;
  try {
    const value = JSON.parse(fs3.readFileSync(p, "utf8"));
    if (value?.schema !== SCHEMA) return null;
    if (p !== statePath(root)) {
      value.command = null;
      if (value.status === "verified_pending_evidence") value.status = "active";
    }
    return value;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, value) {
  fs3.mkdirSync(path3.dirname(filePath), { recursive: true, mode: 448 });
  const temp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs3.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, { mode: 384, flag: "wx", flush: true });
    fs3.renameSync(temp, filePath);
  } finally {
    try {
      fs3.rmSync(temp, { force: true });
    } catch {
    }
  }
}
function nowIso(injected) {
  return typeof injected === "string" && injected.trim() ? injected : (/* @__PURE__ */ new Date()).toISOString();
}
function output(value, args) {
  if (args.json) {
    process.stdout.write(`${JSON.stringify(value)}
`);
  } else if (value === null) {
    process.stdout.write("null\n");
  } else {
    process.stdout.write(`${JSON.stringify(value, null, 2)}
`);
  }
}
function needState(root) {
  const state = readState(root);
  if (!state) throw new RefusedError("\u6CA1\u6709\u8FDB\u884C\u4E2D\u7684\u91CD\u4FEE\u72B6\u6001\uFF1B\u8BF7\u5148\u8FD0\u884C start");
  return state;
}
function resolveRoot(args) {
  const root = args.root || process.env.SC_ROOT || process.cwd();
  const resolved = path3.resolve(root);
  if (!fs3.existsSync(resolved) || !fs3.statSync(resolved).isDirectory()) {
    throw new UsageError(`project root not found: ${resolved}`);
  }
  return resolved;
}
function cmdStart(args, root, data) {
  if (!args.gate || !String(args.gate).trim()) throw new UsageError("start \u9700\u8981 --gate");
  if (!args.reason || !String(args.reason).trim()) throw new UsageError("start \u9700\u8981 --reason");
  if (!args.commandText || !String(args.commandText).trim()) throw new UsageError("start \u9700\u8981 --command");
  const state = {
    schema: SCHEMA,
    status: "active",
    gate: String(args.gate),
    reason: String(args.reason),
    command: String(args.commandText),
    exit_code: args.exitCode === null ? null : args.exitCode,
    attempts: 0,
    max_attempts: args.maxAttempts,
    created_at: nowIso(data.created_at),
    updated_at: nowIso(data.updated_at ?? data.created_at),
    history: []
  };
  writeJsonAtomic(statePath(root), state);
  output(state, args);
  return 0;
}
function cmdAttempt(args, root, data) {
  if (!args.note || !String(args.note).trim()) throw new UsageError("attempt \u9700\u8981 --note");
  const state = needState(root);
  if (state.status !== "active" && state.status !== "verify_failed") {
    throw new RefusedError(`\u5F53\u524D\u72B6\u6001\u4E3A ${state.status}\uFF0C\u4E0D\u80FD\u8BB0\u5F55\u65B0\u5C1D\u8BD5`);
  }
  if (state.attempts >= state.max_attempts) {
    log(`\u5DF2\u8FBE\u6700\u5927\u5C1D\u8BD5\u6B21\u6570 ${state.max_attempts}\uFF0C\u9700\u8981\u4EBA\u5DE5\u4ECB\u5165`);
    output({ ok: false, reason: `max_attempts=${state.max_attempts} reached; \u9700\u8981\u4EBA\u5DE5\u4ECB\u5165`, state }, args);
    return 1;
  }
  state.attempts += 1;
  state.history.push({ kind: "attempt", note: String(args.note), at: nowIso(data.at) });
  state.status = "active";
  state.updated_at = nowIso(data.updated_at ?? data.at);
  writeJsonAtomic(statePath(root), state);
  output(state, args);
  return 0;
}
function cmdVerify(args, root, data) {
  const state = needState(root);
  if (state.status === "resolved") throw new RefusedError("\u91CD\u4FEE\u5DF2 resolve\uFF0C\u4E0D\u80FD\u518D\u6B21 verify");
  const command = args.commandText || state.command;
  if (!command || !String(command).trim()) throw new UsageError("verify \u9700\u8981 --command \u6216\u72B6\u6001\u4E2D\u5DF2\u6709 command");
  if (Object.hasOwn(data, "forced_exit")) throw new UsageError("verify requires a real command result");
  const result = spawnSync2(command, {
    shell: true,
    cwd: root,
    encoding: "utf8",
    timeout: VERIFY_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  const { status, stdout = "", stderr = "", error } = result;
  const exitCode = error || status === null ? 1 : status;
  const at = nowIso(data.at);
  if (exitCode === 0) {
    state.status = "verified_pending_evidence";
    state.history.push({ kind: "verify", command, exit_code: 0, at, ok: true });
    state.updated_at = at;
    writeJsonAtomic(statePath(root), state);
    output({
      ok: true,
      status: state.status,
      message: "\u8D28\u91CF\u95E8\u5DF2\u901A\u8FC7\uFF1B\u5FC5\u987B\u63D0\u4F9B\u8BC1\u636E\u540E\u8FD0\u884C resolve \u624D\u7B97\u95ED\u73AF",
      state,
      stdout,
      stderr
    }, args);
    return 0;
  }
  if (state.attempts >= state.max_attempts) {
    throw new RefusedError(`\u5DF2\u8FBE\u5230 max_attempts=${state.max_attempts}\uFF0C\u62D2\u7EDD\u7EE7\u7EED\u76F2\u8BD5\uFF0C\u9700\u8981\u4EBA\u5DE5\u4ECB\u5165`);
  }
  state.attempts += 1;
  state.status = "verify_failed";
  state.history.push({ kind: "verify", command, exit_code: exitCode, at, ok: false, error });
  state.updated_at = at;
  writeJsonAtomic(statePath(root), state);
  output({ ok: false, exit_code: exitCode, attempts: state.attempts, state, stdout, stderr, error }, args);
  return 1;
}
function cmdResolve(args, root, data) {
  if (!args.verified) throw new RefusedError("resolve \u9700\u8981 --verified \u6807\u5FD7");
  if (!args.evidence || !String(args.evidence).trim()) throw new RefusedError("resolve \u9700\u8981\u975E\u7A7A --evidence");
  const state = needState(root);
  if (state.status !== "verified_pending_evidence") {
    throw new RefusedError(`\u5F53\u524D\u72B6\u6001\u4E3A ${state.status}\uFF0C\u5FC5\u987B\u5148 verify \u6210\u529F\u624D\u80FD resolve`);
  }
  const at = nowIso(data.at);
  state.status = "resolved";
  state.evidence = String(args.evidence);
  state.history.push({ kind: "resolve", evidence: state.evidence, at });
  state.updated_at = at;
  const filePath = statePath(root);
  writeJsonAtomic(filePath, state);
  const dir = archiveDir(root);
  fs3.mkdirSync(dir, { recursive: true });
  const parsed = new Date(at);
  const stamp = Number.isNaN(parsed.getTime()) ? String(at).replace(/[^A-Za-z0-9-]/g, "-").slice(0, 40) : parsed.toISOString().replace(/[:.]/g, "-");
  const archivePath = path3.join(dir, `${stamp}-${randomUUID().slice(0, 8)}.json`);
  writeJsonAtomic(archivePath, state);
  if (!fs3.existsSync(path3.join(root, ".super-code", "rework", "state.json"))) fs3.rmSync(filePath, { force: true });
  output({ ok: true, status: "resolved", archived: path3.relative(root, archivePath).split(path3.sep).join("/"), state }, args);
  return 0;
}
function cmdStatus(args, root) {
  const state = readState(root);
  output(state, args);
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
  const data = parseData(args.data);
  const root = resolveRoot(args);
  switch (args.command) {
    case "start":
      return cmdStart(args, root, data);
    case "attempt":
      return cmdAttempt(args, root, data);
    case "verify":
      return cmdVerify(args, root, data);
    case "resolve":
      return cmdResolve(args, root, data);
    case "status":
      return cmdStatus(args, root);
    default:
      throw new UsageError(`unknown command: ${args.command}`);
  }
}
var invokedDirectly = Boolean(process.argv[1]) && path3.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else if (err instanceof RefusedError) {
      log(`\u62D2\u7EDD\uFF1A${err.message}`);
      process.exitCode = 1;
    } else if (err instanceof SyntaxError) {
      log(`JSON \u89E3\u6790\u5931\u8D25\uFF1A${err.message}`);
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}
export {
  archiveDir,
  statePath
};
