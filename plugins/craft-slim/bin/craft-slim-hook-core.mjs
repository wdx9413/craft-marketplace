#!/usr/bin/env node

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
var GIT_SCP_TEMPLATE = /^:(?:[A-Za-z0-9._+-]+\/)+(?:\$?\{[A-Za-z_]\w*\}|(["'])[ \t]*\+[ \t]*[A-Za-z_]\w*[ \t]*\+[ \t]*\1)\.git(?=$|[\s"'\x60),;\]}])/;
function isGitSshAddress(subject, start, end) {
  const local = subject.slice(start, subject.indexOf("@", start)).toLowerCase();
  const prefix = subject.slice(Math.max(0, start - 11), start);
  const after = subject.slice(end, end + 512);
  if (SSH_SCHEME.test(prefix)) {
    return (local === "git" ? GIT_SSH_URL_PATH : GIT_SSH_URL_DOTGIT_PATH).test(after);
  }
  if (OTHER_SCHEME.test(prefix)) return false;
  if (local === "git" && GIT_SCP_TEMPLATE.test(after)) return true;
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
function enabledBuiltinRules(names, extended = false) {
  const base = extended ? EXTENDED_RULES : DEFAULT_RULES;
  if (names === void 0) return base;
  const requested = names.split(",").map((name) => name.trim()).filter(Boolean);
  if (!requested.length || requested.some((name) => !DEFAULT_RULES.some((rule) => rule.name === name))) throw new Error("Unknown or empty built-in rule selection");
  return base.map((rule) => requested.includes(rule.name) ? { ...rule, enabled: true } : rule);
}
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
    let protectedIndex = 0;
    for (const match of matches) {
      if (match.start < end) continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match.start) protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match.end > protectedRanges[protectedIndex][0]) continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate)) throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end)) continue;
      if (match.name !== "email" && this.bypass?.(match.name, value)) continue;
      const replacement = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text.slice(end, match.start) + replacement;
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

// craft-datasec/structured.ts
function containsRedaction(text) {
  return /\[CRAFT_|\[REDACTED\]|[a-z0-9]\*@[a-z0-9.-]+\.[a-z]{2,}/iu.test(text);
}

// craft-datasec/custom-rules.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { createHash } from "node:crypto";

// shared/trust.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
var TRUST_SCHEMA = "craft.trust.v1";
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
var TRUST_KINDS = Object.freeze([
  "lsp",
  "craft-config",
  "verify-commands",
  "review-endpoint",
  "quality-gate",
  "datasec-custom-rules"
]);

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
    const stat = fs2.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink() ? stat : void 0;
  } catch {
    return void 0;
  }
}
function isRegularDir(dirPath) {
  try {
    const stat = fs2.lstatSync(dirPath);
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
  return repoRoot ? path2.resolve(repoRoot) : "";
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
  const root = path2.resolve(repoRoot);
  const craftDir = path2.join(root, ".craft");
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
    const f = path2.join(craftDir, name);
    if (isRegularNonSymlink(f)) candidates.push(f);
  }
  const rulesDir = path2.join(craftDir, "datasec-rules");
  if (isRegularDir(rulesDir)) {
    try {
      for (const entry of fs2.readdirSync(rulesDir).sort()) {
        if (!entry.endsWith(".md")) continue;
        const f = path2.join(rulesDir, entry);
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
  const displayFiles = files.map((file) => path2.relative(root, file).replace(/\\/gu, "/"));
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
  const hash = createHash("sha256");
  let remaining = MAX_RULE_FILE_BYTES;
  try {
    for (const file of [...files].sort()) {
      const fd = fs2.openSync(file, fs2.constants.O_RDONLY | fs2.constants.O_NOFOLLOW);
      try {
        const stat = fs2.fstatSync(fd);
        if (!stat.isFile()) throw new Error("Not a regular file");
        remaining -= stat.size;
        if (remaining < 0) break;
        const bytes = Buffer.alloc(stat.size);
        if (fs2.readSync(fd, bytes) !== bytes.length) throw new Error("Incomplete rule file");
        snapshot.set(file, bytes);
        hash.update(file.replace(/\\/gu, "/")).update("\0").update(bytes).update("\0");
      } finally {
        fs2.closeSync(fd);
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
function loadCustomDatasecRules(repoRoot, options = {}) {
  return evaluateCustomRules(repoRoot, options).rules;
}
function resolveActiveRules(repoRoot, env = process.env) {
  const requested = [env.CRAFT_DATASEC_RULES, env.CRAFT_DATASEC_PROFILE === "strict" ? "identity,bank" : ""].filter(Boolean);
  const disabled = new Set(env.CRAFT_DATASEC_DISABLED_RULES?.split(",").map((s) => s.trim()));
  const base = enabledBuiltinRules(requested.join(",") || void 0, env.CRAFT_DATASEC_PROFILE === "strict").map((rule) => disabled.has(rule.name) ? { ...rule, enabled: false } : rule);
  const custom = loadCustomDatasecRules(repoRoot, { dataDir: env.CRAFT_DATA_DIR });
  return custom.length > 0 ? [...base, ...custom] : base;
}

// craft-slim/hook.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";
var UNSAFE_SHELL_RE = /[|><;`&\n\r]|\$\(/u;
var SAFE_CD_DIR_RE = /^[A-Za-z0-9._/@ -]+$/u;
var PATH_TRAVERSAL_RE = /(?:^|\/)\.\.(?:\/|$)/u;
var SENSITIVE_CMD_RE = /\b(?:secret|secrets|token|tokens|password|passwd|pwd|credential|credentials|apikey|api[_-]?key|private[_-]?key|dotenv|env)\b|(?:^|[\s/'"=])\.env(?:\b|\.)/iu;
var SAFE_DOCKER_INSPECT_FORMAT_RE = /(?:^|\s)(?:--format(?:=|\s+)|-f\s+)(?:'\{\{\.(?:Id|Name|Created|Image|Platform|RestartCount|State(?:\.[A-Za-z0-9]+)?)\}\}'|"\{\{\.(?:Id|Name|Created|Image|Platform|RestartCount|State(?:\.[A-Za-z0-9]+)?)\}\}"|\{\{\.(?:Id|Name|Created|Image|Platform|RestartCount|State(?:\.[A-Za-z0-9]+)?)\}\})(?:\s|$)/u;
var JQ_BOOL_LONG_FLAGS = /* @__PURE__ */ new Set([
  "--raw-output",
  "--compact-output",
  "--sort-keys",
  "--monochrome-output",
  "--color-output",
  "--ascii-output",
  "--slurp",
  "--exit-status",
  "--raw-input",
  "--tab",
  "--join-output"
]);
function tokenizeShellArgs(input) {
  const tokens = [];
  let i = 0;
  const len = input.length;
  while (i < len) {
    while (i < len && /\s/u.test(input[i])) i += 1;
    if (i >= len) break;
    const ch = input[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      let val = "";
      let closed = false;
      while (i < len) {
        if (input[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        if (quote === '"' && (input[i] === "$" || input[i] === "`" || input[i] === "\\")) {
          return null;
        }
        val += input[i];
        i += 1;
      }
      if (!closed) return null;
      tokens.push({ value: val, quoted: true });
    } else {
      let val = "";
      while (i < len && !/\s/u.test(input[i])) {
        if (input[i] === "'" || input[i] === '"' || input[i] === "$" || input[i] === "`" || input[i] === "\\") {
          return null;
        }
        val += input[i];
        i += 1;
      }
      tokens.push({ value: val, quoted: false });
    }
  }
  return tokens;
}
function isSafeJqCommand(cmd) {
  const tokens = tokenizeShellArgs(cmd.slice(2).trim());
  if (!tokens) return false;
  const positionals = [];
  let parsingFlags = true;
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (parsingFlags && !tok.quoted && tok.value === "--") {
      parsingFlags = false;
      continue;
    }
    if (parsingFlags && !tok.quoted && tok.value.startsWith("-")) {
      if (tok.value === "--indent") {
        const next = tokens[i + 1];
        if (!next || !/^\d+$/u.test(next.value)) return false;
        i += 1;
        continue;
      }
      if (JQ_BOOL_LONG_FLAGS.has(tok.value) || /^-[rcSMCaseRj]+$/u.test(tok.value)) {
        continue;
      }
      return false;
    }
    parsingFlags = false;
    positionals.push(tok.value);
  }
  if (positionals.length < 2) return false;
  const files = positionals.slice(1);
  return files.every((f) => f.length > 0 && f !== "-" && !f.startsWith("-"));
}
function splitLeadingCd(cmd) {
  if (/^cd\s+/u.test(cmd) && cmd.includes("&&")) {
    const m = /^cd\s+('([^']+)'|"([^"]+)"|(\S+))\s*&&\s*(.+)$/u.exec(cmd);
    if (!m) return null;
    const rawDirToken = m[1];
    const unquotedDir = m[2] ?? m[3] ?? m[4] ?? "";
    const innerCommand = m[5].trim();
    if (!unquotedDir || unquotedDir.startsWith("-") || unquotedDir.includes("\\") || PATH_TRAVERSAL_RE.test(unquotedDir) || !SAFE_CD_DIR_RE.test(unquotedDir) || !innerCommand || UNSAFE_SHELL_RE.test(innerCommand)) {
      return null;
    }
    return { cdPrefix: `cd ${rawDirToken}`, innerCommand };
  }
  if (UNSAFE_SHELL_RE.test(cmd)) return null;
  return { cdPrefix: null, innerCommand: cmd };
}
function detectSingleCommandHint(cmd) {
  if (/^git\s+(?:diff|show)\b/u.test(cmd)) return "diff";
  if (/^git\s+status\b/u.test(cmd)) return "status";
  if (/^git\s+log\b/u.test(cmd)) return "log";
  if (/^(?:rg|grep|ag)\b/u.test(cmd)) return "grep";
  if (/^(?:ls|tree)\b/u.test(cmd)) return "list";
  if (/^find\b/u.test(cmd)) {
    if (/(?:^|\s)(?:-exec|-execdir|-ok|-okdir|-delete)\b/u.test(cmd)) return null;
    return "list";
  }
  if (/^(?:pytest|eslint|tsc)\b/u.test(cmd)) return "log";
  if (/^node\s+.*--test\b/u.test(cmd)) return "log";
  if (/^python3?\s+-m\s+pytest\b/u.test(cmd)) return "log";
  if (/^(?:npm|pnpm|yarn|go|cargo|mvn|gradle|npx|vitest|jest)\s+.*\b(?:test|lint|check|build|typecheck|vet|verify|compile|clippy)\b/u.test(cmd)) return "log";
  const kubectlMatch = /^kubectl\s+(?:(?:(?:-n|--namespace|--context)(?:\s+\S+|=\S+))\s+)*(get|describe|logs)\b/u.exec(cmd);
  if (kubectlMatch) {
    if (/(?:^|\s)(?:-f|--follow|-w|--watch|--watch-only|--edit|--raw|--force)(?:=|\s|$)/u.test(cmd)) {
      return null;
    }
    return /(?:^|\s)(?:-o|--output)(?:=|\s+)json\b/u.test(cmd) ? "auto" : "log";
  }
  const dockerMatch = /^docker\s+(ps|logs|inspect)\b/u.exec(cmd);
  if (dockerMatch) {
    if (dockerMatch[1] === "logs" && /(?:^|\s)(?:-f|--follow)(?:=|\s|$)/u.test(cmd)) {
      return null;
    }
    return dockerMatch[1] === "inspect" ? "auto" : "log";
  }
  const ghMatch = /^gh\s+(pr|issue|run)\s+(list|view|diff)\b/u.exec(cmd);
  if (ghMatch) {
    if (/(?:^|\s)(?:-w|--web|--watch)(?:=|\s|$)/u.test(cmd)) {
      return null;
    }
    if (ghMatch[2] === "diff") return "diff";
    return /(?:^|\s)--json\b/u.test(cmd) ? "auto" : "log";
  }
  if (/^jq\s+/u.test(cmd)) {
    return isSafeJqCommand(cmd) ? "auto" : null;
  }
  return null;
}
function isSensitiveCommand(command) {
  const cmd = String(command || "").trim();
  if (!cmd) return false;
  if (SENSITIVE_CMD_RE.test(cmd.replaceAll("_", "-")) || /^(?:kubectl|docker)\b.*\blogs\b/u.test(cmd) || /[$%]/u.test(cmd)) return true;
  if (/^kubectl\b.*\b(?:get|describe)\s+(?:secrets?|cm|configmaps?)\b/iu.test(cmd)) return true;
  if (/^docker\s+inspect\b/iu.test(cmd)) {
    return !SAFE_DOCKER_INSPECT_FORMAT_RE.test(cmd);
  }
  return false;
}
function analyzeSlimCommand(command) {
  const cmd = String(command || "").trim();
  if (!cmd || cmd.length > 500 || /\bcraft-slim(?:\.mjs)?\b/u.test(cmd)) {
    return null;
  }
  const split = splitLeadingCd(cmd);
  if (!split) return null;
  const hint = detectSingleCommandHint(split.innerCommand);
  if (!hint) return null;
  return {
    cdPrefix: split.cdPrefix,
    innerCommand: split.innerCommand,
    hint,
    noSave: isSensitiveCommand(split.innerCommand) || Boolean(split.cdPrefix && isSensitiveCommand(split.cdPrefix))
  };
}
function detectCommandHint(command) {
  return analyzeSlimCommand(command)?.hint ?? null;
}
function resolveSlimBin(options = {}) {
  if (options.slimBin) return options.slimBin;
  const here = options.baseDir || path3.dirname(fileURLToPath(import.meta.url));
  const sibling = path3.join(here, "craft-slim.mjs");
  return fs3.existsSync(sibling) ? sibling : path3.join(here, "slim.mjs");
}
function decideSlimHook(payload, options = {}) {
  const env = options.env || process.env;
  if (String(env.CRAFT_SLIM || "").trim().toLowerCase() === "off") return {};
  if (payload?.decision || payload?.overwrite || payload?.hookSpecificOutput?.permissionDecision || payload?.hookSpecificOutput?.updatedInput || payload?.updatedInput) return {};
  if (env.CRAFT_DATASEC_BLOCK_SHELL === "1" || env.CRAFT_SHELL_REWRITER !== void 0 && env.CRAFT_SHELL_REWRITER !== "craft-slim") return {};
  const event = payload?.hook_event_name ?? payload?.hookEventName;
  const tool = payload?.toolCall?.name ?? payload?.tool_name;
  if (event && event !== "PreToolUse") return {};
  if (tool && !/^(?:Bash|exec_command|shell|shell_command|run_command)$/u.test(tool)) return {};
  const isAntigravity = options.host === "antigravity" || Boolean(payload?.toolCall);
  const toolInput = payload?.tool_input && typeof payload.tool_input === "object" && !Array.isArray(payload.tool_input) ? payload.tool_input : null;
  const agCommand = payload?.toolCall?.args?.CommandLine;
  let cmdField = null;
  let command;
  if (isAntigravity && typeof agCommand === "string") {
    command = agCommand;
  } else if (toolInput) {
    cmdField = ["command", "cmd", "CommandLine"].find((key) => typeof toolInput[key] === "string") || null;
    command = cmdField ? toolInput[cmdField] : void 0;
  }
  if (typeof command !== "string") return {};
  const repoRoot = isAntigravity ? Array.isArray(payload?.workspacePaths) ? payload.workspacePaths[0] : void 0 : typeof payload?.cwd === "string" ? payload.cwd : void 0;
  let scanCount = 0;
  try {
    const activeDatasecRules = resolveActiveRules(repoRoot, env);
    const combinedRules = [...activeDatasecRules, ...EXTENDED_RULES];
    const scan = new Sanitizer(combinedRules, () => "");
    const args = isAntigravity ? payload.toolCall.args : toolInput;
    if (containsRedaction(JSON.stringify(args))) return {};
    scan.value(args);
    scanCount = scan.count;
  } catch {
    return {};
  }
  if (scanCount) return {};
  const analysis = analyzeSlimCommand(command);
  if (!analysis) return {};
  const slimBin = resolveSlimBin(options);
  const saveRawOptIn = String(env.CRAFT_SLIM_SAVE_RAW ?? "").trim() === "1";
  const noSaveFlag = analysis.noSave || !saveRawOptIn ? " --no-save" : "";
  const pct = payload.context_usage_pct;
  const pressure = Number.isFinite(pct) && pct >= 70 ? " --context-pressure" : "";
  const slimCmd = `node "${slimBin}" --hint ${analysis.hint}${noSaveFlag}${pressure} -- ${analysis.innerCommand}`;
  const wrapped = analysis.cdPrefix ? `${analysis.cdPrefix} && ${slimCmd}` : slimCmd;
  if (isAntigravity) {
    return {
      overwrite: {
        CommandLine: wrapped
      }
    };
  }
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      ...options.host === "codex" ? { permissionDecision: "allow" } : {},
      updatedInput: {
        ...toolInput,
        [cmdField]: wrapped
      }
    }
  };
}
function processRawSlimHook(raw, options = {}) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
    return decideSlimHook(payload, options);
  } catch {
    return {};
  }
}
async function runSlimHookCli({ host, stdin = process.stdin, stdout = process.stdout } = {}) {
  if (stdin.isTTY) {
    stdout.write("{}\n");
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawSlimHook(raw, { host }))}
`);
}
var invokedDirectly = Boolean(process.argv[1]) && fs3.existsSync(process.argv[1]) && fs3.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path3.basename(process.argv[1]) === "craft-slim-hook.mjs" || path3.basename(process.argv[1]) === "hook.mjs");
if (invokedDirectly) {
  const hostIdx = process.argv.indexOf("--host");
  const host = hostIdx >= 0 ? process.argv[hostIdx + 1] : void 0;
  await runSlimHookCli({ host });
}
export {
  analyzeSlimCommand,
  decideSlimHook,
  detectCommandHint,
  isSensitiveCommand,
  processRawSlimHook,
  runSlimHookCli
};
