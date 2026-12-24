#!/usr/bin/env node

// craft-datasec/structured.ts
function opaqueAttachments(payload) {
  let remaining = 4096;
  function inspect(value, depth) {
    if (--remaining < 0 || depth > 24) return true;
    if (typeof value === "string") return /\bdata:(?:(?:image|audio|video)\/|application\/(?:pdf|octet-stream|zip|gzip|x-7z-compressed|vnd\.|msword)|[^,\s]{0,128};base64,)/iu.test(value);
    if (!value || typeof value !== "object") return false;
    const envelope = value;
    if (typeof envelope.type === "string" && /^(?:(?:input|output)_)?(?:image|audio|video|document|file|image_url|base64)$/iu.test(envelope.type) && ["data", "source", "url", "file_id", "file_url", "image_url", "bytes"].some((key) => key in envelope)) return true;
    const mime = envelope.mimeType ?? envelope.mime_type;
    if (typeof mime === "string" && /^(?:(?:audio|video|image)\/|application\/(?:pdf|octet-stream|zip|gzip|x-7z-compressed|vnd\.|msword))/iu.test(mime) && ["bytes", "data", "blob", "base64"].some((key) => key in envelope)) return true;
    if ("blob" in envelope && ("mimeType" in envelope || "uri" in envelope)) return true;
    for (const key of Object.keys(envelope)) {
      const child = envelope[key];
      if (/^(?:attachments?|image_url|input_audio|file_data|fileData|inlineData|inline_data)$/iu.test(key) || depth === 0 && ["images", "files"].includes(key)) {
        if (child != null && (!Array.isArray(child) || child.length)) return true;
      }
      if (inspect(child, depth + 1)) return true;
    }
    return false;
  }
  return payload.tool_name === "view_image" || inspect(payload, 0);
}
function inspectStructured(raw, scan, protectMedia = false) {
  function decode(text, depth) {
    if (!/^\s*[[{"]/u.test(text)) return text;
    if (depth > 4) throw Error("Nested encoding limit");
    return JSON.parse(text, (_, value) => typeof value === "string" ? decode(value, depth + 1) : value);
  }
  const content = decode(raw, 0);
  if (protectMedia && opaqueAttachments({ content })) throw new Error("Opaque content");
  scan.value(content);
}

// craft-datasec/rules.ts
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
  if (OTHER_SCHEME.test(prefix)) return false;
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
var FULLWIDTH = /[０-９＠]/;
function fold(text) {
  return text.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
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
  constructor(rules, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active = rules.filter((rule) => rule.enabled !== false);
    for (const rule of DEFAULT_RULES) {
      if ((rule.name === "password" || rule.name === "api_key") && active.some((item) => item.name === rule.name)) {
        const prefix = rule.pattern.split(String.raw`\s*[:=]`)[0];
        active.push({ ...rule, pattern: prefix + String.raw`\s*[:=]\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`, group: 2 });
      }
    }
    this.rules = active.map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0) throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length) throw new Error("No rules enabled");
  }
  text(text) {
    if (text.length > MAX_SCAN_CHARS) throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text)) {
      let decoded = text;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded) break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded)) throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous) return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text) ? fold(text) : text;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt) continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1]) matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start)) continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate)) throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end)) continue;
      if (match.name !== "email" && this.bypass?.(match.name, value)) continue;
      const replacement2 = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text.slice(end, match.start) + replacement2;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text.slice(end);
  }
  field(key, value, depth) {
    if (typeof value === "string" && /^(?:password|passwd|pwd|api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)$/i.test(key)) {
      const name = /^(?:password|passwd|pwd)$/i.test(key) ? "password" : "api_key";
      if (value && this.rules.some((rule) => rule.name === name)) {
        if (this.bypass?.(name, value)) return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64) throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string") return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value)) return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-slim/slim.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
import { fileURLToPath } from "node:url";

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
    return fs.realpathSync(abs);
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
  if (isWritableDir(preferred)) return safeRealpath(preferred);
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

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
var fields = {
  recall: ["displayed", "adoptions"],
  impact: ["callers", "truncated"],
  compression: ["rawChars", "savedChars", "expansions", "expandedChars"],
  protection: ["denials", "stopRequests"],
  verification: ["passes", "failures"],
  usage: ["matched", "inputTokens", "outputTokens", "reworkInputTokens"]
};
var day = 864e5;
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
function read(file, limit) {
  if (!path2.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs2.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs2.readFileSync(file, "utf8");
}
function replacement(file, role, task, now) {
  if (file === false)
    return { source: "disabled" };
  try {
    if (typeof file !== "string")
      throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now - Date.parse(data.at);
    if (data.schema !== "craft.observation.v1" || data.role !== role || data.task_hash !== task || !(age >= 0 && age <= day) || !data.counts || typeof data.counts !== "object")
      throw new Error("Invalid snapshot");
    const entries = Object.entries(data.counts);
    if (!entries.length || entries.some(([key, n]) => !fields[role].includes(key) || !valid(n)))
      throw new Error("Invalid counts");
    return { source: "external", counts: Object.fromEntries(entries) };
  } catch {
    return { source: "unavailable" };
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage, group, recentExpansionsOnly = false) {
  const task = taskHash(root, taskId, group);
  const seen = /* @__PURE__ */ new Map();
  const signals = {};
  const summary = { task_hash: task, advisory: true, windowDays: recentExpansionsOnly ? 1 : 7, incomplete: false, signals };
  let config;
  try {
    config = JSON.parse(providers);
    if (!config || typeof config !== "object" || Array.isArray(config))
      throw new Error("Invalid selection");
  } catch {
    config = Object.fromEntries(Object.keys(fields).map((key) => [key, null]));
    summary.incomplete = true;
  }
  for (const role of Object.keys(fields)) {
    if (recentExpansionsOnly && Object.hasOwn(config, role)) {
      signals[role] = { source: "disabled" };
      continue;
    }
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task, now) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage && valid(usage.matched) && usage.matched > 0) {
    const values = {
      matched: usage.matched,
      inputTokens: usage.tokens?.input_tokens,
      outputTokens: usage.tokens?.output_tokens,
      reworkInputTokens: usage.reworkTokens?.input_tokens
    };
    const counts = Object.fromEntries(Object.entries(values).filter(([, n]) => typeof n === "number" && valid(n)));
    signals.usage = { source: "local", counts };
  }
  let unknownExpansionCost = false;
  function add(role, metric, n) {
    if (Object.hasOwn(config, role) || !valid(n))
      return;
    const counts = signals[role].counts ?? {};
    const next = (counts[metric] ?? 0) + n;
    if (!valid(next))
      throw new Error("Overflow");
    counts[metric] = next;
    signals[role] = { source: "trace", counts };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= summary.windowDays; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path2.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs2.existsSync(file))
        continue;
      try {
        for (const line of read(file, 1048576).split("\n")) {
          if (!line)
            continue;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= summary.windowDays * day))
              continue;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line)
                  summary.incomplete = true;
                continue;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0)
                continue;
            }
            switch (event.plugin) {
              case "craft-context":
                if (event.cmd === "hook-recall")
                  add("recall", "displayed", m.displayed_count);
                if (event.cmd === "use")
                  add("recall", "adoptions", Number(m.adopted === true));
                break;
              case "craft-codebase":
                if (event.cmd === "impact") {
                  add("impact", "callers", m.callers);
                  add("impact", "truncated", Number(m.truncated === true));
                }
                break;
              case "craft-slim":
                if (event.cmd === "expand") {
                  add("compression", "expansions", 1);
                  if (!Object.hasOwn(config, "compression") && !unknownExpansionCost) {
                    const counts = signals.compression.counts;
                    const amount = m.expanded_chars;
                    if (valid(amount) && valid((counts.expandedChars ?? 0) + amount)) {
                      add("compression", "expandedChars", amount);
                    } else {
                      unknownExpansionCost = true;
                      summary.incomplete = true;
                      delete counts.expandedChars;
                    }
                  }
                }
                add("compression", "rawChars", m.raw_chars);
                add("compression", "savedChars", m.saved_chars);
                break;
              case "craft-datasec":
                add("protection", "denials", Number(event.outcome === "denied"));
                add("protection", "stopRequests", Number(m.decision === "stop_requested"));
                break;
              case "craft-super-code":
                if (event.cmd === "verify")
                  add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
                break;
            }
          } catch {
            summary.incomplete = true;
          }
        }
      } catch {
        summary.incomplete = true;
      }
    }
  }
  if (Object.values(signals).some((signal) => signal.source === "unavailable"))
    summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path3.join(os2.homedir(), ".craft-traces");
  const primaryDir = path3.resolve(rawPrimary.startsWith("~/") ? path3.join(os2.homedir(), rawPrimary.slice(2)) : rawPrimary);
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
  const day2 = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const primaryWritten = appendJsonl(primaryDir, `events-${day2}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day2}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event };
  }
  return { written: false, path: null, event };
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-slim/slim.mjs
var DEFAULT_MAX_LINES = 80;
var DEFAULT_MAX_CHARS = 6e3;
var DEFAULT_MAX_RAW_BYTES = 8 * 1024 * 1024;
var DEFAULT_MAX_RAW_FILES = 50;
var DEFAULT_MAX_RAW_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var DEFAULT_SLIM_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
var VALID_KINDS = /* @__PURE__ */ new Set(["auto", "diff", "status", "grep", "list", "json", "log"]);
var FATAL_ERROR_RE = /失败|超时|权限不足|异常|错误|拒绝|退出码[：: =]*[1-9]\d*|error|fail|exception|panic|assert|fatal|traceback|✖|✘|\bERR\b|\b(?:timeout|timed out|segmentation fault|out of memory|killed|permission denied|not ok|exit(?: code| status)?[=: ]+[1-9]\d*)\b/iu;
function isFailureLine(line) {
  return !/^✔ .+ \(\d+(?:\.\d+)?ms\)$/u.test(line) && FATAL_ERROR_RE.test(line);
}
var WARN_RE = /\bwarn(?:ing)?\b|deprecated|⚠/iu;
var SLIM_LOG_FILE_RE = /^\d+-(?:[a-f0-9]{24}-)?[a-f0-9]{8}\.log$/u;
function stripAnsi(text) {
  return String(text ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/gu, "");
}
function detectKind(hint, text) {
  if (hint && hint !== "auto" && VALID_KINDS.has(hint)) return hint;
  const trimmed = text.trim();
  if (!trimmed) return "log";
  if (/^diff --git /mu.test(trimmed) || /^@@ -\d+/mu.test(trimmed)) return "diff";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
    }
  }
  const nonEmpty = trimmed.split(/\r?\n/u).filter(Boolean);
  const sample = nonEmpty.slice(0, 40);
  const grepHits = sample.filter((l) => /^[^\s:]+:\d+:/u.test(l)).length;
  if (grepHits > sample.length * 0.5) return "grep";
  const statusHits = sample.filter((l) => /^[ MADRCU?!]{2}\s+\S/u.test(l)).length;
  if (statusHits > sample.length * 0.5) return "status";
  const listHits = sample.filter((l) => /^[^\s]+\/[^\s]+$/u.test(l)).length;
  if (listHits > sample.length * 0.7) return "list";
  return "log";
}
function allocateEvenQuotas(counts, budget) {
  const quotas = new Array(counts.length).fill(0);
  if (budget <= 0 || counts.length === 0) return quotas;
  const remaining = new Set(counts.map((_, idx) => idx));
  let left = budget;
  while (remaining.size > 0 && left > 0) {
    const share = Math.floor(left / remaining.size);
    if (share === 0) {
      for (const idx of remaining) {
        if (left <= 0) break;
        if (quotas[idx] < counts[idx]) {
          quotas[idx] += 1;
          left -= 1;
        }
      }
      break;
    }
    let progressed = false;
    for (const idx of [...remaining]) {
      const need = counts[idx] - quotas[idx];
      if (need <= share) {
        quotas[idx] = counts[idx];
        left -= need;
        remaining.delete(idx);
        progressed = true;
      }
    }
    if (!progressed) {
      for (const idx of remaining) {
        quotas[idx] += share;
        left -= share;
      }
      for (const idx of remaining) {
        if (left <= 0) break;
        if (quotas[idx] < counts[idx]) {
          quotas[idx] += 1;
          left -= 1;
        }
      }
      break;
    }
  }
  return quotas;
}
function compressDiff(lines, maxLines) {
  const sections = [];
  const preamble = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = line.match(/b\/(.+)$/u);
      current = { file: m ? m[1] : line, add: 0, del: 0, lines: [line] };
      sections.push(current);
      continue;
    }
    if (current) {
      if (line.startsWith("+") && !line.startsWith("+++")) current.add += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) current.del += 1;
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  if (sections.length === 0) {
    if (preamble.length <= maxLines) return preamble.join("\n");
    const keep = Math.max(1, maxLines - 1);
    return [...preamble.slice(0, keep), `... (${preamble.length - keep} lines omitted)`].join("\n");
  }
  const out = [`--- diff summary (${sections.length} files) ---`];
  for (const sec of sections) {
    out.push(`  ${sec.file} (+${sec.add}/-${sec.del})`);
  }
  const remainingBudget = Math.max(0, maxLines - out.length);
  if (remainingBudget === 0) {
    const totalDiffLines = sections.reduce((acc, s) => acc + s.lines.length, 0);
    out.push(`... (${totalDiffLines} diff lines omitted across ${sections.length} files)`);
    return out.join("\n");
  }
  const quotas = allocateEvenQuotas(sections.map((s) => s.lines.length), remainingBudget);
  let skippedFiles = 0;
  let skippedLines = 0;
  for (let i = 0; i < sections.length; i += 1) {
    const sec = sections[i];
    const quota = quotas[i];
    if (quota <= 0) {
      skippedFiles += 1;
      skippedLines += sec.lines.length;
      continue;
    }
    if (sec.lines.length <= quota) {
      out.push(...sec.lines);
    } else if (quota >= 2) {
      const keep = quota - 1;
      out.push(...sec.lines.slice(0, keep));
      out.push(`  ... (${sec.lines.length - keep} lines omitted in ${sec.file})`);
    } else {
      out.push(`  ... (${sec.lines.length} lines omitted in ${sec.file})`);
    }
  }
  if (skippedFiles > 0) {
    out.push(`... (${skippedLines} diff lines omitted across ${skippedFiles} files)`);
  }
  return out.join("\n");
}
function groupByTopDir(paths) {
  const dirs = /* @__PURE__ */ new Map();
  for (const p of paths) {
    const seg = p.includes("/") ? p.split("/")[0] : ".";
    dirs.set(seg, (dirs.get(seg) ?? 0) + 1);
  }
  return [...dirs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function compressStatus(lines, maxLines) {
  const nonEmpty = lines.filter(Boolean);
  const paths = nonEmpty.map((l) => l.slice(3).trim());
  const head = nonEmpty.slice(0, Math.max(10, maxLines - 12));
  const summary = groupByTopDir(paths).slice(0, 10).map(([d, n]) => `${d}/:${n}`).join(", ");
  return [...head, `... (${nonEmpty.length} total; dirs: ${summary})`].join("\n");
}
function compressGrep(lines, maxLines) {
  const byFile = /* @__PURE__ */ new Map();
  const extra = [];
  for (const line of lines) {
    const m = line.match(/^([^\s:]+):(\d+):(.*)$/u);
    if (!m) {
      if (line.trim()) extra.push(line);
      continue;
    }
    const list = byFile.get(m[1]) ?? [];
    list.push(`${m[2]}:${m[3].trim().slice(0, 120)}`);
    byFile.set(m[1], list);
  }
  const out = [];
  for (const [file, hits] of byFile.entries()) {
    if (out.length >= maxLines - 2) break;
    out.push(`${file} (${hits.length} hits)`);
    for (const h of hits.slice(0, 3)) {
      if (out.length >= maxLines - 2) break;
      out.push(`  ${h}`);
    }
    if (hits.length > 3) out.push(`  ... +${hits.length - 3} more`);
  }
  if (extra.length > 0 && out.length < maxLines - 1) out.push(extra[0]);
  out.push(`--- grep summary: ${lines.filter(Boolean).length} lines across ${byFile.size} files ---`);
  return out.join("\n");
}
function compressList(lines, maxLines) {
  const nonEmpty = lines.filter(Boolean);
  const head = nonEmpty.slice(0, Math.max(10, maxLines - 12));
  const summary = groupByTopDir(nonEmpty).slice(0, 10).map(([d, n]) => `${d}/:${n}`).join(", ");
  return [...head, `... (${nonEmpty.length} paths; dirs: ${summary})`].join("\n");
}
function findArrayOutliers(arr) {
  if (arr.length <= 4) return [];
  const outliers = [];
  const middle = arr.slice(2, -1);
  const errorIndices = /* @__PURE__ */ new Set();
  for (let i = 0; i < middle.length && outliers.length < 3; i += 1) {
    const item = middle[i];
    if (item && typeof item === "object") {
      const flat = JSON.stringify(item);
      if (/"(?:error|err|exception|failed|fatal)"|"(?:status|statusCode|code)"\s*:\s*(?:[45]\d\d|"fail|"err)/iu.test(flat)) {
        outliers.push({ index: i + 2, reason: "error_item", value: summarizeJsonValue(item, 2) });
        errorIndices.add(i);
      }
    }
  }
  const numeric = middle.map((v, idx) => ({ v, idx })).filter((x) => typeof x.v === "number" && Number.isFinite(x.v));
  if (numeric.length >= 6 && outliers.length < 3) {
    const mean = numeric.reduce((s, x) => s + x.v, 0) / numeric.length;
    const variance = numeric.reduce((s, x) => s + (x.v - mean) ** 2, 0) / numeric.length;
    const sigma = Math.sqrt(variance);
    if (sigma > 0) {
      for (const x of numeric) {
        if (Math.abs(x.v - mean) > 2 * sigma && outliers.length < 3) {
          outliers.push({ index: x.idx + 2, reason: "statistical_outlier", value: x.v });
        }
      }
    }
  }
  if (outliers.length < 3 && arr[0] && typeof arr[0] === "object" && !Array.isArray(arr[0])) {
    const baseKeys = new Set(Object.keys(arr[0]));
    for (let i = 0; i < middle.length && outliers.length < 3; i += 1) {
      if (errorIndices.has(i)) continue;
      const item = middle[i];
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const extraKeys = Object.keys(item).filter((k) => !baseKeys.has(k));
        if (extraKeys.length > 0) {
          outliers.push({ index: i + 2, reason: `extra_keys:${extraKeys.slice(0, 3).join(",")}`, value: summarizeJsonValue(item, 2) });
        }
      }
    }
  }
  return outliers;
}
function summarizeJsonValue(val, depth = 0) {
  if (val === null || typeof val !== "object") {
    const s = String(val);
    return s.length > 120 ? `${s.slice(0, 117)}...` : val;
  }
  if (depth >= 2) return Array.isArray(val) ? `[Array(${val.length})]` : `{Object(${Object.keys(val).length} keys)}`;
  if (Array.isArray(val)) {
    if (val.length <= 4) return val.map((item) => summarizeJsonValue(item, depth + 1));
    const outliers = depth === 0 ? findArrayOutliers(val) : [];
    return {
      __arrayLength: val.length,
      first: val.slice(0, 2).map((item) => summarizeJsonValue(item, depth + 1)),
      ...outliers.length > 0 ? { outliers } : {},
      last: summarizeJsonValue(val[val.length - 1], depth + 1)
    };
  }
  const keys = Object.keys(val);
  const out = {};
  for (const key of keys.slice(0, 20)) {
    out[key] = summarizeJsonValue(val[key], depth + 1);
  }
  if (keys.length > 20) out.__omittedKeys = keys.length - 20;
  return out;
}
function compressJson(text, maxLines) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return compressLog(text.split(/\r?\n/u), maxLines);
  }
  const slimLines = JSON.stringify(summarizeJsonValue(parsed), null, 2).split("\n");
  if (slimLines.length <= maxLines) return slimLines.join("\n");
  return [...slimLines.slice(0, maxLines - 1), `... (${slimLines.length - maxLines + 1} lines omitted)`].join("\n");
}
function compressLog(lines, maxLines, extraLines = 0) {
  const deduped = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let repeat = 1;
    while (i + 1 < lines.length && lines[i + 1] === line) {
      repeat += 1;
      i += 1;
    }
    deduped.push(repeat > 1 ? `${line} (x${repeat})` : line);
  }
  const keepIdx = /* @__PURE__ */ new Set();
  const addIdx = (idx) => {
    if (idx >= 0 && idx < deduped.length && keepIdx.size < maxLines) {
      keepIdx.add(idx);
    }
  };
  const headCount = Math.min(6, Math.max(2, Math.floor(maxLines * 0.2)), deduped.length);
  const tailCount = Math.min(15, Math.max(3, Math.floor(maxLines * 0.35)), deduped.length);
  const tailStart = Math.max(0, deduped.length - tailCount);
  for (let i = 0; i < headCount; i += 1) addIdx(i);
  for (let i = tailStart; i < deduped.length; i += 1) addIdx(i);
  const fatalIndices = [];
  for (let i = 0; i < deduped.length; i += 1) {
    if (isFailureLine(deduped[i])) fatalIndices.push(i);
  }
  for (const idx of fatalIndices) addIdx(idx);
  for (const idx of fatalIndices) {
    addIdx(idx - 1);
    addIdx(idx + 1);
    for (let i = idx + 1; i < deduped.length && keepIdx.size < maxLines; i += 1) {
      if (!/^\s*(?:at\s+|File "|Caused by:)/u.test(deduped[i])) break;
      addIdx(i);
    }
  }
  if (keepIdx.size < maxLines) {
    for (let i = 0; i < deduped.length && keepIdx.size < maxLines; i += 1) {
      if (!keepIdx.has(i) && WARN_RE.test(deduped[i])) {
        addIdx(i);
      }
    }
  }
  for (let i = 1; i <= extraLines; i++) {
    addIdx(Math.floor(i * deduped.length / (extraLines + 1)));
  }
  const sorted = [...keepIdx].sort((a, b) => a - b);
  const out = [];
  let prev = -1;
  for (const idx of sorted) {
    if (prev >= 0 && idx > prev + 1) {
      out.push(`... (${idx - prev - 1} lines omitted) ...`);
    }
    out.push(deduped[idx]);
    prev = idx;
  }
  return out.join("\n");
}
function checkSlimGitIgnore(root, execSyncFn = spawnSync2) {
  try {
    const inside = execSyncFn("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: root,
      encoding: "utf8",
      timeout: 1e3,
      windowsHide: true
    });
    if (inside.status !== 0 || String(inside.stdout || "").trim() !== "true") {
      return null;
    }
    const ignored = execSyncFn("git", ["check-ignore", "-q", ".craft/tmp/slim"], {
      cwd: root,
      encoding: "utf8",
      timeout: 1e3,
      windowsHide: true
    });
    if (ignored.status === 1) {
      return "hint: .craft/tmp/slim is not gitignored (add .craft/tmp/ to .gitignore)";
    }
    return null;
  } catch {
    return null;
  }
}
function pruneSlimLogs(dir, options = {}) {
  const maxFiles = Math.max(1, Number(options.maxRawFiles || options.maxFiles || process.env.CRAFT_SLIM_MAX_FILES || DEFAULT_MAX_RAW_FILES));
  const maxAgeMs = Math.max(1, Number(options.maxRawAgeMs || DEFAULT_MAX_RAW_AGE_MS));
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  let removed = 0;
  try {
    const entries = fs4.readdirSync(dir).filter((name) => SLIM_LOG_FILE_RE.test(name));
    const kept = [];
    for (const name of entries) {
      const full = path4.join(dir, name);
      const st = fs4.lstatSync(full);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      if (nowMs - st.mtimeMs > maxAgeMs) {
        fs4.rmSync(full, { force: true });
        removed += 1;
      } else {
        kept.push({ name, full, size: st.size, mtimeMs: st.mtimeMs });
      }
    }
    kept.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
    const limit = Math.max(1024, Number(options.maxBytes ?? DEFAULT_SLIM_MAX_TOTAL_BYTES));
    let bytes = 0;
    for (const [index, old] of kept.entries()) {
      if (index < maxFiles && bytes + old.size <= limit) {
        bytes += old.size;
        continue;
      }
      fs4.rmSync(old.full, { force: true });
      removed += 1;
    }
  } catch {
    return removed;
  }
  return removed;
}
function slimStorageDir(root) {
  return path4.join(resolveProjectAnchor(root).worktreeTmpDir, "slim");
}
function persistRawLog(root, fileName, clean, options = {}) {
  const dir = slimStorageDir(root);
  fs4.mkdirSync(dir, { recursive: true, mode: 448 });
  if (process.platform !== "win32") {
    try {
      fs4.chmodSync(dir, 448);
    } catch {
    }
  }
  const maxRawBytes = Math.max(64, Number(options.maxRawBytes || DEFAULT_MAX_RAW_BYTES));
  let buf = Buffer.from(clean, "utf8");
  let rawTruncated = false;
  if (buf.byteLength > maxRawBytes) {
    rawTruncated = true;
    const note = Buffer.from(`
... [craft-slim raw log capped at ${maxRawBytes} bytes]
`, "utf8");
    const keep = Math.max(0, maxRawBytes - note.byteLength);
    buf = Buffer.concat([buf.subarray(0, keep), note.subarray(0, maxRawBytes - keep)]);
  }
  const file = path4.join(dir, fileName);
  fs4.writeFileSync(file, buf, { mode: 384, flag: "wx" });
  if (process.platform !== "win32") {
    try {
      fs4.chmodSync(file, 384);
    } catch {
    }
  }
  pruneSlimLogs(dir, options);
  return {
    rawPath: file,
    rawTruncated
  };
}
function safeRecords(input, scan) {
  if (!/[{[]|data:/iu.test(input)) return input;
  const lines = input.split("\n");
  const output = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let start = line.search(/\{\s*"|\[\s*\{|"\s*[[{]\\/u);
    if (start < 0 && /\{\s*$/u.test(line)) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (/^\s*"(?:[^"\\]|\\.)*"\s*:/u.test(lines[next])) start = line.lastIndexOf("{");
    }
    if (start < 0) {
      output.push(opaqueAttachments({ content: line }) ? "[REDACTED]" : line);
      continue;
    }
    let record = line;
    if (/[[{,:]\s*$/u.test(line)) {
      let depth = 0;
      const begin = i;
      do {
        const chunk = lines[i].replace(/"(?:\\.|[^"\\])*"/gu, "");
        depth += chunk.split(/[[{]/u).length - chunk.split(/[\]}]/u).length;
        if (depth > 0 && i + 1 < lines.length) i++;
        else break;
      } while (depth > 0);
      record = lines.slice(begin, i + 1).join("\n");
    }
    const prior = scan.count;
    try {
      inspectStructured(record.slice(start).replace(/,\s*$/u, ""), scan, true);
      output.push(scan.count === prior && !opaqueAttachments({ content: record }) ? record : "[REDACTED]");
    } catch {
      output.push("[REDACTED]");
    }
  }
  return output.join("\n");
}
function readSlimLog(root, ref) {
  const name = path4.basename(ref);
  const dir = slimStorageDir(root);
  const expectedFile = path4.join(dir, name);
  const validRef = ref === expectedFile || ref === `.craft/tmp/slim/${name}`;
  if (!SLIM_LOG_FILE_RE.test(name) || !validRef || !fs4.existsSync(dir) || fs4.lstatSync(dir).isSymbolicLink() || fs4.realpathSync(dir) !== path4.join(fs4.realpathSync(path4.dirname(dir)), path4.basename(dir))) throw new Error("Invalid log path");
  const file = expectedFile;
  const stat = fs4.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > DEFAULT_MAX_RAW_BYTES || Date.now() - stat.mtimeMs > DEFAULT_MAX_RAW_AGE_MS) throw new Error("Unavailable log");
  const value = fs4.readFileSync(file, "utf8");
  const scan = new Sanitizer(EXTENDED_RULES, () => "");
  scan.text(value);
  if (scan.count || value.includes("[CRAFT_") || safeRecords(value, scan) !== value) throw new Error("Unsafe log");
  return value;
}
function expandLog(args) {
  const lines = readSlimLog(args.root, args.expand).split(/\r?\n/u);
  if (args.lines !== void 0) {
    const range = /^([1-9]\d*):([1-9]\d*)$/.exec(args.lines);
    if (!range || +range[1] > +range[2]) throw new Error("Expected START:END");
    return lines.slice(+range[1] - 1, +range[2]).join("\n");
  }
  if (args.errors) return lines.filter(isFailureLine).join("\n");
  return lines.filter((line) => line.includes(args.contains ?? "")).join("\n");
}
function changedLines(root, previous, lines, maxLines) {
  const old = readSlimLog(root, ".craft/tmp/slim/" + previous).split(/\r?\n/u);
  let start = 0;
  while (start < lines.length && lines[start] === old[start]) start++;
  let end = lines.length;
  let oldEnd = old.length;
  while (end > start && oldEnd > start && lines[end - 1] === old[oldEnd - 1]) {
    end--;
    oldEnd--;
  }
  if (end - start + 5 > maxLines) return null;
  const before = new Set(old.filter(isFailureLine));
  const after = new Set(lines.filter(isFailureLine));
  const persistent = [...after].filter((line) => before.has(line)).length;
  return [
    "[craft-slim] changed lines " + (start + 1) + " (removed " + (oldEnd - start) + ", added " + (end - start) + ")",
    `failure lines: added=${after.size - persistent} persistent=${persistent} absent=${before.size - persistent}`,
    ...lines.slice(Math.max(0, start - 2), end + 2)
  ].join("\n");
}
function failureSummary(lines, redacted) {
  const failures = [];
  let complete = !redacted;
  for (const [index, line] of lines.entries()) {
    const exits = [...line.matchAll(/\bexit(?:ed)?(?:[ _-]+(?:with )?(?:code|status))?[ :=]+(-?\d+)(?=$|[,;\s])/giu)];
    if (!isFailureLine(line) && !exits.some((match) => Number(match[1]) !== 0)) continue;
    const modules = [...line.matchAll(/\bmodule[ :=]+([\w@./-]{1,128})(?=$|[,;\s])/giu)];
    const module = modules.length === 1 ? modules[0][1] : null;
    const code = exits.length === 1 ? Number(exits[0][1]) : null;
    const exitCode = Number.isSafeInteger(code) && code !== 0 ? code : null;
    if (!module || !exitCode) complete = false;
    failures.push({ line: index + 1, module, exitCode });
  }
  complete = complete && failures.length > 0;
  const text = [
    complete ? "complete" : "incomplete: check missing or ambiguous module / exit code",
    ...failures.map((row) => `L${row.line} module=${row.module ?? "?"} exit=${row.exitCode ?? "?"}`)
  ].join("\n");
  return { text, failures, complete, rawPath: null };
}
function localTaskHash(root, taskId) {
  return createHash3("sha256").update(JSON.stringify([path4.resolve(root), taskId])).digest("hex").slice(0, 24);
}
function retentionBonus(root, taskId, options) {
  const env = options.env ?? process.env;
  if (!taskId || env.CRAFT_SLIM_FEEDBACK !== "on" || options.maxLines !== void 0 || options.maxChars !== void 0) return 0;
  const report = taskSignals(root, taskId, { env, traceDir: options.traceDir, recentExpansionsOnly: true });
  const { source, counts } = report.signals.compression;
  if (report.incomplete || source !== "trace" || !(counts.expansions >= 2)) return 0;
  return Math.min(DEFAULT_MAX_LINES / 2, Math.floor(counts.expandedChars * DEFAULT_MAX_LINES / DEFAULT_MAX_CHARS));
}
function compressOutput(rawText, options = {}) {
  const started = performance.now();
  const scan = new Sanitizer(EXTENDED_RULES, () => "[REDACTED]");
  const input = stripAnsi(rawText);
  let clean;
  let inspected;
  try {
    if (input.length > MAX_SCAN_CHARS) throw new Error("Oversized output");
    inspected = safeRecords(input, scan);
    clean = scan.text(inspected);
  } catch {
    return { text: "[craft-slim] Output withheld: sensitivity scan failed", compressed: false, rawPath: null };
  }
  if (options.failures) return failureSummary(clean.split(/\r?\n/u), scan.count > 0);
  const pressurePct = Number(options.contextUsagePct ?? process.env.CRAFT_SLIM_CONTEXT_PCT ?? 0);
  const pressureScale = Number.isFinite(pressurePct) && pressurePct >= 70 ? 0.55 : 1;
  const baseMaxLines = Math.max(10, Number(options.maxLines || DEFAULT_MAX_LINES));
  const baseMaxChars = Math.max(400, Number(options.maxChars || DEFAULT_MAX_CHARS));
  let maxLines = Math.max(10, Math.round(baseMaxLines * pressureScale));
  let maxChars = Math.max(400, Math.round(baseMaxChars * pressureScale));
  const root = path4.resolve(options.root || process.cwd());
  const taskId = (options.env ?? process.env).SC_TASK_ID;
  const taskMetric = taskId ? {
    task_hash: localTaskHash(root, taskId)
  } : {};
  const dir = slimStorageDir(root);
  const saveRaw = options.saveRaw !== false && inspected === input && scan.count === 0 && !clean.includes("[CRAFT_") && !fs4.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink();
  const lines = clean.split(/\r?\n/u);
  const intent = (options.env ?? process.env).CRAFT_SLIM_INTENT;
  const hint = (/* @__PURE__ */ new Map([["review", "diff"], ["diagnose", "log"], ["search", "grep"]])).get(intent);
  const kind = detectKind(options.hint && options.hint !== "auto" ? options.hint : hint, clean);
  const tool = options.command?.[0];
  const breaker = saveRaw && tool && path4.join(
    dir,
    "disabled-" + createHash3("sha256").update(JSON.stringify([tool, kind])).digest("hex").slice(0, 24)
  );
  const marker = breaker && fs4.lstatSync(breaker, { throwIfNoEntry: false });
  if (marker && Date.now() - marker.mtimeMs < 864e5) {
    return { text: clean, kind, compressed: false, rawPath: null, savedChars: 0, reason: "quality-breaker" };
  }
  const extraLines = saveRaw && pressureScale === 1 && (lines.length > maxLines || clean.length > maxChars) ? retentionBonus(root, taskId, options) : 0;
  const expandedChars = maxChars + extraLines * DEFAULT_MAX_CHARS / DEFAULT_MAX_LINES;
  const policy = extraLines ? { retention_bonus_lines: extraLines } : {};
  if (lines.length <= maxLines + extraLines && clean.length <= expandedChars) {
    if (extraLines) {
      recordTrace(
        {
          plugin: "craft-slim",
          cmd: "slim",
          outcome: "ok",
          repoRoot: root,
          durationMs: performance.now() - started,
          metrics: { ...taskMetric, ...policy, raw_chars: clean.length, slim_chars: clean.length, saved_chars: 0 }
        },
        { env: options.env, traceDir: options.traceDir }
      );
    }
    return {
      text: clean,
      compressed: false,
      kind,
      rawLines: lines.length,
      slimLines: lines.length,
      rawChars: clean.length,
      slimChars: clean.length,
      savedChars: 0,
      tokensBeforeEst: Math.ceil(clean.length / 3.5),
      tokensAfterEst: Math.ceil(clean.length / 3.5),
      savedPct: 0,
      rawPath: null
    };
  }
  const critical = new Set(lines.filter(isFailureLine));
  let body;
  if (kind === "diff") body = compressDiff(lines, maxLines);
  else if (kind === "status") body = compressStatus(lines, maxLines);
  else if (kind === "grep") body = compressGrep(lines, maxLines);
  else if (kind === "list") body = compressList(lines, maxLines);
  else if (kind === "json") body = compressJson(clean, maxLines);
  else body = compressLog(lines, maxLines);
  if (body.length > maxChars) {
    body = `${body.slice(0, maxChars - 40)}
... [truncated to ${maxChars} chars]`;
  }
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const focus = (options.env ?? process.env).CRAFT_SLIM_FOCUS;
  const scope = taskId ? taskMetric.task_hash.slice(0, 12) + createHash3("sha256").update(JSON.stringify([kind, options.command])).digest("hex").slice(0, 12) + "-" : "";
  const hash = scope + createHash3("sha256").update(taskId ? taskId + "\0" + clean : clean).digest("hex").slice(0, 8);
  let stamp = nowMs;
  while (saveRaw && fs4.lstatSync(path4.join(dir, `${stamp}-${hash}.log`), { throwIfNoEntry: false })) stamp++;
  if (saveRaw && taskId) {
    if (fs4.existsSync(dir) && fs4.lstatSync(dir).isDirectory()) {
      const files = fs4.readdirSync(dir).filter((f) => SLIM_LOG_FILE_RE.test(f));
      const latest = files.filter((f) => f.includes(`-${scope}`)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0];
      if (latest) stamp = Math.max(stamp, parseInt(latest, 10) + 1);
      if (latest && !latest.endsWith("-" + hash + ".log")) {
        try {
          const delta = changedLines(root, latest, lines, maxLines);
          if (delta && delta.length <= maxChars) body = delta;
        } catch {
        }
      }
      const previous = latest ?? files.find((f) => f.endsWith(`-${hash.slice(-8)}.log`) && f.split("-")[1].startsWith(scope.slice(0, 12)));
      if (previous && !focus && !critical.size && previous.endsWith(`-${hash.slice(-8)}.log`)) {
        const file = path4.join(dir, previous);
        const stat = fs4.lstatSync(file);
        if (stat.isFile() && stat.nlink === 1 && nowMs - stat.mtimeMs <= DEFAULT_MAX_RAW_AGE_MS && stat.size === Buffer.byteLength(clean) && fs4.readFileSync(file, "utf8") === clean) {
          const rawPath2 = path4.join(dir, previous);
          const notice = "[craft-slim] identical " + lines.length + " lines | raw: " + rawPath2;
          if (extraLines && kind === "log") body = compressLog(lines, maxLines + extraLines, extraLines).slice(0, expandedChars);
          const text2 = extraLines && body.length + notice.length + 1 < clean.length ? body + "\n" + notice : notice;
          recordTrace(
            {
              plugin: "craft-slim",
              cmd: "compress",
              outcome: "ok",
              repoRoot: root,
              durationMs: performance.now() - started,
              metrics: { ...taskMetric, ...policy, raw_chars: clean.length, slim_chars: text2.length, saved_chars: clean.length - text2.length, repeated: true }
            },
            { env: options.env, traceDir: options.traceDir }
          );
          return {
            text: text2,
            rawPath: rawPath2,
            compressed: true,
            kind,
            rawChars: clean.length,
            slimChars: text2.length,
            savedChars: clean.length - text2.length,
            repeated: true
          };
        }
      }
    }
  }
  if (focus) {
    const hits = [];
    let remaining = maxChars;
    for (const line of lines) {
      const index = line.indexOf(focus);
      if (index < 0) continue;
      if (line.length >= remaining) {
        if (hits.length) continue;
        const start = Math.max(0, index - Math.max(0, Math.floor((remaining - focus.length) / 2)));
        hits.push(line.slice(start, start + remaining));
        break;
      }
      hits.push(line);
      remaining -= line.length + 1;
      if (hits.length === 5) break;
    }
    if (hits.length) body = [...hits, body].join("\n").slice(0, maxChars);
  }
  const retained = new Set(body.split(/\r?\n/u).map((line) => line.trim().replace(/ \(x\d+\)$/, "")));
  const missing = [...critical].filter((line) => !retained.has(line.trim()));
  if (missing.length && missing.length <= maxLines && body.length + missing.join("\n").length < maxChars) {
    body += "\n" + missing.join("\n");
  } else if (missing.length) {
    if (breaker) {
      try {
        fs4.mkdirSync(path4.dirname(breaker), { recursive: true, mode: 448 });
        if (marker?.isFile()) fs4.unlinkSync(breaker);
        fs4.writeFileSync(breaker, "", { flag: "wx", mode: 384 });
      } catch {
      }
    }
    return {
      text: clean,
      kind,
      compressed: false,
      rawPath: null,
      savedChars: 0,
      reason: "missing-critical-evidence"
    };
  }
  const fileName = `${stamp}-${hash}.log`;
  const candidateRawPath = saveRaw ? path4.join(dir, fileName) : null;
  const gitignoreHint = saveRaw && dir.startsWith(root + path4.sep) ? checkSlimGitIgnore(root, options.gitCheckFn) : null;
  const slimLines = body.split(/\r?\n/u).length;
  const buildFooter = (pct) => {
    const parts = [`[craft-slim] ${lines.length}L->${slimLines}L (-${pct}%, kind=${kind})`];
    if (candidateRawPath) parts.push(`raw: ${candidateRawPath}`);
    if (gitignoreHint) parts.push(gitignoreHint);
    return parts.join(" | ");
  };
  let estTotal = body.length + 1 + buildFooter(0).length;
  let savedPct = Math.max(0, Math.round((1 - estTotal / Math.max(1, clean.length)) * 100));
  let footer = buildFooter(savedPct);
  let text = `${body}
${footer}`;
  const netSavedChars = Math.max(0, clean.length - text.length);
  savedPct = Math.max(0, Math.round(netSavedChars / Math.max(1, clean.length) * 100));
  footer = buildFooter(savedPct);
  text = `${body}
${footer}`;
  if (text.length >= clean.length) {
    return {
      text: clean,
      compressed: false,
      kind,
      rawLines: lines.length,
      slimLines: lines.length,
      rawChars: clean.length,
      slimChars: clean.length,
      savedChars: 0,
      savedPct: 0,
      rawPath: null,
      ...gitignoreHint ? { gitignore_hint: gitignoreHint } : {}
    };
  }
  let rawPath = null;
  let rawTruncated = false;
  if (saveRaw) {
    const saved = persistRawLog(root, fileName, clean, { ...options, nowMs });
    rawPath = saved.rawPath;
    rawTruncated = saved.rawTruncated;
  }
  const savedChars = Math.max(0, clean.length - text.length);
  savedPct = Math.max(0, Math.round(savedChars / Math.max(1, clean.length) * 100));
  const tokensBeforeEst = Math.ceil(clean.length / 3.5);
  const tokensAfterEst = Math.ceil(text.length / 3.5);
  recordTrace({
    plugin: "craft-slim",
    cmd: "slim",
    outcome: "ok",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: { ...taskMetric, kind, tokens_before_est: tokensBeforeEst, tokens_after_est: tokensAfterEst, raw_chars: clean.length, slim_chars: text.length, saved_chars: savedChars, saved_pct: savedPct }
  }, { env: options.env, traceDir: options.traceDir });
  return {
    text,
    compressed: true,
    kind,
    rawLines: lines.length,
    slimLines,
    rawChars: clean.length,
    slimChars: text.length,
    savedChars,
    tokensBeforeEst,
    tokensAfterEst,
    savedPct,
    rawPath,
    ...rawTruncated ? { rawTruncated: true } : {},
    ...gitignoreHint ? { gitignore_hint: gitignoreHint } : {}
  };
}
function parseSlimArgs(argv) {
  const args = {
    hint: "auto",
    root: process.cwd(),
    saveRaw: true,
    json: false,
    help: false,
    command: []
  };
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === "--") {
      args.command = argv.slice(i + 1);
      break;
    }
    if (tok === "--failures") args.failures = true;
    else if (tok === "--hint") args.hint = argv[++i] || "";
    else if (tok === "--max-lines") args.maxLines = Number(argv[++i]);
    else if (tok === "--max-chars") args.maxChars = Number(argv[++i]);
    else if (tok === "--root") args.root = argv[++i] || process.cwd();
    else if (tok === "--expand") args.expand = argv[++i];
    else if (tok === "--lines") args.lines = argv[++i];
    else if (tok === "--errors") args.errors = true;
    else if (tok === "--file" || tok === "--contains") args.contains = argv[++i];
    else if (tok === "--no-save") args.saveRaw = false;
    else if (tok === "--json") args.json = true;
    else if (tok === "--help" || tok === "-h") args.help = true;
    else throw new Error(`unknown option: ${tok}`);
  }
  if (!VALID_KINDS.has(args.hint)) throw new Error(`invalid --hint: ${args.hint}`);
  return args;
}
function runWrappedCommand(cmdArgs, options = {}, execSyncFn = spawnSync2) {
  const res = execSyncFn(cmdArgs[0], cmdArgs.slice(1), {
    cwd: path4.resolve(options.root || process.cwd()),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true
  });
  if (res.error || res.signal) {
    const text = "[craft-slim] command interrupted or output incomplete";
    return {
      exitCode: res.error?.code === "ETIMEDOUT" ? 124 : 1,
      result: { text, compressed: false, rawPath: null, reason: "incomplete" }
    };
  }
  const combined = `${res.stdout || ""}${res.stderr ? (res.stdout ? "\n" : "") + res.stderr : ""}`;
  const result = compressOutput(combined, options);
  return { exitCode: typeof res.status === "number" ? res.status : 1, result };
}
async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  let args;
  try {
    args = parseSlimArgs(argv);
  } catch (err) {
    stderr.write(`craft-slim: ${err.message}
`);
    return 2;
  }
  if (args.help) {
    stdout.write("Usage: craft-slim [--failures] [--expand PATH [--lines START:END|--errors|--file NAME|--contains TEXT]] [--hint auto|diff|status|grep|list|json|log] [--max-lines N] [--max-chars N] [--root DIR] [--no-save] [--json] [-- <command...>]\n");
    return 0;
  }
  if (Object.hasOwn(args, "expand")) {
    try {
      const start = performance.now();
      const text = expandLog(args);
      stdout.write(text + "\n");
      const task = process.env.SC_TASK_ID;
      const scoped = task && path4.basename(args.expand).split("-")[1].startsWith(localTaskHash(args.root, task).slice(0, 12));
      recordTrace({
        plugin: "craft-slim",
        cmd: "expand",
        outcome: "ok",
        durationMs: performance.now() - start,
        repoRoot: args.root,
        metrics: { expanded_chars: text.length }
      }, { env: scoped ? process.env : { ...process.env, SC_TASK_ID: "" } });
      return 0;
    } catch {
      stderr.write("craft-slim: unavailable log or invalid range\n");
      return 2;
    }
  }
  if (args.command.length > 0) {
    const { exitCode, result: result2 } = runWrappedCommand(args.command, args, io.execSyncFn);
    stdout.write(`${args.json ? JSON.stringify(result2, null, 2) : result2.text}
`);
    return exitCode;
  }
  const stdin = io.stdin || process.stdin;
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  const result = compressOutput(raw, args);
  stdout.write(`${args.json ? JSON.stringify(result, null, 2) : result.text}
`);
  return 0;
}
var invokedDirectly = Boolean(process.argv[1]) && fs4.existsSync(process.argv[1]) && fs4.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path4.basename(process.argv[1]) === "craft-slim.mjs" || path4.basename(process.argv[1]) === "slim.mjs");
if (invokedDirectly) {
  process.exitCode = await main();
}
export {
  checkSlimGitIgnore,
  compressOutput,
  detectKind,
  main,
  parseSlimArgs,
  pruneSlimLogs,
  runWrappedCommand,
  stripAnsi
};
