#!/usr/bin/env node

// craft-super-code/hooks/bash-guard.mjs
import { existsSync, readFileSync, writeSync } from "node:fs";
import { spawnSync } from "node:child_process";
import process2 from "node:process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path2.join(os.homedir(), ".craft-traces");
  const primaryDir = path2.resolve(rawPrimary.startsWith("~/") ? path2.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path2.join(path2.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path2.join(dir, name), { force: true });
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
    fs2.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path2.join(dir, filename);
    const isNewFile = !fs2.existsSync(target);
    fs2.appendFileSync(target, `${line}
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
    repo: repoRoot ? path2.basename(path2.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
  };
  const day = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event };
  }
  return { written: false, path: null, event };
}

// craft-super-code/hooks/bash-guard.mjs
var STDIN_TIMEOUT_MS = 5e3;
var GUARDED_TOOLS = /* @__PURE__ */ new Set(["bash", "powershell", "run_command", "exec", "exec_command", "shell"]);
var DENY = 2;
var ASK = 1;
var SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "powershell", "pwsh"]);
var SYSTEM_DIRS = [
  "/etc",
  "/usr",
  "/bin",
  "/var",
  "/boot",
  "/System",
  "/Library",
  "/sbin",
  "/lib",
  "/lib64",
  "/opt",
  "/root",
  "/home",
  "/dev",
  "/proc",
  "/sys"
];
var WRAPPERS = /* @__PURE__ */ new Set([
  "sudo",
  "doas",
  "command",
  "builtin",
  "exec",
  "nohup",
  "time",
  "env",
  "xargs",
  "watch",
  "nice",
  "ionice",
  "stdbuf",
  "timeout",
  "setsid",
  "chronic"
]);
var REDIRECT_BLOCK_DEVICE = />{1,2}\s*\/dev\/(?:sd|hd|vd|xvd|nvme|disk|mmcblk|da)\w*/i;
var SQL_CLIENTS = /* @__PURE__ */ new Set([
  "psql",
  "mysql",
  "mariadb",
  "sqlite3",
  "sqlcmd",
  "mongosh",
  "mongo",
  "clickhouse-client",
  "snowsql",
  "duckdb"
]);
var UsageError = class extends Error {
};
function log(message) {
  try {
    writeSync(2, `[super-code bash-guard] ${message}
`);
  } catch {
  }
}
function emit(payload) {
  try {
    writeSync(1, `${JSON.stringify(payload)}
`);
  } catch {
  }
}
function readStdin() {
  return new Promise((settle) => {
    if (process2.stdin.isTTY) {
      settle("");
      return;
    }
    let data = "";
    const timer = setTimeout(() => settle(data), STDIN_TIMEOUT_MS);
    process2.stdin.setEncoding("utf8");
    process2.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process2.stdin.on("end", () => {
      clearTimeout(timer);
      settle(data);
    });
    process2.stdin.on("error", () => {
      clearTimeout(timer);
      settle(data);
    });
  });
}
async function readInput(payloadArg) {
  const arg = String(payloadArg || "").trim();
  if (arg) {
    if (arg.startsWith("{")) return JSON.parse(arg);
    if (existsSync(arg)) return JSON.parse(readFileSync(arg, "utf8"));
    log("payload \u65E2\u4E0D\u662F JSON \u4E5F\u4E0D\u662F\u5B58\u5728\u7684\u6587\u4EF6\uFF1B\u56DE\u9000\u5230 stdin");
  }
  const raw = (await readStdin()).trim();
  return raw ? JSON.parse(raw) : {};
}
function parseArgs(argv) {
  const options = { root: "", host: "", json: false, help: false, payload: "" };
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (arg === "--host") {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) throw new UsageError("--host \u9700\u8981\u4E00\u4E2A\u5BBF\u4E3B\u53C2\u6570");
      options.host = value.toLowerCase();
      i++;
      continue;
    }
    if (arg === "--root") {
      const value = args[i + 1];
      if (!value || value.startsWith("--")) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u76EE\u5F55\u53C2\u6570");
      options.root = value;
      i++;
      continue;
    }
    if (arg.startsWith("--root=")) {
      options.root = arg.slice("--root=".length);
      continue;
    }
    if (!options.payload) {
      options.payload = arg;
      continue;
    }
    throw new UsageError(`\u672A\u77E5\u53C2\u6570: ${arg}`);
  }
  return options;
}
function printUsage() {
  const text = [
    "bash-guard.mjs \u2014 PreToolUse(Bash|PowerShell) \u7834\u574F\u6027\u547D\u4EE4\u95F8\u53E3 hook",
    "",
    "\u7528\u6CD5\uFF1A",
    "  node hooks/bash-guard.mjs [--root DIR] [--json] [hook-payload-json | payload-file]",
    "  echo '<json>' | node hooks/bash-guard.mjs",
    "",
    "\u9009\u9879\uFF1A",
    "  --root DIR   \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4 process.cwd()\uFF1Bpayload.cwd \u4F18\u5148\uFF09",
    "  --json       \u7ED3\u6784\u5316\u8F93\u51FA\uFF08\u672C hook \u59CB\u7EC8\u8F93\u51FA\u5355\u884C JSON\uFF0C\u6B64\u53C2\u6570\u4E3A\u517C\u5BB9\u4FDD\u7559\uFF09",
    "  --help, -h   \u663E\u793A\u672C\u5E2E\u52A9",
    "",
    "\u73AF\u5883\u53D8\u91CF\uFF1A",
    "  SC_BASH_GUARD=off        \u5168\u90E8\u653E\u884C",
    "  SC_BASH_GUARD=deny-only  \u53EA\u4FDD\u7559 deny\uFF0Cask \u964D\u7EA7\u4E3A\u653E\u884C",
    "",
    "\u9000\u51FA\u7801\uFF1A0 \u6B63\u5E38\uFF08\u51B3\u7B56\u5728 JSON \u4E2D\uFF09\uFF1B2 \u7528\u6CD5\u9519\u8BEF\u3002"
  ].join("\n");
  writeSync(1, `${text}
`);
}
function makeVerdict(level, reason) {
  return { level, reason };
}
function rank(level) {
  return level === "deny" ? DENY : ASK;
}
function pickWorst(verdicts) {
  if (!verdicts.length) return null;
  return verdicts.reduce((worst, item) => rank(item.level) > rank(worst.level) ? item : worst);
}
function truncate(text, max) {
  const value = String(text || "");
  return value.length > max ? `${value.slice(0, max)}\u2026` : value;
}
function deobfuscate(command) {
  return String(command).replace(/\$\{IFS\}/g, " ").replace(/\$IFS\b/g, " ");
}
function splitSegments(command) {
  const segments = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length && /[\s"'\\]/.test(command[i + 1])) {
      current += ch + command[++i];
      continue;
    }
    if (ch === "\n" || ch === ";") {
      segments.push(current);
      current = "";
      continue;
    }
    if (ch === "&") {
      const prev = current.trimEnd().slice(-1);
      if (prev === ">" || prev === "<") {
        current += ch;
        continue;
      }
      if (command[i + 1] === "&") i++;
      segments.push(current);
      current = "";
      continue;
    }
    if (ch === "|") {
      if (command[i + 1] === "|") i++;
      segments.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  segments.push(current);
  return segments.map((segment) => segment.trim()).filter(Boolean);
}
function tokenize(segment) {
  const tokens = [];
  let current = "";
  let started = false;
  let quote = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      started = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length && /[\s"'\\]/.test(segment[i + 1])) {
      current += segment[++i];
      started = true;
      continue;
    }
    current += ch;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}
function commandIndex(tokens) {
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index++;
      continue;
    }
    if (WRAPPERS.has(token.toLowerCase())) {
      index++;
      while (index < tokens.length && tokens[index].startsWith("-")) {
        const flag = tokens[index];
        index++;
        if (/^(-u|-g|-p|-C|-h|-r|-t|-n|-d|--user|--group|--chdir|--host|--prompt|--signal|--kill-after)$/i.test(flag) && index < tokens.length) {
          index++;
        }
      }
      if (index < tokens.length && /^\d+(\.\d+)?[smhd]?$/.test(tokens[index])) index++;
      continue;
    }
    break;
  }
  return index;
}
function baseName(token) {
  const cleaned = String(token || "").replace(/^["']+|["']+$/g, "");
  const parts = cleaned.split(/[\\/]/);
  const last = parts[parts.length - 1] || "";
  return last.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/i, "");
}
function currentBranch(cwd) {
  const run = (args) => {
    try {
      const result = spawnSync("git", args, {
        cwd: cwd || process2.cwd(),
        encoding: "utf8",
        timeout: 3e3,
        windowsHide: true
      });
      return result.status === 0 ? String(result.stdout || "").trim() : "";
    } catch {
      return "";
    }
  };
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]) || run(["symbolic-ref", "--short", "HEAD"]);
  return branch === "HEAD" ? "" : branch;
}
function targetDanger(target) {
  let value = String(target || "").trim();
  value = value.replace(/^["']+|["']+$/g, "");
  value = value.replace(/\\/g, "/");
  const original = value;
  value = value.replace(/\/+$/, "");
  value = value.replace(/\/?\*+$/, "");
  value = value.replace(/\/+$/, "");
  if (value === "") {
    return original.startsWith("/") ? "root" : null;
  }
  if (value === "~" || /^\$(?:\{)?HOME(?:\})?$/i.test(value) || /^%USERPROFILE%$/i.test(value) || /^\$env:USERPROFILE$/i.test(value)) {
    return "home";
  }
  if (/^[a-zA-Z]:$/.test(value)) return "drive-root";
  const lower = value.toLowerCase();
  for (const dir of SYSTEM_DIRS) {
    const normalized = dir.toLowerCase();
    if (lower === normalized) return "system";
    if (lower.startsWith(`${normalized}/`)) return "system-sub";
  }
  return null;
}
function underHome(target) {
  const value = String(target || "").trim().replace(/^["']+|["']+$/g, "");
  return /^(~|\$(?:\{)?HOME|\$env:USERPROFILE|%USERPROFILE%)/i.test(value);
}
function isForkBomb(command) {
  if (/([A-Za-z_:][\w:]*)\s*\(\s*\)\s*\{[^}]*\1\s*\|\s*\1[^}]*&[^}]*\}\s*;\s*\1/.test(command)) {
    return true;
  }
  return /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command);
}
function checkPipeToShell(command) {
  if (/(?:curl|wget)\b[^\n]*?\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh|fish|python\d?|perl|ruby|node)\b/i.test(
    command
  )) {
    return makeVerdict("ask", "\u628A\u4E0B\u8F7D\u5185\u5BB9\u76F4\u63A5\u7BA1\u9053\u7ED9\u89E3\u91CA\u5668\u6267\u884C\uFF08\u8FDC\u7A0B\u6267\u884C\uFF09");
  }
  if (/base64\s+(?:-d|--decode|-D)\b[^\n]*?\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh)\b/.test(command)) {
    return makeVerdict("ask", "base64 \u89E3\u7801\u540E\u7BA1\u9053\u7ED9 shell \u6267\u884C");
  }
  return null;
}
function checkRm(tokens, start) {
  const verdicts = [];
  const args = tokens.slice(start);
  let recursive = false;
  let force = false;
  let preserveRoot = false;
  const targets = [];
  let flagsDone = false;
  for (const arg of args) {
    if (/^(?:\d+)?[<>]/.test(arg)) continue;
    if (!flagsDone && arg === "--") {
      flagsDone = true;
      continue;
    }
    if (!flagsDone && arg.startsWith("-") && arg !== "-") {
      const lower = arg.toLowerCase();
      if (lower === "--recursive") recursive = true;
      else if (lower === "--force") force = true;
      else if (lower === "--no-preserve-root") preserveRoot = true;
      else if (/^-[a-z]+$/.test(lower)) {
        if (lower.includes("r")) recursive = true;
        if (lower.includes("f")) force = true;
      }
      continue;
    }
    targets.push(arg);
  }
  if (!recursive) return verdicts;
  if (preserveRoot) {
    verdicts.push(makeVerdict("deny", "rm --no-preserve-root \u8868\u660E\u76EE\u6807\u662F\u6587\u4EF6\u7CFB\u7EDF\u6839"));
  }
  for (const target of targets) {
    const danger = targetDanger(target);
    if (underHome(target) || danger === "root" || danger === "home" || danger === "drive-root" || danger === "system") {
      verdicts.push(makeVerdict("deny", `rm \u9012\u5F52\u5220\u9664\u5173\u952E\u76EE\u5F55\uFF08${target}\uFF09`));
    }
  }
  if (!verdicts.length) {
    const label = force ? "rm -rf" : "rm -r";
    verdicts.push(
      makeVerdict("ask", `${label} \u9012\u5F52\u5220\u9664 ${targets.join(" ") || "\uFF08\u76EE\u6807\u7531\u7BA1\u9053/xargs \u63D0\u4F9B\uFF0C\u65E0\u6CD5\u9759\u6001\u5224\u5B9A\uFF09"}`)
    );
  }
  return verdicts;
}
function checkDd(tokens, start) {
  const args = tokens.slice(start);
  if (args.some((arg) => /^of=\/dev\//i.test(arg))) {
    return [makeVerdict("deny", "dd \u76F4\u63A5\u5199\u5757\u8BBE\u5907\uFF08of=/dev/...\uFF09")];
  }
  return [];
}
function isMainRef(ref) {
  const value = String(ref || "").trim().toLowerCase().replace(/^\+/, "");
  if (!value) return false;
  const dest = value.includes(":") ? value.split(":").pop() : value;
  return dest === "main" || dest === "master" || dest === "refs/heads/main" || dest === "refs/heads/master";
}
function refDestination(arg) {
  const value = String(arg || "").replace(/^\+/, "");
  return value.includes(":") ? value.split(":").pop() : value;
}
function checkGit(tokens, start, ctx) {
  const verdicts = [];
  let index = start;
  while (index < tokens.length && tokens[index].startsWith("-")) {
    const flag = tokens[index];
    index++;
    if (/^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/.test(flag) && index < tokens.length) {
      index++;
    }
  }
  const sub = (tokens[index] || "").toLowerCase();
  const args = tokens.slice(index + 1);
  if (sub === "push") {
    const forceFlag = args.some(
      (arg) => /^(?:-f|--force|--force-with-lease|--force-if-includes)$/i.test(arg) || /^-[a-z]+$/i.test(arg) && !arg.startsWith("--") && /f/i.test(arg)
    );
    const forceRefspec = args.some((arg) => /^\+/.test(arg));
    if (forceFlag || forceRefspec) {
      const refspecs = args.filter((arg) => !arg.startsWith("-"));
      const explicit = refspecs.length >= 2 ? refspecs.slice(1) : [];
      if (explicit.some((arg) => isMainRef(refDestination(arg)))) {
        verdicts.push(makeVerdict("deny", "git push --force \u8986\u76D6 main/master"));
      } else if (explicit.length > 0) {
        verdicts.push(makeVerdict("ask", "git push --force \u4F1A\u6539\u5199\u8FDC\u7AEF\u5386\u53F2"));
      } else {
        const branch = ctx.branchOf();
        if (branch === "main" || branch === "master") {
          verdicts.push(makeVerdict("deny", `\u5728 ${branch} \u4E0A git push --force`));
        } else {
          verdicts.push(makeVerdict("ask", "git push --force \u4F1A\u6539\u5199\u8FDC\u7AEF\u5386\u53F2"));
        }
      }
    }
  } else if (sub === "clean") {
    if (args.some((arg) => /^(?:-[a-z]*f[a-z]*|--force)$/i.test(arg))) {
      verdicts.push(makeVerdict("ask", "git clean \u4F1A\u5220\u9664\u672A\u8DDF\u8E2A\u6587\u4EF6"));
    }
  } else if (sub === "reset") {
    if (args.includes("--hard")) {
      const branch = ctx.branchOf();
      if (branch === "main" || branch === "master") {
        verdicts.push(makeVerdict("deny", `\u5728 ${branch} \u4E0A git reset --hard`));
      } else {
        verdicts.push(makeVerdict("ask", "git reset --hard \u4F1A\u4E22\u5F03\u672A\u63D0\u4EA4\u6539\u52A8"));
      }
    }
  } else if (sub === "checkout") {
    const dash = args.indexOf("--");
    if (dash >= 0 && args.slice(dash + 1).length > 0) {
      verdicts.push(makeVerdict("ask", "git checkout -- <path> \u4F1A\u4E22\u5F03\u672C\u5730\u6539\u52A8"));
    } else if (args.length === 1 && args[0] === ".") {
      verdicts.push(makeVerdict("ask", "git checkout . \u4F1A\u4E22\u5F03\u672C\u5730\u6539\u52A8"));
    }
  } else if (sub === "restore") {
    const paths = args.filter((arg) => !arg.startsWith("-"));
    if (paths.length > 0 && !args.includes("--staged")) {
      verdicts.push(makeVerdict("ask", "git restore \u4F1A\u4E22\u5F03\u5DE5\u4F5C\u533A\u6539\u52A8"));
    }
  }
  return verdicts;
}
function checkDocker(tokens, start) {
  const verdicts = [];
  const args = tokens.slice(start).map((token) => token.toLowerCase());
  if (args.includes("system") && args.includes("prune")) {
    verdicts.push(makeVerdict("ask", "docker system prune \u4F1A\u6E05\u7406\u955C\u50CF/\u5BB9\u5668/\u7F51\u7EDC"));
  }
  if (args.includes("volume") && args.includes("rm")) {
    verdicts.push(makeVerdict("ask", "docker volume rm \u4F1A\u5220\u9664\u6570\u636E\u5377"));
  }
  return verdicts;
}
function checkChmod(tokens, start) {
  const args = tokens.slice(start);
  const recursive = args.some(
    (arg) => /^-[a-z]*r/i.test(arg) && !arg.startsWith("--") || arg === "--recursive"
  );
  const mode = args.find((arg) => /^[0-7]{3,4}$/.test(arg));
  if (!recursive || mode !== "777" && mode !== "0777") return [];
  const targets = args.filter((arg) => !arg.startsWith("-") && arg !== mode);
  const dangerous = targets.some(
    (target) => ["root", "system", "drive-root", "home"].includes(targetDanger(target))
  );
  return dangerous ? [makeVerdict("ask", `chmod -R ${mode} \u4F5C\u7528\u4E8E\u5173\u952E\u76EE\u5F55`)] : [];
}
function checkChown(tokens, start) {
  const args = tokens.slice(start);
  const recursive = args.some(
    (arg) => /^-[a-z]*r/i.test(arg) && !arg.startsWith("--") || arg === "--recursive"
  );
  if (!recursive) return [];
  const pathLike = (arg) => /^(\/|~|\$|\.{1,2}(\/|$)|[a-zA-Z]:)/.test(arg);
  const targets = args.filter((arg) => !arg.startsWith("-") && pathLike(arg));
  const dangerous = targets.some((target) => ["root", "system", "drive-root"].includes(targetDanger(target)));
  return dangerous ? [makeVerdict("ask", "chown -R \u4F5C\u7528\u4E8E\u6839\u76EE\u5F55/\u7CFB\u7EDF\u76EE\u5F55")] : [];
}
function checkRemoveItem(tokens, start) {
  const args = tokens.slice(start);
  const recurse = args.some((arg) => /^-(recurse|r)$/i.test(arg));
  if (!recurse) return [];
  const force = args.some((arg) => /^-(force|fo|f)$/i.test(arg));
  const targets = args.filter((arg) => !arg.startsWith("-"));
  const dangerous = targets.some(
    (target) => underHome(target) || ["root", "home", "drive-root", "system"].includes(targetDanger(target))
  );
  if (dangerous) {
    return [makeVerdict("deny", `Remove-Item -Recurse \u6307\u5411\u5173\u952E\u76EE\u5F55\uFF08${targets.join(" ")}\uFF09`)];
  }
  return [makeVerdict("ask", `Remove-Item -Recurse${force ? " -Force" : ""} \u9012\u5F52\u5220\u9664`)];
}
function checkSql(segment, base, ctx) {
  const looksLikeSql = SQL_CLIENTS.has(base) || Boolean(ctx && ctx.sqlClient) || /^\s*(drop|truncate|delete)\b/i.test(segment);
  if (!looksLikeSql) return null;
  if (/\bdrop\s+(table|database|schema)\b/i.test(segment)) {
    return makeVerdict("ask", "SQL DROP TABLE/DATABASE");
  }
  if (/\btruncate\s+(table\s+)?\S/i.test(segment)) {
    return makeVerdict("ask", "SQL TRUNCATE");
  }
  if (/\bdelete\s+from\b/i.test(segment) && !/\bwhere\b/i.test(segment)) {
    return makeVerdict("ask", "DELETE FROM \u6CA1\u6709 WHERE \u6761\u4EF6");
  }
  return null;
}
function shellInline(tokens, index) {
  const base = baseName(tokens[index]);
  const args = tokens.slice(index + 1);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (base === "powershell" || base === "pwsh") {
      if (/^-(e|ec|enc|encodedcommand)$/i.test(flag)) {
        try {
          return Buffer.from(args[i + 1] || "", "base64").toString("utf16le");
        } catch {
          return "";
        }
      }
      if (/^-(c|command)$/i.test(flag)) return args[i + 1] || "";
    } else if (/^-[a-z]*c[a-z]*$/i.test(flag) && !flag.startsWith("--")) {
      return args[i + 1] || "";
    }
  }
  return "";
}
function inspectSegment(segment, ctx) {
  const tokens = tokenize(segment);
  if (!tokens.length) return null;
  const index = commandIndex(tokens);
  const base = baseName(tokens[index]);
  const verdicts = [];
  const sql = checkSql(segment, base, ctx);
  if (sql) verdicts.push(sql);
  if (SHELLS.has(base)) {
    const inner = shellInline(tokens, index);
    if (inner.trim()) {
      const nested = inspect(inner, ctx.cwd);
      if (nested) verdicts.push(nested);
    }
  }
  if (base === "rm") verdicts.push(...checkRm(tokens, index + 1));
  else if (/^mkfs(\..*)?$/.test(base) || base === "mke2fs") {
    verdicts.push(makeVerdict("deny", `\u683C\u5F0F\u5316\u6587\u4EF6\u7CFB\u7EDF\uFF08${base}\uFF09`));
  } else if (base === "dd") verdicts.push(...checkDd(tokens, index + 1));
  else if (base === "diskutil") {
    if (tokens.slice(index + 1).some((token) => /^(erase|zero|secureerase)/i.test(token))) {
      verdicts.push(makeVerdict("deny", "diskutil \u64E6\u9664\u78C1\u76D8/\u5377"));
    }
  } else if (base === "format") {
    if (/^[a-zA-Z]:$/.test(tokens[index + 1] || "")) {
      verdicts.push(makeVerdict("deny", `\u683C\u5F0F\u5316 Windows \u76D8\u7B26 ${tokens[index + 1]}`));
    }
  } else if (["shutdown", "reboot", "halt", "poweroff"].includes(base)) {
    verdicts.push(makeVerdict("deny", `\u5173\u673A/\u91CD\u542F\u547D\u4EE4\uFF08${base}\uFF09`));
  } else if (base === "stop-computer" || base === "restart-computer") {
    verdicts.push(makeVerdict("deny", `PowerShell \u5173\u673A/\u91CD\u542F\uFF08${base}\uFF09`));
  } else if (base === "systemctl") {
    const args = tokens.slice(index + 1).map((token) => token.toLowerCase());
    if (args.some((arg) => ["reboot", "poweroff", "halt", "kexec"].includes(arg))) {
      verdicts.push(makeVerdict("deny", "systemctl \u5173\u673A/\u91CD\u542F"));
    }
  } else if (base === "git") verdicts.push(...checkGit(tokens, index + 1, ctx));
  else if (base === "kubectl") {
    if (tokens.slice(index + 1).some((token) => token.toLowerCase() === "delete")) {
      verdicts.push(makeVerdict("ask", "kubectl delete \u4F1A\u5220\u9664\u96C6\u7FA4\u8D44\u6E90"));
    }
  } else if (base === "docker") verdicts.push(...checkDocker(tokens, index + 1));
  else if (base === "chmod") verdicts.push(...checkChmod(tokens, index + 1));
  else if (base === "chown") verdicts.push(...checkChown(tokens, index + 1));
  else if (base === "remove-item" || base === "ri") verdicts.push(...checkRemoveItem(tokens, index + 1));
  else if (base === "eval" || base === "invoke-expression" || base === "iex") {
    verdicts.push(makeVerdict("ask", "eval / Invoke-Expression \u6267\u884C\u4EFB\u610F\u5B57\u7B26\u4E32"));
  }
  if (!verdicts.some((item) => item.level === "deny") && REDIRECT_BLOCK_DEVICE.test(segment)) {
    verdicts.push(makeVerdict("deny", "\u91CD\u5B9A\u5411\u5230\u5757\u8BBE\u5907"));
  }
  return pickWorst(verdicts);
}
function inspect(rawCommand, cwd) {
  const command = deobfuscate(rawCommand);
  const verdicts = [];
  if (isForkBomb(command)) verdicts.push(makeVerdict("deny", "\u7591\u4F3C fork bomb"));
  const pipe = checkPipeToShell(command);
  if (pipe) verdicts.push(pipe);
  const ctx = {
    cwd,
    branch: void 0,
    sqlClient: false,
    branchOf() {
      if (this.branch === void 0) this.branch = currentBranch(this.cwd);
      return this.branch;
    }
  };
  const segments = splitSegments(command);
  ctx.sqlClient = segments.some((segment) => {
    const tokens = tokenize(segment);
    return SQL_CLIENTS.has(baseName(tokens[commandIndex(tokens)] || ""));
  });
  for (const segment of segments) {
    const verdict = inspectSegment(segment, ctx);
    if (verdict) verdicts.push(verdict);
  }
  return pickWorst(verdicts);
}
function commandOf(toolInput, toolName) {
  if (!toolInput || typeof toolInput !== "object") return "";
  const command = typeof toolInput.command === "string" ? toolInput.command : typeof toolInput.CommandLine === "string" ? toolInput.CommandLine : typeof toolInput.cmd === "string" ? toolInput.cmd : "";
  if (command.trim()) return command;
  if (toolName.toLowerCase() === "powershell" && typeof toolInput.script === "string") {
    return toolInput.script;
  }
  return "";
}
function decide(input, options = {}) {
  const env = options.env || process2.env;
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "PreToolUse" || Boolean(input?.toolCall);
  const isCodex = !isAntigravity && (options.host === "codex" || !options.host && !env.CLAUDE_PLUGIN_ROOT && !env.CLAUDECODE && Boolean(env.CODEX_SANDBOX || env.CODEX_THREAD_ID));
  const allowPayload = () => isAntigravity ? {} : { continue: true };
  const mode = String(env.SC_BASH_GUARD ?? "").trim().toLowerCase();
  if (mode === "off") {
    log("SC_BASH_GUARD=off\uFF0C\u653E\u884C\u5168\u90E8\u547D\u4EE4");
    return allowPayload();
  }
  const event = input?.hook_event_name || input?.hookEventName || "Unknown";
  if (event !== "PreToolUse") {
    log(`${event}: \u975E PreToolUse\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const toolName = String(input?.tool_name || input?.toolCall?.name || "");
  if (!GUARDED_TOOLS.has(toolName.toLowerCase())) {
    log(`PreToolUse ${toolName || "(\u672A\u77E5\u5DE5\u5177)"}: \u975E Bash/PowerShell/run_command\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const toolInput = input?.tool_input || input?.toolCall?.args;
  const command = commandOf(toolInput, toolName);
  if (!command.trim()) {
    log(`${toolName}: \u65E0\u547D\u4EE4\u5185\u5BB9\uFF0C\u653E\u884C`);
    return allowPayload();
  }
  const started = performance.now();
  const cwd = input?.cwd || options.root || process2.cwd();
  const verdict = inspect(command, cwd);
  const host = isAntigravity ? "antigravity" : isCodex ? "codex" : void 0;
  if (!verdict) {
    log(`${toolName}: \u547D\u4EE4\u5B89\u5168\uFF0C\u653E\u884C`);
    recordTrace({ plugin: "craft-super-code", cmd: "bash-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: cwd, metrics: { decision: "allow", tool: toolName.toLowerCase() } }, { env });
    return allowPayload();
  }
  if (verdict.level === "ask" && mode === "deny-only") {
    log(`SC_BASH_GUARD=deny-only\uFF1Aask \u964D\u7EA7\u653E\u884C\uFF08${verdict.reason}\uFF09`);
    recordTrace({ plugin: "craft-super-code", cmd: "bash-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: cwd, metrics: { decision: "allow_deny_only", tool: toolName.toLowerCase() } }, { env });
    return allowPayload();
  }
  const snippet = truncate(command.replace(/\s+/g, " ").trim(), 200);
  const label = verdict.level === "deny" ? "\u5DF2\u62D2\u7EDD\u9AD8\u5371\u547D\u4EE4" : "\u7834\u574F\u6027\u547D\u4EE4\u9700\u8981\u786E\u8BA4";
  const reason = `Super Code bash-guard: ${label}\uFF08${verdict.reason}\uFF09\u3002\u547D\u4EE4\uFF1A${snippet}` + (verdict.level === "deny" ? " \u5DF2\u963B\u65AD\uFF1B\u5982\u786E\u5C5E\u9700\u8981\uFF0C\u8BF7\u7F29\u5C0F\u5230\u5177\u4F53\u5B50\u76EE\u5F55\u5E76\u8BF4\u660E\u7406\u7531\u3002" : isCodex ? " Codex \u4E0D\u652F\u6301 PreToolUse ask \u5F39\u7A97\uFF0C\u5DF2\u6682\u7F13\u6267\u884C\uFF1B\u8BF7\u5148\u5411\u7528\u6237\u786E\u8BA4\u540E\u518D\u6267\u884C\u6216\u7F29\u5C0F\u8303\u56F4\u3002" : " \u8BF7\u786E\u8BA4\u662F\u5426\u771F\u7684\u6267\u884C\u3002");
  log(`${verdict.level.toUpperCase()} ${label}: ${verdict.reason} :: ${snippet}`);
  recordTrace({
    plugin: "craft-super-code",
    cmd: "bash-guard",
    host,
    outcome: verdict.level === "deny" ? "denied" : "asked",
    durationMs: performance.now() - started,
    repoRoot: cwd,
    metrics: { decision: isCodex && verdict.level === "ask" ? "deny" : verdict.level, tool: toolName.toLowerCase() }
  }, { env });
  if (isAntigravity) {
    return { decision: verdict.level, reason };
  }
  const permissionDecision = isCodex && verdict.level === "ask" ? "deny" : verdict.level;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision,
      permissionDecisionReason: reason
    }
  };
}
async function main() {
  let options;
  try {
    options = parseArgs(process2.argv);
  } catch (error) {
    log(error instanceof UsageError ? error.message : String(error));
    process2.exitCode = 2;
    return;
  }
  if (options.help) {
    printUsage();
    return;
  }
  try {
    const input = await readInput(options.payload);
    emit(decide(input || {}, { root: options.root, host: options.host }));
  } catch (error) {
    log(`hook \u9519\u8BEF\uFF0Cfail-open: ${error && error.message ? error.message : error}`);
    emit(options.host === "antigravity" ? {} : { continue: true });
  }
}
main();
