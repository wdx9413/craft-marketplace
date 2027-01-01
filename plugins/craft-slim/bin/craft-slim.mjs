#!/usr/bin/env node

// craft-datasec/structured.ts
function containsRedaction(text) {
  return /\[CRAFT_|\[REDACTED\]|[a-z0-9]\*@[a-z0-9.-]+\.[a-z]{2,}/iu.test(text);
}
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

// craft-slim/strategy.ts
function resolveStrategy(value = "fidelity") {
  if (value === "hard-budget") return "hard";
  if (value === "fidelity" || value === "layered" || value === "hard") return value;
  throw new Error("invalid --strategy (expected fidelity, layered or hard)");
}
function positiveLimit(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Expected a positive integer limit");
  return value;
}
function signature(text) {
  return text.replace(/^\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[.\dZ:+-]*\]?\s*/u, "").replace(/\b(request[_-]?id|trace[_-]?id|pid)[=: ]+[\w-]+/giu, "$1").trim();
}
function collectEvidence(text, classifier) {
  const records = [];
  const groups = /* @__PURE__ */ new Map();
  let errors = 0;
  function add(position, value, error, key = value) {
    const record = { position, text: value, cluster: 0 };
    records.push(record);
    if (!error) return;
    errors++;
    const id2 = signature(key);
    let group = groups.get(id2);
    if (!group) {
      record.cluster = groups.size + 1;
      group = { first: record, count: 0 };
      groups.set(id2, group);
    }
    record.cluster = group.first.cluster;
    group.count++;
  }
  function visit(entry, position) {
    if (Array.isArray(entry)) {
      entry.forEach((item, index) => visit(item, `${position}[${index}]`));
      return;
    }
    const error = classifier.isErrorItem(entry) || classifier.non2xx(entry);
    const raw = JSON.stringify(entry);
    if (entry && typeof entry === "object") {
      const fields2 = Object.entries(entry);
      const children = fields2.filter(([, value]) => Array.isArray(value) && value.length);
      const rest = Object.fromEntries(fields2.filter(([, value]) => !Array.isArray(value)));
      if (children.length && !classifier.isErrorItem(rest) && !classifier.non2xx(rest)) {
        for (const [key, value] of children) visit(value, `${position}.${JSON.stringify(key).slice(1, -1)}`);
        return;
      }
      const stable = fields2.filter(([key]) => !/^(?:ts|time|timestamp|request_?id|trace_?id|id)$/iu.test(key));
      add(position, raw, error, JSON.stringify(Object.fromEntries(stable)));
    } else add(position, raw, error);
  }
  function parse(source, position) {
    if (!/^\s*[[{]/u.test(source)) return false;
    let value;
    try {
      value = JSON.parse(source);
    } catch {
      return false;
    }
    visit(value, position);
    return true;
  }
  if (!parse(text, "$")) {
    const lines = text.split(/\r?\n/u);
    for (const [index, line] of lines.entries()) {
      const position = `L${index + 1}`;
      if (!parse(line, position)) add(position, line, classifier.isFailureLine(line));
    }
  }
  return { records, groups: [...groups.values()], errors };
}
function renderEvidence(evidence, budget) {
  const { records, groups, errors } = evidence;
  const { strategy, maxLines, maxChars, rawPath, expansion, exitCode, focus } = budget;
  const hard = strategy === "hard";
  const kept = [];
  let used = 0;
  let shown = 0;
  const exit = exitCode === void 0 ? "" : `exit=${exitCode} `;
  const summary = () => `${exit}errors=${errors} omitted=${errors - shown} clusters=${shown}/${groups.length} omittedRecords=${records.length - kept.length} expand=${expansion}`;
  const link = rawPath ? ` --expand ${rawPath}` : "";
  const footerSize = summary().length + link.length;
  const firstSize = groups.length ? groups[0].first.text.length + groups[0].first.position.length + 8 : 0;
  const reserve = footerSize + firstSize < maxChars && maxLines > 1 ? footerSize + 1 : 0;
  function keep(line, required) {
    if (!required && (kept.length >= maxLines - Number(reserve > 0) || used + line.length + reserve > maxChars)) return false;
    kept.push(line);
    used += line.length + 1;
    return true;
  }
  for (const { first, count } of groups) {
    const prefix = `#${first.cluster} ${first.position} x${count} `;
    if (keep(prefix + first.text, !hard)) shown++;
  }
  const samples = /* @__PURE__ */ new Set([focus && records.find((r) => r.text.includes(focus)), records[0], records.at(-1)]);
  for (const record of samples) {
    if (record && !record.cluster) keep(`${record.position} ${record.text}`, false);
  }
  const omittedRecords = records.length - kept.length;
  const full = summary() + link;
  const compact = `${exit}omitted=${errors - shown} expand=${expansion}`;
  if (!hard || kept.length < maxLines && used + full.length <= maxChars) kept.push(full);
  else if (kept.length < maxLines && used + compact.length <= maxChars) kept.push(compact);
  else if (!kept.length) kept.push(`${exit}omitted=${errors}`.slice(0, maxChars));
  const text = kept.join("\n");
  return {
    text,
    errors,
    clusters: groups.length,
    records: records.length,
    omittedErrors: errors - shown,
    omittedClusters: groups.length - shown,
    omittedRecords
  };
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

// craft-slim/slim.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash6 } from "node:crypto";
import fs7 from "node:fs";
import path8 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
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
  const abs = path4.resolve(p || process.cwd());
  try {
    return fs4.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text, len = 8) {
  return createHash2("sha256").update(String(text)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs4.mkdirSync(dir, { recursive: true });
    fs4.accessSync(dir, fs4.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path4.join(options.homeDir || os2.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs4.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path4.dirname(preferred);
        fs4.accessSync(parent, fs4.constants.W_OK | fs4.constants.X_OK);
        return path4.join(fs4.realpathSync(parent), path4.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs4.realpathSync(preferred);
  const fallback = path4.join(os2.tmpdir(), "craft-data");
  try {
    fs4.mkdirSync(fallback, { recursive: true });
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
  const commonDir = safeRealpath(path4.isAbsolute(commonRaw) ? commonRaw : path4.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path4.basename(commonDir) === ".git" ? path4.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path4.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs4.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs4.existsSync(path4.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs4.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs4.existsSync(path4.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path4.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path4.sep) || path4.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path4.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path4.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path4.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path4.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path4.join(dataRoot, "global", "knowledge"),
      envFile: path4.join(dir, "env.json"),
      projectMetaFile: path4.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path4.join(dir, "tmp"),
      codeIndexDb: path4.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path4.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path4.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path4.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path4.join(dataRoot, "projects", slug);
    const worktreeDir = path4.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path4.join(projectDir, "knowledge"),
      envFile: path4.join(projectDir, "env.json"),
      projectMetaFile: path4.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path4.join(worktreeDir, "tmp"),
      codeIndexDb: path4.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path4.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path4.join(dataRoot, "projects", slug);
    const worktreeDir = path4.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path4.join(projectDir, "knowledge"),
      envFile: path4.join(projectDir, "env.json"),
      projectMetaFile: path4.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path4.join(worktreeDir, "tmp"),
      codeIndexDb: path4.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash4 } from "node:crypto";
import path6 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash3, randomUUID } from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
import { StringDecoder } from "node:string_decoder";
var fields = {
  recall: ["displayed", "adoptions"],
  impact: ["callers", "truncated"],
  compression: ["rawChars", "savedChars", "expansions", "expandedChars"],
  protection: ["denials", "stopRequests", "redactions"],
  verification: ["passes", "failures"],
  usage: ["matched", "inputTokens", "outputTokens", "reworkInputTokens"]
};
var day = 864e5;
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
var STREAM_CHUNK_BYTES = 65536;
function read(file, limit) {
  if (!path5.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs5.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs5.readFileSync(file, "utf8");
}
function forEachJsonlLine(file, onLine) {
  if (!path5.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs5.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_STREAM_TRACE_BYTES)
    throw new Error("Unsupported file");
  const fd = fs5.openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8");
    let carry = "";
    let offset = 0;
    while (offset < stat.size) {
      const toRead = Math.min(STREAM_CHUNK_BYTES, stat.size - offset);
      const bytesRead = fs5.readSync(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0)
        break;
      offset += bytesRead;
      const chunk = carry + decoder.write(buf.subarray(0, bytesRead));
      const lines = chunk.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) {
        if (line)
          onLine(line);
      }
    }
    carry += decoder.end();
    if (carry)
      onLine(carry);
  } finally {
    fs5.closeSync(fd);
  }
}
function applyEventToBucket(bucket, event) {
  const m = event.metrics ?? {};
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
  switch (event.plugin) {
    case "craft-context":
      if (event.cmd === "hook-recall")
        bump("recall", "displayed", m.displayed_count);
      if (event.cmd === "use")
        bump("recall", "adoptions", Number(m.adopted === true));
      break;
    case "craft-codebase":
      if (event.cmd === "impact") {
        bump("impact", "callers", m.callers);
        bump("impact", "truncated", Number(m.truncated === true));
      }
      break;
    case "craft-slim":
      if (event.cmd === "expand") {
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
      bump("protection", "denials", Number(event.outcome === "denied"));
      bump("protection", "stopRequests", Number(m.decision === "stop_requested"));
      bump("protection", "redactions", Number(m.decision === "redacted"));
      break;
    case "craft-super-code":
      if (event.cmd === "verify")
        bump("verification", event.outcome === "ok" ? "passes" : "failures", 1);
      break;
  }
}
function updateDailySummary(dir, dayStr, jsonlPath, event, appendedBytes) {
  const th = typeof event.metrics?.task_hash === "string" ? event.metrics.task_hash : "";
  const summaryPath = path5.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs5.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs5.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs5.existsSync(summaryPath)) {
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
  const atMs = event.at ? Date.parse(event.at) : NaN;
  if (Number.isFinite(atMs)) {
    data.minAtMs = data.minAtMs === void 0 ? atMs : Math.min(data.minAtMs, atMs);
    data.maxAtMs = data.maxAtMs === void 0 ? atMs : Math.max(data.maxAtMs, atMs);
  }
  if (th) {
    const bucket = data.tasks[th] ?? {};
    applyEventToBucket(bucket, event);
    if (Object.keys(bucket).length > 0)
      data.tasks[th] = bucket;
  }
  data.jsonlBytes = jsonlStat.size;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > MAX_SUMMARY_BYTES) {
    invalidate();
    return;
  }
  const tmp = `${summaryPath}.${randomUUID()}.tmp`;
  try {
    fs5.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs5.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs5.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function tryReadDailySummary(dir, date, jsonlFile, task, now, windowMs) {
  const summaryFile = path5.join(dir, `summary-${date}.json`);
  if (!fs5.existsSync(summaryFile) || !fs5.existsSync(jsonlFile))
    return null;
  try {
    const parsed = JSON.parse(read(summaryFile, MAX_SUMMARY_BYTES));
    if (parsed.schema !== DAILY_SUMMARY_SCHEMA || parsed.day !== date || !parsed.tasks || typeof parsed.tasks !== "object")
      return null;
    const stat = fs5.lstatSync(jsonlFile);
    if (!stat.isFile() || stat.size !== parsed.jsonlBytes)
      return null;
    if (parsed.minAtMs !== void 0 && parsed.maxAtMs !== void 0) {
      if (now - parsed.maxAtMs < 0 || now - parsed.minAtMs > windowMs)
        return null;
    }
    return parsed.tasks[task] ?? {};
  } catch {
    return null;
  }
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
  const scope = group?.trim() ? ["group", group, taskId] : [path5.resolve(root), taskId];
  return createHash3("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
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
      const file = path5.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!recentExpansionsOnly) {
        const fastBucket = tryReadDailySummary(dir, date, file, task, now, summary.windowDays * day);
        if (fastBucket !== null) {
          if (fastBucket.incomplete)
            summary.incomplete = true;
          if (fastBucket.unknownExpansionCost) {
            unknownExpansionCost = true;
            if (!Object.hasOwn(config, "compression"))
              summary.incomplete = true;
          }
          for (const role of ["recall", "impact", "compression", "protection", "verification"]) {
            const entries = fastBucket[role];
            if (!entries)
              continue;
            for (const [metric, n] of Object.entries(entries)) {
              if (role === "compression" && metric === "expandedChars" && unknownExpansionCost)
                continue;
              try {
                add(role, metric, n);
              } catch {
                if (role === "compression" && metric === "expandedChars") {
                  unknownExpansionCost = true;
                  summary.incomplete = true;
                  if (signals.compression.counts)
                    delete signals.compression.counts.expandedChars;
                } else {
                  summary.incomplete = true;
                }
              }
            }
          }
          if (unknownExpansionCost && signals.compression.counts)
            delete signals.compression.counts.expandedChars;
          continue;
        }
      }
      if (!fs5.existsSync(file))
        continue;
      try {
        forEachJsonlLine(file, (line) => {
          if (!line)
            return;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= summary.windowDays * day))
              return;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line)
                  summary.incomplete = true;
                return;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0)
                return;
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
                add("protection", "redactions", Number(m.decision === "redacted"));
                break;
              case "craft-super-code":
                if (event.cmd === "verify")
                  add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
                break;
            }
          } catch {
            summary.incomplete = true;
          }
        });
      } catch {
        summary.incomplete = true;
      }
    }
  }
  if (Object.values(signals).some((signal) => signal.source === "unavailable"))
    summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash4("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path6.resolve(root)).slice(0, 24);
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
    traceId: linked && parent ? parent[1] : opaque("trace", task, linked && run || event).slice(0, 32),
    spanId: opaque("span", event).slice(0, 16),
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
import { createHash as createHash5, randomUUID as randomUUID2 } from "node:crypto";
import fs6 from "node:fs";
import os3 from "node:os";
import path7 from "node:path";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path7.join(env.CRAFT_DATA_DIR?.trim() || path7.join(os3.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path7.resolve(/^~[\\/]/u.test(rawPrimary) ? path7.join(os3.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path7.resolve(options.repoRoot);
  const scope = createHash5("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path7.resolve(os3.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative = path7.relative(repo, fallbackDir);
  const outside = path7.isAbsolute(relative) || relative.split(path7.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function resolveTraceReadDirs(options) {
  const { primaryDir, fallbackDir } = resolveTraceDirs(options);
  const dirs = [primaryDir];
  if (fallbackDir)
    dirs.push(fallbackDir);
  if (options.repoRoot)
    dirs.push(path7.resolve(options.repoRoot, ".craft", "tmp"));
  return dirs;
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs6.readdirSync(dir)) {
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs6.rmSync(path7.join(dir, name), { force: true });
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
    fs6.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path7.join(dir, filename);
    const isNewFile = !fs6.existsSync(target);
    fs6.appendFileSync(target, `${line}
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
  const eventId = randomUUID2();
  const host = input.host ?? detectTraceHost(env);
  const event = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path7.basename(path7.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    ...linkEvent(input, env, repoRoot, host, eventId)
  };
  const day2 = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const appendedBytes = Buffer.byteLength(`${line}
`, "utf8");
  const primaryWritten = appendJsonl(primaryDir, `events-${day2}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten) {
    try {
      updateDailySummary(primaryDir, day2, primaryWritten, event, appendedBytes);
    } catch {
    }
    return { written: true, path: primaryWritten, event };
  }
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day2}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten) {
      try {
        updateDailySummary(fallbackDir, day2, fallbackWritten, event, appendedBytes);
      } catch {
      }
      return { written: true, path: fallbackWritten, event };
    }
  }
  return { written: false, path: null, event };
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : resolveTraceReadDirs({ ...options, repoRoot: root });
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-slim/slim.mjs
var DEFAULT_MAX_LINES = 80;
var DEFAULT_MAX_CHARS = 6e3;
var DEFAULT_MAX_RAW_BYTES = 8 * 1024 * 1024;
var DEFAULT_MAX_RAW_FILES = 50;
var DEFAULT_MAX_RAW_AGE_MS = 7 * 24 * 60 * 60 * 1e3;
var DEFAULT_SLIM_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
var VALID_KINDS = /* @__PURE__ */ new Set(["auto", "diff", "status", "grep", "list", "json", "ndjson", "log"]);
var FATAL_ERROR_RE = /失败|超时|权限不足|异常|错误|拒绝|崩溃|段错误|内存不足|レベル|エラー|失敗|오류|실패|退出码[：: =]*-?[1-9]\d*|[✖✗✕✘❌]|error|fail|exception|panic|assert|fatal|traceback|\b(?:ERR\b|ERR_[A-Z0-9_]+|FATAL|SEVERE|CRITICAL|CRIT|EMERG|PANIC|AssertionError|RuntimeError|NullPointerException|TypeError|ReferenceError|SyntaxError|TimeoutError|OutOfMemoryError|Segmentation fault|core dumped|FAILED|FAILURE|Error:|Exception)\b|\b(?:timeout|timed out|segmentation fault|out of memory|killed|permission denied|not ok|exit(?:ed)?(?:[ _-]+(?:with )?(?:code|status))?[=: ]+-?[1-9]\d*)\b/iu;
var STACK_FRAME_RE = /^\s*(?:at\s+|File "|Caused by:)/u;
function isPassTestLine(line) {
  const s = String(line).trimStart();
  if (/^✔ .+ \(\d+(?:\.\d+)?ms\)$/u.test(s)) return true;
  if (/^(?:✓|√|PASS\s)\s*/u.test(s)) return true;
  return false;
}
function isFailureLine(line) {
  return !isPassTestLine(line) && FATAL_ERROR_RE.test(line);
}
var WARN_RE = /\bwarn(?:ing)?\b|deprecated|⚠/iu;
var SLIM_LOG_FILE_RE = /^\d+-(?:[a-f0-9]{24}-)?[a-f0-9]{8}\.log$/u;
var SCOPED_SLIM_LOG_RE = /^\d+-([a-f0-9]{12})[a-f0-9]{12}-[a-f0-9]{8}\.log$/u;
var GREP_SHORT_LINE_MAX = 160;
var GREP_CONTEXT_WINDOW = 120;
var NDJSON_LONG_LINE_CHARS = 4096;
var INCOMPLETE_RECORD = "[REDACTED] [truncated or invalid JSON]";
var MAX_ERROR_FIELD_CHARS = 600;
var MAX_ERROR_DEPTH = 5;
var ERROR_VALUE_KEYS = /* @__PURE__ */ new Set([
  "error",
  "message",
  "msg",
  "err",
  "exception",
  "stack",
  "trace",
  "reason",
  "detail",
  "cause",
  "code",
  "status",
  "statuscode",
  "status_code",
  "httpstatus",
  "http_status",
  "exitcode",
  "exit_code",
  "exitstatus",
  "exit_status",
  "stacktrace",
  "traceback",
  "type",
  "name",
  "level",
  "severity",
  "failed",
  "fatal",
  "iserror",
  "is_error",
  "success",
  "ok"
]);
var NESTED_ERROR_KEYS = /* @__PURE__ */ new Set(["error", "err", "exception", "cause", "errors", "failures"]);
function stripAnsi(text) {
  return String(text ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/gu, "");
}
function isNdjson(text) {
  const nonEmpty = String(text).split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return false;
  let invalid = 0;
  for (const line of nonEmpty) {
    if (/^[{[]/u.test(line)) {
      try {
        JSON.parse(line);
        continue;
      } catch {
      }
    }
    if (++invalid * 5 > nonEmpty.length) return false;
  }
  return true;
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
  if (isNdjson(trimmed)) return "ndjson";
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
function inferGrepPattern(options = {}) {
  const env = options.env ?? process.env;
  const explicit = options.pattern ?? env.CRAFT_SLIM_GREP_PATTERN ?? process.env.CRAFT_SLIM_GREP_PATTERN;
  if (typeof explicit === "string" && explicit.length > 0) return explicit;
  const cmd = Array.isArray(options.command) ? options.command.map(String) : [];
  if (cmd.length === 0) return null;
  const tool = path8.basename(cmd[0]).replace(/\.exe$/iu, "").toLowerCase();
  if (!["rg", "grep", "ag"].includes(tool)) return null;
  const valueFlags = /* @__PURE__ */ new Set([
    "-e",
    "--regexp",
    "-f",
    "--file",
    "-g",
    "--glob",
    "-t",
    "--type",
    "-T",
    "--type-not",
    "-m",
    "--max-count",
    "-A",
    "--after-context",
    "-B",
    "--before-context",
    "-C",
    "--context",
    "-d",
    "--max-depth",
    "--include",
    "--exclude",
    "--exclude-dir",
    "--color"
  ]);
  for (let i = 1; i < cmd.length; i += 1) {
    const arg = cmd[i];
    if (arg === "--") return i + 1 < cmd.length ? cmd[i + 1] : null;
    if (arg.startsWith("--regexp=")) return arg.slice("--regexp=".length);
    if (arg.startsWith("-") && arg.length > 1) {
      if (arg === "-e" || arg === "--regexp") return i + 1 < cmd.length ? cmd[i + 1] : null;
      if (arg.startsWith("-e") && arg.length > 2) return arg.slice(2);
      if (valueFlags.has(arg)) {
        i += 1;
        continue;
      }
      continue;
    }
    return arg;
  }
  return null;
}
function formatGrepContent(content, pattern) {
  const text = content.trim();
  if (text.length <= GREP_SHORT_LINE_MAX) return text;
  if (pattern) {
    let idx = text.indexOf(pattern);
    if (idx < 0) idx = text.toLowerCase().indexOf(pattern.toLowerCase());
    if (idx >= 0) {
      const patternLen = Math.min(pattern.length, GREP_CONTEXT_WINDOW);
      const before = Math.floor((GREP_CONTEXT_WINDOW - patternLen) / 2);
      const start = Math.max(0, Math.min(text.length - GREP_CONTEXT_WINDOW, idx - before));
      const end = Math.min(text.length, start + GREP_CONTEXT_WINDOW);
      return `${start > 0 ? "..." : ""}${text.slice(start, end)}${end < text.length ? "..." : ""}`;
    }
  }
  return `${text.slice(0, 60)}...${text.slice(-60)}`;
}
function compressGrep(lines, maxLines, options = {}) {
  const pattern = inferGrepPattern(options);
  const byFile = /* @__PURE__ */ new Map();
  const extra = [];
  for (const line of lines) {
    const m = line.match(/^([^\s:]+):(\d+):(.*)$/u);
    if (!m) {
      if (line.trim()) extra.push(line);
      continue;
    }
    const list = byFile.get(m[1]) ?? [];
    list.push(`${m[2]}:${formatGrepContent(m[3], pattern)}`);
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
function truncateErrorString(value) {
  return value.length > MAX_ERROR_FIELD_CHARS ? `${value.slice(0, MAX_ERROR_FIELD_CHARS)}\u2026` : value;
}
function hasErrorBearingKey(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.keys(value).some((key) => ERROR_VALUE_KEYS.has(key.toLowerCase()) || NESTED_ERROR_KEYS.has(key.toLowerCase()));
}
function isErrorItem(item, depth = 0) {
  if (typeof item === "string") return isFailureLine(item);
  if (!item || typeof item !== "object" || depth > 24) return false;
  if (Array.isArray(item)) return item.some((entry) => isErrorItem(entry, depth + 1));
  for (const [key, value] of Object.entries(item)) {
    const lower = key.toLowerCase();
    if (["error", "errors", "err", "exception", "stack", "stacktrace", "traceback"].includes(lower)) {
      if (value !== null && value !== void 0 && value !== "" && value !== false && !(Array.isArray(value) && value.length === 0)) return true;
    }
    if (["status", "statuscode", "httpstatus", "http_status", "status_code"].includes(lower)) {
      const numeric = Number(value);
      if (Number.isFinite(numeric) && numeric >= 400 && numeric < 600 || /^(?:fail|error|fatal|exception)/iu.test(String(value))) return true;
    }
    if ((lower === "ok" || lower === "success") && value === false) return true;
    if (/^exit_?(?:code|status)$/u.test(lower) && /^-?[1-9]\d*$/u.test(String(value))) return true;
    if (["failed", "fatal", "iserror", "is_error"].includes(lower)) {
      if (value === true || typeof value === "string" && value.length > 0 && value !== "false" || typeof value === "number" && value !== 0) return true;
    }
    if (lower === "level" || lower === "severity") {
      if (/^(?:error|err|fatal|critical|crit|emerg|panic|severe)$/iu.test(String(value))) return true;
    }
    if (lower === "code" && typeof value === "string" && /(?:err|fail|exception)/iu.test(value)) return true;
    if (isErrorItem(value, depth + 1)) return true;
  }
  return false;
}
function summarizeErrorRecord(val, depth = 0, errorOnly = false) {
  if (val === null || val === void 0) return val;
  if (typeof val === "string") return truncateErrorString(val);
  if (typeof val !== "object") return val;
  if (depth >= MAX_ERROR_DEPTH) return val;
  if (Array.isArray(val)) return val.map((item) => summarizeErrorRecord(item, depth + 1, errorOnly));
  const keys = Object.keys(val);
  const priority = [];
  const other = [];
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (ERROR_VALUE_KEYS.has(lower) || NESTED_ERROR_KEYS.has(lower) || isErrorItem(val[key])) priority.push(key);
    else other.push(key);
  }
  const keep = errorOnly && priority.length ? [] : other.slice(0, Math.max(0, 24 - priority.length));
  const out = Object.fromEntries([
    ...priority.map((key) => [key, summarizeErrorRecord(val[key], depth + 1, errorOnly)]),
    ...keep.map((key) => [key, summarizeJsonValue(val[key], 1)])
  ]);
  if (other.length > keep.length) out.__omittedKeys = other.length - keep.length;
  return out;
}
function findArrayOutliers(arr, maxOutliers = 8) {
  if (!Array.isArray(arr) || arr.length <= 4) return [];
  const cap = Math.max(1, Number(maxOutliers) || 8);
  const outliers = [];
  const middle = arr.slice(2, -1);
  const seen = /* @__PURE__ */ new Set();
  for (let i = 0; i < middle.length; i += 1) {
    const item = middle[i];
    if (isErrorItem(item)) {
      outliers.push({ index: i + 2, reason: "error_item", kind: "error", item });
      seen.add(i);
    }
  }
  const numeric = middle.map((v, idx) => ({ v, idx })).filter((x) => typeof x.v === "number" && Number.isFinite(x.v));
  if (numeric.length >= 6 && outliers.length < cap) {
    const mean = numeric.reduce((s, x) => s + x.v, 0) / numeric.length;
    const variance = numeric.reduce((s, x) => s + (x.v - mean) ** 2, 0) / numeric.length;
    const sigma = Math.sqrt(variance);
    if (sigma > 0) {
      for (const x of numeric) {
        if (Math.abs(x.v - mean) > 2 * sigma && outliers.length < cap) {
          outliers.push({ index: x.idx + 2, reason: "statistical_outlier", kind: "numeric", item: x.v });
        }
      }
    }
  }
  if (outliers.length < cap && arr[0] && typeof arr[0] === "object" && !Array.isArray(arr[0])) {
    const baseKeys = new Set(Object.keys(arr[0]));
    for (let i = 0; i < middle.length && outliers.length < cap; i += 1) {
      if (seen.has(i)) continue;
      const item = middle[i];
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const extraKeys = Object.keys(item).filter((k) => !baseKeys.has(k));
        if (extraKeys.length > 0) {
          outliers.push({ index: i + 2, reason: `extra_keys:${extraKeys.slice(0, 3).join(",")}`, kind: "schema", item });
        }
      }
    }
  }
  return outliers;
}
function formatOutlier(outlier, level = 0) {
  if (outlier.kind === "numeric") {
    return { index: outlier.index, reason: outlier.reason, value: outlier.item };
  }
  if (outlier.kind === "error" || isErrorItem(outlier.item) || hasErrorBearingKey(outlier.item)) {
    return {
      index: outlier.index,
      reason: outlier.reason,
      value: summarizeErrorRecord(outlier.item, 0, level >= 2)
    };
  }
  return { index: outlier.index, reason: outlier.reason, value: summarizeJsonValue(outlier.item, 2) };
}
function summarizeJsonValue(val, depth = 0, maxOutliers = 8) {
  if (val === null || typeof val !== "object") {
    if (typeof val === "string" && isFailureLine(val)) return truncateErrorString(val);
    if (typeof val === "string") return val.length > 120 ? `${val.slice(0, 117)}...` : val;
    return val;
  }
  if (!Array.isArray(val) && (hasErrorBearingKey(val) || isErrorItem(val))) {
    return summarizeErrorRecord(val, depth);
  }
  if (depth >= 4) return Array.isArray(val) ? `[Array(${val.length})]` : `{Object(${Object.keys(val).length} keys)}`;
  if (Array.isArray(val)) {
    if (val.length <= 4) return val.map((item) => summarizeJsonValue(item, depth + 1, maxOutliers));
    const outliers = findArrayOutliers(val, maxOutliers);
    return {
      __arrayLength: val.length,
      first: val.slice(0, 2).map((item) => summarizeJsonValue(item, depth + 1, maxOutliers)),
      ...outliers.length > 0 ? { outliers: outliers.map((outlier) => formatOutlier(outlier, 0)) } : {},
      last: summarizeJsonValue(val[val.length - 1], depth + 1, maxOutliers)
    };
  }
  const keys = Object.keys(val);
  const out = {};
  for (const key of keys.slice(0, 20)) {
    out[key] = summarizeJsonValue(val[key], depth + 1, maxOutliers);
  }
  if (keys.length > 20) out.__omittedKeys = keys.length - 20;
  return out;
}
function stringifySummaryObject(summary) {
  const entries = Object.entries(summary);
  const lines = ["{"];
  entries.forEach(([key, value], index) => {
    const comma = index < entries.length - 1 ? "," : "";
    if (Array.isArray(value) && value.some((item) => item !== null && typeof item === "object")) {
      lines.push(`  ${JSON.stringify(key)}: [`);
      value.forEach((item, itemIndex) => {
        lines.push(`    ${JSON.stringify(item)}${itemIndex < value.length - 1 ? "," : ""}`);
      });
      lines.push(`  ]${comma}`);
    } else {
      lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}${comma}`);
    }
  });
  lines.push("}");
  return lines.join("\n");
}
function stringifyTopLevelLines(summary) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return JSON.stringify(summary);
  const entries = Object.entries(summary);
  const lines = ["{"];
  entries.forEach(([key, value], index) => {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)}${index < entries.length - 1 ? "," : ""}`);
  });
  lines.push("}");
  return lines.join("\n");
}
function fitsBudget(candidate, maxLines, maxChars) {
  return candidate.length <= maxChars && candidate.split("\n").length <= maxLines;
}
function compactSummaryValue(value, aggressive, depth = 0) {
  if (typeof value === "string") {
    const limit2 = aggressive ? 48 : 80;
    return value.length > limit2 ? `${value.slice(0, limit2 - 3)}...` : value;
  }
  if (value === null || typeof value !== "object") return value;
  if (hasErrorBearingKey(value)) return value;
  if (depth >= 3) return Array.isArray(value) ? `[Array(${value.length})]` : `{Object(${Object.keys(value).length} keys)}`;
  if (Array.isArray(value)) {
    const limit2 = aggressive ? 1 : 2;
    const head = value.slice(0, limit2).map((item) => compactSummaryValue(item, aggressive, depth + 1));
    if (value.length > limit2) head.push(`... (+${value.length - limit2})`);
    return head;
  }
  const keys = Object.keys(value);
  const limit = aggressive ? 6 : 10;
  const out = {};
  for (const key of keys.slice(0, limit)) {
    if (key === "outliers" && Array.isArray(value[key])) {
      const errors = value[key].filter((entry) => entry && (entry.reason === "error_item" || hasErrorBearingKey(entry.value)));
      out[key] = errors.map((entry) => compactSummaryValue(entry, aggressive, depth + 1));
    } else {
      out[key] = compactSummaryValue(value[key], aggressive, depth + 1);
    }
  }
  if (keys.length > limit) out.__omittedKeys = keys.length - limit;
  return out;
}
function compressNdjson(text, options = {}) {
  const maxLines = Math.max(1, Number(options.maxLines) || DEFAULT_MAX_LINES);
  const maxChars = Math.max(200, Number(options.maxChars) || DEFAULT_MAX_CHARS);
  const rawLines = text.split(/\r?\n/u);
  const records = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (!raw.trim()) continue;
    let parsed;
    let parseOk = false;
    try {
      parsed = JSON.parse(raw);
      parseOk = parsed !== null && typeof parsed === "object";
    } catch {
    }
    const http = parseOk ? extractHttpStatus(parsed) : { status: null, non2xx: false };
    records.push({
      lineNo: i + 1,
      raw,
      parsed,
      parseOk,
      isLong: raw.length > NDJSON_LONG_LINE_CHARS,
      non2xx: http.non2xx,
      error: parseOk ? isErrorItem(parsed) || http.non2xx : isFailureLine(raw)
    });
  }
  const total = records.length;
  const errorCount = records.filter((record) => record.error).length;
  const non2xxCount = records.filter((record) => record.non2xx).length;
  const unparsedCount = records.filter((record) => !record.parseOk).length;
  const emitted = /* @__PURE__ */ new Set();
  const errorEntries = [];
  const firstEntries = [];
  const lastEntries = [];
  const headerReserve = 140;
  const footerReserve = 160;
  let remainingLines = Math.max(0, maxLines - 2);
  let remainingChars = Math.max(0, maxChars - headerReserve - footerReserve - 2);
  let longOmitted = records.filter((record) => record.isLong).length;
  const truncated = records.filter((record) => record.raw === INCOMPLETE_RECORD).length;
  const emitRaw = (record, index, bucket) => {
    if (emitted.has(index) || remainingLines <= 0 || record.raw.length + 1 > remainingChars) return false;
    emitted.add(index);
    remainingLines -= 1;
    remainingChars -= record.raw.length + 1;
    bucket.push(record.raw);
    if (record.isLong) longOmitted -= 1;
    return true;
  };
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record.error) continue;
    if (emitRaw(record, index, errorEntries)) continue;
    if (record.parseOk && remainingLines > 0) {
      const compactError = JSON.stringify(summarizeErrorRecord(record.parsed, 0, true));
      if (compactError.length + 1 <= remainingChars) {
        emitted.add(index);
        remainingLines -= 1;
        remainingChars -= compactError.length + 1;
        errorEntries.push(compactError);
        continue;
      }
    }
    return { text, handled: true, errors: errorCount };
  }
  const sampleIndexes = [];
  for (let i = 0; i < Math.min(2, total); i += 1) sampleIndexes.push(i);
  if (total > 2 && !sampleIndexes.includes(total - 1)) sampleIndexes.push(total - 1);
  for (const index of sampleIndexes) {
    if (emitted.has(index)) continue;
    const record = records[index];
    const bucket = total > 2 && index === total - 1 ? lastEntries : firstEntries;
    if (!record.isLong && emitRaw(record, index, bucket)) continue;
    if (record.parseOk && remainingLines > 0) {
      const compact = JSON.stringify(summarizeJsonValue(record.parsed, 0, 3));
      if (compact.length + 1 <= remainingChars) {
        emitted.add(index);
        remainingLines -= 1;
        remainingChars -= compact.length + 1;
        bucket.push(compact);
      }
    }
  }
  const omittedCount = total - emitted.size;
  const header = `[ndjson] records=${total} errors=${errorCount} non2xx=${non2xxCount} omitted=${omittedCount} unparsed=${unparsedCount} long_omitted=${longOmitted} truncated=${truncated}`;
  const out = [header, ...firstEntries, ...errorEntries, ...lastEntries];
  if (omittedCount || longOmitted) out.push(`... (${omittedCount} records omitted; ${longOmitted} long lines not shown in full; expand: --expand PATH --contains TEXT)`);
  return {
    text: out.join("\n"),
    handled: true,
    records: total,
    errors: errorCount,
    non2xx: non2xxCount,
    omitted: omittedCount,
    longOmitted
  };
}
function extractHttpStatus(record, depth = 0) {
  if (!record || typeof record !== "object" || depth > 3) return { status: null, non2xx: false };
  if (Array.isArray(record)) {
    for (const item of record.slice(0, 8)) {
      const found = extractHttpStatus(item, depth + 1);
      if (found.non2xx || found.status !== null) return found;
    }
    return { status: null, non2xx: false };
  }
  let status = null;
  for (const key of ["status", "statusCode", "status_code", "httpStatus", "http_status"]) {
    if (Object.hasOwn(record, key)) {
      const numeric = Number(record[key]);
      if (Number.isInteger(numeric) && numeric >= 100 && numeric <= 599) {
        if (numeric < 200 || numeric >= 300) return { status: numeric, non2xx: true };
        if (status === null) status = numeric;
      }
    }
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === "object") {
      const found = extractHttpStatus(value, depth + 1);
      if (found.non2xx) return found;
      if (status === null && found.status !== null) status = found.status;
    }
  }
  return { status, non2xx: false };
}
function compressJson(text, { maxLines, maxChars }) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (isNdjson(text)) return compressNdjson(text, { maxLines, maxChars });
    return { text: compressLog(text.split(/\r?\n/u), maxLines), handled: false };
  }
  const errors = isErrorItem(parsed);
  const result = (candidate) => ({ text: candidate, handled: true, errors });
  const outlierCap = Math.min(8, Math.max(1, maxLines - 8));
  if (Array.isArray(parsed) && parsed.length > 4) {
    const outliers = findArrayOutliers(parsed, outlierCap);
    const firstRaw = parsed.slice(0, 2);
    const lastRaw = parsed[parsed.length - 1];
    const summarizeEntry = (item, errorOnly = false) => {
      if (isErrorItem(item) || hasErrorBearingKey(item)) return summarizeErrorRecord(item, 0, errorOnly);
      return summarizeJsonValue(item, 1, outlierCap);
    };
    const buildSummary = (level) => {
      const errorOnly = level >= 2;
      const keptOutliers = level >= 1 ? outliers.filter((outlier) => outlier.kind === "error" || isErrorItem(outlier.item) || hasErrorBearingKey(outlier.item)) : outliers;
      const first = firstRaw.filter((item, index) => !errorOnly || index === 0 || isErrorItem(item)).map((item) => summarizeEntry(item, errorOnly));
      const outlierEntries = keptOutliers.map((outlier) => formatOutlier(outlier, level));
      const last = summarizeEntry(lastRaw, errorOnly);
      const keptCount = first.length + outlierEntries.length + 1;
      return {
        __arrayLength: parsed.length,
        ...first.length > 0 ? { first } : {},
        ...outlierEntries.length > 0 ? { outliers: outlierEntries } : {},
        last,
        __omitted: Math.max(0, parsed.length - keptCount)
      };
    };
    for (const level of [0, 1, 2]) {
      const summary2 = buildSummary(level);
      for (const candidate of [stringifySummaryObject(summary2), JSON.stringify(summary2)]) {
        if (fitsBudget(candidate, maxLines, maxChars)) return result(candidate);
      }
    }
    if (errors) return result(text);
    const compact2 = JSON.stringify(compactSummaryValue(buildSummary(2), true));
    if (fitsBudget(compact2, maxLines, maxChars)) return { text: compact2, handled: true };
    const sliced2 = `${compact2.slice(0, Math.max(0, maxChars - 80))}
... [truncated to ${maxChars} chars; use --expand PATH --contains TEXT]`;
    return { text: sliced2, handled: true };
  }
  const summary = summarizeJsonValue(parsed, 0, outlierCap);
  for (const candidate of [
    JSON.stringify(summary, null, 2),
    stringifyTopLevelLines(summary),
    JSON.stringify(summary)
  ]) {
    if (fitsBudget(candidate, maxLines, maxChars)) return result(candidate);
  }
  if (errors) return result(text);
  for (const aggressive of [false, true]) {
    const compact2 = JSON.stringify(compactSummaryValue(summary, aggressive));
    if (fitsBudget(compact2, maxLines, maxChars)) return { text: compact2, handled: true };
  }
  const compact = JSON.stringify(compactSummaryValue(summary, true));
  const sliced = `${compact.slice(0, Math.max(0, maxChars - 80))}
... [truncated to ${maxChars} chars; use --expand PATH --contains TEXT]`;
  return { text: sliced, handled: true };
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
      if (!STACK_FRAME_RE.test(deduped[i])) break;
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
function checkSlimGitIgnore(root) {
  return null;
}
function pruneSlimLogs(dir, options = {}) {
  const maxFiles = Math.max(1, Number(options.maxRawFiles || options.maxFiles || process.env.CRAFT_SLIM_MAX_FILES || DEFAULT_MAX_RAW_FILES));
  const maxAgeMs = Math.max(1, Number(options.maxRawAgeMs || DEFAULT_MAX_RAW_AGE_MS));
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  let removed = 0;
  try {
    const entries = fs7.readdirSync(dir).filter((name) => SLIM_LOG_FILE_RE.test(name));
    const kept = [];
    for (const name of entries) {
      const full = path8.join(dir, name);
      const st = fs7.lstatSync(full);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      if (nowMs - st.mtimeMs > maxAgeMs) {
        fs7.rmSync(full, { force: true });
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
      fs7.rmSync(old.full, { force: true });
      removed += 1;
    }
  } catch {
    return removed;
  }
  return removed;
}
function slimStorageDir(root, env) {
  return path8.join(resolveProjectAnchor(root, { dataDir: env.CRAFT_DATA_DIR }).worktreeTmpDir, "slim");
}
function persistRawLog(dir, fileName, clean, options = {}) {
  fs7.mkdirSync(dir, { recursive: true, mode: 448 });
  if (process.platform !== "win32") {
    try {
      fs7.chmodSync(dir, 448);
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
  const file = path8.join(dir, fileName);
  fs7.writeFileSync(file, buf, { mode: 384, flag: "wx" });
  if (process.platform !== "win32") {
    try {
      fs7.chmodSync(file, 384);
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
  const ndjson = lines.length > 1 && isNdjson(input);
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
        if (depth <= 0 || i + 1 >= lines.length) break;
        if (ndjson && depth === 1 && line[start] === "{" && !/:\s*$/u.test(chunk) && /^\s*[[{]/u.test(lines[i + 1])) break;
        i++;
      } while (depth > 0);
      record = lines.slice(begin, i + 1).join("\n");
    }
    const prior = scan.count;
    try {
      inspectStructured(record.slice(start).replace(/,\s*$/u, ""), scan, true);
      output.push(scan.count === prior && !opaqueAttachments({ content: record }) ? record : "[REDACTED]");
    } catch (error) {
      output.push(error instanceof SyntaxError ? INCOMPLETE_RECORD : "[REDACTED]");
    }
  }
  return output.join("\n");
}
function readSlimLog(root, ref, { env, crossTask = false }) {
  const name = path8.basename(ref);
  const dir = slimStorageDir(root, env);
  const expectedFile = path8.join(dir, name);
  const validRef = ref === expectedFile || ref === `.craft/tmp/slim/${name}`;
  if (!SLIM_LOG_FILE_RE.test(name) || !validRef || !fs7.existsSync(dir) || fs7.lstatSync(dir).isSymbolicLink() || fs7.realpathSync(dir) !== path8.join(fs7.realpathSync(path8.dirname(dir)), path8.basename(dir))) {
    throw new Error("Invalid log path: expected a private craft-slim raw log in the project anchor");
  }
  const file = expectedFile;
  const stat = fs7.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > DEFAULT_MAX_RAW_BYTES || Date.now() - stat.mtimeMs > DEFAULT_MAX_RAW_AGE_MS) {
    throw new Error("Unavailable log: symlinks, hardlinks, oversized or expired raw logs are rejected");
  }
  const actual = fs7.realpathSync(file);
  if (path8.resolve(actual) !== path8.resolve(path8.join(fs7.realpathSync(dir), name))) {
    throw new Error("Invalid log path: symlink/hardlink redirection not allowed");
  }
  const taskId = env.SC_TASK_ID;
  const allowCrossTask = crossTask === true || env.CRAFT_SLIM_CROSS_TASK === "1";
  const scopeMatch = SCOPED_SLIM_LOG_RE.exec(name);
  if (scopeMatch && !allowCrossTask && (!taskId || scopeMatch[1] !== localTaskHash(root, taskId).slice(0, 12))) {
    throw new Error("Cross-task log expansion denied: pass --cross-task or CRAFT_SLIM_CROSS_TASK=1");
  }
  const value = fs7.readFileSync(file, "utf8");
  const scan = new Sanitizer(slimRules(root, env), () => "");
  scan.text(value);
  if (scan.count || containsRedaction(value) || safeRecords(value, scan) !== value) throw new Error("Unsafe log");
  return value;
}
function evidenceFor(text) {
  return collectEvidence(text, { isFailureLine, isErrorItem, non2xx: (item) => extractHttpStatus(item).non2xx });
}
function expandLog(args) {
  const raw = readSlimLog(args.root, args.expand, {
    env: args.env ?? process.env,
    crossTask: args.crossTask === true
  });
  if (args.cluster || args.errors) {
    const evidence = evidenceFor(raw);
    if (args.cluster && args.cluster > evidence.groups.length) throw new Error("Unknown cluster");
    return evidence.records.filter((row) => args.cluster ? row.cluster === args.cluster : row.cluster).map((row) => row.text).join("\n");
  }
  const lines = raw.split(/\r?\n/u);
  if (args.lines !== void 0) {
    const range = /^([1-9]\d*):([1-9]\d*)$/.exec(args.lines);
    if (!range || +range[1] > +range[2]) throw new Error("Expected START:END");
    return lines.slice(+range[1] - 1, +range[2]).join("\n");
  }
  return lines.filter((line) => line.includes(args.contains ?? "")).join("\n");
}
function changedLines(root, previous, lines, maxLines, env) {
  const old = readSlimLog(root, ".craft/tmp/slim/" + previous, { env }).split(/\r?\n/u);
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
  return createHash6("sha256").update(JSON.stringify([path8.resolve(root), taskId])).digest("hex").slice(0, 24);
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
  const env = options.env ?? process.env;
  const strategy = resolveStrategy(options.strategy ?? options.policy ?? env.CRAFT_SLIM_STRATEGY ?? env.CRAFT_SLIM_POLICY);
  const result = compressChecked(rawText, { ...options, strategy, env });
  const expansion = result.rawPath ? result.rawTruncated ? "partial" : "full" : "unavailable";
  if (options.retry) {
    recordTrace({
      plugin: "craft-slim",
      cmd: "retry",
      outcome: "ok",
      repoRoot: options.root ?? process.cwd(),
      metrics: { retry: true, retry_chars: result.text.length }
    }, { env, traceDir: options.traceDir });
  }
  return { ...result, strategy, expansion, expandable: expansion !== "unavailable", exitCode: options.exitCode };
}
function slimRules(root, env) {
  const required = new Set(EXTENDED_RULES.filter((rule) => rule.enabled !== false).map((rule) => rule.name));
  return [...EXTENDED_RULES, ...resolveActiveRules(root, env).filter((rule) => rule.enabled !== false && !required.has(rule.name))];
}
function compressChecked(rawText, options) {
  const started = performance.now();
  const { strategy, env } = options;
  const hard = strategy === "hard";
  const pressurePct = Number(options.contextUsagePct ?? env.CRAFT_SLIM_CONTEXT_PCT ?? 0);
  const pressureScale = Number.isFinite(pressurePct) && pressurePct >= 70 ? 0.55 : 1;
  const maxLines = Math.max(strategy === "fidelity" ? 10 : 1, Math.round(positiveLimit(options.maxLines ?? DEFAULT_MAX_LINES) * pressureScale));
  const maxChars = Math.max(strategy === "fidelity" ? 400 : 1, Math.round(positiveLimit(options.maxChars ?? DEFAULT_MAX_CHARS) * pressureScale));
  const root = path8.resolve(options.root || process.cwd());
  let clean;
  let sensitive;
  try {
    const input = stripAnsi(typeof rawText === "object" && rawText !== null ? JSON.stringify(rawText) : rawText);
    if (input.length > MAX_SCAN_CHARS) throw new Error("Oversized output");
    const scan = new Sanitizer(slimRules(root, env), () => "[REDACTED]");
    const inspected = safeRecords(input, scan);
    clean = scan.text(inspected);
    const command = options.command?.join(" ") ?? "";
    scan.text(command);
    sensitive = inspected !== input || scan.count > 0 || containsRedaction(clean) || containsRedaction(command) || isSensitiveCommand(command);
  } catch {
    const message = "[craft-slim] Output withheld: sensitivity scan failed";
    return { text: hard ? message.slice(0, maxChars) : message, compressed: false, rawPath: null, reason: "scan-failed" };
  }
  if (options.failures && strategy === "fidelity") return failureSummary(clean.split(/\r?\n/u), sensitive);
  const taskId = env.SC_TASK_ID;
  const taskMetric = taskId ? {
    task_hash: localTaskHash(root, taskId)
  } : {};
  const dir = slimStorageDir(root, env);
  const focus = env.CRAFT_SLIM_FOCUS;
  const saveRaw = options.saveRaw !== false && !options.failures && !sensitive && !fs7.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink();
  const lines = clean.split(/\r?\n/u);
  const intent = (options.env ?? process.env).CRAFT_SLIM_INTENT;
  const hint = (/* @__PURE__ */ new Map([["review", "diff"], ["diagnose", "log"], ["search", "grep"]])).get(intent);
  const kind = detectKind(options.hint && options.hint !== "auto" ? options.hint : hint, clean);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const scope = taskId ? taskMetric.task_hash.slice(0, 12) + createHash6("sha256").update(JSON.stringify([kind, options.command])).digest("hex").slice(0, 12) + "-" : "";
  const hash = scope + createHash6("sha256").update(taskId ? taskId + "\0" + clean : clean).digest("hex").slice(0, 8);
  let stamp = nowMs;
  const rawFileName = () => `${stamp}-${hash}.log`;
  while (saveRaw && fs7.lstatSync(path8.join(dir, rawFileName()), { throwIfNoEntry: false })) stamp++;
  if (strategy !== "fidelity") {
    const evidence = evidenceFor(clean);
    const fits = !options.failures && fitsBudget(clean, maxLines, maxChars);
    let rawPath2 = null;
    let rawTruncated2 = false;
    let unavailableReason = sensitive ? "sensitive" : fits ? "not-needed" : "disabled";
    if (saveRaw && !fits) {
      try {
        const saved = persistRawLog(dir, `${stamp}-${hash}.log`, clean, { ...options, nowMs });
        if (fs7.existsSync(saved.rawPath)) ({ rawPath: rawPath2, rawTruncated: rawTruncated2 } = saved);
        else unavailableReason = "pruned";
      } catch {
        unavailableReason = "write-failed";
      }
    }
    const expansion = rawPath2 ? rawTruncated2 ? "partial" : "full" : "unavailable";
    const report = fits ? {
      text: clean,
      records: evidence.records.length,
      clusters: evidence.groups.length,
      errors: evidence.errors,
      omittedErrors: 0,
      omittedClusters: 0,
      omittedRecords: 0
    } : renderEvidence(evidence, { strategy, maxLines, maxChars, rawPath: rawPath2, expansion, focus, exitCode: options.exitCode });
    const slimChars = report.text.length;
    const savedChars2 = Math.max(0, clean.length - slimChars);
    recordTrace({
      plugin: "craft-slim",
      cmd: "slim",
      outcome: "ok",
      repoRoot: root,
      durationMs: performance.now() - started,
      metrics: {
        ...taskMetric,
        kind,
        strategy,
        raw_chars: clean.length,
        slim_chars: slimChars,
        saved_chars: savedChars2,
        omitted_errors: report.omittedErrors,
        omitted_records: report.omittedRecords,
        expansion
      }
    }, { env, traceDir: options.traceDir });
    return {
      ...report,
      kind,
      rawPath: rawPath2,
      rawTruncated: rawTruncated2,
      ...rawPath2 ? {} : { unavailableReason },
      compressed: savedChars2 > 0,
      rawLines: lines.length,
      slimLines: report.text.split("\n").length,
      rawChars: clean.length,
      slimChars,
      savedChars: savedChars2,
      savedPct: Math.round(savedChars2 * 100 / Math.max(1, clean.length)),
      tokensBeforeEst: Math.ceil(clean.length / 3.5),
      tokensAfterEst: Math.ceil(slimChars / 3.5),
      overBudget: !fitsBudget(report.text, maxLines, maxChars)
    };
  }
  const tool = options.command?.[0];
  const breaker = saveRaw && tool && path8.join(
    dir,
    "disabled-" + createHash6("sha256").update(JSON.stringify([tool, kind])).digest("hex").slice(0, 24)
  );
  const marker = breaker && fs7.lstatSync(breaker, { throwIfNoEntry: false });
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
  const jsonOptions = { maxLines, maxChars, pattern: options.pattern, env: options.env ?? process.env, command: options.command };
  const structural = kind === "json" || kind === "ndjson" ? compressJson(clean, jsonOptions) : null;
  const critical = new Set(structural?.handled ? [] : lines.filter((line) => isFailureLine(line) || STACK_FRAME_RE.test(line)));
  let body;
  if (structural) body = structural.text;
  else if (kind === "diff") body = compressDiff(lines, maxLines);
  else if (kind === "status") body = compressStatus(lines, maxLines);
  else if (kind === "grep") body = compressGrep(lines, maxLines, jsonOptions);
  else if (kind === "list") body = compressList(lines, maxLines);
  else body = compressLog(lines, maxLines);
  const gitignoreHint = checkSlimGitIgnore(root);
  const buildFooter = (slimLines2, pct) => {
    const parts = [`[craft-slim] ${lines.length}L->${slimLines2}L (-${pct}%, kind=${kind})`];
    if (saveRaw) parts.push(`raw: ${path8.join(dir, rawFileName())}`);
    if (gitignoreHint) parts.push(gitignoreHint);
    return parts.join(" | ");
  };
  const retainedLines = (rows) => new Set(rows.map((line) => line.trim().replace(/ \(x\d+\)$/u, "")));
  const budget = maxChars - buildFooter(lines.length + 1, 100).length;
  if (!structural?.handled && body.length + 1 > budget) {
    const bodyLines = body.split(/\r?\n/u);
    const notice = `... [truncated to ${maxChars} chars; expand --contains TEXT]`;
    let remaining = budget;
    if (critical.size) {
      const shown = retainedLines(bodyLines);
      for (const line of critical) if (!shown.has(line.trim())) remaining -= line.length + 1;
    }
    const kept = bodyLines.map((line) => {
      const required = isFailureLine(line) || STACK_FRAME_RE.test(line) || /^\[ndjson\]|"error_item"/u.test(line);
      if (required) remaining -= line.length + 1;
      return required;
    });
    if (remaining >= 0) {
      const showNotice = remaining > notice.length;
      if (showNotice) remaining -= notice.length + 1;
      const take = (i) => {
        if (kept[i]) return true;
        const cost = bodyLines[i].length + 1;
        if (cost > remaining) return false;
        remaining -= cost;
        kept[i] = true;
        return true;
      };
      let headEnd = 0;
      while (headEnd < bodyLines.length && take(headEnd)) headEnd++;
      for (let i = bodyLines.length - 1; i > headEnd; i--) take(i);
      const selected = bodyLines.filter((_, i) => kept[i]);
      if (showNotice) selected.push(notice);
      body = selected.join("\n");
    } else if (kind === "log" || kind === "json" || kind === "ndjson") {
      body = clean;
    } else {
      body = compressLog(lines, maxLines, 0);
      if (body.length + 1 > budget) body = clean;
    }
  }
  if (saveRaw && taskId && !structural?.errors) {
    if (fs7.existsSync(dir) && fs7.lstatSync(dir).isDirectory()) {
      const files = fs7.readdirSync(dir).filter((f) => SLIM_LOG_FILE_RE.test(f));
      const latest = files.filter((f) => f.includes(`-${scope}`)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10))[0];
      if (latest) stamp = Math.max(stamp, parseInt(latest, 10) + 1);
      if (latest && !latest.endsWith("-" + hash + ".log")) {
        try {
          const delta = changedLines(root, latest, lines, maxLines, env);
          if (delta && delta.length <= maxChars) body = delta;
        } catch {
        }
      }
      const previous = latest ?? files.find((f) => f.endsWith(`-${hash.slice(-8)}.log`) && f.split("-")[1].startsWith(scope.slice(0, 12)));
      if (previous && !focus && !critical.size && previous.endsWith(`-${hash.slice(-8)}.log`)) {
        const file = path8.join(dir, previous);
        const stat = fs7.lstatSync(file);
        if (stat.isFile() && stat.nlink === 1 && nowMs - stat.mtimeMs <= DEFAULT_MAX_RAW_AGE_MS && stat.size === Buffer.byteLength(clean) && fs7.readFileSync(file, "utf8") === clean) {
          const rawPath2 = path8.join(dir, previous);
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
  let retained = retainedLines(body.split(/\r?\n/u));
  if (focus && !structural?.errors) {
    const hits = [];
    let remaining = maxChars;
    for (const line of lines) {
      const index = line.indexOf(focus);
      if (index < 0 || retained.has(line.trim())) continue;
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
    if (hits.length) {
      const combined = [...hits, body].join("\n");
      if (combined.length <= maxChars) body = combined;
      else {
        const prefix = hits.join("\n");
        const reserve = maxChars - prefix.length - 1;
        const keptBody = body.split("\n").filter((line) => line.length <= reserve).join("\n");
        body = `${prefix}
${keptBody}`.slice(0, maxChars);
      }
      retained = retainedLines(body.split(/\r?\n/u));
    }
  }
  const missing = [...critical].filter((line) => !retained.has(line.trim()));
  if (missing.length && missing.length <= maxLines && body.length + missing.join("\n").length < maxChars) {
    body += "\n" + missing.join("\n");
  } else if (missing.length) {
    if (breaker) {
      try {
        fs7.mkdirSync(path8.dirname(breaker), { recursive: true, mode: 448 });
        if (marker?.isFile()) fs7.unlinkSync(breaker);
        fs7.writeFileSync(breaker, "", { flag: "wx", mode: 384 });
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
  const slimLines = body.split(/\r?\n/u).length;
  const estTotal = body.length + 1 + buildFooter(slimLines, 0).length;
  let savedPct = Math.max(0, Math.round((1 - estTotal / Math.max(1, clean.length)) * 100));
  let footer = buildFooter(slimLines, savedPct);
  let text = `${body}
${footer}`;
  const netSavedChars = Math.max(0, clean.length - text.length);
  savedPct = Math.max(0, Math.round(netSavedChars / Math.max(1, clean.length) * 100));
  footer = buildFooter(slimLines, savedPct);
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
    const saved = persistRawLog(dir, rawFileName(), clean, { ...options, nowMs });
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
    else if (tok === "--strategy" || tok === "--policy") args.strategy = resolveStrategy(argv[++i] ?? "");
    else if (tok === "--cluster") args.cluster = positiveLimit(Number(argv[++i]));
    else if (tok === "--context-pressure") args.contextUsagePct = 70;
    else if (tok === "--retry") args.retry = true;
    else if (tok === "--hint") args.hint = argv[++i] || "";
    else if (tok === "--max-lines") args.maxLines = Number(argv[++i]);
    else if (tok === "--max-chars") args.maxChars = Number(argv[++i]);
    else if (tok === "--root") args.root = argv[++i] || process.cwd();
    else if (tok === "--expand") args.expand = argv[++i];
    else if (tok === "--lines") args.lines = argv[++i];
    else if (tok === "--errors") args.errors = true;
    else if (tok === "--file" || tok === "--contains") args.contains = argv[++i];
    else if (tok === "--no-save") args.saveRaw = false;
    else if (tok === "--save") args.saveRaw = true;
    else if (tok === "--cross-task") args.crossTask = true;
    else if (tok === "--pattern") args.pattern = argv[++i];
    else if (tok === "--json") args.json = true;
    else if (tok === "--help" || tok === "-h") args.help = true;
    else throw new Error(`unknown option: ${tok}`);
  }
  if (!VALID_KINDS.has(args.hint)) throw new Error(`invalid --hint: ${args.hint}`);
  if (args.maxLines !== void 0) positiveLimit(args.maxLines);
  if (args.maxChars !== void 0) positiveLimit(args.maxChars);
  if (args.cluster && (!args.expand || args.lines || args.errors || args.contains !== void 0)) throw new Error("Use --cluster N with --expand PATH only");
  return args;
}
function runWrappedCommand(cmdArgs, options = {}, execSyncFn = spawnSync2) {
  const res = execSyncFn(cmdArgs[0], cmdArgs.slice(1), {
    cwd: path8.resolve(options.root || process.cwd()),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true
  });
  if (res.error || res.signal) {
    const message = "[craft-slim] command interrupted or output incomplete";
    const error = res.error;
    const exitCode2 = error?.code === "ETIMEDOUT" ? 124 : 1;
    const env = options.env ?? process.env;
    const strategy = resolveStrategy(options.strategy ?? options.policy ?? env.CRAFT_SLIM_STRATEGY ?? env.CRAFT_SLIM_POLICY);
    const text = strategy === "hard" ? message.slice(0, options.maxChars) : message;
    return { exitCode: exitCode2, result: {
      text,
      exitCode: exitCode2,
      strategy,
      expansion: "unavailable",
      expandable: false,
      compressed: false,
      rawPath: null,
      reason: "incomplete"
    } };
  }
  const combined = `${res.stdout || ""}${res.stderr ? (res.stdout ? "\n" : "") + res.stderr : ""}`;
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const result = compressOutput(combined, { ...options, command: cmdArgs, exitCode });
  return { exitCode, result };
}
async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  let args;
  try {
    args = parseSlimArgs(argv);
    args.env = io.env ?? process.env;
    args.strategy = resolveStrategy(args.strategy ?? args.env.CRAFT_SLIM_STRATEGY ?? args.env.CRAFT_SLIM_POLICY);
  } catch (err) {
    stderr.write(`craft-slim: ${err.message}
`);
    return 2;
  }
  if (args.help) {
    stdout.write("Usage: craft-slim [--strategy fidelity|layered|hard] [--retry] [--failures] [--expand PATH [--lines START:END|--errors|--cluster N|--file NAME|--contains TEXT]] [--cross-task] [--hint auto|diff|status|grep|list|json|ndjson|log] [--max-lines N] [--max-chars N] [--pattern REGEX] [--root DIR] [--no-save|--save] [--json] [-- <command...>]\n");
    return 0;
  }
  if (Object.hasOwn(args, "expand")) {
    try {
      const start = performance.now();
      const taskEnv = args.env;
      const text = expandLog(args);
      stdout.write((args.json ? JSON.stringify({ text, expandedChars: text.length, tokensEst: Math.ceil(text.length / 3.5) }) : text) + "\n");
      const task = taskEnv.SC_TASK_ID;
      const scopeMatch = SCOPED_SLIM_LOG_RE.exec(path8.basename(args.expand));
      const scoped = task && scopeMatch && scopeMatch[1] === localTaskHash(args.root, task).slice(0, 12);
      recordTrace({
        plugin: "craft-slim",
        cmd: "expand",
        outcome: "ok",
        durationMs: performance.now() - start,
        repoRoot: args.root,
        metrics: { expanded_chars: text.length }
      }, { env: scoped ? taskEnv : { ...taskEnv, SC_TASK_ID: "" } });
      return 0;
    } catch (err) {
      stderr.write(`craft-slim: unavailable log or invalid range (${err instanceof Error ? err.message : String(err)})
`);
      return 2;
    }
  }
  const writeResult = (result2) => {
    if (args.json) stdout.write(JSON.stringify(result2, null, 2) + "\n");
    else stdout.write(result2.text + (args.strategy === "hard" ? "" : "\n"));
  };
  if (args.command.length > 0) {
    const { exitCode, result: result2 } = runWrappedCommand(args.command, args, io.execSyncFn);
    writeResult(result2);
    return exitCode;
  }
  const stdin = io.stdin || process.stdin;
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  const result = compressOutput(raw, args);
  writeResult(result);
  return 0;
}
var invokedDirectly2 = Boolean(process.argv[1]) && fs7.existsSync(process.argv[1]) && fs7.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && (path8.basename(process.argv[1]) === "craft-slim.mjs" || path8.basename(process.argv[1]) === "slim.mjs");
if (invokedDirectly2) {
  process.exitCode = await main();
}
export {
  checkSlimGitIgnore,
  compressOutput,
  detectKind,
  isFailureLine,
  main,
  parseSlimArgs,
  pruneSlimLogs,
  runWrappedCommand,
  stripAnsi,
  summarizeErrorRecord
};
