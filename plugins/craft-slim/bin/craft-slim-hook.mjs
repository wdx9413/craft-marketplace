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
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start)) continue;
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

// craft-datasec/custom-rules.ts
import fs from "node:fs";
import path from "node:path";
var RULE_NAME_RE = /^[a-z][a-z0-9_]{0,31}$/u;
var DEFAULT_PAUSE_TTL_MS = 30 * 60 * 1e3;
function isRegularNonSymlink(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function isRegularDir(dirPath) {
  try {
    const stat = fs.lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
function loadCustomDatasecRules(repoRoot) {
  if (!repoRoot) return [];
  const craftDir = path.join(repoRoot, ".craft");
  if (!isRegularDir(craftDir)) return [];
  const files = [];
  for (const name of ["datasec-rules.local.md", "datasec-rules.md"]) {
    const f = path.join(craftDir, name);
    if (isRegularNonSymlink(f)) files.push(f);
  }
  const rulesDir = path.join(craftDir, "datasec-rules");
  if (isRegularDir(rulesDir)) {
    for (const entry of fs.readdirSync(rulesDir).sort()) {
      if (!entry.endsWith(".md")) continue;
      const f = path.join(rulesDir, entry);
      if (isRegularNonSymlink(f)) files.push(f);
    }
  }
  const rules = [];
  for (const file of files) {
    const raw = fs.readFileSync(file, "utf8");
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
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
      if (!RULE_NAME_RE.test(rawName) || !pattern) continue;
      const flags = field("flags") || void 0;
      try {
        new RegExp(pattern, flags);
      } catch {
        continue;
      }
      rules.push({ name: rawName, pattern, flags, enabled: true });
    }
  }
  return rules;
}
function resolveActiveRules(repoRoot, env = process.env) {
  const requested = [env.CRAFT_DATASEC_RULES, env.CRAFT_DATASEC_PROFILE === "strict" ? "identity,bank" : ""].filter(Boolean);
  const disabled = new Set(env.CRAFT_DATASEC_DISABLED_RULES?.split(",").map((s) => s.trim()));
  const base = enabledBuiltinRules(requested.join(",") || void 0, env.CRAFT_DATASEC_PROFILE === "strict").map((rule) => disabled.has(rule.name) ? { ...rule, enabled: false } : rule);
  const custom = loadCustomDatasecRules(repoRoot);
  return custom.length > 0 ? [...base, ...custom] : base;
}

// craft-slim/hook.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
var UNSAFE_SHELL_RE = /[|><;`\n\r]|\$\(|&&|\|\|/u;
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
  if (SENSITIVE_CMD_RE.test(cmd) || /^(?:kubectl|docker)\s+logs\b/u.test(cmd)) return true;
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
    noSave: isSensitiveCommand(split.innerCommand)
  };
}
function detectCommandHint(command) {
  return analyzeSlimCommand(command)?.hint ?? null;
}
function resolveSlimBin(options = {}) {
  if (options.slimBin) return options.slimBin;
  const here = options.baseDir || path2.dirname(fileURLToPath(import.meta.url));
  const sibling = path2.join(here, "craft-slim.mjs");
  return fs2.existsSync(sibling) ? sibling : path2.join(here, "slim.mjs");
}
function decideSlimHook(payload, options = {}) {
  const env = options.env || process.env;
  if (String(env.CRAFT_SLIM || "").trim().toLowerCase() === "off") return {};
  if (payload?.decision || payload?.overwrite || payload?.hookSpecificOutput?.permissionDecision || payload?.hookSpecificOutput?.updatedInput || payload?.updatedInput) return {};
  if (env.CRAFT_DATASEC_BLOCK_SHELL === "1" || env.CRAFT_SHELL_REWRITER !== void 0 && env.CRAFT_SHELL_REWRITER !== "craft-slim") return {};
  const isAntigravity = options.host === "antigravity" || Boolean(payload?.toolCall);
  const cmdField = payload?.tool_input && typeof payload.tool_input.cmd === "string" ? "cmd" : "command";
  const command = isAntigravity ? payload?.toolCall?.args?.CommandLine : payload?.tool_input?.[cmdField];
  if (typeof command !== "string") return {};
  const repoRoot = isAntigravity ? Array.isArray(payload?.workspacePaths) ? payload.workspacePaths[0] : void 0 : typeof payload?.cwd === "string" ? payload.cwd : void 0;
  let scanCount = 0;
  try {
    const activeDatasecRules = resolveActiveRules(repoRoot, env);
    const combinedRules = [...activeDatasecRules, ...EXTENDED_RULES];
    const scan = new Sanitizer(combinedRules, () => "");
    scan.text(command);
    scanCount = scan.count;
  } catch {
    return {};
  }
  if (scanCount || command.includes("[CRAFT_")) return {};
  const analysis = analyzeSlimCommand(command);
  if (!analysis) return {};
  const slimBin = resolveSlimBin(options);
  const noSaveFlag = analysis.noSave ? " --no-save" : "";
  const slimCmd = `node "${slimBin}" --hint ${analysis.hint}${noSaveFlag} -- ${analysis.innerCommand}`;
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
      permissionDecision: "allow",
      updatedInput: {
        ...payload.tool_input,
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
var invokedDirectly = Boolean(process.argv[1]) && fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path2.basename(process.argv[1]) === "craft-slim-hook.mjs" || path2.basename(process.argv[1]) === "hook.mjs");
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
