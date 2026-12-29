#!/usr/bin/env node

// shared/trust-cli.mjs
import fs7 from "node:fs";
import path7 from "node:path";

// shared/trust.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
var TRUST_SCHEMA = "craft.trust.v1";
var POLICY_EDIT_GRANT_SCHEMA = "craft.policy-edit-grant.v1";
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
}
function digestValue(value) {
  const text = typeof value === "string" ? value : canonicalJson(value);
  return "sha256:" + crypto.createHash("sha256").update(text, "utf8").digest("hex");
}
function digestFiles(files) {
  const hash = crypto.createHash("sha256");
  for (const file of [...files].sort()) {
    try {
      const real = fs.realpathSync(file);
      hash.update(file.replace(/\\/gu, "/"));
      hash.update("\0");
      hash.update(fs.readFileSync(real));
    } catch {
      hash.update("missing");
    }
    hash.update("\0");
  }
  return "sha256:" + hash.digest("hex");
}
function resolveDataRoot(options = {}) {
  const root = options.dataDir || process.env.CRAFT_DATA_DIR;
  return path.resolve(root || path.join(options.homeDir || os.homedir(), ".craft_data"));
}
function trustStorePath(options = {}) {
  return path.join(resolveDataRoot(options), "global", "trust.json");
}
function normalizeKind(kind) {
  const value = String(kind || "").trim().toLowerCase();
  if (!TRUST_KINDS.includes(value)) throw new Error(`Invalid trust kind. Choose ${TRUST_KINDS.join(", ")}`);
  return value;
}
function canonicalRoot(root) {
  const abs = path.resolve(root || process.cwd());
  try {
    return fs.realpathSync.native ? fs.realpathSync.native(abs) : fs.realpathSync(abs);
  } catch {
    return abs;
  }
}
function readTrustStore(options = {}) {
  const file = options.file || trustStorePath(options);
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || fs.lstatSync(path.dirname(file)).isSymbolicLink()) return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || parsed.schema !== TRUST_SCHEMA) {
      return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
    }
    return {
      schema: TRUST_SCHEMA,
      entries: parsed.entries && typeof parsed.entries === "object" ? parsed.entries : {},
      grants: parsed.grants && typeof parsed.grants === "object" ? parsed.grants : {}
    };
  } catch {
    return { schema: TRUST_SCHEMA, entries: {}, grants: {} };
  }
}
function writePrivateAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, "wx", 384);
  try {
    try {
      fs.writeFileSync(fd, content, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}
function withTrustLock(work, options = {}) {
  const lockDir = `${options.file || trustStorePath(options)}.lock`;
  const parent = path.dirname(lockDir);
  fs.mkdirSync(parent, { recursive: true, mode: 448 });
  if (!fs.lstatSync(parent).isDirectory()) throw Error("Unsafe trust directory");
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      fs.mkdirSync(lockDir, { mode: 448 });
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const stat = fs.lstatSync(lockDir, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isDirectory()) throw Error("Unsafe trust lock");
      if (Date.now() - stat.mtimeMs > 3e4) {
        try {
          fs.rmdirSync(lockDir);
        } catch {
        }
      } else Atomics.wait(wait, 0, 0, 25);
      continue;
    }
    try {
      return work();
    } finally {
      fs.rmdirSync(lockDir);
    }
  }
  throw new Error("Timed out acquiring trust store lock");
}
function makeTrustKey(kind, root, digest) {
  return `${normalizeKind(kind)}|${canonicalRoot(root)}|${digest}`;
}
function isTrusted(kind, root, digest, options = {}) {
  if (!digest) return { trusted: false, reason: "missing_digest" };
  const store = readTrustStore(options);
  const key = makeTrustKey(kind, root, digest);
  const entry = store.entries[key];
  if (!entry || entry.digest !== digest || entry.root !== canonicalRoot(root) || entry.kind !== normalizeKind(kind)) {
    return { trusted: false, reason: "not_trusted", key };
  }
  return { trusted: true, reason: "trusted_digest", key, entry };
}
function recordTrust(kind, root, digest, options = {}) {
  const normKind = normalizeKind(kind);
  if (typeof digest !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(digest)) throw new Error("Expected sha256 digest");
  const canonRoot = canonicalRoot(root);
  return withTrustLock(() => {
    const store = readTrustStore(options);
    const key = makeTrustKey(normKind, canonRoot, digest);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    store.entries[key] = { kind: normKind, root: canonRoot, digest, approvedAt: now, source: options.source || "cli" };
    writePrivateAtomic(options.file || trustStorePath(options), JSON.stringify(store, null, 2) + "\n");
    return { key, entry: store.entries[key] };
  }, options);
}
function revokeTrust(kind, root, digest, options = {}) {
  const key = digest ? makeTrustKey(kind, root, digest) : null;
  const prefix = `${normalizeKind(kind)}|${canonicalRoot(root)}|`;
  return withTrustLock(() => {
    const store = readTrustStore(options);
    let removed = 0;
    for (const k of Object.keys(store.entries)) {
      if (key && k === key || !digest && k.startsWith(prefix)) {
        delete store.entries[k];
        removed += 1;
      }
    }
    if (removed > 0) writePrivateAtomic(options.file || trustStorePath(options), JSON.stringify(store, null, 2) + "\n");
    return { removed };
  }, options);
}
function approvePolicyEdit(root, options = {}) {
  const minutes = Number(options.minutes ?? 15);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new Error("--minutes must be an integer between 1 and 60");
  const canonRoot = canonicalRoot(root);
  return withTrustLock(() => {
    const store = readTrustStore(options);
    const key = `policy-edit|${canonRoot}`;
    const now = Date.now();
    store.grants[key] = { schema: POLICY_EDIT_GRANT_SCHEMA, root: canonRoot, grantedAt: new Date(now).toISOString(), expiresAt: new Date(now + minutes * 6e4).toISOString() };
    writePrivateAtomic(options.file || trustStorePath(options), JSON.stringify(store, null, 2) + "\n");
    return store.grants[key];
  }, options);
}
var CREDENTIAL_WRITE_GRANT_SCHEMA = "craft.credential-write-grant.v1";
var BLOCK_RELEASE_GRANT_SCHEMA = "craft.block-release-grant.v1";
var MAX_GRANT_MINUTES = 60;
var MAX_CREDENTIAL_GRANT_MINUTES = 240;
var DEFAULT_CREDENTIAL_GRANT_MINUTES = 60;
var DEFAULT_BLOCK_RELEASE_GRANT_MINUTES = 15;
function approveCredentialWrite(root, options = {}) {
  const minutes = Number(options.minutes ?? DEFAULT_CREDENTIAL_GRANT_MINUTES);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_CREDENTIAL_GRANT_MINUTES) {
    throw new Error(`--minutes must be an integer between 1 and ${MAX_CREDENTIAL_GRANT_MINUTES}`);
  }
  const canonRoot = canonicalRoot(root);
  return withTrustLock(() => {
    const store = readTrustStore(options);
    const key = `credential-write|${canonRoot}`;
    const now = Date.now();
    store.grants[key] = { schema: CREDENTIAL_WRITE_GRANT_SCHEMA, root: canonRoot, grantedAt: new Date(now).toISOString(), expiresAt: new Date(now + minutes * 6e4).toISOString() };
    writePrivateAtomic(options.file || trustStorePath(options), JSON.stringify(store, null, 2) + "\n");
    return store.grants[key];
  }, options);
}
function approveBlockRelease(root, options = {}) {
  const minutes = Number(options.minutes ?? DEFAULT_BLOCK_RELEASE_GRANT_MINUTES);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_GRANT_MINUTES) {
    throw new Error(`--minutes must be an integer between 1 and ${MAX_GRANT_MINUTES}`);
  }
  const canonRoot = canonicalRoot(root);
  return withTrustLock(() => {
    const store = readTrustStore(options);
    const key = `block-release|${canonRoot}`;
    const now = Date.now();
    store.grants[key] = { schema: BLOCK_RELEASE_GRANT_SCHEMA, root: canonRoot, grantedAt: new Date(now).toISOString(), expiresAt: new Date(now + minutes * 6e4).toISOString() };
    writePrivateAtomic(options.file || trustStorePath(options), JSON.stringify(store, null, 2) + "\n");
    return store.grants[key];
  }, options);
}
var TRUST_KINDS = Object.freeze([
  "lsp",
  "craft-config",
  "verify-commands",
  "review-endpoint",
  "quality-gate",
  "datasec-custom-rules"
]);
function commandDigest(root, kind, plan, files = []) {
  const inputs = ["package.json", "pom.xml", "gradlew", "build.gradle", "build.gradle.kts", "go.mod", "pyproject.toml", "pytest.ini", ".super-code/policy.json"];
  const paths = [...inputs.map((name) => path.join(root, name)), ...files].filter((file) => fs.existsSync(file));
  return digestValue({ kind, plan, inputs: digestFiles(paths) });
}
function reviewDigest(config) {
  return digestValue({ review: config.review, file: digestFiles([config.sourcePath]) });
}
function cliMain(argv, inspectDigest2) {
  const [cmd, ...args] = argv;
  const string = Object.freeze({ type: "string" });
  const { values: opt } = parseArgs({ args, options: {
    root: string,
    kind: string,
    digest: string,
    minutes: string,
    mode: string,
    "check-all-scripts": { type: "boolean" }
  } });
  const root = path.resolve(opt.root || process.cwd());
  if (cmd === "list") return readTrustStore();
  if (cmd === "approve-policy") return approvePolicyEdit(root, { minutes: opt.minutes });
  if (cmd === "approve-credential") return approveCredentialWrite(root, { minutes: opt.minutes });
  if (cmd === "approve-block") return approveBlockRelease(root, { minutes: opt.minutes });
  if (cmd === "trust") return recordTrust(opt.kind, root, opt.digest);
  if (cmd === "revoke") return revokeTrust(opt.kind, root, opt.digest);
  if (cmd === "digest") {
    const kind = normalizeKind(opt.kind);
    const digest = inspectDigest2(root, kind, opt.mode || "all", opt["check-all-scripts"] === true);
    if (!digest) throw new Error(`No ${kind} configuration found for this project and mode`);
    return { root: canonicalRoot(root), kind, digest, trusted: isTrusted(kind, root, digest).trusted };
  }
  throw new Error("Usage: craft-trust list | digest --kind KIND [--mode MODE] [--check-all-scripts] | trust --kind KIND --digest sha256:... | revoke --kind KIND [--digest sha256:...] | approve-policy [--minutes 1..60] [--root DIR] | approve-credential [--minutes 1..240] [--root DIR] | approve-block [--minutes 1..60] [--root DIR]");
}

// craft-super-code/scripts/lib/verify-plan.mjs
import fs4 from "node:fs";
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
function parseSimpleYaml(text) {
  const lines = text.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function asPositiveInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
function asBoolean(value) {
  return typeof value === "boolean" ? value : void 0;
}
function asStringArray(value) {
  if (!Array.isArray(value))
    return void 0;
  const items = value.filter((item) => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  return items.length > 0 ? items : void 0;
}
function parseLspConfig(raw) {
  const obj = asObject(raw);
  const out = {};
  for (const [lang, entry] of Object.entries(obj)) {
    const rec = asObject(entry);
    const command = asString(rec.command);
    if (!command)
      continue;
    const args = asStringArray(rec.args);
    const idleTimeoutMs = asPositiveInt(rec.idleTimeoutMs ?? rec.idle_timeout_ms);
    const queryTimeoutMs = asPositiveInt(rec.queryTimeoutMs ?? rec.query_timeout_ms);
    out[lang.toLowerCase()] = {
      command,
      ...args ? { args } : {},
      ...idleTimeoutMs ? { idleTimeoutMs } : {},
      ...queryTimeoutMs ? { queryTimeoutMs } : {}
    };
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function normalizeConfig(raw, sourcePath) {
  const v = asObject(raw.verify);
  const cb = asObject(raw.codebase);
  const ctx = asObject(raw.context);
  const rev = asObject(raw.review);
  const protocolRaw = asString(rev.protocol);
  const protocol = protocolRaw === "anthropic" || protocolRaw === "openai-compatible" ? protocolRaw : void 0;
  return {
    sourcePath,
    verify: {
      ...asString(v.build) ? { build: asString(v.build) } : {},
      ...asString(v.lint) ? { lint: asString(v.lint) } : {},
      ...asString(v.typecheck) ? { typecheck: asString(v.typecheck) } : {},
      ...asString(v.test) ? { test: asString(v.test) } : {},
      ...asStringArray(v.all) ? { all: asStringArray(v.all) } : {},
      ...asPositiveInt(v.timeoutMs ?? v.timeout_ms) ? { timeoutMs: asPositiveInt(v.timeoutMs ?? v.timeout_ms) } : {},
      ...asPositiveInt(v.maxLogLines ?? v.max_log_lines) ? { maxLogLines: asPositiveInt(v.maxLogLines ?? v.max_log_lines) } : {},
      ...asBoolean(v.antiGaming ?? v.anti_gaming) !== void 0 ? { antiGaming: asBoolean(v.antiGaming ?? v.anti_gaming) } : {},
      ...asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) ? { circuitBreakerLimit: asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) } : {}
    },
    codebase: {
      ...asStringArray(cb.exclude) ? { exclude: asStringArray(cb.exclude) } : {},
      ...asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) ? { maxImpactItems: asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) } : {},
      ...parseLspConfig(cb.lsp) ? { lsp: parseLspConfig(cb.lsp) } : {}
    },
    context: {
      ...asPositiveInt(ctx.maxItems ?? ctx.max_items) ? { maxItems: asPositiveInt(ctx.maxItems ?? ctx.max_items) } : {},
      ...asPositiveInt(ctx.maxChars ?? ctx.max_chars) ? { maxChars: asPositiveInt(ctx.maxChars ?? ctx.max_chars) } : {},
      ...asString(ctx.globalDir ?? ctx.global_dir) ? { globalDir: asString(ctx.globalDir ?? ctx.global_dir) } : {},
      ...asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) ? { staleFailThreshold: asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) } : {}
    },
    review: {
      ...asString(rev.provider) ? { provider: asString(rev.provider) } : {},
      ...asString(rev.model) ? { model: asString(rev.model) } : {},
      ...asString(rev.baseUrl ?? rev.base_url) ? { baseUrl: asString(rev.baseUrl ?? rev.base_url) } : {},
      ...asString(rev.apiKeyEnv ?? rev.api_key_env) ? { apiKeyEnv: asString(rev.apiKeyEnv ?? rev.api_key_env) } : {},
      ...protocol ? { protocol } : {},
      ...asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) ? { maxDiffBytes: asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) } : {}
    }
  };
}
var CONFIG_CANDIDATES = [".craft/config.yaml", ".craft/config.yml", ".craft/config.json"];
function loadCraftConfig(repoRoot) {
  for (const rel of CONFIG_CANDIDATES) {
    const full = join(repoRoot, rel);
    if (!existsSync(full))
      continue;
    const rawText = readFileSync(full, "utf8");
    const parsed = rel.endsWith(".json") ? JSON.parse(rawText) : parseSimpleYaml(rawText);
    return normalizeConfig(asObject(parsed), full);
  }
  return normalizeConfig({}, null);
}

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs3 from "node:fs";
import path3 from "node:path";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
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
  const abs = path2.resolve(p || process.cwd());
  try {
    return fs2.realpathSync.native(abs);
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
    fs2.mkdirSync(dir, { recursive: true });
    fs2.accessSync(dir, fs2.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path2.join(options.homeDir || os2.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs2.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path2.dirname(preferred);
        fs2.accessSync(parent, fs2.constants.W_OK | fs2.constants.X_OK);
        return path2.join(fs2.realpathSync(parent), path2.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs2.realpathSync(preferred);
  const fallback = path2.join(os2.tmpdir(), "craft-data");
  try {
    fs2.mkdirSync(fallback, { recursive: true });
  } catch {
  }
  return fallback;
}
function isBlacklistedPath(realPath, homeDir = os2.homedir()) {
  const norm = realPath.replace(/\\/gu, "/");
  const homeReal = safeRealpath(homeDir).replace(/\\/gu, "/");
  const tmpReal = safeRealpath(os2.tmpdir()).replace(/\\/gu, "/");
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
  const commonDir = safeRealpath(path2.isAbsolute(commonRaw) ? commonRaw : path2.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path2.basename(commonDir) === ".git" ? path2.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path2.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs2.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs2.existsSync(path2.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs2.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs2.existsSync(path2.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path2.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path2.sep) || path2.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path2.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path2.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path2.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path2.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path2.join(dataRoot, "global", "knowledge"),
      envFile: path2.join(dir, "env.json"),
      projectMetaFile: path2.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path2.join(dir, "tmp"),
      codeIndexDb: path2.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path2.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path2.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path2.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path2.join(dataRoot, "projects", slug);
    const worktreeDir = path2.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path2.join(projectDir, "knowledge"),
      envFile: path2.join(projectDir, "env.json"),
      projectMetaFile: path2.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path2.join(worktreeDir, "tmp"),
      codeIndexDb: path2.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path2.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path2.join(dataRoot, "projects", slug);
    const worktreeDir = path2.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path2.join(projectDir, "knowledge"),
      envFile: path2.join(projectDir, "env.json"),
      projectMetaFile: path2.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path2.join(worktreeDir, "tmp"),
      codeIndexDb: path2.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path3.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path3.relative(dataRoot, worktreeTmpDir).split(path3.sep)) {
    dir = path3.join(dir, part);
    if (fs3.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path3.join(resolveRuntimeTmpDir(root, { deferCreate: true }), ...parts);
  if (fs3.existsSync(primary)) return primary;
  const legacy = path3.join(path3.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs3.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/lib/verify-plan.mjs
var CHECKS = ["lint", "typecheck", "build", "test"];
function detectDefaultCommands(root) {
  const exists = (file) => fs4.existsSync(path4.join(root, file));
  if (exists("pom.xml")) {
    const pom = fs4.readFileSync(path4.join(root, "pom.xml"), "utf8");
    return /<skipTests>\s*true\s*<\/skipTests>/iu.test(pom) ? ["mvn test -DskipTests=false"] : ["mvn test"];
  }
  if (exists("gradlew")) return ["./gradlew test"];
  if (exists("build.gradle") || exists("build.gradle.kts")) return ["gradle test"];
  if (exists("go.mod")) return ["go test ./..."];
  if (exists("pyproject.toml") || exists("pytest.ini")) return ["pytest -q"];
  return packageCommands(root, ["test"]);
}
function readJson(file) {
  if (!fs4.existsSync(file)) return null;
  try {
    return JSON.parse(fs4.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function usable(value) {
  return typeof value === "string" && value.trim() && !value.trim().startsWith("#");
}
function packageCommands(root, keys) {
  const scripts = readJson(path4.join(root, "package.json"))?.scripts;
  return keys.filter((key) => usable(scripts?.[key])).map((key) => key === "test" ? "npm test" : `npm run ${key}`);
}
function resolveVerifyPlan(root, mode = "all", explicitCmd, config = loadCraftConfig(root), checkAllScripts = false) {
  if (explicitCmd) return { commands: [explicitCmd], source: "cli", digest: null, requiresTrust: false };
  if (mode !== "all" && !CHECKS.includes(mode)) throw new Error("invalid verify mode");
  const plan = (source, commands, files) => ({
    source,
    commands,
    requiresTrust: commands.length > 0,
    digest: commands.length ? commandDigest(root, "verify-commands", { source, commands }, files) : null
  });
  const keys = mode === "all" ? CHECKS : [mode];
  const verify = config.verify || {};
  const configured = mode === "all" && Array.isArray(verify.all) && verify.all.length ? verify.all.filter(usable) : keys.map((key) => verify[key]).filter(usable);
  if (configured.length) return plan("repo-config", configured, config.sourcePath ? [config.sourcePath] : []);
  const checks = readJson(path4.join(root, ".super-code", "policy.json"))?.checks;
  const policyModes = mode === "all" ? ["fast", "full"] : [mode];
  const policyCommands = policyModes.flatMap((key) => Array.isArray(checks?.[key]) ? checks[key].filter(usable) : []);
  if (policyCommands.length) return plan("repo-policy", policyCommands.map((cmd) => cmd.trim()));
  const file = findRuntimeFile(root, "profile.json");
  const profile = fs4.existsSync(file) ? file : path4.join(root, ".craft", "profile.json");
  const cached = readJson(profile)?.commands;
  const fromProfile = keys.map((key) => cached?.[key]).filter(usable);
  if (fromProfile.length) return plan("profile", fromProfile, [profile]);
  if (mode === "all" && checkAllScripts || mode !== "all" && mode !== "test") {
    const scripts = packageCommands(root, keys);
    if (scripts.length || mode !== "all") return plan("package-scripts", scripts);
  }
  return plan("detected", detectDefaultCommands(root));
}

// craft-datasec/custom-rules.ts
import fs5 from "node:fs";
import path5 from "node:path";
import { createHash as createHash2 } from "node:crypto";

// craft-datasec/rules.ts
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

// craft-datasec/custom-rules.ts
var RULE_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/u;
var DEFAULT_PAUSE_TTL_MS = 30 * 60 * 1e3;
var TRUST_KIND = "datasec-custom-rules";
var FLAGS_RE = /^[iu]{1,2}$/u;
var MAX_RULE_FILE_BYTES = 64 * 1024;
var MAX_RULE_FILES = 32;
var MAX_CUSTOM_RULES = 50;
var MAX_PATTERN_CHARS = 1024;
function isRegularNonSymlink(filePath) {
  return regularFile(filePath) !== void 0;
}
function regularFile(filePath) {
  try {
    const stat = fs5.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink() ? stat : void 0;
  } catch {
    return void 0;
  }
}
function isRegularDir(dirPath) {
  try {
    const stat = fs5.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function isSafeCustomPattern(pattern) {
  if (typeof pattern !== "string" || !pattern || pattern.length > MAX_PATTERN_CHARS) return false;
  const groups = [];
  let lastGroupVariable = false;
  let closedGroup = false;
  let afterQuantifier = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "\\") {
      if (i + 1 >= pattern.length) return false;
      i += 2;
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j += 1;
      while (j < pattern.length && pattern[j] !== "]") {
        if (pattern[j] === "\\") j += 1;
        j += 1;
      }
      if (j >= pattern.length) return false;
      i = j + 1;
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === "(") {
      groups.push(false);
      i += 1;
      if (pattern[i] === "?") {
        i += 1;
        if (pattern[i] === "<") {
          i += 1;
          if (pattern[i] === "=" || pattern[i] === "!") i += 1;
          else {
            while (i < pattern.length && pattern[i] !== ">") i += 1;
            if (i < pattern.length) i += 1;
          }
        } else if (pattern[i] === ":" || pattern[i] === "=" || pattern[i] === "!") {
          i += 1;
        } else {
          while (i < pattern.length && /[a-z-]/u.test(pattern[i])) i += 1;
          if (pattern[i] === ":") i += 1;
        }
      }
      closedGroup = false;
      afterQuantifier = false;
      continue;
    }
    if (ch === ")") {
      const inner = groups.pop();
      if (inner !== void 0 && inner && groups.length > 0) groups[groups.length - 1] = true;
      lastGroupVariable = inner === true;
      closedGroup = inner !== void 0;
      afterQuantifier = false;
      i += 1;
      continue;
    }
    if (ch === "?" && afterQuantifier) {
      afterQuantifier = false;
      i += 1;
      continue;
    }
    if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      let min = 0;
      let max = Infinity;
      let length = 0;
      let variable = true;
      if (ch === "*" || ch === "+") {
        length = 1;
      } else if (ch === "?") {
        max = 1;
        length = 1;
      } else {
        const m = /^\{(\d+)(?:,(\d*))?\}/u.exec(pattern.slice(i));
        if (!m) {
          closedGroup = false;
          afterQuantifier = false;
          i += 1;
          continue;
        }
        min = Number(m[1]);
        if (m[2] === void 0) {
          max = min;
          variable = false;
        } else if (m[2] === "") {
          max = Infinity;
        } else {
          max = Number(m[2]);
          variable = max !== min;
        }
        length = m[0].length;
      }
      if (min > 1e6 || Number.isFinite(max) && max > 1e7) return false;
      if (closedGroup && lastGroupVariable && max > 1) return false;
      if (variable && groups.length > 0) groups[groups.length - 1] = true;
      closedGroup = false;
      afterQuantifier = true;
      i += length;
      continue;
    }
    closedGroup = false;
    afterQuantifier = false;
    i += 1;
  }
  return true;
}
var statusCache = /* @__PURE__ */ new Map();
function cacheKey(repoRoot) {
  return repoRoot ? path5.resolve(repoRoot) : "";
}
function rememberStatus(repoRoot, status) {
  const key = cacheKey(repoRoot);
  if (!statusCache.has(key) && statusCache.size >= 256) {
    const oldest = statusCache.keys().next().value;
    if (oldest !== void 0) statusCache.delete(oldest);
  }
  statusCache.set(key, status);
  return status;
}
function trustHint(digest) {
  return `\u9879\u76EE\u81EA\u5B9A\u4E49\u89C4\u5219\u672A\u83B7\u6388\u6743\uFF0C\u672A\u52A0\u8F7D\u3002\u8BF7\u7528\u6237\u6838\u5BF9\u89C4\u5219\u540E\u5728\u9879\u76EE\u6839\u76EE\u5F55\u6267\u884C node "<\u63D2\u4EF6\u76EE\u5F55>/bin/craft-trust.mjs" trust --kind ${TRUST_KIND} --digest ${digest} --root .`;
}
function parseCustomRules(contents) {
  const rules = [];
  let rejectedRules = 0;
  let truncated = false;
  for (const content of contents) {
    if (rules.length >= MAX_CUSTOM_RULES) {
      truncated = true;
      break;
    }
    const raw = content.toString("utf8");
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
      if (rules.length >= MAX_CUSTOM_RULES) {
        truncated = true;
        break;
      }
      const m = /^---\s*\n([\s\S]*?)\n---/u.exec(block.trim());
      if (!m) continue;
      const fm = m[1];
      const field = (key) => {
        const hit = new RegExp(`^${key}\\s*:\\s*(.+)$`, "mu").exec(fm);
        return hit ? hit[1].trim().replace(/^["']|["']$/gu, "") : "";
      };
      if (field("enabled").toLowerCase() === "false") continue;
      const rawName = field("name").toLowerCase().replace(/[^a-z0-9_]/gu, "_");
      const pattern = field("pattern");
      if (!RULE_NAME_RE.test(rawName) || !pattern || DEFAULT_RULES.some((rule) => rule.name === rawName)) {
        rejectedRules += 1;
        continue;
      }
      const rawFlags = field("flags");
      let flags;
      if (rawFlags) {
        if (!FLAGS_RE.test(rawFlags) || new Set(rawFlags).size !== rawFlags.length) {
          rejectedRules += 1;
          continue;
        }
        flags = [...rawFlags].sort().join("");
      }
      if (pattern.length > MAX_PATTERN_CHARS || !isSafeCustomPattern(pattern)) {
        rejectedRules += 1;
        continue;
      }
      try {
        new RegExp(pattern, flags);
      } catch {
        rejectedRules += 1;
        continue;
      }
      rules.push({ name: rawName, pattern, flags, enabled: true });
    }
  }
  return { rules, rejectedRules, truncated };
}
function evaluateCustomRules(repoRoot, options = {}) {
  if (!repoRoot) {
    return {
      status: rememberStatus(void 0, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_repo_root",
        files: [],
        skippedFiles: 0,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const root = path5.resolve(repoRoot);
  const craftDir = path5.join(root, ".craft");
  if (!isRegularDir(craftDir)) {
    return {
      status: rememberStatus(root, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_custom_rules",
        files: [],
        skippedFiles: 0,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const candidates = [];
  for (const name of ["datasec-rules.local.md", "datasec-rules.md"]) {
    const f = path5.join(craftDir, name);
    if (isRegularNonSymlink(f)) candidates.push(f);
  }
  const rulesDir = path5.join(craftDir, "datasec-rules");
  if (isRegularDir(rulesDir)) {
    try {
      for (const entry of fs5.readdirSync(rulesDir).sort()) {
        if (!entry.endsWith(".md")) continue;
        const f = path5.join(rulesDir, entry);
        if (isRegularNonSymlink(f)) candidates.push(f);
      }
    } catch {
    }
  }
  let skippedFiles = 0;
  const files = [];
  for (const file of candidates) {
    const stat = regularFile(file);
    if (!stat || stat.size > MAX_RULE_FILE_BYTES || files.length >= MAX_RULE_FILES) {
      skippedFiles += 1;
      continue;
    }
    files.push(file);
  }
  const displayFiles = files.map((file) => path5.relative(root, file).replace(/\\/gu, "/"));
  if (!files.length) {
    return {
      status: rememberStatus(root, {
        state: "none",
        trusted: true,
        count: 0,
        digest: "",
        reason: "no_custom_rules",
        files: [],
        skippedFiles,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const snapshot = /* @__PURE__ */ new Map();
  const hash = createHash2("sha256");
  let remaining = MAX_RULE_FILE_BYTES;
  try {
    for (const file of [...files].sort()) {
      const fd = fs5.openSync(file, fs5.constants.O_RDONLY | fs5.constants.O_NOFOLLOW);
      try {
        const stat = fs5.fstatSync(fd);
        if (!stat.isFile()) throw new Error("Not a regular file");
        remaining -= stat.size;
        if (remaining < 0) break;
        const bytes = Buffer.alloc(stat.size);
        if (fs5.readSync(fd, bytes) !== bytes.length) throw new Error("Incomplete rule file");
        snapshot.set(file, bytes);
        hash.update(file.replace(/\\/gu, "/")).update("\0").update(bytes).update("\0");
      } finally {
        fs5.closeSync(fd);
      }
    }
  } catch {
  }
  if (snapshot.size !== files.length) {
    return {
      status: rememberStatus(root, {
        state: "rejected",
        trusted: false,
        count: 0,
        digest: "",
        reason: remaining < 0 ? "total_size_exceeded" : "rule_read_failed",
        files: displayFiles,
        skippedFiles: skippedFiles + files.length,
        rejectedRules: 0,
        truncated: false
      }),
      rules: []
    };
  }
  const digest = "sha256:" + hash.digest("hex");
  let verdict;
  try {
    verdict = isTrusted(TRUST_KIND, root, digest, { dataDir: options.dataDir });
  } catch {
    verdict = { trusted: false, reason: "trust_check_failed" };
  }
  if (!verdict.trusted) {
    return {
      status: rememberStatus(root, {
        state: "untrusted",
        trusted: false,
        count: 0,
        digest,
        reason: verdict.reason || "not_trusted",
        files: displayFiles,
        skippedFiles,
        rejectedRules: 0,
        truncated: false,
        hint: trustHint(digest)
      }),
      rules: []
    };
  }
  const { rules, rejectedRules, truncated } = parseCustomRules(files.map((file) => snapshot.get(file)));
  const state = rules.length > 0 ? "active" : rejectedRules > 0 ? "rejected" : "empty";
  return {
    status: rememberStatus(root, {
      state,
      trusted: true,
      count: rules.length,
      digest,
      reason: verdict.reason || "trusted_digest",
      files: displayFiles,
      skippedFiles,
      rejectedRules,
      truncated
    }),
    rules
  };
}
function getCustomRulesStatus(repoRoot, options) {
  const key = cacheKey(repoRoot);
  if (options === void 0 && statusCache.has(key)) return statusCache.get(key);
  return evaluateCustomRules(repoRoot, options).status;
}

// craft-super-code/scripts/lib/security-patterns.mjs
import fs6 from "node:fs";
import os3 from "node:os";
import path6 from "node:path";
var JS_EXTS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte"];
var PY_EXTS = [".py", ".pyi"];
var JAVA_EXTS = [".java", ".kt", ".kts"];
var GO_EXTS = [".go"];
var XML_EXTS = [".xml"];
var DOC_EXTS = [".md", ".mdx", ".txt", ".rst", ".json", ".lock", ".yaml", ".yml"];
var MAX_GUIDANCE_BYTES = 8 * 1024;
function hasExt(filePath, exts) {
  const lower = String(filePath || "").toLowerCase();
  return exts.some((ext) => lower.endsWith(ext));
}
var SECURITY_RULE_IDS = Object.freeze({
  SQLI_MYBATIS_DOLLAR: 1,
  SQLI_JAVA_CONCAT: 2,
  SQLI_GO_FMT_CONCAT: 3,
  SQLI_PYTHON_INTERP: 4,
  SQLI_JS_TEMPLATE_CONCAT: 5,
  CHILD_PROCESS_EXEC: 6,
  NEW_FUNCTION_INJECTION: 7,
  EVAL_INJECTION: 8,
  OS_SYSTEM_INJECTION: 9,
  PYTHON_SUBPROCESS_SHELL: 10,
  GO_EXEC_SHELL_INJECTION: 11,
  GITHUB_ACTIONS_INJECTION: 12,
  REACT_DANGEROUSLY_SET_HTML: 13,
  DOM_XSS_SINK: 14,
  PICKLE_DESERIALIZATION: 15,
  UNSAFE_YAML_LOAD: 16,
  TORCH_UNSAFE_LOAD: 17,
  XML_UNSAFE_PARSE: 18,
  WEAK_CRYPTO_CIPHER: 19,
  TLS_VERIFICATION_DISABLED: 20,
  DB_OFFLINE_ACCOUNT_OL: 21,
  DB_SET_AUTOCOMMIT_ZERO: 22,
  DB_UNSAFE_REPLACE_INTO: 23
});
var SQL_VERBS = "(?:SELECT|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|WHERE|ORDER\\s+BY|GROUP\\s+BY|HAVING)";
var BUILTIN_SECURITY_PATTERNS = [
  // =========================================================================
  // 1. Multi-language SQL Injection (default action: block -> auto-fix)
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.SQLI_MYBATIS_DOLLAR,
    ruleName: "sqli_mybatis_dollar",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, [...XML_EXTS, ...JAVA_EXTS]),
    // Match MyBatis `${var}` inside SQL context (exclude Spring/Maven placeholders like `${jdbc.url}` or `${env.*}`)
    regex: /<(?:select|insert|update|delete|sql|where|if|foreach)\b[\s\S]{0,600}?\$\{(?!jdbc\.|spring\.|env\.|project\.|basedir\b)[a-zA-Z_][\w.]*\}|@(?:Select|Insert|Update|Delete)\s*\([\s\S]{0,400}?\$\{[a-zA-Z_][\w.]*\}/iu,
    fixHint: "\u5C06 MyBatis `${...}` \u66FF\u6362\u4E3A\u9884\u7F16\u8BD1\u5360\u4F4D\u7B26 `#{...}`\uFF1B\u82E5\u4E3A\u52A8\u6001\u8868\u540D/\u6392\u5E8F\u5217\u540D\uFF0C\u5148\u901A\u8FC7\u679A\u4E3E\u6216\u767D\u540D\u5355 Map \u6821\u9A8C\u6620\u5C04\uFF0C\u5E76\u5728\u6CE8\u91CA\u6807\u6CE8 `craft-sec-ok: <\u767D\u540D\u5355\u4F9D\u636E>`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_JAVA_CONCAT,
    ruleName: "sqli_java_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JAVA_EXTS),
    regex: new RegExp(
      `\\b(?:executeQuery|executeUpdate|execute|prepareStatement|createNativeQuery|queryForObject|queryForList|query|update)\\s*\\(\\s*(?:String\\.format\\s*\\([^)]*${SQL_VERBS}|"[^"]*${SQL_VERBS}[^"]*"\\s*\\+)`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u7528 `+` \u6216 `String.format` \u62FC\u63A5 SQL\u3002\u6539\u7528 `PreparedStatement` / `JdbcTemplate` \u7684 `?` \u6216\u547D\u540D\u53C2\u6570\u7ED1\u5B9A\uFF08`:param`\uFF09\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_GO_FMT_CONCAT,
    ruleName: "sqli_go_fmt_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, GO_EXTS),
    regex: new RegExp(
      `\\.(?:Query|QueryRow|QueryContext|Exec|ExecContext|Raw|Where|Order|Select)\\s*\\(\\s*(?:fmt\\.Sprintf\\s*\\([^)]*${SQL_VERBS}|["\`][^"\`]*${SQL_VERBS}[^"\`]*["\`]\\s*\\+)`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 `db.Query/Exec` \u6216 `gorm.Raw/Where/Order` \u4E2D\u4F7F\u7528 `fmt.Sprintf` \u6216 `+` \u62FC\u63A5 SQL\u3002\u6539\u7528 `?` / `$1` \u53C2\u6570\u5316\u5360\u4F4D\u7B26\uFF0C\u52A8\u6001\u5217\u540D/\u6392\u5E8F\u9700\u8D70\u9759\u6001\u767D\u540D\u5355 Map\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_PYTHON_INTERP,
    ruleName: "sqli_python_interp",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: new RegExp(
      `\\b(?:execute|executemany|raw|extra|RawSQL|text)\\s*\\(\\s*(?:f"[^"\\n]*${SQL_VERBS}[^"\\n]*\\{|f'[^'\\n]*${SQL_VERBS}[^'\\n]*\\{|"[^"\\n]*${SQL_VERBS}[^"\\n]*"\\s*(?:%|\\.format\\s*\\(|\\+)|'[^'\\n]*${SQL_VERBS}[^'\\n]*'\\s*(?:%|\\.format\\s*\\(|\\+))`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 SQL \u6267\u884C\u8C03\u7528\u4E2D\u4F7F\u7528 f-string\u3001`%`\u3001`.format()` \u6216 `+` \u62FC\u63A5\u3002\u6539\u7528\u53C2\u6570\u5316\u67E5\u8BE2 `cursor.execute(sql, (param,))` \u6216 `text(...).bindparams(...)`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.SQLI_JS_TEMPLATE_CONCAT,
    ruleName: "sqli_js_template_concat",
    category: "sql-injection",
    cwe: "CWE-89",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: new RegExp(
      `(?:\\b(?:query|exec|execute|prepare|run|all|get|\\$queryRawUnsafe|\\$executeRawUnsafe|raw)\\s*\\(\\s*(?:\`[^\`]*${SQL_VERBS}[^\`]*\\$\\{|["'][^"'\\n]*${SQL_VERBS}[^"'\\n]*["']\\s*\\+))`,
      "iu"
    ),
    fixHint: "\u7981\u6B62\u5728 SQL \u5B57\u7B26\u4E32\u4E2D\u4F7F\u7528\u6A21\u677F\u63D2\u503C `${...}` \u6216 `+` \u62FC\u63A5\u3002\u6539\u7528\u53C2\u6570\u5360\u4F4D\u7B26 `?`/`$1` \u914D\u5408\u53C2\u6570\u6570\u7EC4\uFF0C\u6216\u4F7F\u7528 `Prisma.sql` tagged template\u3002"
  },
  // =========================================================================
  // 2. Command & Code Injection
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.CHILD_PROCESS_EXEC,
    ruleName: "child_process_exec",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\b(?:child_process\.exec|execSync)\s*\(\s*(?:`[^`]*\$\{|["'][^"'\n]*["']\s*\+|[a-zA-Z_$][\w$.]*\s*[,)])/u,
    fixHint: "\u907F\u514D\u5411 `exec`/`execSync` \u4F20\u5165\u52A8\u6001\u547D\u4EE4\u5B57\u7B26\u4E32\uFF0C\u6539\u7528 `execFile` / `execFileSync` / `spawn` \u53C2\u6570\u6570\u7EC4\u907F\u514D shell \u6CE8\u5165\u3002"
  },
  {
    id: SECURITY_RULE_IDS.NEW_FUNCTION_INJECTION,
    ruleName: "new_function_injection",
    category: "code-injection",
    cwe: "CWE-95",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bnew\s+Function(?:Constructor|Ctor)?(?![\w$])\s*\(/u,
    // craft-sec-ok: security rule fixHint documentation literal
    fixHint: "\u7981\u6B62\u4F7F\u7528 `new Function(...)` \u52A8\u6001\u6267\u884C\u5B57\u7B26\u4E32\u4EE3\u7801\u3002\u6539\u7528\u663E\u5F0F\u6620\u5C04\u8868\u3001\u5C5E\u6027\u67E5\u8868\u6216\u5B89\u5168\u8868\u8FBE\u5F0F\u89E3\u6790\u5668\u3002"
  },
  {
    id: SECURITY_RULE_IDS.EVAL_INJECTION,
    ruleName: "eval_injection",
    category: "code-injection",
    cwe: "CWE-95",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /(?<![a-zA-Z0-9_.$])eval\s*\(/u,
    // craft-sec-ok: security rule fixHint documentation literal
    fixHint: "\u7981\u6B62\u4F7F\u7528 `eval(...)`\u3002\u6570\u636E\u89E3\u6790\u6539\u7528 `JSON.parse()` / `ast.literal_eval()`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.OS_SYSTEM_INJECTION,
    ruleName: "os_system_injection",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\bos\.system\s*\(/u,
    fixHint: "\u7981\u6B62\u4F7F\u7528 `os.system()`\uFF0C\u6539\u7528 `subprocess.run([...], check=True)` \u53C2\u6570\u5217\u8868\u5F62\u5F0F\uFF08\u4E0D\u542F\u7528 shell\uFF09\u3002"
  },
  {
    id: SECURITY_RULE_IDS.PYTHON_SUBPROCESS_SHELL,
    ruleName: "python_subprocess_shell",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\bsubprocess\.(?:run|call|Popen|check_output|check_call)\s*\([^)]*\bshell\s*=\s*True\b/u,
    fixHint: "\u79FB\u9664 `shell=True`\uFF0C\u5C06\u547D\u4EE4\u4E0E\u53C2\u6570\u62C6\u4E3A\u5217\u8868\u4F20\u5165 `subprocess.run([cmd, arg1, ...])`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.GO_EXEC_SHELL_INJECTION,
    ruleName: "go_exec_shell_injection",
    category: "command-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, GO_EXTS),
    regex: /\bexec\.Command(?:Context)?\s*\([^)]*"(?:sh|bash|\/bin\/sh|\/bin\/bash)"/u,
    fixHint: '\u7981\u6B62\u901A\u8FC7 `exec.Command("sh", "-c", ...)` \u62FC\u63A5 shell \u547D\u4EE4\uFF0C\u76F4\u63A5\u4F20\u53EF\u6267\u884C\u6587\u4EF6\u4E0E\u72EC\u7ACB\u53C2\u6570\u3002'
  },
  {
    id: SECURITY_RULE_IDS.GITHUB_ACTIONS_INJECTION,
    ruleName: "github_actions_workflow",
    category: "ci-injection",
    cwe: "CWE-78",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/iu.test(p),
    regex: /run:\s*[^\n]*\$\{\{\s*github\.event\.(?:issue|pull_request|comment|review|commits|head_commit|client_payload|pages)\b/iu,
    fixHint: '\u4E0D\u8981\u5728 GitHub Actions `run:` \u4E2D\u76F4\u63A5\u63D2\u503C\u4E0D\u53EF\u4FE1\u4E8B\u4EF6\u5B57\u6BB5\uFF0C\u5148\u901A\u8FC7 `env:` \u7ED1\u5B9A\u73AF\u5883\u53D8\u91CF\u518D\u4EE5\u53CC\u5F15\u53F7\u5F15\u7528 `"$VAR"`\u3002'
  },
  // =========================================================================
  // 3. XSS Sinks
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.REACT_DANGEROUSLY_SET_HTML,
    ruleName: "react_dangerously_set_html",
    category: "xss",
    cwe: "CWE-79",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bdangerouslySetInnerHTML\b/u,
    fixHint: "\u907F\u514D `dangerouslySetInnerHTML`\uFF1B\u82E5\u786E\u9700\u6E32\u67D3\u5BCC\u6587\u672C\uFF0C\u5FC5\u987B\u5148\u7ECF DOMPurify \u6E05\u6D17\u5E76\u9644\u5E26 `craft-sec-ok: sanitized via DOMPurify`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DOM_XSS_SINK,
    ruleName: "dom_xss_sink",
    category: "xss",
    cwe: "CWE-79",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, JS_EXTS),
    regex: /\bdocument\.write\s*\(|\.(?:innerHTML|outerHTML)\s*=(?!=)|\.insertAdjacentHTML\s*\(/u,
    fixHint: "\u907F\u514D `innerHTML`/`outerHTML`/`document.write`/`insertAdjacentHTML`\uFF0C\u6539\u7528 `textContent`\u3001`createElement` \u6216 DOMPurify \u6E05\u6D17\u540E\u5199\u5165\u3002"
  },
  // =========================================================================
  // 4. Deserialization & XXE
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.PICKLE_DESERIALIZATION,
    ruleName: "pickle_deserialization",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /(?<![a-zA-Z0-9_])(?:pickle|cPickle|cloudpickle|dill|marshal)\.(?:loads?|Unpickler)\b|\bshelve\.open\s*\(|\bjoblib\.load\s*\(|\b(?:pd|pandas)\.read_pickle\s*\(|\b(?:np|numpy)\.load\s*\([^)]*\ballow_pickle\s*=\s*True/u,
    fixHint: "\u7981\u6B62\u53CD\u5E8F\u5217\u5316\u4E0D\u53EF\u4FE1 pickle/marshal/shelve \u6570\u636E\uFF0C\u6539\u7528 JSON / msgspec / pydantic \u6821\u9A8C\u7ED3\u6784\u5316\u6570\u636E\u3002"
  },
  {
    id: SECURITY_RULE_IDS.UNSAFE_YAML_LOAD,
    ruleName: "unsafe_yaml_load",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\byaml\.unsafe_load\s*\(|\byaml\.load\s*\((?![^)\n]{0,120}\bC?SafeLoader\b)/u,
    fixHint: "\u6539\u7528 `yaml.safe_load(...)` \u6216\u663E\u5F0F\u4F20\u5165 `Loader=yaml.SafeLoader`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.TORCH_UNSAFE_LOAD,
    ruleName: "torch_unsafe_load",
    category: "deserialization",
    cwe: "CWE-502",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\btorch\.load\s*\((?![^)\n]{0,200}\bweights_only\s*=\s*True\b)/u,
    fixHint: "\u8C03\u7528 `torch.load(..., weights_only=True)` \u9632\u6B62\u4EFB\u610F\u4EE3\u7801\u53CD\u5E8F\u5217\u5316\u6267\u884C\u3002"
  },
  {
    id: SECURITY_RULE_IDS.XML_UNSAFE_PARSE,
    ruleName: "xml_unsafe_parse",
    category: "xxe",
    cwe: "CWE-611",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => hasExt(p, PY_EXTS),
    regex: /\b(?:xml\.etree\.ElementTree|ElementTree|ET)\.(?:parse|fromstring|XML)\s*\(|\bminidom\.(?:parse|parseString)\s*\(|\bxml\.sax\.(?:parse|make_parser)\s*\(/u,
    fixHint: "Python \u6807\u51C6\u5E93 XML \u89E3\u6790\u5668\u9ED8\u8BA4\u6613\u53D7 XXE \u653B\u51FB\uFF0C\u6539\u7528 `defusedxml.ElementTree`\u3002"
  },
  // =========================================================================
  // 5. Weak Crypto & Disabled TLS Verification
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.WEAK_CRYPTO_CIPHER,
    ruleName: "weak_crypto_cipher",
    category: "weak-crypto",
    cwe: "CWE-327",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bcrypto\.(?:createCipher|createDecipher)\s*\(|\bAES\.MODE_ECB\b|\bmodes\.ECB\s*\(|["']aes-\d+-ecb["']/u,
    fixHint: "\u6539\u7528 `crypto.createCipheriv` \u914D\u5408 AES-256-GCM \u6216 AES-CBC+HMAC\uFF0C\u7981\u6B62\u65E0 IV \u52A0\u5BC6\u548C ECB \u6A21\u5F0F\u3002"
  },
  {
    id: SECURITY_RULE_IDS.TLS_VERIFICATION_DISABLED,
    ruleName: "tls_verification_disabled",
    category: "tls-bypass",
    cwe: "CWE-295",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bverify\s*=\s*False\b|\brejectUnauthorized\s*:\s*false\b|\bInsecureSkipVerify\s*:\s*true\b|\bNODE_TLS_REJECT_UNAUTHORIZED\s*=\s*["']?0\b|\bssl\._create_unverified_context\b|\bcheck_hostname\s*=\s*False\b/u,
    fixHint: "\u7981\u6B62\u5173\u95ED TLS \u8BC1\u4E66\u6821\u9A8C\uFF08\u6613\u53D7 MITM \u653B\u51FB\uFF09\u3002\u6D4B\u8BD5/\u81EA\u7B7E\u8BC1\u4E66\u5E94\u901A\u8FC7\u4FE1\u4EFB CA \u8BC1\u4E66\u5E93\u914D\u7F6E\u3002"
  },
  // =========================================================================
  // 6. RDS / DBProxy Production Redlines
  // =========================================================================
  {
    id: SECURITY_RULE_IDS.DB_OFFLINE_ACCOUNT_OL,
    ruleName: "db_offline_account_ol",
    category: "rds-dbproxy",
    cwe: "CWE-284",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !/\.(?:md|mdx|txt|rst)$/iu.test(p),
    regex: /(?:(?:mysql|jdbc:mysql|postgres|dsn|url|user|username|db_user)\b[^\n]{0,30}[:=\/]\s*["']?ol_[a-z0-9_]{2,})/iu,
    fixHint: "RDS \u89C4\u8303\u7981\u6B62\u7EBF\u4E0A\u670D\u52A1\u4F7F\u7528 `ol_` \u5F00\u5934\u7684\u79BB\u7EBF\u53EA\u8BFB\u5E93\u8D26\u53F7\u3002\u8BF7\u6539\u7528\u7EBF\u4E0A\u96C6\u7FA4\u6B63\u5F0F\u8D26\u53F7\u914D\u7F6E\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DB_SET_AUTOCOMMIT_ZERO,
    ruleName: "db_set_autocommit_zero",
    category: "rds-dbproxy",
    cwe: "CWE-362",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    excludeLineRe: /(?:禁止|forbid|disallow|avoid|prohibit|instead\s+of|fixHint\s*:|message\s*:|`SET\s+autocommit=0`)/iu,
    regex: /\bSET\s+(?:(?:SESSION|GLOBAL|@@)\s*)?autocommit\s*=\s*(?:0|OFF|FALSE)\b/iu,
    fixHint: "DBProxy \u89C4\u8303\u7981\u6B62\u4F7F\u7528 `SET autocommit=0` \u5F00\u542F\u4E8B\u52A1\uFF0C\u8BF7\u6539\u7528 `START TRANSACTION` / `BEGIN` \u914D\u5408 `COMMIT` / `ROLLBACK`\u3002"
  },
  {
    id: SECURITY_RULE_IDS.DB_UNSAFE_REPLACE_INTO,
    ruleName: "db_unsafe_replace_into",
    category: "rds-dbproxy",
    cwe: "CWE-662",
    severity: "HIGH",
    action: "block",
    pathFilter: (p) => !hasExt(p, DOC_EXTS),
    regex: /\bREPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?INTO\s+[`a-zA-Z_]/iu,
    fixHint: "RDS \u89C4\u8303\u7981\u6B62\u4F7F\u7528 `REPLACE INTO`\uFF08\u9501\u7C92\u5EA6\u5927\u4E14\u6613\u5F15\u53D1\u6B7B\u9501/\u4ECE\u5E93\u590D\u5236\u53D8\u6162\uFF09\uFF0C\u8BF7\u6539\u7528 `INSERT ... ON DUPLICATE KEY UPDATE` \u6216\u5148\u67E5\u540E `INSERT`/`UPDATE`\u3002"
  }
];
{
  const expectedIds = new Set(Object.values(SECURITY_RULE_IDS));
  const actualIds = new Set(BUILTIN_SECURITY_PATTERNS.map((p) => p.id));
  if (expectedIds.size !== actualIds.size || [...expectedIds].some((id) => !actualIds.has(id))) {
    throw new Error("SECURITY_RULE_IDS out of sync with BUILTIN_SECURITY_PATTERNS");
  }
}
function isRegularNonSymlinkFile(filePath) {
  try {
    const stat = fs6.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function isNonSymlinkDir(dirPath) {
  try {
    const stat = fs6.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function securityRuleSnapshot(repoRoot) {
  const craftDir = path6.join(repoRoot, ".craft");
  if (!isNonSymlinkDir(craftDir)) return null;
  const candidateFiles = [];
  const singleFile = path6.join(craftDir, "security-rules.md");
  if (isRegularNonSymlinkFile(singleFile)) candidateFiles.push(singleFile);
  const rulesDir = path6.join(craftDir, "security-rules");
  if (isNonSymlinkDir(rulesDir)) {
    for (const entry of fs6.readdirSync(rulesDir).sort()) {
      if (!entry.endsWith(".md")) continue;
      const full = path6.join(rulesDir, entry);
      if (isRegularNonSymlinkFile(full)) candidateFiles.push(full);
    }
  }
  if (!candidateFiles.length || candidateFiles.length > MAX_RULE_FILES) return null;
  let budget = MAX_RULE_FILE_BYTES;
  const files = [];
  for (const file of candidateFiles) {
    budget -= fs6.statSync(file).size;
    if (budget < 0) return null;
    files.push({ file, raw: fs6.readFileSync(file, "utf8") });
  }
  return { files, digest: digestValue({ securityRules: files }) };
}

// shared/trust-cli.mjs
function inspectDigest(root, kind, mode, checkAllScripts) {
  if (kind === "datasec-custom-rules") return getCustomRulesStatus(root, {}).digest;
  if (kind === "quality-gate") {
    const { checks } = JSON.parse(fs7.readFileSync(path7.join(root, ".super-code", "policy.json"), "utf8"));
    return checks && commandDigest(root, kind, checks);
  }
  const config = loadCraftConfig(root);
  if (kind === "verify-commands") return resolveVerifyPlan(root, mode, null, config, checkAllScripts).digest;
  if (kind === "review-endpoint") return config.review.baseUrl && reviewDigest(config);
  if (kind === "lsp") return config.codebase.lsp && digestValue(config.codebase.lsp);
  return securityRuleSnapshot(root)?.digest ?? (config.sourcePath && digestFiles([config.sourcePath]));
}
try {
  const result = cliMain(process.argv.slice(2), inspectDigest);
  process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  process.exitCode = 0;
} catch (error) {
  process.stderr.write(`craft-trust: ${error && error.message ? error.message : error}
`);
  process.exitCode = 2;
}
