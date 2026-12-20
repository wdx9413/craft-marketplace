#!/usr/bin/env node

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

// craft-super-code/scripts/lib/continuity.mjs
import path3 from "node:path";
import fs3 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs2 from "node:fs";
import path2 from "node:path";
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
  const dir = path2.join(parent, name);
  if (create) fs2.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat = fs2.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs2.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs2.renameSync(temp, file);
}
var sensitive = (text2) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text2);

// craft-super-code/scripts/lib/continuity.mjs
var text = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var common = (root) => fs3.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load(dir) {
  const file = path3.join(dir, "worktrees.json");
  const stat = fs3.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs3.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function registry(root) {
  return load(storePath(root, false));
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path3.join(dir, "writer.lock");
  fs3.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 384 });
  try {
    const tasks = load(dir);
    const save = () => atomic(path3.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    fs3.unlinkSync(lock);
  }
}
function update(task, opts) {
  if (occupied(task, opts.owner)) throw Error(`Task occupied by another session until ${task.lease.until}`);
  if (opts.owner) task.lease = { key: ownerKey(opts.owner), host: text(opts.host || "cli"), until: new Date(Date.now() + 30 * 60 * 1e3).toISOString() };
  for (const key of ["progress", "next", "ticket", "topic"]) if (opts[key]) task[key] = text(opts[key]);
  if (opts.decision && !task.decisions.includes(text(opts.decision))) task.decisions.push(text(opts.decision));
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id) => /^[\w-]{1,80}$/u.test(id))])];
}
function ownerFor(input, env = process.env) {
  return env.SC_SESSION_ID || input?.session_id || input?.sessionId || input?.conversationId;
}
function checkOwner(root, owner, renew = false) {
  if (!fs3.existsSync(path3.join(root, ".git"))) return;
  const tasks = registry(root);
  if (!tasks.length) return;
  const task = active(tasks, branchOf(root));
  if (occupied(task, owner)) throw Error(`Worktree occupied by another session until ${task.lease.until}`);
  if (renew && owner && task && (!task.lease || Date.parse(task.lease.until) - Date.now() < 15 * 60 * 1e3)) {
    transaction(root, (rows) => update(active(rows, task.branch), { owner }));
  }
}

// craft-super-code/hooks/write-guard.mjs
import fs10 from "node:fs";
import path10 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path4.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID as randomUUID3 } from "node:crypto";
import fs5 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path5.join(os2.homedir(), ".craft-traces");
  const primaryDir = path5.resolve(rawPrimary.startsWith("~/") ? path5.join(os2.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path5.join(path5.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs5.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs5.rmSync(path5.join(dir, name), { force: true });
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
    fs5.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path5.join(dir, filename);
    const isNewFile = !fs5.existsSync(target);
    fs5.appendFileSync(target, `${line}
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
    eventId: randomUUID3(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path5.basename(path5.resolve(repoRoot)) : "(unknown)",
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
var TEST_OR_FIXTURE_RE = /(?:^|\/)(?:tests?|__tests__|fixtures?|mocks?|examples?|testdata)\/|(?:^|\/)test-[^/]+$|(?:\.test\.|\.spec\.|_test\.(?:go|py|ts|js)|Test\.(?:java|kt))$/iu;
var INLINE_EXEMPT_RE = /craft-sec-ok\s*:\s*\S.{3,}/iu;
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
function loadProjectSecurityRules(repoRoot) {
  if (!repoRoot) return [];
  const craftDir = path6.join(repoRoot, ".craft");
  if (!isNonSymlinkDir(craftDir)) return [];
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
  const parsed = [];
  for (const file of candidateFiles) {
    const raw = fs6.readFileSync(file, "utf8");
    const blocks = raw.split(/\n(?=---\s*\n\s*name\s*:)/u);
    for (const block of blocks) {
      const m = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/u.exec(block.trim());
      if (!m) continue;
      const fm = m[1];
      const body = m[2].trim();
      const field = (key) => {
        const rx = new RegExp(`^${key}\\s*:\\s*(.+)$`, "mu");
        const hit = rx.exec(fm);
        return hit ? hit[1].trim().replace(/^["']|["']$/gu, "") : "";
      };
      const enabled = field("enabled");
      if (enabled && enabled.toLowerCase() === "false") continue;
      const name = field("name") || path6.basename(file, ".md");
      const pattern = field("pattern");
      if (!pattern) continue;
      let regex;
      try {
        regex = new RegExp(pattern, "u");
      } catch {
        continue;
      }
      const pathPattern = field("path_pattern");
      let pathRegex = null;
      if (pathPattern) {
        try {
          pathRegex = new RegExp(pathPattern, "u");
        } catch {
          pathRegex = null;
        }
      }
      const action = field("action").toLowerCase() === "warn" ? "warn" : "block";
      const severity = (field("severity") || "HIGH").toUpperCase();
      parsed.push({
        id: 0,
        ruleName: `custom:${name}`,
        category: field("category") || "custom-policy",
        cwe: field("cwe") || "CWE-20",
        severity,
        action,
        pathFilter: pathRegex ? (p) => pathRegex.test(p) : () => true,
        regex,
        fixHint: body || `\u547D\u4E2D\u81EA\u5B9A\u4E49\u5B89\u5168\u89C4\u5219 ${name}\uFF0C\u8BF7\u6309\u9879\u76EE\u5B89\u5168\u89C4\u8303\u4FEE\u590D\u3002`
      });
    }
  }
  return parsed;
}
function lineNumberAt(content, index) {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}
function isLineExempt(lines, lineNo) {
  const cur = lines[lineNo - 1] || "";
  const prev = lineNo >= 2 ? lines[lineNo - 2] || "" : "";
  return INLINE_EXEMPT_RE.test(cur) || INLINE_EXEMPT_RE.test(prev);
}
function scanContentForSecurity(relPath, content, options = {}) {
  const normalizedPath = String(relPath || "").replace(/\\/gu, "/");
  if (!normalizedPath || typeof content !== "string" || !content.trim()) return [];
  if (!options.includeTests && TEST_OR_FIXTURE_RE.test(normalizedPath)) return [];
  const customRules = options.customRules ?? loadProjectSecurityRules(options.repoRoot);
  const rules = [...BUILTIN_SECURITY_PATTERNS, ...customRules];
  const lines = content.split(/\r?\n/u);
  const findings = [];
  for (const rule of rules) {
    if (rule.pathFilter && !rule.pathFilter(normalizedPath)) continue;
    const globalRe = new RegExp(rule.regex.source, rule.regex.flags.includes("g") ? rule.regex.flags : `${rule.regex.flags}g`);
    let match;
    while ((match = globalRe.exec(content)) !== null) {
      const line = lineNumberAt(content, match.index);
      const rawLine = lines[line - 1] || "";
      if (!isLineExempt(lines, line) && !(rule.excludeLineRe && rule.excludeLineRe.test(rawLine))) {
        findings.push({
          ruleId: rule.id,
          ruleName: rule.ruleName,
          category: rule.category,
          cwe: rule.cwe,
          severity: rule.severity,
          action: rule.action,
          file: normalizedPath,
          line,
          snippet: rawLine.trim().slice(0, 180),
          fixHint: rule.fixHint
        });
      }
      if (match[0].length === 0) globalRe.lastIndex += 1;
    }
  }
  return findings;
}

// craft-super-code/scripts/ddl-check.mjs
import fs7 from "node:fs";
import path7 from "node:path";
import { spawnSync as spawnSync2 } from "node:child_process";
import { fileURLToPath } from "node:url";
var UsageError = class extends Error {
};
var IoError = class extends Error {
};
var SKIP_DIRS = /* @__PURE__ */ new Set([".git", "node_modules", ".super-code"]);
var RESERVED_WORDS = new Set(
  "select from where group order table index key primary unique foreign constraint default null not and or in is like join on using limit offset insert update delete create alter drop values into set as by having union distinct case when then else end exists between desc asc range rank rows row system window add all any column database describe grant revoke lock mode modify references rename replace schema share show signal start trigger truncate under user variable view with interval current_date current_time current_timestamp if elseif while repeat loop leave iterate call return declare cursor condition handler exit partition over recursive lateral read write keys match regexp rlike div mod unsigned zerofill integer int bigint smallint tinyint mediumint decimal numeric float double real char varchar binary varbinary blob text json date time timestamp datetime year enum bit boolean bool true false outer inner left right cross natural straight_join force ignore high_priority low_priority delayed quick explain analyze optimize repair check checksum load data infile outfile lines terminated enclosed escaped starting fields dumpfile soname sql_calc_found_rows sql_no_cache sql_cache sql_small_result sql_big_result sql_buffer_result deterministic reads modifies contains sql security definer invoker algorithm merge undefined temptable start transaction commit rollback savepoint release isolation level serializable repeatable read committed uncommitted consistent snapshot master_bind master_ssl_verify_server_cert offline online".split(/\s+/)
);
var NULLABLE_TYPES = /* @__PURE__ */ new Set([
  "json",
  "tinytext",
  "text",
  "mediumtext",
  "longtext",
  "tinyblob",
  "blob",
  "mediumblob",
  "longblob"
]);
var BIGINT_ID_NAMES = /* @__PURE__ */ new Set(["cfrnid", "uid", "duid"]);
var INT_ID_NAMES = /* @__PURE__ */ new Set(["funds_channl_id", "funds_source_id", "product_id"]);
function isRegularNonSymlink(filePath) {
  try {
    const st = fs7.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function loadDdlRulesOverlay(root) {
  const extraReserved = new Set(RESERVED_WORDS);
  const extraBigint = new Set(BIGINT_ID_NAMES);
  const extraInt = new Set(INT_ID_NAMES);
  const extraPiiTerms = [];
  let tablePrefixRequired = null;
  const forbiddenPatterns = [];
  for (const name of ["ddl-rules.yaml", "ddl-rules.local.yaml"]) {
    const filePath = path7.join(path7.resolve(root), ".craft", name);
    if (!isRegularNonSymlink(filePath)) continue;
    let parsed;
    try {
      parsed = parseSimpleYaml(fs7.readFileSync(filePath, "utf8"));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    if (Array.isArray(parsed.extraReservedWords)) {
      for (const w of parsed.extraReservedWords) if (typeof w === "string" && w.trim()) extraReserved.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraBigintIdNames)) {
      for (const w of parsed.extraBigintIdNames) if (typeof w === "string" && w.trim()) extraBigint.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraIntIdNames)) {
      for (const w of parsed.extraIntIdNames) if (typeof w === "string" && w.trim()) extraInt.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraPiiColumns)) {
      for (const w of parsed.extraPiiColumns) if (typeof w === "string" && w.trim()) extraPiiTerms.push(w.trim());
    }
    if (typeof parsed.tablePrefixRequired === "string" && parsed.tablePrefixRequired.trim()) {
      tablePrefixRequired = parsed.tablePrefixRequired.trim();
    }
    if (parsed.forbiddenPatterns && typeof parsed.forbiddenPatterns === "object" && !Array.isArray(parsed.forbiddenPatterns)) {
      for (const [ruleKey, spec] of Object.entries(parsed.forbiddenPatterns)) {
        if (!spec || typeof spec !== "object" || typeof spec.pattern !== "string") continue;
        try {
          forbiddenPatterns.push({
            rule: `custom.${ruleKey}`,
            severity: spec.severity === "warning" ? "warning" : "error",
            regex: new RegExp(spec.pattern, "iu"),
            message: typeof spec.message === "string" && spec.message.trim() ? spec.message.trim() : `\u547D\u4E2D\u81EA\u5B9A\u4E49 DDL \u89C4\u5219 ${ruleKey}`
          });
        } catch {
        }
      }
    }
  }
  let extraPiiRe = null;
  if (extraPiiTerms.length > 0) {
    const escaped = extraPiiTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
    extraPiiRe = new RegExp(`(?:^|_)(?:${escaped.join("|")})(?:$|_)`, "iu");
  }
  let tablePrefixRe = null;
  if (tablePrefixRequired) {
    try {
      tablePrefixRe = tablePrefixRequired.startsWith("^") ? new RegExp(tablePrefixRequired, "u") : new RegExp(`^${tablePrefixRequired.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u");
    } catch {
      tablePrefixRe = null;
    }
  }
  return { extraReserved, extraBigint, extraInt, extraPiiRe, tablePrefixRequired, tablePrefixRe, forbiddenPatterns };
}
var IDENT = "`(?:[^`]|``)+`|[A-Za-z0-9_$]+";
var TABLE_NAME_RE = new RegExp(`^(${IDENT})(?:\\s*\\.\\s*(${IDENT}))?`);
var ALTER_TABLE_RE = new RegExp(
  `^\\s*ALTER\\s+TABLE\\s+(?:ONLINE\\s+|OFFLINE\\s+|IGNORE\\s+)*(${IDENT})(?:\\s*\\.\\s*(${IDENT}))?`,
  "i"
);
var CREATE_TABLE_PREFIX_RE = /^\s*CREATE\s+(TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i;
var FORBIDDEN_CREATE_RE = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:ALGORITHM\s*=\s*\w+|DEFINER\s*=\s*\S+|SQL\s+SECURITY\s+\w+)\s+)*(?:AGGREGATE\s+)?(TRIGGER|PROCEDURE|FUNCTION|VIEW|EVENT)\b/i;
var DROP_OBJECT_RE = /^\s*DROP\s+(?:TEMPORARY\s+)?(TABLE|VIEW|TRIGGER|PROCEDURE|FUNCTION|DATABASE|SCHEMA|EVENT)\b/i;
var ATTR_RE = /\b(NOT\s+NULL|NULL|DEFAULT|COMMENT|AUTO_INCREMENT|PRIMARY\s+KEY|UNIQUE|KEY|COLLATE|CHARACTER\s+SET|CHARSET|GENERATED|ON\s+UPDATE|REFERENCES|CHECK|INVISIBLE|VISIBLE|SRID|COLUMN_FORMAT|STORAGE)\b/i;
var DEFAULT_CLAUSE_RE = /\bDEFAULT\s+(?:\([^)]*\)|NULL\b|'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"|[A-Za-z0-9_.+\-]+)/gi;
function log(message) {
  process.stderr.write(`[super-code ddl-check] ${message}
`);
}
function usage() {
  return `ddl-check.mjs \u2014 MySQL DDL \u89C4\u8303\u626B\u63CF\u5668\uFF08\u9759\u6001\u5206\u6790\uFF0C\u4E0D\u8FDE\u6570\u636E\u5E93\uFF09

\u7528\u6CD5\uFF1A
  node scripts/ddl-check.mjs (--files a.sql[,b.sql] | --staged | --base REF | --range A..B | --all)
                              [--root DIR] [--strict] [--json] [--help]

\u9009\u62E9\u5668\uFF08\u81F3\u5C11\u7ED9\u4E00\u4E2A\uFF09\uFF1A
  --files a.sql,b.sql  \u6307\u5B9A\u6587\u4EF6\uFF08\u53EF\u91CD\u590D\uFF1B\u76F8\u5BF9 --root \u89E3\u6790\uFF09
  --staged             \u68C0\u67E5\u6682\u5B58\u533A\u65B0\u589E/\u4FEE\u6539\u7684 SQL\uFF08git diff --cached\uFF09
  --base REF           \u68C0\u67E5\u5DE5\u4F5C\u533A\u76F8\u5BF9 REF \u7684\u65B0\u589E/\u4FEE\u6539 SQL
  --range A..B         \u68C0\u67E5 A..B \u4E4B\u95F4\u7684\u65B0\u589E/\u4FEE\u6539 SQL
  --all                \u9012\u5F52\u626B\u63CF --root \u4E0B\u6240\u6709 *.sql\uFF08\u8DF3\u8FC7 .git / node_modules / .super-code\uFF09

\u5176\u5B83\u9009\u9879\uFF1A
  --root DIR   \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --strict     warning \u4E5F\u89C6\u4E3A\u5931\u8D25\uFF08exit 1\uFF09
  --json       \u4EC5\u8F93\u51FA\u5355\u884C JSON\uFF1A{ok, files, violations:[{file,line,rule,severity,message}]}
  --help       \u663E\u793A\u672C\u5E2E\u52A9

\u89C4\u5219 id\uFF08severity\uFF09\uFF1A
  object.forbidden(error/warning)  \u7981\u7528\u89E6\u53D1\u5668\u3001\u5B58\u50A8\u8FC7\u7A0B\u3001\u51FD\u6570\u3001\u89C6\u56FE\uFF08DROP TABLE \u4E3A warning\uFF09
  table.engine / table.charset / table.comment / table.primary-key / table.foreign-key / table.name
  column.not-null / column.nullable-type / column.comment / column.name
  index.name / convention.type / time.datetime(warning) / ddl.one-per-table

\u9000\u51FA\u7801\uFF1A0 \u901A\u8FC7\uFF0C1 \u6709 error\uFF08--strict \u65F6 warning \u4E5F\u7B97\uFF09\uFF0C2 \u7528\u6CD5/IO/git \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  const args = {
    root: process.cwd(),
    files: [],
    staged: false,
    base: null,
    range: null,
    all: false,
    strict: false,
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
      case "--files": {
        const value = argv[++i];
        if (!value) throw new UsageError("--files \u9700\u8981\u4E00\u4E2A\u503C");
        for (const part of value.split(",")) {
          if (part.trim()) args.files.push(part.trim());
        }
        break;
      }
      case "--staged":
        args.staged = true;
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A ref");
        break;
      case "--range": {
        const value = argv[++i];
        if (!value) throw new UsageError("--range \u9700\u8981\u4E00\u4E2A A..B \u8303\u56F4");
        args.range = value;
        break;
      }
      case "--all":
        args.all = true;
        break;
      case "--strict":
        args.strict = true;
        break;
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
function countNewlines(text2) {
  let count = 0;
  for (let i = 0; i < text2.length; i += 1) if (text2[i] === "\n") count += 1;
  return count;
}
function stripComments(text2) {
  const out = [];
  const n = text2.length;
  let i = 0;
  let quote = null;
  while (i < n) {
    const ch = text2[i];
    const next = text2[i + 1];
    if (quote) {
      out.push(ch);
      if (ch === "\\" && quote !== "`") {
        if (i + 1 < n) {
          out.push(next);
          i += 2;
          continue;
        }
      } else if (ch === quote) {
        if (next === quote) {
          out.push(next);
          i += 2;
          continue;
        }
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      const after = text2[i + 2];
      if (after === void 0 || /\s/.test(after)) {
        while (i < n && text2[i] !== "\n") {
          out.push(" ");
          i += 1;
        }
        continue;
      }
    }
    if (ch === "#") {
      while (i < n && text2[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < n && !(text2[i] === "*" && text2[i + 1] === "/")) {
        out.push(text2[i] === "\n" ? "\n" : " ");
        i += 1;
      }
      if (i < n) {
        out.push(" ", " ");
        i += 2;
      }
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}
function makeStatement(text2, start, end) {
  const raw = text2.slice(start, end);
  const first = raw.search(/\S/);
  if (first === -1) return null;
  const startLine = 1 + countNewlines(text2.slice(0, start + first));
  return { text: raw, startLine };
}
function splitStatements(text2) {
  const statements = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text2.length; i += 1) {
    const ch = text2[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text2[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) {
      const statement = makeStatement(text2, start, i);
      if (statement) statements.push(statement);
      start = i + 1;
    }
  }
  const last = makeStatement(text2, start, text2.length);
  if (last) statements.push(last);
  return statements;
}
function findMatchingParen(text2, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text2.length; i += 1) {
    const ch = text2[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text2[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function splitTopLevel(text2) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text2.length; i += 1) {
    const ch = text2[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text2[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push({ text: text2.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  parts.push({ text: text2.slice(start), offset: start });
  return parts.filter((part) => part.text.trim());
}
function lineAt(statement, index) {
  const clamped = Math.max(0, Math.min(index, statement.text.length));
  return statement.startLine + countNewlines(statement.text.slice(0, clamped));
}
function unquoteIdent(value) {
  const s = String(value).trim();
  if (s.length >= 2 && s.startsWith("`") && s.endsWith("`")) return s.slice(1, -1).replace(/``/g, "`");
  return s;
}
function addViolation(ctx, file, line, rule, severity, message) {
  ctx.violations.push({
    file: displayPath(ctx.root, file),
    line: Math.max(1, Number(line) || 1),
    rule,
    severity,
    message
  });
}
function displayPath(root, absPath) {
  const rel = path7.relative(root, absPath);
  if (rel && !rel.startsWith("..") && !path7.isAbsolute(rel)) return rel.split(path7.sep).join("/");
  return absPath.split(path7.sep).join("/");
}
var PII_COLUMN_RE = /(?:^|_)(?:phone|mobile|tel|telephone|id_card|idcard|id_no|identity_no|passport|driver_license|work_card|badge_no|social_security|residence_permit|credit_no|bank_card|card_no|email)(?:$|_)/i;
var PII_SAFE_SUFFIX_RE = /(?:_enc|_encrypted|_cipher|_hash|_mask|_digest|_hmac)$/i;
var PII_SAFE_COMMENT_RE = /加密|密文|脱敏|哈希|hash|cipher|encrypt|mask|公司邮箱|corp/i;
var CREATE_INDEX_RE = /^\s*CREATE\s+(?:(?:UNIQUE|FULLTEXT|SPATIAL)\s+)?INDEX\b/i;
var SET_AUTOCOMMIT_ZERO_RE = /^\s*SET\s+(?:(?:SESSION|GLOBAL|@@)\s*)?autocommit\s*=\s*(?:0|OFF|FALSE)\b/i;
var REPLACE_INTO_RE = /^\s*REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?INTO\b/i;
var DELETE_OR_UPDATE_RE = /^\s*(DELETE\s+FROM|UPDATE)\b/i;
function checkForbiddenObject(statement, file, ctx) {
  const create = statement.text.match(FORBIDDEN_CREATE_RE);
  if (create) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "object.forbidden",
      "error",
      `\u7981\u7528\u7684\u6570\u636E\u5E93\u5BF9\u8C61\uFF1ACREATE ${create[1].toUpperCase()}\uFF08\u7981\u7528\u89E6\u53D1\u5668\u3001\u5B58\u50A8\u8FC7\u7A0B\u3001\u51FD\u6570\u3001\u89C6\u56FE\u3001\u4E8B\u4EF6\uFF09`
    );
  }
  if (CREATE_INDEX_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "index.create-syntax",
      "error",
      "DDL \u5DE5\u5355\u4E0D\u652F\u6301 CREATE INDEX \u8BED\u6CD5\uFF0C\u8BF7\u6539\u7528 ALTER TABLE <\u8868\u540D> ADD [UNIQUE] INDEX <\u7D22\u5F15\u540D> (...)"
    );
  }
  if (SET_AUTOCOMMIT_ZERO_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dbproxy.autocommit",
      "error",
      "DBProxy \u89C4\u8303\u7981\u6B62\u4F7F\u7528 SET autocommit=0 \u5F00\u542F\u4E8B\u52A1\uFF0C\u8BF7\u6539\u7528 START TRANSACTION / BEGIN \u4E0E COMMIT / ROLLBACK"
    );
  }
  if (REPLACE_INTO_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dml.replace-into",
      "warning",
      "REPLACE INTO \u9501\u7C92\u5EA6\u5927\u4E14\u6613\u5F15\u53D1\u6B7B\u9501/\u4E3B\u4ECE\u5EF6\u8FDF\uFF0C\u8BF7\u6539\u7528 INSERT / UPDATE \u6216 INSERT ... ON DUPLICATE KEY UPDATE"
    );
  }
  const dmlMatch = statement.text.match(DELETE_OR_UPDATE_RE);
  if (dmlMatch && !/\bWHERE\b/i.test(stripStringLiterals(statement.text))) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dml.missing-where",
      "error",
      `${dmlMatch[1].toUpperCase()} \u5FC5\u987B\u643A\u5E26\u660E\u786E\u7684 WHERE \u6761\u4EF6`
    );
  }
  const drop = statement.text.match(DROP_OBJECT_RE);
  if (drop) {
    const kind = drop[1].toUpperCase();
    const severity = kind === "TABLE" ? "warning" : "error";
    addViolation(
      ctx,
      file,
      statement.startLine,
      "object.forbidden",
      severity,
      kind === "TABLE" ? "DROP TABLE \u5C5E\u4E8E\u7834\u574F\u6027\u64CD\u4F5C\uFF0C\u8BC4\u5BA1\u65F6\u987B\u786E\u8BA4\u5907\u4EFD\u4E0E\u56DE\u6EDA\u8DEF\u5F84" : `\u7981\u7528\u7684\u6570\u636E\u5E93\u5BF9\u8C61\uFF1ADROP ${kind}`
    );
  }
  if (ctx.custom?.forbiddenPatterns?.length) {
    for (const rule of ctx.custom.forbiddenPatterns) {
      if (rule.regex.test(statement.text)) {
        addViolation(ctx, file, statement.startLine, rule.rule, rule.severity, rule.message);
      }
    }
  }
}
function stripStringLiterals(text2) {
  const out = [];
  let quote = null;
  for (let i = 0; i < text2.length; i += 1) {
    const ch = text2[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") {
        out.push(" ", " ");
        i += 1;
        continue;
      }
      if (ch === quote) {
        if (text2[i + 1] === quote) {
          out.push(" ", " ");
          i += 1;
          continue;
        }
        quote = null;
      }
      out.push(ch === "\n" ? "\n" : " ");
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out.push(" ");
      continue;
    }
    out.push(ch);
  }
  return out.join("");
}
function parseColumn(itemText) {
  const m = itemText.match(/^\s*(`(?:[^`]|``)+`|[A-Za-z0-9_$]+)\s+([\s\S]*)$/);
  if (!m) return null;
  const name = unquoteIdent(m[1]);
  const rest = m[2];
  const attrMatch = stripStringLiterals(rest).match(ATTR_RE);
  const typeText = (attrMatch ? rest.slice(0, attrMatch.index) : rest).trim().replace(/\s+/g, " ");
  const attrs = attrMatch ? rest.slice(attrMatch.index) : "";
  const attrText = attrMatch ? stripStringLiterals(attrs) : "";
  const attrNoDefault = attrText.replace(DEFAULT_CLAUSE_RE, "");
  const baseType = (typeText.match(/^[A-Za-z]+/) || [""])[0].toLowerCase();
  return {
    name,
    typeText,
    baseType,
    attrs,
    attrText,
    attrNoDefault,
    hasUnsigned: /\bunsigned\b/i.test(typeText)
  };
}
function checkColumn(col, line, file, ctx, options = {}) {
  const { name, typeText, baseType, attrs, attrText, attrNoDefault, hasUnsigned } = col;
  const includeTimeWarning = options.includeTimeWarning !== false;
  const hasNotNull = /\bNOT\s+NULL\b/i.test(attrText);
  const hasExplicitNull = !hasNotNull && /\bNULL\b/i.test(attrNoDefault);
  const hasDefault = /\bDEFAULT\b/i.test(attrText);
  const hasComment = /\bCOMMENT\s*=?\s*['"]/i.test(attrs);
  if (NULLABLE_TYPES.has(baseType)) {
    const problems = [];
    if (hasNotNull) problems.push("\u5199\u4E86 NOT NULL");
    if (hasDefault) problems.push("\u5199\u4E86 DEFAULT");
    if (!hasExplicitNull) problems.push("\u7F3A\u5C11\u663E\u5F0F NULL");
    if (problems.length > 0) {
      addViolation(
        ctx,
        file,
        line,
        "column.nullable-type",
        "error",
        `\u5217 ${name} \u4E3A ${baseType.toUpperCase()} \u7C7B\u578B\uFF0C\u5FC5\u987B\u663E\u5F0F NULL \u4E14\u4E0D\u5F97\u6709 DEFAULT\uFF08${problems.join("\u3001")}\uFF09`
      );
    }
  } else if (!hasNotNull && !hasExplicitNull) {
    addViolation(ctx, file, line, "column.not-null", "error", `\u5217 ${name} \u5FC5\u987B\u663E\u5F0F\u58F0\u660E NOT NULL`);
  }
  if (!hasComment) {
    addViolation(ctx, file, line, "column.comment", "error", `\u5217 ${name} \u7F3A\u5C11 COMMENT \u8BF4\u660E\u4E1A\u52A1\u542B\u4E49`);
  }
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    addViolation(
      ctx,
      file,
      line,
      "column.name",
      "error",
      `\u5217\u540D ${name} \u5FC5\u987B\u4E3A\u5C0F\u5199\u4E0B\u5212\u7EBF\uFF08^[a-z][a-z0-9_]*$\uFF09`
    );
  }
  const reservedWords = ctx.custom?.extraReserved ?? RESERVED_WORDS;
  const bigintIds = ctx.custom?.extraBigint ?? BIGINT_ID_NAMES;
  const intIds = ctx.custom?.extraInt ?? INT_ID_NAMES;
  if (reservedWords.has(name.toLowerCase())) {
    addViolation(ctx, file, line, "column.name", "error", `\u5217\u540D ${name} \u547D\u4E2D MySQL \u4FDD\u7559\u5B57`);
  }
  if (bigintIds.has(name.toLowerCase()) && (baseType !== "bigint" || !hasUnsigned)) {
    addViolation(
      ctx,
      file,
      line,
      "convention.type",
      "error",
      `\u5217 ${name} \u5FC5\u987B\u4E3A BIGINT UNSIGNED\uFF0C\u5B9E\u9645\u4E3A ${typeText || "(\u7F3A\u5C11\u7C7B\u578B)"}`
    );
  }
  if (intIds.has(name.toLowerCase()) && (!["int", "integer"].includes(baseType) || !hasUnsigned)) {
    addViolation(
      ctx,
      file,
      line,
      "convention.type",
      "error",
      `\u5217 ${name} \u5FC5\u987B\u4E3A INT UNSIGNED\uFF0C\u5B9E\u9645\u4E3A ${typeText || "(\u7F3A\u5C11\u7C7B\u578B)"}`
    );
  }
  if (includeTimeWarning && baseType === "timestamp") {
    addViolation(
      ctx,
      file,
      line,
      "time.datetime",
      "warning",
      `\u5217 ${name} \u4F7F\u7528 TIMESTAMP\uFF08\u4E0A\u9650 2038-01-19\uFF09\uFF0C\u65F6\u95F4\u5217\u4F18\u5148\u7528 DATETIME`
    );
  }
  const isPiiCol = PII_COLUMN_RE.test(name) || Boolean(ctx.custom?.extraPiiRe?.test(name));
  if (isPiiCol && !PII_SAFE_SUFFIX_RE.test(name) && !PII_SAFE_COMMENT_RE.test(attrs)) {
    addViolation(
      ctx,
      file,
      line,
      "column.pii-encryption",
      "warning",
      `\u5217 ${name} \u7591\u4F3C\u654F\u611F PII \u4E2A\u4EBA\u8EAB\u4EFD\u4FE1\u606F\uFF0C\u6309\u6570\u636E\u5B89\u5168\u89C4\u8303\u65B0\u5EFA\u8868\u987B\u5B57\u6BB5\u7EA7\u52A0\u5BC6\u5B58\u50A8\uFF08\u82E5\u5DF2\u52A0\u5BC6\u8BF7\u5728\u5217\u540D\u52A0 _enc/_cipher \u6216\u5728 COMMENT \u5199\u660E\u52A0\u5BC6\u65B9\u5F0F\uFF09`
    );
  }
}
function extractIndexColumns(text2) {
  const open = text2.indexOf("(");
  if (open === -1) return [];
  const close = findMatchingParen(text2, open);
  if (close === -1) return [];
  return splitTopLevel(text2.slice(open + 1, close)).map((part) => {
    const m = part.text.trim().match(/^`?([A-Za-z0-9_$]+)`?\s*(?:\(\s*\d+\s*\))?(?:\s+(?:ASC|DESC))?$/i);
    return m ? m[1] : null;
  }).filter(Boolean);
}
function parseIndex(itemText) {
  const m = itemText.match(
    /^\s*(?:(UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:KEY|INDEX)?\s*(?:USING\s+[A-Za-z]+\s*)?((?!USING\b)(?:`(?:[^`]|``)+`|[A-Za-z0-9_$]+))?\s*(?:USING\s+[A-Za-z]+\s*)?\(/i
  );
  if (!m) return null;
  const kind = m[1] ? m[1].toUpperCase() : "KEY";
  const name = m[2] ? unquoteIdent(m[2]) : null;
  const columns = extractIndexColumns(itemText.slice(m.index + m[0].length - 1));
  return { kind, name, columns };
}
function nameContainsColumns(name, columns) {
  const lower = name.toLowerCase();
  let pos = 0;
  for (const column of columns) {
    const idx = lower.indexOf(column.toLowerCase(), pos);
    if (idx === -1) return false;
    pos = idx + column.length;
  }
  return true;
}
function checkIndex(itemText, line, file, ctx) {
  const index = parseIndex(itemText);
  if (!index) return;
  const { kind, name, columns } = index;
  if (!name) {
    addViolation(ctx, file, line, "index.name", "error", "\u7D22\u5F15\u5FC5\u987B\u547D\u540D");
    return;
  }
  if (kind === "UNIQUE" && !/^uniq_/.test(name)) {
    addViolation(ctx, file, line, "index.name", "error", `\u552F\u4E00\u7D22\u5F15 ${name} \u5FC5\u987B\u4EE5 uniq_ \u5F00\u5934`);
  } else if (kind === "KEY" && !/^idx_/.test(name)) {
    addViolation(ctx, file, line, "index.name", "error", `\u666E\u901A\u7D22\u5F15 ${name} \u5FC5\u987B\u4EE5 idx_ \u5F00\u5934`);
  }
  if (columns.length >= 2 && kind !== "FULLTEXT" && kind !== "SPATIAL" && !nameContainsColumns(name, columns)) {
    addViolation(
      ctx,
      file,
      line,
      "index.name",
      "warning",
      `\u8054\u5408\u7D22\u5F15 ${name} \u7684\u540D\u79F0\u5E94\u5305\u542B\u5404\u5217\u540D\uFF08\u6309\u5217\u987A\u5E8F\uFF09\uFF1A${columns.join(", ")}`
    );
  }
}
function checkTableOptions(statement, file, ctx, tableName, tail, tailOffset) {
  const line = lineAt(statement, tailOffset);
  const code = stripStringLiterals(tail);
  if (!/\bENGINE\s*=?\s*InnoDB\b/i.test(code)) {
    const actual = (code.match(/\bENGINE\s*=?\s*([A-Za-z0-9_]+)/i) || [])[1];
    addViolation(
      ctx,
      file,
      line,
      "table.engine",
      "error",
      actual ? `CREATE TABLE ${tableName} \u5FC5\u987B\u4F7F\u7528 ENGINE=InnoDB\uFF0C\u5B9E\u9645\u4E3A ${actual}` : `CREATE TABLE ${tableName} \u7F3A\u5C11 ENGINE=InnoDB`
    );
  }
  const charsetMatches = [
    ...code.matchAll(/\b(?:DEFAULT\s+)?(?:CHARSET|CHARACTER\s+SET)\s*=?\s*([A-Za-z0-9_]+)/gi)
  ];
  if (charsetMatches.length === 0) {
    addViolation(ctx, file, line, "table.charset", "error", `CREATE TABLE ${tableName} \u7F3A\u5C11 DEFAULT CHARSET=utf8mb4`);
  } else {
    const bad = charsetMatches.map((m) => m[1]).find((value) => value.toLowerCase() !== "utf8mb4");
    if (bad) {
      addViolation(
        ctx,
        file,
        line,
        "table.charset",
        "error",
        `CREATE TABLE ${tableName} \u5B57\u7B26\u96C6\u5FC5\u987B\u4E3A utf8mb4\uFF0C\u5B9E\u9645\u4E3A ${bad}`
      );
    }
  }
  if (!/\bCOMMENT\s*=?\s*['"]/i.test(tail)) {
    addViolation(ctx, file, line, "table.comment", "error", `CREATE TABLE ${tableName} \u7F3A\u5C11\u8868\u7EA7 COMMENT`);
  }
}
function checkPrimaryKey(pkSeen, pkColumns, columns, statement, file, ctx) {
  const expected = "\u5355\u5217 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT";
  if (!pkSeen || pkColumns.length === 0) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `CREATE TABLE \u7F3A\u5C11 PRIMARY KEY\uFF08\u65B0\u8868\u4E3B\u952E\u7EA6\u5B9A\uFF1A${expected}\uFF09`
    );
    return;
  }
  const unique = [...new Set(pkColumns)];
  if (unique.length !== pkColumns.length) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      "PRIMARY KEY \u91CD\u590D\u5B9A\u4E49\uFF08\u540C\u4E00\u5217\u65E2\u5199\u4E86\u5217\u7EA7\u53C8\u5199\u4E86\u8868\u7EA7\u4E3B\u952E\uFF09"
    );
    return;
  }
  if (unique.length > 1) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u590D\u5408\u4E3B\u952E\uFF08${unique.join(", ")}\uFF09\u4E0D\u7B26\u5408\u65B0\u8868\u4E3B\u952E\u7EA6\u5B9A\uFF1A${expected}`
    );
    return;
  }
  const name = unique[0];
  const column = columns.find((col) => col.name === name);
  if (!column) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u4E3B\u952E\u5217 ${name} \u672A\u627E\u5230\u5217\u5B9A\u4E49\uFF0C\u65E0\u6CD5\u786E\u8BA4 ${expected}`
    );
    return;
  }
  const problems = [];
  if (column.baseType !== "bigint") problems.push(`\u7C7B\u578B\u5E94\u4E3A BIGINT\uFF08\u5B9E\u9645 ${column.typeText || "\u672A\u77E5"}\uFF09`);
  if (!column.hasUnsigned) problems.push("\u7F3A\u5C11 UNSIGNED");
  if (!/\bNOT\s+NULL\b/i.test(column.attrText)) problems.push("\u7F3A\u5C11 NOT NULL");
  if (!/\bAUTO_INCREMENT\b/i.test(column.attrText)) problems.push("\u7F3A\u5C11 AUTO_INCREMENT");
  if (problems.length > 0) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u4E3B\u952E\u5217 ${name} \u5FC5\u987B\u4E3A ${expected}\uFF08${problems.join("\uFF1B")}\uFF09`
    );
  }
}
function checkCreateTable(statement, file, ctx) {
  const text2 = statement.text;
  const prefix = text2.match(CREATE_TABLE_PREFIX_RE);
  if (!prefix) return;
  const temporary = Boolean(prefix[1]);
  const rest = text2.slice(prefix[0].length);
  const nameMatch = rest.match(TABLE_NAME_RE);
  if (!nameMatch) return;
  const tableName = unquoteIdent(nameMatch[2] || nameMatch[1]);
  if (!/^[a-z][a-z0-9_]*$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.name",
      "error",
      `\u8868\u540D ${tableName} \u5FC5\u987B\u4E3A\u5C0F\u5199\u4E0B\u5212\u7EBF\uFF08^[a-z][a-z0-9_]*$\uFF09`
    );
  }
  if (temporary && !/^temp_/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.name",
      "error",
      `\u4E34\u65F6\u8868 ${tableName} \u5FC5\u987B\u4EE5 temp_ \u5F00\u5934`
    );
  }
  if (!temporary && ctx.custom?.tablePrefixRe && !ctx.custom.tablePrefixRe.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.prefix-custom",
      "error",
      `\u8868\u540D ${tableName} \u4E0D\u7B26\u5408\u9879\u76EE\u81EA\u5B9A\u4E49\u8868\u524D\u7F00\u89C4\u8303\uFF08${ctx.custom.tablePrefixRequired}\uFF09`
    );
  }
  if (/_\d+_\d+$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.sharding",
      "error",
      `\u8868\u540D ${tableName} \u5C5E\u4E8E\u591A\u7EA7\u5206\u8868\u683C\u5F0F\uFF08\u8868\u540D_xx_xx\uFF09\uFF0C\u6570\u636E\u94FE\u8DEF\u89C4\u8303\u7981\u6B62\u591A\u7EA7\u5206\u8868`
    );
  } else if (/_0\d+$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.sharding",
      "error",
      `\u5206\u8868 ${tableName} \u5E8F\u53F7\u7981\u6B62\u524D\u5BFC\u8865\u96F6\uFF0C\u8BF7\u4F7F\u7528\u81EA\u7136\u6570\u547D\u540D\uFF08\u5982 _1 \u800C\u975E _01\uFF09`
    );
  }
  ctx.ddlRecords.push({ table: tableName.toLowerCase(), file, line: statement.startLine });
  const afterName = prefix[0].length + nameMatch[0].length;
  const open = text2.indexOf("(", afterName);
  if (open === -1) return;
  const close = findMatchingParen(text2, open);
  if (close === -1) return;
  const body = text2.slice(open + 1, close);
  const tail = text2.slice(close + 1);
  checkTableOptions(statement, file, ctx, tableName, tail, close + 1);
  const columns = [];
  const pkColumns = [];
  let pkSeen = false;
  for (const item of splitTopLevel(body)) {
    const line = lineAt(statement, open + 1 + item.offset);
    const itemText = item.text;
    const head = itemText.trim().toUpperCase();
    if (/^PRIMARY\s+KEY\b/.test(head)) {
      pkSeen = true;
      pkColumns.push(...extractIndexColumns(itemText));
      continue;
    }
    if (/^UNIQUE\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^(FULLTEXT|SPATIAL)\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^(KEY|INDEX)\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^CONSTRAINT\b/.test(head)) {
      if (/\bFOREIGN\s+KEY\b|\bREFERENCES\b/i.test(itemText)) {
        addViolation(
          ctx,
          file,
          line,
          "table.foreign-key",
          "error",
          "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1A\u8BF7\u53BB\u6389 FOREIGN KEY/REFERENCES\uFF0C\u7531\u5E94\u7528\u7EF4\u62A4\u5F15\u7528\u5B8C\u6574\u6027"
        );
      } else if (/\bPRIMARY\s+KEY\b/i.test(itemText)) {
        pkSeen = true;
        pkColumns.push(...extractIndexColumns(itemText));
      }
      continue;
    }
    if (/^FOREIGN\s+KEY\b/.test(head) || /^REFERENCES\b/.test(head)) {
      addViolation(
        ctx,
        file,
        line,
        "table.foreign-key",
        "error",
        "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1A\u8BF7\u53BB\u6389 FOREIGN KEY/REFERENCES\uFF0C\u7531\u5E94\u7528\u7EF4\u62A4\u5F15\u7528\u5B8C\u6574\u6027"
      );
      continue;
    }
    if (/^(CHECK|EXCLUDE|LIKE)\b/.test(head)) continue;
    const column = parseColumn(itemText);
    if (!column) continue;
    columns.push(column);
    checkColumn(column, line, file, ctx, { includeTimeWarning: true });
    if (/\bPRIMARY\s+KEY\b/i.test(column.attrText)) {
      pkSeen = true;
      pkColumns.push(column.name);
    }
    if (/\bREFERENCES\b/i.test(column.attrText)) {
      addViolation(
        ctx,
        file,
        line,
        "table.foreign-key",
        "error",
        `\u5217 ${column.name} \u4F7F\u7528\u4E86 REFERENCES\uFF0C\u7981\u7528\u7269\u7406\u5916\u952E`
      );
    }
  }
  checkPrimaryKey(pkSeen, pkColumns, columns, statement, file, ctx);
}
function checkAlterTable(statement, file, ctx) {
  const text2 = statement.text;
  const m = text2.match(ALTER_TABLE_RE);
  if (!m) return;
  const tableName = unquoteIdent(m[2] || m[1]);
  ctx.ddlRecords.push({ table: tableName.toLowerCase(), file, line: statement.startLine });
  if (/\bREFERENCES\b/i.test(text2) || /\bADD\b[\s\S]*?\bFOREIGN\s+KEY\b/i.test(text2)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.foreign-key",
      "error",
      "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1AALTER TABLE \u4E0D\u5F97\u65B0\u589E FOREIGN KEY/REFERENCES"
    );
  }
  const restStart = m[0].length;
  const rest = text2.slice(restStart);
  for (const item of splitTopLevel(rest)) {
    const addMatch = item.text.match(/^\s*ADD\s+([\s\S]*)$/i);
    if (!addMatch) continue;
    let inner = addMatch[1].trim();
    if (/^COLUMN\b/i.test(inner)) {
      inner = inner.replace(/^COLUMN\b\s*/i, "");
    } else if (/^(CONSTRAINT|FOREIGN|PRIMARY|UNIQUE|KEY|INDEX|FULLTEXT|SPATIAL|CHECK|PARTITION)\b/i.test(inner)) {
      continue;
    }
    const column = parseColumn(inner);
    if (!column) continue;
    const line = lineAt(statement, restStart + item.offset);
    checkColumn(column, line, file, ctx, { includeTimeWarning: false });
  }
}
function checkStatement(statement, file, ctx) {
  checkForbiddenObject(statement, file, ctx);
  if (/^\s*CREATE\s+(TEMPORARY\s+)?TABLE\b/i.test(statement.text)) {
    checkCreateTable(statement, file, ctx);
  } else if (/^\s*ALTER\s+TABLE\b/i.test(statement.text)) {
    checkAlterTable(statement, file, ctx);
  }
}
function checkOnePerTable(ctx) {
  const groups = /* @__PURE__ */ new Map();
  for (const record of ctx.ddlRecords) {
    if (!groups.has(record.table)) groups.set(record.table, []);
    groups.get(record.table).push(record);
  }
  for (const [table, records] of groups) {
    if (records.length <= 1) continue;
    const first = records[0];
    for (const record of records.slice(1)) {
      addViolation(
        ctx,
        record.file,
        record.line,
        "ddl.one-per-table",
        "error",
        `\u8868 ${table} \u5171\u6709 ${records.length} \u6761 DDL\uFF08\u9996\u4E2A\u4F4D\u4E8E ${displayPath(ctx.root, first.file)}:${first.line}\uFF09\uFF1B\u540C\u4E00\u4EA4\u4ED8\u9636\u6BB5\u6BCF\u5F20\u8868\u53EA\u5141\u8BB8\u4E00\u6761 CREATE/ALTER TABLE`
      );
    }
  }
}
function walkSqlFiles(dir, out) {
  let entries;
  try {
    entries = fs7.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path7.join(dir, entry.name);
    if (entry.isDirectory()) walkSqlFiles(full, out);
    else if (entry.isFile() && /\.sql$/i.test(entry.name)) out.push(full);
  }
}
function gitSqlFiles(root, diffArgs) {
  const result = spawnSync2("git", ["-C", root, "diff", "--relative", "--name-only", "--diff-filter=AM", ...diffArgs, "--", "*.sql"], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.error) {
    throw new IoError(`git \u6267\u884C\u5931\u8D25\uFF1A${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim().split(/\r?\n/).slice(0, 3).join(" | ");
    throw new IoError(
      `git \u547D\u4EE4\u5931\u8D25\uFF08\u975E git \u4ED3\u5E93\u6216 ref \u4E0D\u5B58\u5728\uFF1F\uFF09\uFF1Agit -C ${root} diff ${diffArgs.join(" ")}${detail ? ` \u2014 ${detail}` : ""}`
    );
  }
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}
function collectSelectedFiles(args, root) {
  const selected = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (absPath) => {
    const resolved = path7.resolve(absPath);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    selected.push(resolved);
  };
  for (const given of args.files) {
    const absPath = path7.resolve(root, given);
    if (!fs7.existsSync(absPath) || !fs7.statSync(absPath).isFile()) {
      throw new IoError(`SQL \u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u6587\u4EF6\uFF1A${absPath}`);
    }
    push(absPath);
  }
  const gitSelections = [];
  if (args.staged) gitSelections.push(["--cached"]);
  if (args.base) gitSelections.push([args.base]);
  if (args.range) gitSelections.push([args.range]);
  for (const diffArgs of gitSelections) {
    for (const relPath of gitSqlFiles(root, diffArgs)) {
      const absPath = path7.resolve(root, relPath);
      if (fs7.existsSync(absPath) && fs7.statSync(absPath).isFile()) push(absPath);
      else log(`\u8DF3\u8FC7\u4E0D\u5B58\u5728\u7684 SQL \u6587\u4EF6\uFF08\u53EF\u80FD\u5DF2\u88AB\u5220\u9664\uFF09\uFF1A${relPath}`);
    }
  }
  if (args.all) {
    const all = [];
    walkSqlFiles(root, all);
    for (const absPath of all) push(absPath);
  }
  return selected;
}
function runCheck(args) {
  const hasSelector = args.files.length > 0 || args.staged || args.base || args.range || args.all;
  if (!hasSelector) {
    throw new UsageError("\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u9009\u62E9\u5668\uFF1A--files / --staged / --base / --range / --all");
  }
  const root = path7.resolve(args.root);
  if (!fs7.existsSync(root) || !fs7.statSync(root).isDirectory()) {
    throw new IoError(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55\uFF1A${root}`);
  }
  const files = collectSelectedFiles(args, root);
  const ctx = { root, violations: [], ddlRecords: [], custom: loadDdlRulesOverlay(root) };
  for (const file of files) {
    let text2;
    try {
      text2 = fs7.readFileSync(file, "utf8");
    } catch (err) {
      throw new IoError(`\u65E0\u6CD5\u8BFB\u53D6 SQL \u6587\u4EF6 ${file}\uFF1A${err && err.message ? err.message : err}`);
    }
    const clean = stripComments(text2.replace(/^﻿/, ""));
    for (const statement of splitStatements(clean)) {
      checkStatement(statement, file, ctx);
    }
  }
  checkOnePerTable(ctx);
  const violations = ctx.violations.slice().sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message));
  const errors = violations.filter((v) => v.severity === "error").length;
  const warnings = violations.filter((v) => v.severity === "warning").length;
  const failed = errors > 0 || args.strict && warnings > 0;
  const report = { ok: !failed, files: files.map((file) => displayPath(root, file)), violations };
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report)}
`);
  } else {
    console.log(`ddl-check: ${report.files.length} \u4E2A SQL \u6587\u4EF6`);
    for (const v of violations) {
      console.log(`  ${v.file}:${v.line} [${v.severity}] ${v.rule} \u2014 ${v.message}`);
    }
    console.log(`\u7ED3\u8BBA: ${failed ? "FAIL" : "PASS"}\uFF08${errors} error, ${warnings} warning${args.strict ? "\uFF1B--strict \u5DF2\u542F\u7528" : ""}\uFF09`);
  }
  return failed ? 1 : 0;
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
  if (args.help) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  try {
    return runCheck(args);
  } catch (err) {
    if (err instanceof UsageError || err instanceof IoError) {
      log(err.message);
      if (err instanceof UsageError) log(usage());
      return 2;
    }
    throw err;
  }
}
function scanSqlTextForDdl(text2, filePath = "inline.sql", root = process.cwd()) {
  const resolvedRoot = path7.resolve(root);
  const absFile = path7.isAbsolute(filePath) ? filePath : path7.resolve(resolvedRoot, filePath);
  const ctx = { root: resolvedRoot, violations: [], ddlRecords: [], custom: loadDdlRulesOverlay(resolvedRoot) };
  const clean = stripComments(String(text2 || "").replace(/^\uFEFF/, ""));
  for (const statement of splitStatements(clean)) {
    checkStatement(statement, absFile, ctx);
  }
  checkOnePerTable(ctx);
  const violations = ctx.violations.slice().sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  const errors = violations.filter((v) => v.severity === "error").length;
  const warnings = violations.filter((v) => v.severity === "warning").length;
  return { ok: errors === 0, errors, warnings, violations };
}
var invokedDirectly = Boolean(process.argv[1]) && fs7.existsSync(process.argv[1]) && fs7.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path7.basename(process.argv[1]) === "ddl-check.mjs" || path7.basename(process.argv[1]) === "craft-ddl-check.mjs");
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync4 } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs9 from "node:fs";
import path9 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs9.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs9.readFileSync(filePath, "utf8"));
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
function getTaskDir(root, taskId) {
  let cursor = root;
  for (const part of [".craft", "tmp", "tasks", sanitizeTaskId(taskId)]) {
    cursor = path9.join(cursor, part);
    if (fs9.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path9.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path9.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path9.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(path9.join(tmpDir, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path9.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path9.join(tmpDir, "task-gate.json"));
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
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}

// craft-super-code/hooks/write-guard.mjs
var WRITE_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "multiedit", "notebookedit", "write_file", "edit_file", "apply_patch"]);
var GENERATED_PATTERNS = [
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|cargo\.lock|poetry\.lock|go\.sum|composer\.lock|gemfile\.lock)$/iu,
  /(?:^|\/)(?:vendor|dist|build|node_modules)\//u
];
function extractTargetPath(toolInput) {
  if (!toolInput || typeof toolInput !== "object") return "";
  for (const key of ["Path", "path", "file_path", "filePath", "target_file"]) {
    if (typeof toolInput[key] === "string" && toolInput[key].trim()) return toolInput[key].trim();
  }
  const patchText = typeof toolInput.input === "string" ? toolInput.input : typeof toolInput.patch === "string" ? toolInput.patch : "";
  const patchMatch = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*(.+)$/mu.exec(patchText);
  return patchMatch ? patchMatch[1].trim() : "";
}
function extractWriteContent(toolInput) {
  if (!toolInput || typeof toolInput !== "object") return "";
  const chunks = [];
  for (const key of ["Content", "content", "Replacement", "new_string", "new_source", "newText"]) {
    if (typeof toolInput[key] === "string" && toolInput[key].trim()) chunks.push(toolInput[key]);
  }
  const editLists = [toolInput.Edits, toolInput.edits].filter(Array.isArray);
  for (const list of editLists) {
    for (const item of list) {
      const val = item?.Replacement ?? item?.new_string ?? item?.newText;
      if (typeof val === "string" && val.trim()) chunks.push(val);
    }
  }
  const patchText = typeof toolInput.input === "string" ? toolInput.input : typeof toolInput.patch === "string" ? toolInput.patch : "";
  if (patchText) {
    const added = patchText.split(/\r?\n/u).filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1)).join("\n");
    if (added.trim()) chunks.push(added);
  }
  return chunks.join("\n");
}
function toRelPosix(targetPath, root) {
  const abs = path10.isAbsolute(targetPath) ? targetPath : path10.resolve(root, targetPath);
  return path10.relative(root, abs).replace(/\\/gu, "/");
}
function decideWriteGuard(input, options = {}) {
  const env = options.env || process.env;
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "PreToolUse" || Boolean(input?.toolCall);
  const allow = () => isAntigravity ? {} : { continue: true };
  const deny = (reason) => isAntigravity ? { decision: "deny", reason } : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
  if (String(env.SC_WRITE_GUARD || "").trim().toLowerCase() === "off") return allow();
  const event = input?.hook_event_name || input?.hookEventName || "Unknown";
  if (event !== "PreToolUse") return allow();
  const toolName = String(input?.tool_name || input?.toolCall?.name || "");
  if (!WRITE_TOOLS.has(toolName.toLowerCase())) return allow();
  const toolInput = input?.tool_input || input?.toolCall?.args;
  if (toolName.toLowerCase() === "apply_patch" && !options.checkedTarget) {
    const patch = toolInput?.input ?? toolInput?.patch ?? "";
    const paths = new Set(Array.from(
      String(patch).matchAll(/^\*\*\*[ \t]+(?:(?:Update|Add|Delete) File|Move to):[ \t]*(.+)$/gm),
      (match) => match[1].trim()
    ));
    for (const checkedTarget of paths) {
      const decision = decideWriteGuard(input, { ...options, checkedTarget });
      if (decision.decision === "deny" || decision.hookSpecificOutput?.permissionDecision === "deny") return decision;
    }
    if (paths.size) return allow();
  }
  const rawTarget = options.checkedTarget || extractTargetPath(toolInput);
  if (!rawTarget) return allow();
  const started = performance.now();
  const root = path10.resolve(input?.cwd || options.root || (Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : "") || process.cwd());
  if (env.SC_CONTINUITY !== "off") {
    try {
      let target = path10.dirname(path10.resolve(root, rawTarget));
      while (!fs10.existsSync(path10.join(target, ".git")) && path10.dirname(target) !== target) target = path10.dirname(target);
      checkOwner(fs10.existsSync(path10.join(target, ".git")) ? target : root, ownerFor(input, env), true);
    } catch (error) {
      return deny("Super Code: " + error.message);
    }
  }
  const rel = toRelPosix(rawTarget, root);
  const host = isAntigravity ? "antigravity" : options.host;
  if (String(env.SC_ALLOW_GENERATED || "") !== "1" && GENERATED_PATTERNS.some((re) => re.test(rel))) {
    const reason = `Super Code write-guard: \u7981\u6B62\u624B\u6539\u751F\u6210\u6587\u4EF6/\u9501\u6587\u4EF6/\u6784\u5EFA\u4EA7\u7269\uFF08${rel}\uFF09\u3002\u8BF7\u6539\u6E90\u7801\u5E76\u901A\u8FC7\u5305\u7BA1\u7406\u5668\u6216\u6784\u5EFA\u811A\u672C\u66F4\u65B0\uFF0C\u6216\u5728\u660E\u786E\u6388\u6743\u540E\u8BBE\u7F6E SC_ALLOW_GENERATED=1\u3002`;
    recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { rule: "generated_file", path: rel } }, { env });
    return deny(reason);
  }
  const isMetaPath = /^(?:\.craft|\.super-code|\.scratch)\//u.test(rel);
  if (!isMetaPath) {
    const state = readTaskState(root, { taskId: env.SC_TASK_ID });
    const gate = state.task;
    if (gate && !state.stale && Array.isArray(gate.constraints)) {
      if (gate.constraints.some((item) => /^(?:read-only|只读|禁止写入)$/iu.test(item))) return deny("Super Code: \u5F53\u524D\u4EFB\u52A1\u53EA\u8BFB");
      if (gate.constraints.includes("scope-only") && !gate.scopeFiles?.some((file) => toRelPosix(file, root) === rel)) {
        return deny("Super Code: \u76EE\u6807\u8D85\u51FA\u672C\u6B21\u6279\u51C6\u7684\u6587\u4EF6\u8303\u56F4");
      }
    }
    if (gate && !state.stale && !state.effectiveApproved && (gate.gate === "plan" || state.source === "task")) {
      const reason = `Super Code write-guard: \u5F53\u524D\u4EFB\u52A1\u5904\u4E8E WAIT_PLAN \u4EBA\u5DE5\u95E8\u7981\uFF0C\u5C1A\u672A\u83B7\u5F97\u7528\u6237\u6279\u51C6\uFF0C\u7981\u6B62\u7F16\u8F91 ${rel}\u3002\u8BF7\u5148\u5411\u7528\u6237\u5448\u73B0\u8BA1\u5212\uFF0C\u83B7\u6279\u540E\u6267\u884C craft-classify --gate plan --approve-plan \u518D\u4FEE\u6539\u3002`;
      recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { rule: "unapproved_plan_gate", path: rel } }, { env });
      return deny(reason);
    }
  }
  if (!isMetaPath && String(env.SC_SEC_GUARD || "").trim().toLowerCase() !== "off") {
    const candidateContent = extractWriteContent(toolInput);
    if (candidateContent) {
      const secFindings = scanContentForSecurity(rel, candidateContent, { repoRoot: root }).filter((f) => f.action === "block");
      if (secFindings.length > 0) {
        const details = secFindings.slice(0, 5).map((f) => `[${f.ruleName}/${f.cwe}] ${f.file}:${f.line} -> ${f.fixHint}`).join("; ");
        const reason = `Super Code write-guard (SECURITY AUTO-FIX): \u62E6\u622A\u9AD8\u5371\u5B89\u5168\u6F0F\u6D1E\u5199\u5165\uFF08\u5171 ${secFindings.length} \u5904\uFF09\uFF1A${details}\u3002\u65E0\u9700\u8BE2\u95EE\u7528\u6237\uFF0C\u8BF7\u7ACB\u5373\u6539\u7528\u53C2\u6570\u5316\u67E5\u8BE2\u6216\u5B89\u5168 API \u91CD\u65B0\u5199\u5165\uFF1B\u82E5\u5DF2\u786E\u8BA4\u5B89\u5168\u4E14\u6709\u663E\u5F0F\u6821\u9A8C\uFF0C\u53EF\u5728\u540C\u884C/\u4E0A\u4E00\u884C\u52A0\u6CE8\u91CA \`craft-sec-ok: <\u539F\u56E0>\`\u3002`;
        recordTrace(
          {
            plugin: "craft-super-code",
            cmd: "write-guard",
            host,
            outcome: "denied",
            durationMs: performance.now() - started,
            repoRoot: root,
            metrics: { rule: "security_sink", path: rel, findings: secFindings.length, top_rule: secFindings[0].ruleName }
          },
          { env }
        );
        return deny(reason);
      }
      if (/\.sql$/iu.test(rel) && String(env.SC_DDL_GUARD || "").trim().toLowerCase() !== "off") {
        const ddlRes = scanSqlTextForDdl(candidateContent, rel, root);
        if (!ddlRes.ok) {
          const errs = ddlRes.violations.filter((v) => v.severity === "error").slice(0, 5).map((v) => `[${v.rule}] L${v.line}: ${v.message}`).join("; ");
          const reason = `Super Code write-guard (DDL AUTO-FIX): \u62E6\u622A\u4E0D\u5408\u89C4\u8303\u7684 MySQL DDL/SQL \u5199\u5165\uFF08${ddlRes.errors} \u5904 error\uFF09\uFF1A${errs}\u3002\u8BF7\u7ACB\u5373\u6309 RDS/DBProxy \u89C4\u8303\u4FEE\u6B63\u540E\u91CD\u65B0\u5199\u5165\uFF08\u4E34\u65F6\u5173\u95ED\u53EF\u8BBE SC_DDL_GUARD=off\uFF09\u3002`;
          recordTrace(
            {
              plugin: "craft-super-code",
              cmd: "write-guard",
              host,
              outcome: "denied",
              durationMs: performance.now() - started,
              repoRoot: root,
              metrics: { rule: "ddl_check", path: rel, errors: ddlRes.errors }
            },
            { env }
          );
          return deny(reason);
        }
      }
    }
  }
  recordTrace({ plugin: "craft-super-code", cmd: "write-guard", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { decision: "allow" } }, { env });
  return allow();
}
function processRawWriteGuard(raw, options = {}) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
    return decideWriteGuard(payload, options);
  } catch {
    return options.host === "antigravity" ? {} : { continue: true };
  }
}
async function runWriteGuardCli({ stdin = process.stdin, stdout = process.stdout, host } = {}) {
  if (stdin.isTTY) {
    stdout.write(`${JSON.stringify(host === "antigravity" ? {} : { continue: true })}
`);
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawWriteGuard(raw, { host }))}
`);
}
var invokedDirectly2 = fs10.existsSync(process.argv[1]) && fs10.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url);
if (invokedDirectly2) {
  const hostIdx = process.argv.indexOf("--host");
  const host = hostIdx >= 0 ? process.argv[hostIdx + 1] : void 0;
  await runWriteGuardCli({ host });
}
export {
  decideWriteGuard,
  processRawWriteGuard,
  runWriteGuardCli
};
