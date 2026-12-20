#!/usr/bin/env node

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
import { pathToFileURL } from "node:url";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
  if (!path.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat3 = fs.lstatSync(file);
  if (!stat3.isFile() || stat3.size > limit)
    throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
}
function replacement(file, role, task, now2) {
  if (file === false)
    return { source: "disabled" };
  try {
    if (typeof file !== "string")
      throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now2 - Date.parse(data.at);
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
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now2, usage2, group, recentExpansionsOnly = false) {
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
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task, now2) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage2 && valid(usage2.matched) && usage2.matched > 0) {
    const values = {
      matched: usage2.matched,
      inputTokens: usage2.tokens?.input_tokens,
      outputTokens: usage2.tokens?.output_tokens,
      reworkInputTokens: usage2.reworkTokens?.input_tokens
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
      const date = new Date(now2 - i * day).toISOString().slice(0, 10);
      const file = path.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs.existsSync(file))
        continue;
      try {
        for (const line of read(file, 1048576).split("\n")) {
          if (!line)
            continue;
          try {
            const event2 = JSON.parse(line);
            const m = event2.metrics;
            const age = now2 - Date.parse(event2.at);
            if (event2.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= summary.windowDays * day))
              continue;
            if (typeof event2.eventId === "string") {
              const key = JSON.stringify([event2.plugin, event2.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line)
                  summary.incomplete = true;
                continue;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event2.plugin === "craft-context" && event2.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event2.plugin !== "craft-slim" || event2.cmd !== "expand" || event2.outcome !== "ok" || typeof event2.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event2.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0)
                continue;
            }
            switch (event2.plugin) {
              case "craft-context":
                if (event2.cmd === "hook-recall")
                  add("recall", "displayed", m.displayed_count);
                if (event2.cmd === "use")
                  add("recall", "adoptions", Number(m.adopted === true));
                break;
              case "craft-codebase":
                if (event2.cmd === "impact") {
                  add("impact", "callers", m.callers);
                  add("impact", "truncated", Number(m.truncated === true));
                }
                break;
              case "craft-slim":
                if (event2.cmd === "expand") {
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
                add("protection", "denials", Number(event2.outcome === "denied"));
                add("protection", "stopRequests", Number(m.decision === "stop_requested"));
                break;
              case "craft-super-code":
                if (event2.cmd === "verify")
                  add("verification", event2.outcome === "ok" ? "passes" : "failures", 1);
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
    const target2 = path2.join(dir, filename);
    const isNewFile = !fs2.existsSync(target2);
    fs2.appendFileSync(target2, `${line}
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
    eventId: randomUUID(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now2.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path2.basename(path2.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
  };
  const day2 = formatDayUtc(now2);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event2);
  const primaryWritten = appendJsonl(primaryDir, `events-${day2}.jsonl`, line, retentionDays, now2.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event: event2 };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day2}.jsonl`, line, retentionDays, now2.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event: event2 };
  }
  return { written: false, path: null, event: event2 };
}
function taskSignals(root, taskId, options = {}, usage2) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage2, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
function safePath(root, file) {
  const full = path3.resolve(root, file);
  const rel = path3.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path3.isAbsolute(rel) && !rel.split(path3.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path3.sep)) {
    cursor = path3.join(cursor, part);
    requireInput(!fs3.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
function assertionOffsets(file) {
  const stat3 = fs4.statSync(file);
  if (!stat3.isFile() || stat3.size > 1024 * 1024) return [];
  const ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
  const body = fs4.readFileSync(file, "utf8").replace(ignored, (token2) => (token2.startsWith("/") ? " " : "0").repeat(token2.length));
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  if (/\bassert(?:\.ok)?\s*\(\s*true\s*[,)]/u.test(body)) return [];
  const assertion = /\b(?:assert(?:\.\w+)?|strictEqual|deepStrictEqual)\s*\(\s*[^)\s]|\bexpect\s*\(\s*[^)\s][^;]*?\)\s*\.\w+/gu;
  return [...body.matchAll(assertion)].map((match) => match.index);
}

// craft-super-code/scripts/lib/steering.mjs
import fs7 from "node:fs";
import path6 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs5 from "node:fs";
function readEvidence(root, file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs5.constants;
  const fd = fs5.openSync(safePath(root, file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat3 = fs5.fstatSync(fd);
    requireInput(stat3.isFile() && stat3.size <= limit, "Expected bounded evidence");
    const bytes = Buffer.alloc(stat3.size + 1);
    const size = fs5.readSync(fd, bytes);
    requireInput(size === stat3.size, "Incomplete evidence");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    fs5.closeSync(fd);
  }
}

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs6 from "node:fs";
import path5 from "node:path";
import { createHash as createHash2, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync as execFileSync2 } from "node:child_process";
var digest = (data) => createHash2("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync2("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path5.join(parent, name);
  if (create) fs6.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat3 = fs6.lstatSync(dir, { throwIfNoEntry: false });
  if (stat3 && !stat3.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID2()}`;
  fs6.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs6.renameSync(temp, file);
}
var forbidden = /(^|\/)(?:\.git|\.craft|\.scratch|\.super-code|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.pnpm-store|node_modules|dist|vendor|coverage|build|target|id_rsa|id_ed25519|credentials|secrets?)(?:[./_-]|$)|\.(?:pem|key|pfx|p12|jks|sqlite|db|log|lock)$|(?:pnpm-lock|package-lock)\./iu;
var allowed = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|c|cpp|h|rb|php|swift|vue|css|scss|html|sql|sh|md|txt|json|yaml|yml|toml)$/iu;
var sensitive = (text2) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text2);
function target(root, name) {
  if (!name || /[\\\u0000-\u001f\ufffd]/u.test(name) || forbidden.test(name) || path5.isAbsolute(name) || name.split("/").some((part) => !part || part === "." || part === "..")) return null;
  let full = root;
  for (const part of name.split("/")) {
    full = path5.join(full, part);
    if (fs6.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return full;
}
function checkedRead(dir, hash3) {
  if (!/^[a-f0-9]{64}$/u.test(hash3)) throw Error("Invalid snapshot digest");
  const file = path5.join(dir, hash3);
  if (!fs6.lstatSync(file).isFile()) throw Error("Invalid snapshot file");
  const data = fs6.readFileSync(file);
  if (digest(data) !== hash3) throw Error("Corrupt snapshot");
  return data;
}
function capture(root, store, task) {
  const head = git(root, "rev-parse", "HEAD");
  const split = (raw) => raw.split("\0").filter(Boolean);
  const changed = () => `${git(root, "diff", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "ls-files", "--others", "--exclude-standard", "-z")}`;
  const initial = changed();
  const names = [...new Set(split(initial))];
  const objects = directory(store, "objects");
  const rows2 = [];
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
    const stat3 = fs6.lstatSync(file, { throwIfNoEntry: false });
    if (stat3 && (!stat3.isFile() || stat3.size > 1024 * 1024 || stat3.nlink > 1)) continue;
    const [mode, oid] = byName.get(name) ?? [];
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const work = stat3 ? fs6.readFileSync(file) : null;
    if (work && !ok(work)) continue;
    if (oid && Number(git(root, "cat-file", "-s", oid)) > 1024 * 1024) continue;
    const staged = oid ? execFileSync2("git", ["-C", root, "cat-file", "blob", oid], { timeout: 2e3 }) : null;
    if (staged && !ok(staged)) continue;
    bytes += (work?.length ?? 0) + (staged?.length ?? 0);
    if (bytes > 12 * 1024 * 1024) throw Error("Checkpoint exceeds 12 MiB");
    rows2.push({ name, mode, index: staged && save(staged), work: work && save(work), executable: Boolean(stat3?.mode & 73) });
  }
  if (head !== git(root, "rev-parse", "HEAD") || initial !== changed() || names.length && index !== git(root, "ls-files", "--stage", "-z", "--", ...names)) throw Error("Workspace changed during checkpoint");
  for (const row of rows2) {
    const file = target(root, row.name);
    if (!file || (row.work ? digest(fs6.readFileSync(file)) !== row.work : fs6.existsSync(file))) throw Error("Workspace changed during checkpoint");
  }
  const skipped = names.length - rows2.length;
  const id = save(Buffer.from(JSON.stringify({ taskId: task.taskId, head, rows: rows2, skipped })));
  for (const [key, data] of pending) {
    const file = path5.join(objects, key);
    if (fs6.existsSync(file)) checkedRead(objects, key);
    else atomic(file, data);
  }
  git(root, "update-ref", `refs/craft/checkpoints/${id}`, head);
  return { id, head, skipped, files: rows2.length, at: (/* @__PURE__ */ new Date()).toISOString() };
}

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash3 } from "node:crypto";

// craft-usage/pricing.ts
import fs8 from "node:fs";
import os3 from "node:os";
import path7 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path10 from "node:path";
import fs11 from "node:fs";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import fs10 from "node:fs";
import path9 from "node:path";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs9 from "node:fs";
import path8 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.scratch)\//u;
var DOC_EXT_RE = /\.(?:md|mdx|txt|rst|adoc)$/iu;
var DOC_BASENAME_RE = /^(?:LICENSE|NOTICE|AUTHORS|CONTRIBUTORS|CHANGELOG|HISTORY|README)(?:\.[A-Za-z0-9_-]+)?$/iu;
var EXECUTABLE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|java|kt|kts|go|rs|c|cc|cpp|h|hpp|cs|rb|php|swift|scala|sh|bash|zsh|vue|svelte)$/iu;
var CONFIG_CI_PATH_RE = /(?:^|\/)(?:\.github\/workflows\/|\.gitlab-ci\.yml$|Jenkinsfile$|\.circleci\/|Dockerfile(?:\..+)?$|docker-compose[^/]*\.ya?ml$|Makefile$|nginx[^/]*$|routes?\.[^/]+$|pom\.xml$|build\.gradle(?:\.kts)?$|\.(?:env)(?:\..+)?$)|\.(?:ya?ml|json|toml|ini|conf|cfg|sql|graphql|proto|xml)$/iu;
function normalizeRelPath(filePath) {
  return String(filePath).replace(/\\/gu, "/").replace(/^\.\//u, "");
}
function isInternalMetaPath(filePath) {
  return INTERNAL_META_RE.test(normalizeRelPath(filePath));
}
function defaultRunGit(root, args, { maxBuffer = 8 * 1024 * 1024, timeout = 5e3 } = {}) {
  const res = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout,
    maxBuffer,
    windowsHide: true
  });
  return {
    status: res.error ? 128 : res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || ""
  };
}
function gitTrim(runGit2, root, args) {
  const res = runGit2(root, args);
  if (res.status !== 0) return null;
  const trimmed = res.stdout.trim();
  return trimmed || null;
}
function parsePorcelainZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token2 = tokens[i];
    if (token2.length < 4) continue;
    const xy = token2.slice(0, 2);
    const filePath = normalizeRelPath(token2.slice(3));
    let origPath = null;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const next = tokens[i + 1];
      if (next !== void 0) {
        origPath = normalizeRelPath(next);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({ xy, path: filePath, origPath });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.xy.localeCompare(b.xy));
  return entries;
}
function parseRawDiffZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const header = tokens[i];
    if (!header.startsWith(":")) continue;
    const parts = header.slice(1).split(" ");
    const status = parts[4] || "";
    const firstPath = tokens[i + 1];
    if (firstPath === void 0) break;
    i += 1;
    let filePath = normalizeRelPath(firstPath);
    let origPath = null;
    if (status.startsWith("R") || status.startsWith("C")) {
      const destPath = tokens[i + 1];
      if (destPath !== void 0) {
        origPath = filePath;
        filePath = normalizeRelPath(destPath);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({
      oldMode: parts[0],
      newMode: parts[1],
      oldSha: parts[2],
      newSha: parts[3],
      status,
      path: filePath,
      origPath
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.status.localeCompare(b.status));
  return entries;
}
function parseBinaryNumstatZ(stdout) {
  const binaries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token2 = tokens[i];
    if (!token2.startsWith("-	-	")) continue;
    let filePath = token2.slice(4);
    if (!filePath) {
      const dest = tokens[i + 2];
      if (dest) filePath = dest;
      i += 2;
    }
    const norm = normalizeRelPath(filePath);
    if (norm && !isInternalMetaPath(norm)) binaries.push(norm);
  }
  return [...new Set(binaries)].sort();
}
function parseIndexBlobsZ(stdout) {
  const map = /* @__PURE__ */ new Map();
  for (const record of String(stdout || "").split("\0")) {
    if (!record) continue;
    const tabIdx = record.indexOf("	");
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(" ");
    const filePath = normalizeRelPath(record.slice(tabIdx + 1));
    map.set(filePath, `${meta[0]}:${meta[1]}`);
  }
  return map;
}
function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}
function hashWorktreeFile(absPath, maxBytes, fsOps) {
  let stat3;
  try {
    stat3 = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat3.isSymbolicLink()) {
    try {
      const target2 = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash4("sha256").update(`SYMLINK\0${target2}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat3.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat3.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest2 = createHash4("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest: digest2, binary };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
function makeUnknownResult({ scope, baseSha = null, headSha = null, treeSha = null, branch = null, files: files2 = [], untrackedHashed = [], binaryFiles = [], unknownReasons }) {
  return {
    ok: false,
    status: "unknown",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: null,
    clean: false,
    files: files2,
    untrackedHashed,
    binaryFiles,
    unknownReasons
  };
}
function computeRawScopedFingerprint({ runGit: runGit2, root, scope, baseSha, targetSha, headSha, treeSha, branch, rawArgs, numstatArgs }) {
  const rawRes = runGit2(root, rawArgs);
  if (rawRes.status !== 0) {
    return makeUnknownResult({ scope, baseSha, headSha, treeSha, branch, unknownReasons: [`git_diff_failed:${scope}`] });
  }
  const entries = parseRawDiffZ(rawRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const numRes = runGit2(root, numstatArgs);
  const binaryFiles = numRes.status === 0 ? parseBinaryNumstatZ(numRes.stdout) : [];
  const hasher = createHash4("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
  for (const e of entries) {
    hasher.update(`${e.status}	${e.oldMode}	${e.newMode}	${e.oldSha}	${e.newSha}	${e.path}	${e.origPath || ""}\0`);
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files: entries.map((e) => e.path),
    untrackedHashed: [],
    binaryFiles,
    unknownReasons: []
  };
}
function computeTargetFingerprint(root, options = {}) {
  const scope = options.scope || "workspace";
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_FILE_BYTES;
  const runGit2 = options.runGit || defaultRunGit;
  const fsOps = options.fsOps || fs9;
  if (!VALID_SCOPES.includes(scope)) {
    return makeUnknownResult({ scope, unknownReasons: [`invalid_scope:${scope}`] });
  }
  const branch = gitTrim(runGit2, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = gitTrim(runGit2, root, ["rev-parse", "--verify", "HEAD"]);
  const treeSha = headSha ? gitTrim(runGit2, root, ["rev-parse", "--verify", "HEAD^{tree}"]) : null;
  if (scope === "staged") {
    const baseSha2 = headSha || EMPTY_TREE_SHA;
    return computeRawScopedFingerprint({
      runGit: runGit2,
      root,
      scope,
      baseSha: baseSha2,
      targetSha: "INDEX",
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--cached", "--raw", "-z", baseSha2],
      numstatArgs: ["diff", "--cached", "--numstat", "-z", baseSha2]
    });
  }
  if (scope === "commit") {
    const targetRef = options.targetRef || "HEAD";
    const resolvedTarget = gitTrim(runGit2, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedTarget) {
      return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_target_ref:${targetRef}`] });
    }
    let resolvedBase;
    if (options.baseRef) {
      resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", options.baseRef]);
      if (!resolvedBase) {
        return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_base_ref:${options.baseRef}`] });
      }
    } else {
      resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", `${resolvedTarget}~1`]) || EMPTY_TREE_SHA;
    }
    return computeRawScopedFingerprint({
      runGit: runGit2,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: resolvedTarget,
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, resolvedTarget],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, resolvedTarget]
    });
  }
  if (scope === "merge-preview") {
    const baseRef = options.baseRef || "HEAD";
    const targetRef = options.targetRef || "HEAD";
    const resolvedBase = gitTrim(runGit2, root, ["rev-parse", "--verify", baseRef]);
    const resolvedTarget = gitTrim(runGit2, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedBase || !resolvedTarget) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["invalid_merge_refs"]
      });
    }
    const mt = runGit2(root, ["merge-tree", "--write-tree", resolvedBase, resolvedTarget]);
    if (mt.status === 1) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_conflict"]
      });
    }
    if (mt.status !== 0) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_tree_failed"]
      });
    }
    const mergedTree = mt.stdout.trim().split(/\r?\n/u)[0].trim();
    const res = computeRawScopedFingerprint({
      runGit: runGit2,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: mergedTree,
      headSha,
      treeSha: mergedTree,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, mergedTree],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, mergedTree]
    });
    return res;
  }
  const statusRes = runGit2(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (statusRes.status !== 0) {
    return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: ["git_status_failed"] });
  }
  const baseSha = headSha || EMPTY_TREE_SHA;
  const entries = parsePorcelainZ(statusRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const trackedPaths = entries.filter((e) => e.xy !== "??").map((e) => e.path);
  let indexBlobs = /* @__PURE__ */ new Map();
  if (trackedPaths.length > 0) {
    const lsRes = runGit2(root, ["ls-files", "-s", "-z", "--", ...trackedPaths]);
    if (lsRes.status === 0) indexBlobs = parseIndexBlobsZ(lsRes.stdout);
  }
  const untrackedHashed = [];
  const binaryFiles = [];
  const unknownReasons = [];
  const hasher = createHash4("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path8.join(root, entry.path);
    const fileRes = hashWorktreeFile(absPath, maxBytes, fsOps);
    if (!fileRes.ok) {
      unknownReasons.push(`${entry.xy === "??" ? "untracked" : "file"}_${fileRes.reason}:${entry.path}`);
      continue;
    }
    if (entry.xy === "??") untrackedHashed.push(entry.path);
    if (fileRes.binary) binaryFiles.push(entry.path);
    const indexBlob = indexBlobs.get(entry.path) || "NOINDEX";
    hasher.update(`${entry.xy}	${entry.path}	${entry.origPath || ""}	${indexBlob}	${fileRes.kind}	${fileRes.digest}\0`);
  }
  const files2 = entries.map((e) => e.path);
  if (unknownReasons.length > 0) {
    return makeUnknownResult({
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      files: files2,
      untrackedHashed,
      binaryFiles,
      unknownReasons
    });
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files: files2,
    untrackedHashed,
    binaryFiles,
    unknownReasons: []
  };
}
function classifyChangedFiles(root, options = {}) {
  let files2;
  let status = "ok";
  let ok = true;
  if (Array.isArray(options.files)) {
    files2 = [...new Set(options.files.map(normalizeRelPath).filter((f) => f && !isInternalMetaPath(f)))].sort();
  } else {
    const fp = options.fingerprint || computeTargetFingerprint(root, options);
    ok = fp.ok;
    status = fp.status;
    files2 = fp.files;
  }
  const docFiles = [];
  const executableFiles = [];
  const configOrCiFiles = [];
  const otherFiles = [];
  for (const rel of files2) {
    const base = path8.posix.basename(rel);
    if (DOC_EXT_RE.test(rel) || DOC_BASENAME_RE.test(base)) {
      docFiles.push(rel);
    } else if (EXECUTABLE_EXT_RE.test(rel)) {
      executableFiles.push(rel);
    } else if (CONFIG_CI_PATH_RE.test(rel)) {
      configOrCiFiles.push(rel);
    } else {
      otherFiles.push(rel);
    }
  }
  const hasAnyChanges = files2.length > 0;
  const isPureDocs = hasAnyChanges && docFiles.length === files2.length;
  const hasExecutableChanges = executableFiles.length > 0;
  const requiresVerification = hasAnyChanges && !isPureDocs;
  const requiresCoverage = hasExecutableChanges;
  return {
    ok,
    status,
    files: files2,
    docFiles,
    executableFiles,
    configOrCiFiles,
    otherFiles,
    hasAnyChanges,
    isPureDocs,
    hasExecutableChanges,
    requiresVerification,
    requiresCoverage
  };
}

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs10.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs10.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, data) {
  fs10.mkdirSync(path9.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs10.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}
`, "utf8");
  fs10.renameSync(tmpPath, filePath);
}
function sanitizeTaskId(taskId) {
  const id = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id)) throw new Error("invalid task id");
  return id;
}
function getCurrentBranch(root) {
  const res = spawnSync2("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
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
    if (fs10.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
function updateDeliveryStatus(root, deliveryStatus, options = {}) {
  const resolvedRoot = path9.resolve(root);
  const stateInfo = readTaskState(resolvedRoot, { taskId: options.taskId });
  if (!stateInfo.exists) return null;
  const nowIso = options.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const nextTask = { ...stateInfo.task, deliveryStatus, updatedAt: nowIso };
  const tmpDir = path9.join(resolvedRoot, ".craft", "tmp");
  if (stateInfo.source === "task" && stateInfo.taskId) {
    writeJsonAtomic(path9.join(getTaskDir(resolvedRoot, stateInfo.taskId), "state.json"), nextTask);
  }
  const legacyPath = path9.join(tmpDir, "task-gate.json");
  const legacy = readJsonSafe(legacyPath);
  if (legacy && (!stateInfo.taskId || !legacy.taskId || legacy.taskId === stateInfo.taskId)) {
    writeJsonAtomic(legacyPath, { ...legacy, deliveryStatus, updatedAt: nowIso });
  }
  return nextTask;
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path9.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path9.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path9.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(path9.join(resolvedRoot, ".craft", "tmp", `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function bumpTaskReworkCounter(root, key, maxRounds, options = {}) {
  const resolvedRoot = path9.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  const counterPath = taskId ? path9.join(getTaskDir(resolvedRoot, taskId), "stop-rework.json") : path9.join(resolvedRoot, ".craft", "tmp", "stop-rework.json");
  const prev = readJsonSafe(counterPath);
  const count2 = prev && prev.key === key ? prev.count + 1 : 1;
  writeJsonAtomic(counterPath, { key, count: count2, taskId, at: (/* @__PURE__ */ new Date()).toISOString() });
  return count2 <= maxRounds;
}
function clearTaskReworkCounter(root, options = {}) {
  const resolvedRoot = path9.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  const paths = [path9.join(resolvedRoot, ".craft", "tmp", "stop-rework.json")];
  if (taskId) paths.push(path9.join(getTaskDir(resolvedRoot, taskId), "stop-rework.json"));
  for (const p of paths) {
    if (fs10.existsSync(p)) fs10.rmSync(p, { force: true });
  }
}
function checkReceiptFreshness(receipt, { fp, currentBranch, taskId }) {
  const reasons = [];
  if (receipt.mutatedDuringRun === true || receipt.beforeDigest && receipt.afterDigest && receipt.beforeDigest !== receipt.afterDigest) {
    reasons.push("mutated_during_run");
  }
  if (receipt.taskId && taskId && sanitizeTaskId(receipt.taskId) !== sanitizeTaskId(taskId)) {
    reasons.push("task_mismatch");
  }
  if (receipt.branch && currentBranch && receipt.branch !== currentBranch) {
    reasons.push("branch_mismatch");
  }
  if (receipt.scope && receipt.scope !== fp.scope) {
    reasons.push("scope_mismatch");
  }
  const recordedHash = receipt.diffHash ?? receipt.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}
function evaluateDeliveryEvidence(root, options = {}) {
  const resolvedRoot = path9.resolve(root);
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  const requestedScope = options.scope || "workspace";
  const taskState = readTaskState(resolvedRoot, { taskId: options.taskId, nowMs });
  const task = taskState.task;
  const taskId = taskState.taskId;
  let fp = computeTargetFingerprint(resolvedRoot, {
    scope: requestedScope,
    baseRef: options.baseRef,
    targetRef: options.targetRef,
    maxBytes: options.maxBytes
  });
  if (requestedScope === "workspace" && fp.ok && fp.clean && options.checkCommittedOnClean !== false && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = computeTargetFingerprint(resolvedRoot, {
      scope: "commit",
      baseRef: task.baseSha,
      targetRef: "HEAD",
      maxBytes: options.maxBytes
    });
  }
  if (requestedScope === "workspace" && !fp.clean && fp.scope !== "commit" && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = { ...fp, ok: false, status: "unknown", digest: null, unknownReasons: ["mixed_committed_workspace"] };
  }
  const fileClasses = classifyChangedFiles(resolvedRoot, { fingerprint: fp });
  const currentBranch = fp.branch || taskState.currentBranch;
  const hasChanges = fp.status === "unknown" || !fp.clean && fileClasses.hasAnyChanges;
  const verifyRec = readTaskEvidence(resolvedRoot, "verify", { taskId });
  const covRec = readTaskEvidence(resolvedRoot, "coverage", { taskId });
  const reviewRec = readTaskEvidence(resolvedRoot, "review", { taskId });
  let verify;
  if (!hasChanges) {
    verify = { status: "not_applicable", reason: "no_changes", receipt: verifyRec };
  } else if (verifyRec && verifyRec.exitCode === 3) {
    verify = { status: "fail", reason: "circuit_breaker", breakerTripped: true, exitCode: 3, receipt: verifyRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    if (verifyRec && verifyRec.ok === false) {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else {
      verify = { status: "not_applicable", reason: "pure_docs", receipt: verifyRec };
    }
  } else if (fp.status === "unknown") {
    verify = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: verifyRec };
  } else if (!verifyRec) {
    verify = { status: "unverified", reason: "missing_verify", receipt: null };
  } else {
    const fresh2 = checkReceiptFreshness(verifyRec, { fp, currentBranch, taskId });
    if (verifyRec.ok !== true || verifyRec.status === "fail") {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else if (!fresh2.fresh || verifyRec.status === "unverified") {
      verify = { status: "unverified", reason: fresh2.reasons[0] || "unverified", reasons: fresh2.reasons, receipt: verifyRec };
    } else {
      verify = { status: "pass", reason: "ok", diffHash: fresh2.recordedHash, receipt: verifyRec };
    }
  }
  const covRequired = hasChanges && fileClasses.requiresCoverage;
  let coverage;
  if (!hasChanges) {
    coverage = { status: "not_applicable", reason: "no_changes", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    coverage = { status: "not_applicable", reason: "pure_docs", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && !fileClasses.requiresCoverage) {
    coverage = { status: "not_applicable", reason: "no_executable_source", required: false, receipt: covRec };
  } else if (fp.status === "unknown") {
    coverage = { status: "unverified", reason: "target_unknown", required: covRequired, reasons: fp.unknownReasons, receipt: covRec };
  } else if (!covRec) {
    coverage = { status: "unverified", reason: "missing_coverage", required: true, receipt: null };
  } else if (covRec.ok !== true || covRec.status === "fail" || [covRec.lines, covRec.branches].some(
    (item) => !Number.isSafeInteger(item?.total) || item.total < 0 || item.covered !== item.total
  ) || !(covRec.lines.total || covRec.branches.total)) {
    coverage = { status: "fail", reason: "coverage_below_threshold", required: covRequired, receipt: covRec };
  } else {
    const fresh2 = checkReceiptFreshness(covRec, { fp, currentBranch, taskId });
    if (!fresh2.fresh || covRec.status === "unverified") {
      coverage = { status: "unverified", reason: fresh2.reasons[0] || "stale_diff_hash", reasons: fresh2.reasons, required: covRequired, receipt: covRec };
    } else {
      coverage = { status: "pass", reason: "ok", required: covRequired, diffHash: fresh2.recordedHash, receipt: covRec };
    }
  }
  const autoReviewMode = String(options.autoReviewMode ?? env.SC_AUTO_REVIEW ?? "auto").trim().toLowerCase();
  let review;
  if (!hasChanges) {
    review = { status: "not_applicable", reason: "no_changes", receipt: reviewRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs && autoReviewMode !== "always") {
    review = { status: "not_applicable", reason: "pure_docs", receipt: reviewRec };
  } else if (fp.status === "unknown") {
    review = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: reviewRec };
  } else if (!reviewRec) {
    review = { status: "unverified", reason: "missing_review", receipt: null };
  } else {
    const fresh2 = checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId });
    if (!fresh2.fresh || reviewRec.status === "unverified") {
      review = { status: "unverified", reason: fresh2.reasons[0] || "stale_diff_hash", reasons: fresh2.reasons, receipt: reviewRec };
    } else if (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail") {
      review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
    } else if (reviewRec.verdict !== "LGTM") {
      review = { status: "unverified", reason: "review_not_lgtm", verdict: reviewRec.verdict || "UNKNOWN", receipt: reviewRec };
    } else {
      review = { status: "pass", reason: "ok", verdict: "LGTM", diffHash: fresh2.recordedHash, receipt: reviewRec };
    }
  }
  const checks = { verify, coverage, review };
  const breakerTripped = verify.breakerTripped === true;
  const ordered = [
    ["verify", verify],
    ["coverage", coverage],
    ["review", review]
  ];
  const blockingEntry = ordered.find(([, c]) => c.status === "fail" || c.status === "unverified") || null;
  const allSatisfied = ordered.every(([, c]) => c.status === "pass" || c.status === "not_applicable");
  const hasFailure = ordered.some(([, c]) => c.status === "fail");
  let deliveryStatus;
  if (breakerTripped) {
    deliveryStatus = "handed_off";
  } else if (hasFailure) {
    deliveryStatus = "failed";
  } else if (allSatisfied && (!taskState.exists || taskState.effectiveApproved)) {
    deliveryStatus = "passed";
  } else {
    deliveryStatus = "pending";
  }
  return {
    ok: deliveryStatus === "passed",
    deliveryStatus,
    breakerTripped,
    taskId,
    taskState,
    scope: fp.scope,
    fingerprint: fp,
    fileClasses,
    checks,
    blockingCheck: blockingEntry ? { name: blockingEntry[0], ...blockingEntry[1] } : null
  };
}

// craft-super-code/scripts/lib/delivery.mjs
import fs12 from "node:fs";
import path11 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
function load(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = path11.join(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs12.existsSync(file) ? JSON.parse(fs12.readFileSync(safePath(root, file), "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read2 = (kind) => {
    const receipt = readTaskEvidence(root, kind, state);
    return receipt?.diffHash === fp.digest && !receipt.mutatedDuringRun ? receipt : null;
  };
  return { items, file, data, verify: read2("verify"), review: read2("review") };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token2) => token2.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)));
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review } = load(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify));
  const fresh2 = tested && data.verification === hash(verify);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows2 = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh2 && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows2.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh2 && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, verification, ready: rows2.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows: rows2 };
}

// craft-super-code/scripts/lib/task-brief.mjs
import fs14 from "node:fs";
import path13 from "node:path";
import os4 from "node:os";

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs13 from "node:fs";
import path12 from "node:path";
function breakerStatePath(repoRoot) {
  return path12.join(repoRoot, ".craft", "tmp", "verify-strikes.json");
}
function readBreakerState(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (!fs13.existsSync(file)) return { lastHash: null, strikes: 0, tripped: false, history: [] };
  try {
    const parsed = JSON.parse(fs13.readFileSync(file, "utf8"));
    return {
      lastHash: typeof parsed.lastHash === "string" ? parsed.lastHash : null,
      strikes: Number.isSafeInteger(parsed.strikes) ? parsed.strikes : 0,
      tripped: parsed.tripped === true,
      history: Array.isArray(parsed.history) ? parsed.history : []
    };
  } catch {
    return { lastHash: null, strikes: 0, tripped: false, history: [] };
  }
}

// craft-super-code/scripts/lib/task-brief.mjs
var headings = ["\u76EE\u6807\u4E0E\u8FDB\u5EA6", "\u6838\u5FC3\u6587\u4EF6", "\u786C\u7EA6\u675F\u4E0E\u8E29\u5751", "\u4E0B\u4E00\u6B65"];
var fields2 = ["goal", "done", "files", "constraints", "decided", "watch_out", "open", "next"];
var lines = (value) => [value].flat().filter((item) => typeof item === "string" && item.trim()).map((item) => item.length > 180 || sensitive(item.normalize("NFKC")) || /密码|密钥|口令|验证码|身份证|银行卡|手机号码?|家庭住址|访问令牌|私钥|\d{10,}|\b(?:password|passwd|authorization|secret|api[_-]?key|token)\b|\x60{3}|[\r\n]|https?:\/\/|\b(?:cookie|credential|sessionid)\b/iu.test(item) ? "\u5DF2\u7701\u7565\u654F\u611F\u3001\u8FC7\u957F\u6216\u591A\u884C\u5185\u5BB9\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u539F\u59CB\u8981\u6C42" : item.trim());
var unique = (items) => [...new Set(items)];
function briefFile(root, state, session, env) {
  const key = digest(JSON.stringify([fs14.realpathSync(root), state.currentBranch, state.taskId, session]));
  return path13.join(env.XDG_STATE_HOME || path13.join(os4.homedir(), ".local/state"), "craft", "briefs", key + ".json");
}
function savedBrief(file) {
  if (!fs14.existsSync(file)) return {};
  const stat3 = fs14.lstatSync(file);
  if (!stat3.isFile() || stat3.size > 65536) throw Error("Unsafe task brief");
  return JSON.parse(fs14.readFileSync(file, "utf8"));
}
function parseRequest(text2) {
  const prompt = String(text2 || "").trim();
  if (/[?？]$|\x60{3}/u.test(prompt)) return {};
  if (/^(?:换个?需求|切换(?:到)?(?:新)?(?:需求|任务)|换个?任务|另一个需求|开始新任务|本任务已完成|本次任务结束|当前任务已验收|new task\b)/iu.test(prompt)) {
    return { fresh: true };
  }
  const signal = /(?:刚回滚|已经回滚|全部撤销|回滚了|走了弯路|忘了.{0,12}(?:约束|限制)|还是旧代码|原地打转|切到前端|切到后端|转去排查构建)/u.test(prompt);
  const parts = prompt.split(/[。；\n]/u).map((s) => s.trim());
  const goal = parts.find((s) => /^(?:目标|任务)[：:]/u.test(s));
  const constraints = parts.filter((s) => /^(?:禁止|不能|不得|不要|别动|必须|仅允许|只允许|硬约束[：:]|生产只读|不允许)/u.test(s));
  return { goal, constraints, signal };
}
function repeatedFailure(root, state) {
  const breaker = readBreakerState(state.taskId ? getTaskDir(root, state.taskId) : root);
  const verify = readTaskEvidence(root, "verify", state);
  return breaker.strikes >= 2 && breaker.lastHash && verify?.ok === false && (verify.breakerTripped || verify.signature?.hash === breaker.lastHash);
}
function validBrief(content) {
  const parts = content.trim().split(/^## /mu);
  return parts.length === 5 && !parts[0] && headings.every((title, index) => parts[index + 1].startsWith(title + "\n- ") && parts[index + 1].slice(title.length + 3).trim());
}
function updateBrief({ root, session, env, state, snapshot, managed, data = {}, save = false }) {
  const file = briefFile(root, state, session, env);
  const previous = session ? savedBrief(file) : {};
  let adopted;
  if (session && state.taskId && !previous.notes && save) {
    const pending = briefFile(root, { ...state, taskId: null }, session, env);
    const seed = savedBrief(pending);
    if (seed.notes && !seed.adopted) {
      previous.notes = { ...seed.notes };
      adopted = { pending, seed };
    }
  }
  const notes = previous.notes || {};
  if (data.constraints && data.replaceConstraints === true) notes.constraints = [];
  for (const field of fields2) {
    if (data[field] === void 0) continue;
    const items = lines(data[field]);
    notes[field] = field === "constraints" ? unique([...notes.constraints || [], ...items]) : items;
    if (notes[field].length > 12) throw Error("\u8BF7\u5148\u5408\u5E76\u540C\u7C7B\u4EA4\u63A5\u8981\u70B9\uFF0C\u6BCF\u9879\u6700\u591A 12 \u6761");
  }
  const task = state.stale ? null : state.task;
  const dirty = snapshot.uncommitted.split("\n").filter((s) => !["unavailable", "(clean)"].includes(s)).map((s) => s.replace(/^[ MADRCU?!]{1,2} /u, "")).filter((s) => !/^(?:\.scratch|\.craft|\.super-code|\.env)(?:[./]|$)/u.test(s));
  const files2 = unique(lines([...notes.files || [], ...dirty, ...lines(task?.scopeFiles)]));
  const repeated = !state.stale && repeatedFailure(root, state);
  const rollback = snapshot.head !== "unavailable" && snapshot.uncommitted !== "unavailable" && previous.head === snapshot.head && previous.dirty >= 4 && dirty.length * 4 <= previous.dirty;
  const goal = lines(notes.goal || task?.planSummary || managed?.topic);
  const progress = lines(notes.done || managed?.progress);
  if (rollback) notes.rollback = snapshot.head;
  const verify = readTaskEvidence(root, "verify", state);
  if (verify && !state.stale) {
    const status = verify.ok ? "\u901A\u8FC7" : "\u672A\u901A\u8FC7";
    progress.unshift("\u6700\u8FD1\u9A8C\u8BC1" + status + "\uFF0C\u9700\u6838\u5BF9\u5F53\u524D\u5DEE\u5F02");
  }
  const risks = unique(lines([
    ...notes.constraints || [],
    ...notes.decided || [],
    ...lines(managed?.decisions),
    ...notes.watch_out || [],
    ...notes.open || []
  ]));
  if (state.stale || state.planChanged) risks.unshift("\u4EFB\u52A1\u8BA1\u5212\u6216\u5206\u652F\u5DF2\u53D8\uFF0C\u91CD\u65B0\u6838\u5BF9\u8303\u56F4\u548C\u6388\u6743");
  if (repeated) risks.unshift("\u9A8C\u8BC1\u8FDE\u7EED\u91CD\u590D\u540C\u4E00\u9519\u8BEF\uFF0C\u5148\u590D\u73B0\u5E76\u66F4\u6362\u6392\u67E5\u65B9\u5411");
  if (notes.rollback === snapshot.head) risks.unshift("\u540C\u4E00\u63D0\u4EA4\u4E0B\u6539\u52A8\u6587\u4EF6\u5927\u5E45\u51CF\u5C11\uFF0C\u5148\u6838\u5BF9\u662F\u5426\u56DE\u6EDA");
  if (task) progress.push(state.effectiveApproved ? "\u5DF2\u8BB0\u5F55\u8BA1\u5212\uFF0C\u9A8C\u6536\u548C\u53D1\u5E03\u9700\u5355\u72EC\u6838\u5B9E" : "\u5F85\u6838\u5BF9\u8BA1\u5212\u5BA1\u6279");
  if (task?.mode === "manual" && task.approved) risks.push("\u9A8C\u8BC1\u901A\u8FC7\u540E\u4ECD\u9700\u4EBA\u5DE5\u9A8C\u6536");
  const next = lines(notes.next || managed?.next || task?.acceptanceItems);
  if (state.stale || state.planChanged) next.unshift("\u91CD\u65B0\u786E\u8BA4\u76EE\u6807\u3001\u7EA6\u675F\u4E0E\u6388\u6743\u540E\u518D\u7EE7\u7EED");
  if (repeated) next.unshift("\u590D\u73B0\u5931\u8D25\u5E76\u9A8C\u8BC1\u65B0\u7684\u6839\u56E0\u5047\u8BBE\uFF0C\u907F\u514D\u91CD\u590D\u4FEE\u6539");
  const sections = [
    [...goal.slice(0, 1), ...progress.slice(0, 5), ...lines([`\u5206\u652F ${snapshot.branch}\uFF0CHEAD ${snapshot.head}`])],
    files2.length ? files2.slice(0, 12) : ["\u672A\u8BB0\u5F55\u6587\u4EF6\uFF0C\u5148\u770B git status \u548C git diff"],
    risks.length ? risks : ["\u65E0\u989D\u5916\u8BB0\u5F55\uFF0C\u6838\u5BF9\u9879\u76EE\u89C4\u5219\u548C\u672C\u6B21\u6388\u6743"],
    next.length ? next.slice(0, 5) : ["\u4ECE\u78C1\u76D8\u6838\u5BF9\u4EFB\u52A1\u8303\u56F4\u4E0E\u6700\u65B0\u5DEE\u5F02\uFF0C\u518D\u786E\u8BA4\u5269\u4F59\u9A8C\u6536\u9879"]
  ];
  if (!goal.length) sections[0].unshift("\u76EE\u6807\u672A\u8BB0\u5F55\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u7528\u6237\u8981\u6C42");
  const content = sections.map((items, i) => "## " + headings[i] + "\n- " + items.join("\n- ")).join("\n\n") + "\n";
  if (!validBrief(content) || content.length > 6400) throw Error("\u4EA4\u63A5\u5185\u5BB9\u8FC7\u957F\u6216\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5148\u7CBE\u7B80");
  if (save && session) {
    fs14.mkdirSync(path13.dirname(file), { recursive: true, mode: 448 });
    atomic(file, JSON.stringify({ notes, content, dirty: dirty.length, head: snapshot.head }));
    if (adopted) atomic(adopted.pending, JSON.stringify({ ...adopted.seed, adopted: state.taskId }));
  }
  return { content, file, repeated, rollback };
}

// craft-super-code/scripts/handoff.mjs
import fs15 from "node:fs";
import path14 from "node:path";
import { spawnSync as spawnSync3 } from "node:child_process";
import { fileURLToPath } from "node:url";
var SCHEMA = "super-code.handoff.v1";
var DEFAULT_REASON = "manual";
var VALID_REASONS = ["context-threshold", "compact", "manual", "handover"];
var DEFAULT_OUTPUT = path14.join(".scratch", "super-code-handoff", "handoff.md");
var HANDOFF_DIR = path14.join(".scratch", "super-code-handoff");
var ARCHIVE_DIR = path14.join(HANDOFF_DIR, "archive");
var INDEX_PATH = path14.join(".super-code", "handoff-index.json");
var FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var PLACEHOLDER = "- (\u5F85\u8865\u5145)";
var SECTION_HEADINGS = {
  goal: "Goal",
  done: "Done",
  next: "Next",
  decided: "Decided",
  open: "Open",
  watch_out: "Watch out"
};
var SECTION_ORDER = ["goal", "done", "next", "decided", "open", "watch_out"];
var REQUIRED_SECTIONS = ["Goal", "Done", "Next", "Decided", "Open", "Watch out", "Context snapshot"];
var FRONTMATTER_FIELDS = ["schema", "reason", "status", "generated_at", "branch", "head"];
var UsageError = class extends Error {
};
function usage() {
  return `handoff.mjs \u2014 \u8DE8 session \u4EA4\u63A5\u6E05\u5355\u5DE5\u5177

Usage:
  node scripts/handoff.mjs generate --root DIR [--reason REASON] [--data '<json>'] [--output PATH] [--json]
  node scripts/handoff.mjs validate --root DIR [--input PATH] [--json]
  node scripts/handoff.mjs resume --root DIR [--json]
  node scripts/handoff.mjs clear --root DIR [--json]
  node scripts/handoff.mjs --help

REASON: context-threshold | compact | manual | handover\uFF08\u9ED8\u8BA4 manual\uFF09
\u9ED8\u8BA4\u8F93\u51FA: <root>/.scratch/super-code-handoff/handoff.md
\u7D22\u5F15:     <root>/.super-code/handoff-index.json

Exit codes: 0 \u6210\u529F/pass, 1 \u68C0\u67E5\u5931\u8D25\u6216\u62D2\u7EDD, 2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs2(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return { command: null, root: process.cwd(), reason: DEFAULT_REASON, data: null, output: null, input: null, json: false, help: true };
  }
  const [command, ...rest] = argv;
  const args = { command, root: process.cwd(), reason: DEFAULT_REASON, data: null, output: null, input: null, json: false, help: false };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    switch (arg) {
      case "--root":
        args.root = rest[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--reason":
        args.reason = rest[++i];
        if (!args.reason) throw new UsageError("--reason \u9700\u8981\u4E00\u4E2A\u503C");
        if (!VALID_REASONS.includes(args.reason)) {
          throw new UsageError(`--reason \u5FC5\u987B\u662F ${VALID_REASONS.join(" | ")} \u4E4B\u4E00`);
        }
        break;
      case "--data":
        args.data = rest[++i];
        if (args.data === void 0) throw new UsageError("--data \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--output":
        args.output = rest[++i];
        if (!args.output) throw new UsageError("--output \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--input":
        args.input = rest[++i];
        if (!args.input) throw new UsageError("--input \u9700\u8981\u4E00\u4E2A\u503C");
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
        throw new UsageError(`\u591A\u4F59\u7684\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
function parseData(raw) {
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new UsageError(`--data \u4E0D\u662F\u5408\u6CD5 JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UsageError("--data \u5FC5\u987B\u662F\u4E00\u4E2A JSON \u5BF9\u8C61");
  }
  return parsed;
}
function readJsonFile(filePath) {
  try {
    const parsed = JSON.parse(fs15.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonFile(filePath, value) {
  fs15.mkdirSync(path14.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.tmp`;
  fs15.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, "utf8");
  fs15.renameSync(temp, filePath);
}
function gitValue(root, args) {
  try {
    const result = spawnSync3("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 5e3,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024
    });
    if (result.error || result.status !== 0) return null;
    return String(result.stdout || "").trim();
  } catch {
    return null;
  }
}
function collectSnapshot(root) {
  const branch = gitValue(root, ["rev-parse", "--abbrev-ref", "HEAD"]) || "unavailable";
  const head = gitValue(root, ["rev-parse", "HEAD"]) || "unavailable";
  const status = gitValue(root, ["status", "--porcelain"]);
  const uncommitted = status === null ? "unavailable" : status === "" ? "(clean)" : status;
  const loopState = readJsonFile(path14.join(root, ".super-code", "loop", "state.json"));
  const loop = loopState ? {
    status: loopState.status ?? "unavailable",
    iteration: loopState.iteration ?? "unavailable",
    promise: loopState.completionPromise ?? loopState.promise ?? "unavailable"
  } : { status: "unavailable", iteration: "unavailable", promise: "unavailable" };
  const task = readJsonFile(path14.join(root, ".craft", "tmp", "task-gate.json"));
  const mode = task?.mode === "auto" ? "auto" : "manual";
  const presentPaths = [];
  for (const candidate of ["spec.md", "SPEC.md", "issues", "docs/spec", "spec"]) {
    if (fs15.existsSync(path14.join(root, candidate))) presentPaths.push(candidate);
  }
  return {
    branch,
    head,
    uncommitted,
    loop,
    mode,
    spec_issues_paths: presentPaths.length > 0 ? presentPaths.join(", ") : "unavailable"
  };
}
function yamlScalar(value) {
  const text2 = value === null || value === void 0 ? "" : String(value);
  return `"${text2.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
}
function renderSection(key) {
  const heading = SECTION_HEADINGS[key];
  return `## ${heading}

${PLACEHOLDER}`;
}
function bodyFromData(data = {}) {
  const sections = [];
  for (const key of SECTION_ORDER) {
    const value = data[key];
    if (value === void 0 || value === null || value === "" || Array.isArray(value) && value.length === 0) {
      sections.push(renderSection(key));
      continue;
    }
    const items = Array.isArray(value) ? value : [value];
    const lines2 = items.filter((item) => item !== null && item !== void 0 && String(item).trim() !== "").map((item) => String(item).replace(/\r?\n/g, " ").trim());
    const body = Array.isArray(value) ? lines2.map((line) => `- ${line}`).join("\n") : lines2.join("\n");
    sections.push(`## ${SECTION_HEADINGS[key]}

${body || PLACEHOLDER}`);
  }
  return sections.join("\n\n");
}
function renderSnapshot(snapshot) {
  const lines2 = [
    `- Git \u5206\u652F: ${snapshot.branch}`,
    `- Git HEAD: ${snapshot.head}`,
    `- \u672A\u63D0\u4EA4\u6587\u4EF6 (git status --porcelain): ${snapshot.uncommitted}`,
    `- Loop \u72B6\u6001: ${snapshot.loop.status}; \u8FED\u4EE3: ${snapshot.loop.iteration}; promise: ${snapshot.loop.promise}`,
    `- Mode: ${snapshot.mode}`,
    `- spec/issues \u8DEF\u5F84: ${snapshot.spec_issues_paths}`
  ];
  return `## Context snapshot

${lines2.join("\n")}`;
}
function renderHandoff({ root, reason, data = {}, now: now2 = () => (/* @__PURE__ */ new Date()).toISOString() }) {
  const snapshot = collectSnapshot(root);
  const generatedAt = data.generated_at ? String(data.generated_at) : now2();
  const frontmatter = [
    "---",
    `schema: ${yamlScalar(SCHEMA)}`,
    `reason: ${yamlScalar(reason)}`,
    `status: ${yamlScalar("active")}`,
    `generated_at: ${yamlScalar(generatedAt)}`,
    `mode: ${yamlScalar(snapshot.mode)}`,
    `branch: ${yamlScalar(data.branch ?? snapshot.branch)}`,
    `head: ${yamlScalar(data.head ?? snapshot.head)}`,
    "---"
  ];
  return {
    content: `${frontmatter.join("\n")}

${bodyFromData(data)}

${renderSnapshot(snapshot)}
`,
    generatedAt,
    snapshot
  };
}
function parseFrontmatter(content) {
  const lines2 = String(content || "").split(/\r?\n/);
  if (lines2[0] !== "---") return null;
  const end = lines2.indexOf("---", 1);
  if (end === -1) return null;
  const result = {};
  for (const line of lines2.slice(1, end)) {
    const match = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    result[match[1]] = value;
  }
  return result;
}
function validateContent(content) {
  const errors = [];
  const text2 = String(content || "");
  if (validBrief(text2)) return { ok: true, errors: [] };
  const frontmatter = parseFrontmatter(text2);
  if (!frontmatter) {
    errors.push("\u7F3A\u5C11 frontmatter\uFF08\u5FC5\u987B\u4EE5 --- \u5305\u88F9\uFF09");
  } else {
    for (const field of FRONTMATTER_FIELDS) {
      if (frontmatter[field] === void 0 || frontmatter[field] === "") {
        errors.push(`frontmatter \u7F3A\u5C11\u5B57\u6BB5: ${field}`);
      }
    }
    if (frontmatter.schema !== SCHEMA) errors.push(`frontmatter.schema \u5FC5\u987B\u4E3A ${SCHEMA}`);
    if (frontmatter.status !== "active") errors.push('frontmatter.status \u5FC5\u987B\u4E3A "active"');
    if (frontmatter.generated_at && Number.isNaN(Date.parse(frontmatter.generated_at))) {
      errors.push("frontmatter.generated_at \u4E0D\u662F\u5408\u6CD5 ISO \u65F6\u95F4");
    }
  }
  for (const section of REQUIRED_SECTIONS) {
    const match = new RegExp(`^##\\s+${section.replace(/ /g, "\\s+")}\\s*$`, "m").exec(text2);
    if (!match) {
      errors.push(`\u7F3A\u5C11\u5FC5\u9700\u8282: ## ${section}`);
      continue;
    }
    const after = text2.slice(match.index + match[0].length);
    const body = after.split(/^##\s+/m)[0].trim();
    if (!body) errors.push(`\u8282\u5185\u5BB9\u4E3A\u7A7A: ## ${section}`);
  }
  return { ok: errors.length === 0, errors };
}
function indexFilePath(index, root) {
  if (index && typeof index.path === "string" && index.path) {
    return path14.isAbsolute(index.path) ? index.path : path14.resolve(root, index.path);
  }
  return path14.join(root, ...DEFAULT_OUTPUT.split("/"));
}
function readIndex(root) {
  return readJsonFile(path14.join(root, ...INDEX_PATH.split("/")));
}
function writeIndex(root, entry) {
  writeJsonFile(path14.join(root, ...INDEX_PATH.split("/")), entry);
}
function readActiveHandoff(root) {
  const index = readIndex(root);
  if (!index || index.status !== "active") return null;
  const filePath = indexFilePath(index, root);
  if (!fs15.existsSync(filePath)) return null;
  const content = fs15.readFileSync(filePath, "utf8");
  const frontmatter = parseFrontmatter(content);
  if (!frontmatter || frontmatter.status !== "active") return null;
  return { filePath, content, frontmatter, index };
}
function emit(result, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(result)}
`);
    return;
  }
  if (result && result.ok === false) {
    for (const error of result.errors || []) console.error(`handoff: ${error}`);
    return;
  }
  if (result === null) {
    process.stdout.write("null\n");
    return;
  }
  process.stdout.write(`${result.text || JSON.stringify(result)}
`);
}
function cmdGenerate(args) {
  const data = parseData(args.data);
  const root = path14.resolve(args.root);
  if (!fs15.existsSync(root) || !fs15.statSync(root).isDirectory()) {
    console.error(`handoff: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const outputPath = args.output ? path14.resolve(args.output) : path14.join(root, ...DEFAULT_OUTPUT.split("/"));
  const insideWorkspace = isWithin(outputPath, path14.join(root, ".scratch")) || isWithin(outputPath, path14.join(root, ".super-code"));
  if (!insideWorkspace) {
    console.error("handoff: --output \u5FC5\u987B\u4F4D\u4E8E <root>/.scratch/ \u6216 <root>/.super-code/ \u4E0B");
    return 2;
  }
  const { content, generatedAt } = renderHandoff({ root, reason: args.reason, data });
  const check2 = validateContent(content);
  if (!check2.ok) {
    console.error(`handoff: \u751F\u6210\u7ED3\u679C\u5185\u90E8\u6821\u9A8C\u5931\u8D25: ${check2.errors.join("; ")}`);
    return 2;
  }
  fs15.mkdirSync(path14.dirname(outputPath), { recursive: true });
  fs15.writeFileSync(outputPath, content, "utf8");
  writeIndex(root, {
    schema: SCHEMA,
    path: path14.relative(root, outputPath).split(path14.sep).join("/"),
    status: "active",
    generated_at: generatedAt,
    reason: args.reason
  });
  const relative = path14.relative(root, outputPath).split(path14.sep).join("/");
  if (args.json) {
    emit({ ok: true, path: relative, generated_at: generatedAt, reason: args.reason, validation: check2 }, true);
  } else {
    console.log(`handoff: \u5DF2\u751F\u6210 ${relative}\uFF08generated_at=${generatedAt}, reason=${args.reason}\uFF09`);
  }
  return 0;
}
function isWithin(target2, dir) {
  const rel = path14.relative(dir, target2);
  return rel !== ".." && !rel.startsWith(`..${path14.sep}`) && !path14.isAbsolute(rel);
}
function cmdValidate(args) {
  const root = path14.resolve(args.root);
  const inputPath = args.input ? path14.resolve(args.input) : indexFilePath(readIndex(root), root);
  if (!fs15.existsSync(inputPath)) {
    const result2 = { ok: false, path: inputPath, errors: ["\u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728"] };
    emit(result2, args.json);
    if (!args.json) console.error(`handoff: \u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728: ${inputPath}`);
    return 1;
  }
  const content = fs15.readFileSync(inputPath, "utf8");
  const check2 = validateContent(content);
  const result = { ok: check2.ok, path: path14.relative(root, inputPath).split(path14.sep).join("/"), errors: check2.errors };
  if (args.json) {
    emit(result, true);
  } else if (check2.ok) {
    console.log(`handoff: \u6821\u9A8C\u901A\u8FC7 ${result.path}`);
  } else {
    for (const error of check2.errors) console.error(`handoff: ${error}`);
  }
  return check2.ok ? 0 : 1;
}
function cmdResume(args) {
  const root = path14.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    emit(null, args.json);
    return 0;
  }
  const text2 = String(active2.content);
  const goal = sectionBody(text2, "Goal");
  const next = sectionBody(text2, "Next");
  const open = sectionBody(text2, "Open");
  const done = sectionBody(text2, "Done");
  const nextLines = next.split(/\r?\n/).filter((line) => line.trim()).slice(0, 3);
  const doneLines = done === PLACEHOLDER ? [] : done.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line));
  const openCount = open === PLACEHOLDER ? 0 : open.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line)).length;
  const resumePoint = String(nextLines[0] || "\u5F85\u5B9A").replace(/^\s*[-*]\s+/, "");
  const relPath = path14.relative(root, active2.filePath).split(path14.sep).join("/");
  const instruction = [
    `\u5148\u8BFB\u53D6 ${relPath} \u518D\u7EE7\u7EED\u5DE5\u4F5C\u3002`,
    `Goal: ${goal.replace(/\r?\n/g, " ")}`,
    `Done\uFF08\u7EE7\u627F\uFF0C\u4E0D\u8981\u91CD\u505A\uFF09: ${doneLines.length} \u9879${doneLines.length ? "\uFF1A" + doneLines.join(" ").replace(/\r?\n/g, " ") : ""}`,
    "Next:",
    ...nextLines.map((line) => `  ${line}`),
    `Open \u6570\u91CF: ${openCount}`,
    `Resume point: ${resumePoint}`,
    "\u7EE7\u627F\u7684\u58F0\u660E\u9700\u5728\u771F\u5B9E\u4EA7\u7269\u4E0A\u518D\u9A8C\u8BC1\uFF0C\u4E0D\u80FD\u53EA\u4FE1\u524D\u4E00\u4F1A\u8BDD\u7684\u81EA\u62A5\u3002"
  ].join("\n");
  if (args.json) {
    emit({
      instruction,
      path: relPath,
      goal,
      next: nextLines,
      done_inherited: doneLines,
      resume_point: nextLines[0] || null,
      open_count: openCount,
      generated_at: active2.frontmatter.generated_at,
      reason: active2.frontmatter.reason
    }, true);
  } else {
    process.stdout.write(`${instruction}
`);
  }
  return 0;
}
function sectionBody(content, heading) {
  const match = new RegExp(`^##\\s+${heading}\\s*$`, "m").exec(content);
  if (!match) return PLACEHOLDER;
  const after = content.slice(match.index + match[0].length);
  return after.split(/^##\s+/m)[0].trim() || PLACEHOLDER;
}
function cmdClear(args) {
  const root = path14.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    const result = { ok: false, errors: ["\u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863"] };
    emit(result, args.json);
    if (!args.json) console.error("handoff: \u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863");
    return 1;
  }
  const generatedAt = active2.frontmatter.generated_at || (/* @__PURE__ */ new Date()).toISOString();
  const safeStamp = generatedAt.replace(/[^A-Za-z0-9._-]/g, "-");
  const archivePath = path14.join(root, ...ARCHIVE_DIR.split("/"), `${safeStamp}.md`);
  fs15.mkdirSync(path14.dirname(archivePath), { recursive: true });
  fs15.writeFileSync(archivePath, active2.content, "utf8");
  fs15.rmSync(path14.join(root, ...INDEX_PATH.split("/")), { force: true });
  if (fs15.existsSync(path14.join(root, ...INDEX_PATH.split("/")))) {
    console.error("handoff: \u6E05\u9664\u7D22\u5F15\u5931\u8D25");
    return 2;
  }
  const relative = path14.relative(root, archivePath).split(path14.sep).join("/");
  if (args.json) {
    emit({ ok: true, archived: relative }, true);
  } else {
    console.log(`handoff: \u5DF2\u5F52\u6863\u81F3 ${relative} \u5E76\u6E05\u9664\u6D3B\u52A8\u7D22\u5F15`);
  }
  return 0;
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs2(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    throw err;
  }
  if (args.help || !args.command) {
    console.log(usage());
    return 0;
  }
  try {
    switch (args.command) {
      case "generate":
        return cmdGenerate(args);
      case "validate":
        return cmdValidate(args);
      case "resume":
        return cmdResume(args);
      case "clear":
        return cmdClear(args);
      default:
        throw new UsageError(`\u672A\u77E5\u5B50\u547D\u4EE4: ${args.command}`);
    }
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    console.error(`handoff: \u610F\u5916\u9519\u8BEF: ${err && err.stack ? err.stack : err}`);
    return 2;
  }
}
var invokedDirectly = Boolean(process.argv[1]) && path14.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && path14.basename(process.argv[1]) === "handoff.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync4 } from "node:child_process";
import fs16 from "node:fs";
import os5 from "node:os";
import path15 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync, readFileSync as readFileSync2 } from "node:fs";
import { join as join3 } from "node:path";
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
  const lines2 = text2.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
  const root = {};
  const stack = [
    { indent: -1, container: root }
  ];
  for (let idx = 0; idx < lines2.length; idx += 1) {
    const line = lines2[idx];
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
      const next = lines2[idx + 1];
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
function runGit(repoRoot, args, timeout = 5e3) {
  const res = spawnSync4("git", args, {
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
    const st = fs16.lstatSync(filePath);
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
function mergeWorkflows(baseFlows, overrideFlows, mainBranch, roles2) {
  const merged = {};
  for (const [k, v] of Object.entries(baseFlows)) {
    merged[k] = {
      prefix: v.prefix,
      base: v.base || mainBranch,
      promote: v.promote.map((b) => roles2[b]).filter(Boolean)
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
  const repoScope = `repo/${path15.basename(path15.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os5.homedir();
  const roots = [
    path15.join(homeDir, ".craft-context"),
    path15.join(repoRoot, ".craft", "context", "team"),
    path15.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path15.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs16.readFileSync(indexPath, "utf8");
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
        const notePath = path15.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs16.readFileSync(notePath, "utf8")}`;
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
    const parsed = parseSimpleYaml(fs16.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
    throw Error("Cannot read Git topology config");
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path15.resolve(repoRoot);
  const sources2 = [];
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
    sources2.push(label);
    if (typeof layer.mainBranch === "string") record("trunk", { branch: layer.mainBranch.trim() }, label);
    const mapping = layer.branchRoles;
    if (mapping !== void 0 && (!mapping || typeof mapping !== "object" || Array.isArray(mapping))) {
      throw Error("Expected git.branchRoles mapping");
    }
    const roles2 = Object.entries(mapping ?? {});
    if (roles2.length > 32) throw Error("Too many git.branchRoles entries");
    for (const [role, row] of roles2) record(role, row, label);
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
    const config = readGitConfigLayer(path15.join(dir, file));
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
  if (primary && primary !== fs16.realpathSync(absRoot)) {
    shared(primary, "craft-branches.yaml", "primary/craft-branches.yaml");
    shared(primary, ".craft/config.yaml", "primary/.craft/config.yaml");
  }
  shared(absRoot, "craft-branches.yaml", "craft-branches.yaml");
  applyLayer(".craft/config.yaml", readGitConfigLayer(path15.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path15.join(absRoot, ".craft", "config.local.yaml")));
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
    sources: sources2
  };
}
function protectedBranch(config, branch) {
  return Boolean(branch && (branch.startsWith("release/") || config.protectedBranches.includes(branch)));
}

// craft-super-code/scripts/lib/continuity.mjs
import path16 from "node:path";
import fs17 from "node:fs";
import { randomUUID as randomUUID3 } from "node:crypto";
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var text = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var common = (root) => fs17.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load2(dir) {
  const file = path16.join(dir, "worktrees.json");
  const stat3 = fs17.lstatSync(file, { throwIfNoEntry: false });
  if (!stat3) return [];
  if (!stat3.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs17.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path16.join(dir, "writer.lock");
  fs17.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 384 });
  try {
    const tasks = load2(dir);
    const save = () => atomic(path16.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    fs17.unlinkSync(lock);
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
  const taskId = `task-${randomUUID3().slice(0, 12)}`;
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
  if (!wt || !fs17.existsSync(wt) || common(root) !== common(wt) || branchOf(wt) !== task.branch || fs17.realpathSync(wt) !== fs17.realpathSync(git(wt, "rev-parse", "--show-toplevel"))) throw Error("Worktree missing or branch changed; use doctor");
  return wt;
}
function observe(root, task) {
  const wt = verifyPath(root, task);
  task.head = git(wt, "rev-parse", "HEAD");
  task.lastCommitAt = git(wt, "log", "-1", "--format=%cI");
  task.dirtyCount = git(wt, "status", "--porcelain", "--untracked-files=all", "-z").split("\0").filter(Boolean).length;
  const read2 = (name) => {
    const file = path16.join(wt, ".craft", "tmp", `${name}.json`);
    try {
      if (fs17.realpathSync(file) !== path16.join(fs17.realpathSync(wt), ".craft", "tmp", `${name}.json`) || fs17.statSync(file).size > 512 * 1024) return {};
      return JSON.parse(fs17.readFileSync(file, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const gate = read2("task-gate");
  if (gate.taskId && gate.branch === task.branch) {
    task.gateId = text(gate.taskId);
    task.delivery = text(gate.deliveryStatus);
    const state = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/u.test(gate.taskId) ? read2(`tasks/${gate.taskId}/state`) : {};
    if (!task.progress) task.progress = text(state.planSummary);
    if (!task.next && Array.isArray(state.acceptanceItems)) task.next = text(state.acceptanceItems.join(", "));
    const verify = read2("verify-last");
    const review = read2("review-last");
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
  if (env.SC_CONTINUITY === "off" || !fs17.existsSync(path16.join(root, ".git"))) return;
  const branch = branchOf(root);
  if (!branch || protectedBranches.includes(branch)) return;
  if (protectedBranch(loadGitTopologyConfig(root), branch)) return;
  const owner = ownerFor(input, env);
  return transaction(root, (tasks, dir) => {
    const task = active(tasks, branch) ?? fresh(root, branch, fs17.realpathSync(root), {});
    if (task.worktreePath !== fs17.realpathSync(root)) {
      if (fs17.existsSync(task.worktreePath)) throw Error("Worktree path changed; check doctor");
      task.worktreePath = fs17.realpathSync(root);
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

// craft-super-code/hooks/stop-gate.mjs
import fs25 from "node:fs";
import path24 from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

// craft-super-code/scripts/lib/dispatch.mjs
import path20 from "node:path";

// craft-super-code/scripts/lib/knowledge.mjs
import fs18 from "node:fs";

// craft-context/knowledge.mjs
import { createHash as createHash6 } from "node:crypto";

// ../craft-common/craft-common-base/advice.mjs
function check(ok) {
  if (!ok) throw new Error("Invalid task evidence");
}
function count(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}

// craft-context/knowledge.mjs
var sources = [
  "personal",
  "team",
  "project",
  "repository",
  "task",
  "branches",
  "config",
  "localConfig"
];
var kinds = ["workflow", "branch", "contract", "domain", "preference", "lesson", "constraint"];
var readable = /* @__PURE__ */ new Set([
  "trunk",
  "test",
  "staging",
  "release",
  "checks",
  "style",
  "unit",
  "integration",
  "contract",
  "manual",
  "review",
  "required",
  "optional",
  "node",
  "python",
  "go",
  "java",
  "typescript",
  "lint",
  "build",
  "format"
]);
var ageLimit = 30 * 864e5;
var hash2 = (text2) => createHash6("sha256").update(text2).digest("hex");
function validText(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}
function relevant(row, source, task) {
  if (source === "task" || row.taskId !== void 0) {
    check(validText(row.taskId));
    if (row.taskId !== task.taskId) return false;
  }
  if (row.path !== void 0) {
    check(validText(row.path));
    if (!task.scopeFiles.some((file) => file === row.path || file.startsWith(`${row.path}/`))) return false;
  }
  if (row.keyword !== void 0) {
    check(validText(row.keyword));
    const text2 = [task.planSummary, ...task.acceptanceItems, ...task.scopeFiles].join("\n");
    if (!text2.toLowerCase().includes(row.keyword.toLowerCase())) return false;
  }
  return true;
}
function normalize(row, source, index, now2) {
  check(kinds.includes(row.kind) && validText(row.key) && validText(row.value));
  check(row.revoked === void 0 || typeof row.revoked === "boolean");
  const verified2 = count(row.verifiedAt ?? 0);
  const evidenceHash = row.evidence === void 0 ? null : hash2(row.evidence);
  const expired = row.expiresAt !== void 0 && count(row.expiresAt) <= now2 || verified2 > 0 && now2 - verified2 >= ageLimit;
  const current = verified2 > 0 && verified2 <= now2 && validText(row.evidence);
  const entry = {
    source,
    index,
    kind: row.kind,
    keyHash: hash2(row.key),
    valueHash: hash2(row.value),
    evidenceHash,
    key: readable.has(row.key) ? row.key : null,
    value: readable.has(row.value) ? row.value : null,
    state: "current"
  };
  if (row.revoked) entry.state = "revoked";
  else if (expired) entry.state = "expired";
  else if (!current) entry.state = "unverified";
  return entry;
}
function govern(layers, task, now2, unavailable = []) {
  count(now2);
  check(layers && typeof layers === "object" && !Array.isArray(layers));
  const facts = [];
  const groups = /* @__PURE__ */ new Map();
  for (const [source, rows2] of Object.entries(layers)) {
    check(sources.includes(source));
    const batch = [];
    try {
      check(Array.isArray(rows2) && rows2.length <= 32);
      for (const [index, row] of rows2.entries()) {
        if (relevant(row, source, task)) batch.push(normalize(row, source, index, now2));
      }
    } catch {
      unavailable.push(source);
      continue;
    }
    for (const fact of batch) {
      const key = fact.kind + fact.keyHash;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(fact);
      facts.push(fact);
    }
  }
  let conflicts = 0;
  for (const group of groups.values()) {
    const withdrawn = group.some((item) => item.state === "revoked");
    const live = group.filter((item) => item.state !== "expired");
    const conflict = !withdrawn && new Set(live.map((item) => item.valueHash)).size > 1;
    if (conflict) conflicts++;
    for (const item of group) {
      item.action = "revalidate";
      if (withdrawn) item.action = "withdraw";
      else if (conflict) item.action = "resolve_conflict";
      else if (!unavailable.length && item.state === "current") item.action = "consult";
      item.confidence = item.action === "consult" ? "reported" : "low";
    }
  }
  const status = facts.length ? "available" : "unknown";
  return {
    advisory: true,
    status: unavailable.length ? "partial" : status,
    facts,
    conflicts,
    unavailable,
    expired: facts.filter((item) => item.state === "expired").length,
    revoked: facts.filter((item) => item.state === "revoked").length,
    revalidate: facts.filter((item) => item.action === "revalidate").length
  };
}

// craft-super-code/scripts/lib/knowledge.mjs
var files = {
  personal: ".craft/knowledge/personal.json",
  team: "craft-team.json",
  project: "craft-project.json",
  repository: "craft-knowledge.json",
  task: ".craft/knowledge/task.json",
  branches: "craft-branches.yaml",
  config: ".craft/config.yaml",
  localConfig: ".craft/config.local.yaml"
};
function roles(text2) {
  const mapping = parseSimpleYaml(text2).git?.branchRoles ?? {};
  if (typeof mapping !== "object" || Array.isArray(mapping)) throw Error("Invalid roles");
  return Object.entries(mapping).map(([key, role]) => ({
    kind: "branch",
    key,
    value: role.branch,
    evidence: role.evidence
  }));
}
function knowledge(root, task, now2 = Date.now()) {
  const layers = {};
  const unavailable = [];
  for (const [source, file] of Object.entries(files)) {
    try {
      if (!fs18.existsSync(safePath(root, file))) continue;
      const text2 = readEvidence(root, file, 32768);
      layers[source] = file.endsWith(".yaml") ? roles(text2) : JSON.parse(text2);
    } catch {
      unavailable.push(source);
    }
  }
  return govern(layers, task, now2, unavailable);
}

// craft-super-code/scripts/lib/experiment.mjs
import fs19 from "node:fs";
import path17 from "node:path";

// craft-super-code/scripts/lib/session-health.mjs
import fs20 from "node:fs";
import os6 from "node:os";
import path18 from "node:path";
var windowMs = 15 * 6e4;

// craft-codebase/structural-parser.ts
import path19 from "node:path";
function detectLanguage(filePath) {
  const ext = path19.extname(filePath).toLowerCase();
  if (ext === ".java") return "java";
  if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") return "javascript";
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  return null;
}
function expandLeadingContext(lines2, startLine, language) {
  let idx = Math.max(0, startLine - 1);
  let inBlockComment = false;
  while (idx > 0) {
    const prev = lines2[idx - 1].trim();
    if (inBlockComment) {
      idx -= 1;
      if (prev.startsWith("/*")) inBlockComment = false;
      continue;
    }
    if (prev === "") break;
    if (language === "python") {
      if (prev.startsWith("@") || prev.startsWith("#")) {
        idx -= 1;
        continue;
      }
      break;
    }
    if (prev.startsWith("@") || prev.startsWith("//") || prev.startsWith("*")) {
      idx -= 1;
      continue;
    }
    if (prev.endsWith("*/")) {
      idx -= 1;
      if (!prev.startsWith("/*")) inBlockComment = true;
      continue;
    }
    if (prev.startsWith("/*")) {
      idx -= 1;
      continue;
    }
    break;
  }
  return idx + 1;
}
function findBraceBlockEnd(lines2, startIdx, language) {
  let depth = 0;
  let seenOpen = false;
  let inBlockComment = false;
  let inBacktick = false;
  const templateExprBraces = [];
  for (let i = startIdx; i < lines2.length; i += 1) {
    const line = lines2[i];
    let quote = null;
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      const next = line[c + 1];
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          c += 1;
        }
        continue;
      }
      if (quote) {
        if (ch === "\\") {
          c += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (inBacktick) {
        if (language !== "go" && ch === "\\") {
          c += 1;
          continue;
        }
        if (language !== "go" && ch === "$" && next === "{") {
          inBacktick = false;
          templateExprBraces.push(0);
          c += 1;
          continue;
        }
        if (ch === "`") inBacktick = false;
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        c += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "`") {
        inBacktick = true;
        continue;
      }
      if (ch === "{") {
        if (templateExprBraces.length > 0) {
          templateExprBraces[templateExprBraces.length - 1] += 1;
        } else {
          depth += 1;
          seenOpen = true;
        }
      } else if (ch === "}") {
        if (templateExprBraces.length > 0) {
          const top = templateExprBraces[templateExprBraces.length - 1];
          if (top > 0) {
            templateExprBraces[templateExprBraces.length - 1] = top - 1;
          } else {
            templateExprBraces.pop();
            inBacktick = true;
          }
        } else {
          depth -= 1;
          if (seenOpen && depth <= 0) return i + 1;
        }
      }
    }
    if (!seenOpen && !inBlockComment && !inBacktick && line.trim().endsWith(";")) return i + 1;
  }
  return startIdx + 1;
}
function scanPythonTripleQuoteState(line, current) {
  let state = current;
  let singleQuote = null;
  for (let c = 0; c < line.length; c += 1) {
    const ch = line[c];
    if (state) {
      if (ch === "\\") {
        c += 1;
        continue;
      }
      if (line.startsWith(state, c)) {
        state = null;
        c += 2;
      }
      continue;
    }
    if (singleQuote) {
      if (ch === "\\") {
        c += 1;
        continue;
      }
      if (ch === singleQuote) singleQuote = null;
      continue;
    }
    if (ch === "#") break;
    if (line.startsWith('"""', c)) {
      state = '"""';
      c += 2;
    } else if (line.startsWith("'''", c)) {
      state = "'''";
      c += 2;
    } else if (ch === '"' || ch === "'") {
      singleQuote = ch;
    }
  }
  return state;
}
function findPythonBlockEnd(lines2, startIdx) {
  const baseLine = lines2[startIdx];
  const baseIndent = baseLine.length - baseLine.trimStart().length;
  let end = startIdx + 1;
  let tripleQuote = null;
  for (let i = startIdx + 1; i < lines2.length; i += 1) {
    const raw = lines2[i];
    if (tripleQuote) {
      end = i + 1;
      tripleQuote = scanPythonTripleQuoteState(raw, tripleQuote);
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent <= baseIndent) break;
    end = i + 1;
    tripleQuote = scanPythonTripleQuoteState(raw, null);
  }
  return end;
}
function cleanSignature(line) {
  return line.trim().replace(/\s*\{\s*$/u, "").replace(/\s*:\s*$/u, "").replace(/\s+/gu, " ");
}
function stripCCommentsPreservingLines(content) {
  const out = [];
  let inBlock = false;
  let quote = null;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];
    if (inBlock) {
      if (ch === "\n") {
        out.push("\n");
      } else if (ch === "*" && next === "/") {
        inBlock = false;
        out.push("  ");
        i += 1;
      } else {
        out.push(" ");
      }
      continue;
    }
    if (quote) {
      out.push(ch);
      if (ch === "\\" && i + 1 < content.length) {
        out.push(content[i + 1]);
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < content.length && content[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      if (i < content.length) out.push("\n");
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      out.push("  ");
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    }
    out.push(ch);
  }
  return out.join("");
}
function lineNumberAt(text2, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text2[i] === "\n") line += 1;
  }
  return line;
}
var TS_IMPORT_FROM_RE = /\bimport\s+(?:type\s+)?[^;'"`]+?\s+from\s+["']([^"'\n]+)["']/gu;
var TS_SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])\s*import\s+["']([^"'\n]+)["']/gu;
var TS_EXPORT_FROM_RE = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^{};'"]*\})\s+from\s+["']([^"'\n]+)["']/gu;
var TS_REQUIRE_RE = /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/gu;
var TS_DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/gu;
var GO_IMPORT_SINGLE_RE = /^\s*import\s+(?:(?:[A-Za-z_]\w*|_|\.)\s+)?"([^"]+)"/u;
var GO_IMPORT_ENTRY_RE = /^\s*(?:(?:[A-Za-z_]\w*|_|\.)\s+)?"([^"]+)"/u;
var JAVA_IMPORT_RE = /^\s*import\s+(?:static\s+)?([A-Za-z_][\w.*]*)\s*;/u;
function extractImports(content, language) {
  const normalized = content.replace(/\r\n/gu, "\n");
  const imports = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (target2, kind, line) => {
    const cleaned = target2.trim();
    if (!cleaned) return;
    const key = `${line}\0${kind}\0${cleaned}`;
    if (seen.has(key)) return;
    seen.add(key);
    imports.push({ target: cleaned, kind, line });
  };
  if (language === "typescript" || language === "javascript") {
    const stripped = stripCCommentsPreservingLines(normalized);
    const collect = (re, kind) => {
      re.lastIndex = 0;
      for (const m of stripped.matchAll(re)) {
        add(m[1], kind, lineNumberAt(stripped, m.index));
      }
    };
    collect(TS_IMPORT_FROM_RE, "es");
    collect(TS_SIDE_EFFECT_IMPORT_RE, "es");
    collect(TS_EXPORT_FROM_RE, "reexport");
    collect(TS_REQUIRE_RE, "require");
    collect(TS_DYNAMIC_IMPORT_RE, "dynamic");
    return imports.sort((a, b) => a.line - b.line || a.target.localeCompare(b.target));
  }
  if (language === "python") {
    const lines3 = normalized.split("\n");
    let tripleQuote = null;
    for (let i = 0; i < lines3.length; i += 1) {
      const raw = lines3[i];
      if (tripleQuote) {
        tripleQuote = scanPythonTripleQuoteState(raw, tripleQuote);
        continue;
      }
      tripleQuote = scanPythonTripleQuoteState(raw, null);
      const code = raw.replace(/#.*$/u, "").trim();
      if (!code) continue;
      const impMatch = code.match(/^import\s+(.+)$/u);
      if (impMatch) {
        for (const part of impMatch[1].split(",")) {
          const mod = part.trim().split(/\s+as\s+/u)[0].trim();
          if (mod) add(mod, "python", i + 1);
        }
        continue;
      }
      const fromMatch = code.match(/^from\s+(\.+[A-Za-z_][\w.]*|\.+|[A-Za-z_][\w.]*)\s+import\s+(.+)$/u);
      if (fromMatch) {
        const mod = fromMatch[1];
        let namesSpec = fromMatch[2];
        const startLine = i + 1;
        if (namesSpec.includes("(") && !namesSpec.includes(")")) {
          while (i + 1 < lines3.length) {
            i += 1;
            const nextCode = lines3[i].replace(/#.*$/u, "").trim();
            namesSpec += ` ${nextCode}`;
            if (nextCode.includes(")")) break;
          }
        }
        if (/^\.+$/u.test(mod)) {
          const inner = namesSpec.replace(/[()]/gu, "");
          for (const part of inner.split(",")) {
            const sym = part.trim().split(/\s+as\s+/u)[0].trim();
            if (sym && sym !== "*") add(`${mod}${sym}`, "python", startLine);
          }
        } else {
          add(mod, "python", startLine);
        }
      }
    }
    return imports;
  }
  if (language === "go") {
    const lines3 = stripCCommentsPreservingLines(normalized).split("\n");
    let inImportGroup = false;
    for (let i = 0; i < lines3.length; i += 1) {
      const line = lines3[i];
      if (inImportGroup) {
        if (/^\s*\)/u.test(line)) {
          inImportGroup = false;
          continue;
        }
        const entry = line.match(GO_IMPORT_ENTRY_RE);
        if (entry) add(entry[1], "go", i + 1);
        continue;
      }
      if (/^\s*import\s*\(/u.test(line)) {
        inImportGroup = true;
        continue;
      }
      const single = line.match(GO_IMPORT_SINGLE_RE);
      if (single) add(single[1], "go", i + 1);
    }
    return imports;
  }
  const lines2 = stripCCommentsPreservingLines(normalized).split("\n");
  for (let i = 0; i < lines2.length; i += 1) {
    const m = lines2[i].match(JAVA_IMPORT_RE);
    if (m) add(m[1], "java", i + 1);
  }
  return imports;
}
var JAVA_TYPE_RE = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed)\s+)*(class|interface|record|enum)\s+([A-Za-z_][\w$]*)/u;
var JAVA_METHOD_RE = /^\s*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default)\s+)+(?:<[^>]+>\s+)?(?:[\w$<>,.?[\]\s]+?\s+)?([A-Za-z_][\w$]*)\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\s*(?:\{|;)?\s*$/u;
var JAVA_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "try", "else", "return", "new", "throw", "synchronized"]);
var TS_DECL_RE = /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/u;
var TS_ARROW_RE = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/u;
var TS_METHOD_RE = /^\s*(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::[^{;]+)?\s*\{/u;
var TS_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "function", "constructor", "return", "super"]);
var PY_CLASS_RE = /^\s*class\s+([A-Za-z_]\w*)/u;
var PY_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/u;
var GO_TYPE_RE = /^\s*type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/u;
var GO_FUNC_RE = /^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)\s*(?:\[[^\]]+\])?\s*\(/u;
var CALL_TOKEN_RE = /\b([A-Za-z_$][\w$]*)\s*\(/gu;
var SKIP_CALLS = /* @__PURE__ */ new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "throw",
  "new",
  "typeof",
  "super",
  "this",
  "function",
  "class",
  "def",
  "func",
  "import",
  "from",
  "require",
  "print",
  "println",
  "len",
  "make",
  "append"
]);
function extractReferences(lines2, declNamesByLine) {
  const refs = [];
  for (let i = 0; i < lines2.length; i += 1) {
    const lineNo = i + 1;
    const declaredHere = declNamesByLine.get(lineNo);
    const raw = lines2[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    const seenOnLine = /* @__PURE__ */ new Set();
    for (const match of raw.matchAll(CALL_TOKEN_RE)) {
      const name = match[1];
      if (SKIP_CALLS.has(name) || name.length < 2 || seenOnLine.has(name) || declaredHere?.has(name)) continue;
      seenOnLine.add(name);
      refs.push({ symbolName: name, line: lineNo, snippet: trimmed.slice(0, 120) });
    }
  }
  return refs;
}
function parseSourceStructure(filePath, content, language) {
  const lang = language ?? detectLanguage(filePath);
  if (!lang) throw new Error(`unsupported language for ${filePath}`);
  const normalized = content.replace(/\r\n/gu, "\n");
  const lines2 = normalized.split("\n");
  const codeLines = lang === "python" ? lines2 : stripCCommentsPreservingLines(normalized).split("\n");
  const symbols = [];
  const declNamesByLine = /* @__PURE__ */ new Map();
  const recordDecl = (lineNo, name) => {
    const set = declNamesByLine.get(lineNo) ?? /* @__PURE__ */ new Set();
    set.add(name);
    declNamesByLine.set(lineNo, set);
  };
  let pyTripleQuote = null;
  for (let i = 0; i < lines2.length; i += 1) {
    const line = codeLines[i];
    if (lang === "python") {
      if (pyTripleQuote) {
        pyTripleQuote = scanPythonTripleQuoteState(line, pyTripleQuote);
        continue;
      }
      pyTripleQuote = scanPythonTripleQuoteState(line, null);
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const lineNo = i + 1;
    if (lang === "java") {
      const typeMatch = line.match(JAVA_TYPE_RE);
      if (typeMatch) {
        const kind = typeMatch[1];
        const name = typeMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const methodMatch = line.match(JAVA_METHOD_RE);
      if (methodMatch && !JAVA_CONTROL.has(methodMatch[1])) {
        const name = methodMatch[1];
        const kind = /^[A-Z]/u.test(name) ? "constructor" : "method";
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "typescript" || lang === "javascript") {
      const declMatch = line.match(TS_DECL_RE);
      if (declMatch) {
        const kind = declMatch[1];
        const name = declMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const arrowMatch = line.match(TS_ARROW_RE);
      if (arrowMatch) {
        const name = arrowMatch[1];
        symbols.push({ name, kind: "function", startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const methodMatch = line.match(TS_METHOD_RE);
      if (methodMatch && !TS_CONTROL.has(methodMatch[1])) {
        const name = methodMatch[1];
        symbols.push({ name, kind: "method", startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "python") {
      const clsMatch = line.match(PY_CLASS_RE);
      if (clsMatch) {
        const name = clsMatch[1];
        symbols.push({ name, kind: "class", startLine: lineNo, endLine: findPythonBlockEnd(lines2, i), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const defMatch = line.match(PY_DEF_RE);
      if (defMatch) {
        const name = defMatch[1];
        const isMethod = line.length - line.trimStart().length > 0;
        symbols.push({ name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findPythonBlockEnd(lines2, i), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
      continue;
    }
    if (lang === "go") {
      const typeMatch = line.match(GO_TYPE_RE);
      if (typeMatch) {
        const name = typeMatch[1];
        const kind = typeMatch[2];
        symbols.push({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
        continue;
      }
      const funcMatch = line.match(GO_FUNC_RE);
      if (funcMatch) {
        const name = funcMatch[1];
        const isMethod = /^\s*func\s*\(/u.test(line);
        symbols.push({ name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findBraceBlockEnd(lines2, i, lang), docStartLine: expandLeadingContext(lines2, lineNo, lang), signature: cleanSignature(line) });
        recordDecl(lineNo, name);
      }
    }
  }
  return {
    language: lang,
    symbols,
    references: extractReferences(lines2, declNamesByLine),
    imports: extractImports(normalized, lang)
  };
}
var defaultStructuralBackend = {
  name: "craft-structural-v1",
  parse: (filePath, content, language) => parseSourceStructure(filePath, content, language)
};

// craft-codebase/business.mjs
var contracts = {
  api: /(?:\b(?:fetch|get|put|post|patch|delete)|@\w*Mapping)\s*\(\s*["'](\/[\w./:{}-]{1,150})["']/giu,
  message: /\b(?:publish|subscribe|emit|send|on)\s*\(\s*["']([\w.:-]{1,120})["']/gu,
  storage: /\b(?:from|update|insert\s+into|join)\s+([a-z_][\w.]{0,90})\b/giu,
  field: /(?:@JsonProperty\s*\(\s*|json:|alias\s*=\s*)["']([\w-]{1,80})["',]|^\s*([a-z_]\w{0,79})\??\s*:/giu,
  rule: /\b([a-z_]\w{0,79})\s*===?\s*["']([\w-]{1,80})["']/giu
};
function findContracts(files2) {
  const groups = /* @__PURE__ */ new Map();
  let partial = false;
  for (const { source, ...location } of files2) {
    const lines2 = source.split("\n", 2049);
    if (lines2.length > 2048) partial = true;
    for (const [i, text2] of lines2.slice(0, 2048).entries()) {
      if (/^\s*(?:\/\/|#|--)/u.test(text2)) continue;
      for (const [kind, pattern] of Object.entries(contracts)) {
        for (const match of text2.matchAll(pattern)) {
          const key = [kind, ...match.slice(1).filter(Boolean)].join("\0");
          if (!groups.has(key)) {
            if (groups.size >= 512) {
              partial = true;
              continue;
            }
            groups.set(key, { kind, refs: [] });
          }
          const { refs } = groups.get(key);
          if (refs.length === 32) partial = true;
          else refs.push({ ...location, line: i + 1 });
        }
      }
    }
  }
  const links = [...groups.values()].filter(({ refs }) => refs.some((row) => row.changed) && refs.some((row) => row.repo !== refs[0].repo || row.index !== refs[0].index));
  return { links, partial };
}

// craft-codebase/semantic.mjs
function semanticImpact(files2, seeds) {
  const nodes = [];
  const owners = /* @__PURE__ */ new Map();
  const definitions = /* @__PURE__ */ new Map();
  const calls = [];
  const sources2 = [];
  const edges = [];
  let partial = false;
  const key = (file) => [file.repo, file.index].join("/");
  for (const file of files2) {
    const { repo, index, test, changed, language } = file;
    const raw = file.source.slice(0, 32768).split("\n", 513);
    if (file.source.length > 32768 || raw.length > 512) partial = true;
    const text2 = raw.slice(0, 512).join("\n");
    const source = language === "python" ? text2 : stripCCommentsPreservingLines(text2);
    sources2.push({ repo, index, source, changed: true });
    const code = source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60[^\x60\n]*\x60|#.*/gu, " ");
    const lines2 = code.split("\n");
    const symbols = language ? defaultStructuralBackend.parse("scope", code, language).symbols : [];
    const owner = Array(lines2.length);
    owners.set(key(file), owner);
    const register2 = (start, end) => {
      const id = nodes.length;
      nodes.push({ repo, index, test, changed, line: start, end, flows: [] });
      owner.fill(id, start - 1, end);
      return id;
    };
    if (nodes.length >= 256) {
      partial = true;
      continue;
    }
    register2(1, lines2.length);
    for (const symbol of symbols) {
      if (nodes.length >= 256) {
        partial = true;
        break;
      }
      const id = register2(symbol.docStartLine, symbol.endLine);
      const name = [repo, symbol.name].join("/");
      const ids = definitions.get(name) ?? [];
      ids.push(id);
      definitions.set(name, ids);
    }
    const writes = /* @__PURE__ */ new Map();
    for (const [offset, line] of lines2.entries()) {
      const id = owner[offset];
      const node = nodes[id];
      for (const match of line.matchAll(/\b([a-z_]\w{0,79})\s*(\(|===?|:=|=(?!>))?/giu)) {
        const [, word, op] = match;
        if (op === "(") {
          if (calls.length >= 4096) partial = true;
          else calls.push({ id, name: [repo, word].join("/"), line: offset + 1 });
        }
        const local2 = [id, word].join("/");
        const from = writes.get(local2);
        if (from && from < offset + 1) {
          const state = /^(?:status|state|phase)$/iu.test(word) && op?.startsWith("==");
          if (node.flows.length >= 16) partial = true;
          else node.flows.push({ from, to: offset + 1, kind: state ? "state" : "data" });
        }
        if (op === "=" || op === ":=") writes.set(local2, offset + 1);
      }
    }
  }
  const connect = (from, to, kind, line) => {
    if (from === to || from === void 0 || to === void 0) return;
    if (edges.length >= 1024) partial = true;
    else edges.push({ from, to, kind, line });
  };
  for (const { id, name, line } of calls) {
    for (const target2 of definitions.get(name) ?? []) connect(target2, id, "call", line);
  }
  const contracts2 = findContracts(sources2);
  for (const { kind, refs } of contracts2.links) {
    const first = refs[0];
    const anchor = owners.get(key(first))[first.line - 1];
    for (const ref of refs.slice(1)) {
      const other = owners.get(key(ref))[ref.line - 1];
      connect(anchor, other, kind, ref.line);
      connect(other, anchor, kind, first.line);
    }
  }
  const queue = [];
  for (const [id, node] of nodes.entries()) {
    if (seeds ? seeds.has(node.index) : node.changed) {
      node.depth = 0;
      queue.push(id);
    }
  }
  for (const current of queue) {
    for (const { from, to } of edges) {
      if (from === current && nodes[to].depth === void 0) {
        nodes[to].depth = nodes[current].depth + 1;
        queue.push(to);
      }
    }
  }
  const tests = nodes.filter((node) => node.test && node.depth !== void 0).map(({ repo, index, line, depth }) => ({ repo, index, line, depth }));
  return { nodes, edges, tests, confidence: "candidate", partial: partial || contracts2.partial };
}

// craft-slim/focus.mjs
function focusContext(files2, graph, options, fallback) {
  const stage = ["map", "verify", "repair", "joint"].includes(options.stage) ? options.stage : fallback;
  const failures = Array.isArray(options.failures) ? options.failures : [];
  const budget = options.budget ?? {
    limit: Number(process.env.SC_TOKEN_LIMIT ?? 8192),
    used: Number(process.env.SC_TOKEN_USED ?? 0)
  };
  const bytes = budget.limit - budget.used;
  const valid2 = [budget.limit, budget.used, bytes].every(Number.isSafeInteger);
  const limit = valid2 && budget.used >= 0 ? Math.min(4096, Math.max(0, Math.floor(bytes / 2))) : 0;
  const lines2 = new Map(files2.map((file) => [
    [file.repo, file.index].join("/"),
    file.source.split("\n", 2048)
  ]));
  const candidates = /* @__PURE__ */ new Map();
  const anchors = [];
  const add = ({ repo, index, line }, priority) => {
    const text2 = lines2.get([repo, index].join("/"))?.[line - 1];
    if (!Number.isSafeInteger(line) || !text2?.trim()) return;
    const key = [repo, index, line].join("/");
    if (candidates.has(key)) return;
    if (priority === 0) anchors.push({ repo, index, line });
    candidates.set(key, { repo, index, line, priority, bytes: Buffer.byteLength(text2) });
  };
  for (const failure of failures.slice(0, 64)) {
    if (Number.isSafeInteger(failure?.repo) && Number.isSafeInteger(failure.index) && Number.isSafeInteger(failure.line)) add(failure, 0);
  }
  for (const node of graph.nodes) {
    if (node.depth === void 0) continue;
    const preferTest = ["verify", "repair"].includes(stage);
    const priority = node.test === preferTest ? 1 : 2;
    add(node, priority);
    for (const flow of node.flows) {
      add({ ...node, line: flow.from }, priority);
      add({ ...node, line: flow.to }, priority);
    }
  }
  for (const { from, to, line } of graph.edges) {
    if (graph.nodes[from].depth !== void 0) add({ ...graph.nodes[to], line }, 1);
  }
  let used = 0;
  const selected = [];
  for (const candidate of [...candidates.values()].sort((a, b) => a.priority - b.priority)) {
    if (used + candidate.bytes > limit) continue;
    selected.push(candidate);
    used += candidate.bytes;
  }
  const deferred = candidates.size - selected.length;
  return { stage, limit, used, selected, failures: anchors, deferred };
}

// craft-super-code/scripts/lib/scoped-impact.mjs
import { execFileSync as execFileSync3 } from "node:child_process";
import fs21 from "node:fs";
var testFile = /(?:Test\.java$|\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.(?:go|py)$|(?:^|\/)(?:test[_-]|(?:tests?|__tests__)\/))/iu;
function businessImpact(repos, options = {}) {
  if (process.env.SC_TEST_IMPACT === "off") return { status: "disabled" };
  const files2 = [];
  const history = [];
  let historyPartial = false;
  let partial = false;
  let remaining = 2 * 1024 * 1024;
  let attempts = 0;
  let scanned = 0;
  for (const [repo, slice] of repos.entries()) {
    if (!Array.isArray(slice?.scope)) {
      partial = true;
      continue;
    }
    const { root, scope, changed } = slice;
    for (const [index, file] of scope.entries()) {
      if (++scanned > 100) {
        partial = true;
        break;
      }
      try {
        const language = detectLanguage(file);
        if (!language && !/\.sql$/iu.test(file)) {
          partial = true;
          continue;
        }
        const source = readEvidence(root, file, Math.min(262144, remaining));
        remaining -= Buffer.byteLength(source);
        const edited = changed.includes(file);
        files2.push({ repo, index, source, language, changed: edited, test: testFile.test(file) });
        if (!edited) continue;
      } catch {
        partial = true;
        continue;
      }
      if (++attempts > 8) {
        historyPartial = true;
        continue;
      }
      try {
        const commits = execFileSync3("git", [
          "--literal-pathspecs",
          "log",
          "--no-show-signature",
          "--format=%H",
          "-2",
          "--",
          file
        ], {
          cwd: root,
          env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
          encoding: "utf8",
          timeout: 350,
          maxBuffer: 1024,
          stdio: ["ignore", "pipe", "pipe"]
        }).split("\n").filter((sha) => /^[a-f0-9]{40,64}$/u.test(sha));
        history.push({ repo, index, commits });
      } catch {
        historyPartial = true;
      }
    }
  }
  const evidence = findContracts(files2.map(({ repo, index, source, changed, test }) => ({ repo, index, source, changed, test })));
  const semantic = semanticImpact(files2, options.seeds);
  semantic.partial ||= partial;
  const focus = options.focus === false ? void 0 : focusContext(files2, semantic, options, repos.length === 1 ? "map" : "joint");
  return {
    semantic,
    focus,
    advisory: true,
    confidence: "candidate",
    partial: semantic.partial || evidence.partial || historyPartial,
    historyPartial,
    links: evidence.links,
    history
  };
}

// craft-super-code/scripts/lib/dispatch.mjs
var local = (signal) => !["disabled", "external", "unavailable"].includes(signal?.source);
function promptAnalysis(root, state, signals, env, prompt = "") {
  if (!state.effectiveApproved || env.SC_DISPATCH === "off" || env.CRAFT_DATASEC_BLOCK_SHELL === "1" || signals.protection?.counts?.denials || signals.protection?.counts?.stopRequests) return "";
  const { task } = state;
  const active2 = state.source === "task" && task.mode === "auto" && state.taskId === task.taskId;
  if (env.SC_TASK_ID ? task.taskId !== env.SC_TASK_ID : !active2) return "";
  const messages = [];
  if (local(signals.recall)) {
    const result = knowledge(root, task);
    const refs = result.facts.slice(0, 3).map((row) => [row.source, row.index, row.action].join("/"));
    if (refs.length) messages.push(`\u5DF2\u6838\u5BF9\u5F53\u524D\u4EFB\u52A1\u7684\u77E5\u8BC6\u6765\u6E90 ${refs.join("\u3001")}\u3002\u4EC5 consult \u9879\u53EF\u4F9B\u53C2\u8003\uFF0C\u64CD\u4F5C\u524D\u6838\u5B9E\u4F9D\u636E\u3002`);
  }
  if (local(signals.impact) && env.SC_TEST_IMPACT !== "off" && /代码|接口|跨仓|函数|测试|code|api|test/iu.test(prompt)) {
    const scope = task.scopeFiles.slice(0, 8);
    const { semantic } = businessImpact([{ root, scope, changed: [] }], { focus: false });
    const refs = semantic.edges.slice(0, 3).map((edge) => {
      const node = semantic.nodes[edge.to];
      return [edge.kind, node.index, edge.line].join("/");
    });
    if (refs.length) messages.push(`\u6279\u51C6\u8303\u56F4\u5185\u53D1\u73B0\u5173\u8054\u5019\u9009\uFF08\u5173\u7CFB/\u6587\u4EF6\u5E8F\u53F7/\u884C\u53F7\uFF09${refs.join("\u3001")}\uFF0C\u8BF7\u590D\u6838\u8C03\u7528\u65B9\u3002`);
  }
  return messages.length ? ` ${messages.join(" ")}` : "";
}

// craft-super-code/scripts/lib/discovery.mjs
var requests = /修复|重构|排查|调试|改造|修改|优化|实现|检查|分析|评审|定位|开发|\b(?:fix|debug|refactor|investigate|implement|review|analy[sz]e|optimi[sz]e)\b/iu;
var avoid = /不要|不需要|禁止|别动|仅讨论|只解释|\b(?:avoid|never|do not|don't|explain only)\b/iu;
var targets = [
  ["protection", /敏感|脱敏|泄漏|隐私|\b(?:pii|redact|sensitive|privacy)\b/iu, "craft-doctor \u6838\u5BF9\u5F53\u524D\u8F93\u5165\u4FDD\u62A4"],
  ["usage", /用量|成本|预算|\b(?:tokens?|usage|costs?)\b/iu, "craft-usage \u6838\u5BF9\u4EFB\u52A1\u6210\u672C"],
  ["compression", /日志|堆栈|长输出|\b(?:logs?|stacktrace|traceback)\b/iu, "craft-slim \u4FDD\u7559\u5931\u8D25\u884C"],
  ["recall", /之前|历史|上次|复发|再次|\b(?:previous|again|regression)\b/iu, "craft-ctx \u6838\u5BF9\u9879\u76EE\u7ECF\u9A8C"],
  ["impact", /代码|接口|调用|模块|字段|函数|跨仓|测试|\b(?:code|api|function|tests?|callers?)\b/iu, "craft-cb \u6838\u5BF9\u5F71\u54CD\u8303\u56F4"],
  ["verification", /这个问题|报错|缺陷|构建|编译|\b(?:bugs?|build|compile)\b/iu, "craft-verify \u6838\u5BF9\u5931\u8D25\u7528\u4F8B"]
];
function discover(prompt, signals = {}, env = process.env) {
  if (env.SC_DISCOVERY === "off" || typeof prompt !== "string" || prompt.length > 8192 || avoid.test(prompt) || !requests.test(prompt)) return "";
  const route = targets.find(([, pattern]) => pattern.test(prompt));
  if (!route) return "";
  const [role, , hint] = route;
  const counts = signals.protection?.counts;
  if (counts?.denials || counts?.stopRequests || env.CRAFT_DATASEC_BLOCK_SHELL === "1") {
    return "\u5148\u7528 craft-doctor \u6838\u5BF9\u4FDD\u62A4\u9650\u5236\uFF0C\u672A\u786E\u8BA4\u524D\u505C\u6B62\u76F8\u5173\u64CD\u4F5C\uFF0C\u4E0D\u8981\u91CD\u8BD5\u88AB\u963B\u65AD\u7684\u547D\u4EE4\u3002";
  }
  const source = signals[role]?.source;
  if (source === "external") return "\u5148\u6838\u5BF9\u5DF2\u9009\u5916\u90E8\u5DE5\u5177\u7684\u4EFB\u52A1\u8BC1\u636E\uFF0C\u7F3A\u5931\u65F6\u624B\u52A8\u590D\u6838\uFF0C\u4E0D\u81EA\u52A8\u5207\u6362\u3002";
  if (source === "disabled" || source === "unavailable" || role === "compression" && env.CRAFT_SLIM === "off") {
    return "\u76F8\u5173\u5DE5\u5177\u5DF2\u7981\u7528\u6216\u4E0D\u53EF\u7528\uFF0C\u624B\u52A8\u6838\u5BF9\u5F53\u524D\u4EFB\u52A1\uFF0C\u4E0D\u81EA\u52A8\u5B89\u88C5\u3002";
  }
  if (role === "compression" && env.CRAFT_SHELL_REWRITER && env.CRAFT_SHELL_REWRITER !== "craft-slim") {
    return "\u5DF2\u6709\u547D\u4EE4\u6539\u5199\u5668\uFF0C\u907F\u514D\u51B2\u7A81\uFF0C\u4E0D\u53E0\u52A0 craft-slim \u81EA\u52A8\u6539\u5199\u3002";
  }
  return `\u82E5\u5DF2\u5B89\u88C5\u4E14\u83B7\u6388\u6743\uFF0C\u4F18\u5148\u7528 ${hint}\u3002\u4E0D\u53EF\u7528\u65F6\u624B\u52A8\u6838\u5BF9\uFF0C\u5DE5\u5177\u8BB0\u5F55\u4E0D\u80FD\u8BC1\u660E\u5F53\u524D\u4FDD\u62A4\u751F\u6548\u3002`;
}

// craft-super-code/hooks/context-monitor.mjs
import fs23 from "node:fs";
import path22 from "node:path";

// craft-super-code/scripts/lib/rollover.mjs
import fs22 from "node:fs";
import path21 from "node:path";
import os7 from "node:os";
function rolloverDir(env) {
  return path21.join(env.XDG_STATE_HOME || path21.join(os7.homedir(), ".local/state"), "craft", "rollover");
}

// craft-super-code/hooks/context-monitor.mjs
import { fileURLToPath as fileURLToPath2 } from "node:url";
var inject = (message) => ({ injectSteps: [{ systemMessage: { systemMessage: "\u4EC5\u5728\u672C\u8F6E\u6700\u7EC8\u56DE\u590D\u672B\u5C3E\u63D0\u793A\uFF0C\u4E0D\u8981\u542F\u52A8\u4F1A\u8BDD\u3002" + message } }] });
var COMPACTIONS = 3;
var FALLBACK_TURNS = 40;
function handleContextMonitor(input, options = {}) {
  const env = options.env || process.env;
  const session = ownerFor(input, env);
  if (!session || env.SC_CONTEXT_MONITOR === "off" || input.agent_id) return {};
  const compact = input.hook_event_name === "PostCompact";
  const preview = input.hookEventName === "PreInvocation" && input.invocationNum === 0;
  const submit = input.hook_event_name === "UserPromptSubmit";
  const post = input.hook_event_name === "PostToolUse";
  if (!post && !compact && !preview && !submit && !options.stop) return {};
  try {
    const dir = rolloverDir(env);
    const file = path22.join(dir, digest(session) + ".json");
    const counts = fs23.existsSync(file) ? JSON.parse(fs23.readFileSync(file, "utf8")) : { compact: 0, turns: 0 };
    if (post && !counts.pending) return {};
    const root = path22.resolve(options.root || input.cwd || input.workspacePaths?.[0] || process.cwd());
    const state = options.state || readTaskState(root, { taskId: env.SC_TASK_ID });
    const task = state.task;
    const request = submit || preview ? parseRequest(input.prompt || input.lastUserInput) : {};
    const finished = task?.deliveryStatus === "completed" || task?.action === "READY" || task?.mode === "auto" && task.deliveryStatus === "passed";
    if (submit || preview) {
      const intent = String(input.prompt || input.lastUserInput || "").trim();
      if (/^(换个会话继续|准备交接)[。！!]?$/u.test(intent)) {
        const instruction = intent.startsWith("\u6362") ? "\u7528\u6237\u5DF2\u660E\u786E\u8981\u6C42\u6362\u4E2A\u4F1A\u8BDD\u7EE7\u7EED\u3002\u8C03\u7528 craft-rollover\uFF0C\u5148\u5237\u65B0\u5FEB\u7167\u518D\u542F\u52A8\u5E76\u63A5\u7EED\u539F\u4EFB\u52A1\uFF0C\u65E0\u9700\u518D\u6B21\u786E\u8BA4\u3002" : "\u8C03\u7528 craft-rollover \u51C6\u5907\u4EA4\u63A5\u5E76\u5C55\u793A\u9009\u9879\uFF0C\u4E0D\u542F\u52A8\u4F1A\u8BDD\u3002";
        if (preview) return { injectSteps: [{ systemMessage: { systemMessage: instruction } }] };
        return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: instruction } };
      }
      if (!request.fresh && env.SC_CONTINUITY !== "off" && (request.goal || request.constraints?.length)) {
        updateBrief({ root, state, session, env, data: request, snapshot: collectSnapshot(root), save: true });
      }
      if (request.fresh || request.signal) {
        const category = request.fresh ? "switchShown" : "driftShown";
        if (counts[category]) return {};
        counts[category] = true;
        fs23.mkdirSync(dir, { recursive: true, mode: 448 });
        atomic(file, JSON.stringify(counts));
        const message = request.fresh ? "\u72EC\u7ACB\u9700\u6C42\u5EFA\u8BAE\u5F00\u7A7A\u767D\u4F1A\u8BDD\uFF0C\u4E0D\u7EE7\u627F\u4E0A\u4E00\u4EFB\u52A1\u7684\u4EA4\u63A5\u548C\u6388\u6743\u3002\u82E5\u4ECD\u662F\u539F\u4EFB\u52A1\u53EF\u7EE7\u7EED\u3002" : "\u5EFA\u8BAE\u6838\u5BF9\u6700\u65B0\u5DEE\u5F02\u548C\u7528\u6237\u7EA6\u675F\uFF0C\u6536\u5C3E\u540E\u53EF\u8F93\u5165\u300C\u51C6\u5907\u4EA4\u63A5\u300D\u5728\u65B0\u4F1A\u8BDD\u7EE7\u7EED\u3002";
        return preview ? inject(message) : { systemMessage: message };
      }
      if (submit && !counts.pending) {
        const route = discover(intent, {}, env);
        if (!route) return {};
        const taskId = task?.taskId || env.SC_TASK_ID;
        const signals = taskId ? taskSignals(root, taskId, { env }).signals : taskSignals(root, "", { env: { ...env, CRAFT_TRACE: "off" }, recentExpansionsOnly: true }).signals;
        const additionalContext = discover(intent, signals, env) + (finished ? "" : promptAnalysis(root, state, signals, env, intent));
        return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext } };
      }
    }
    if (finished) return {};
    if (counts.shown && !compact) return {};
    if (compact) {
      counts.compact++;
      if (input.context_usage_pct >= 75 && input.context_usage_pct <= 100) counts.high = true;
    } else if (options.stop) {
      if (input.turn_id && input.turn_id === counts.lastTurn) return {};
      counts.lastTurn = input.turn_id;
      counts.turns++;
    }
    if (options.signal) counts.signal = options.signal;
    const threshold = /^[1-9]\d{0,2}$/u.test(env.SC_ROLLOVER_AFTER) ? Number(env.SC_ROLLOVER_AFTER) : COMPACTIONS;
    const due = counts.next != null ? counts.compact >= counts.next : counts.signal || counts.high || counts.compact >= threshold || counts.compact === 0 && counts.turns + Number(preview) >= FALLBACK_TURNS;
    if (preview && !due) return {};
    counts.shown = due && !compact && options.host !== "antigravity";
    counts.pending = Boolean(due && !counts.shown);
    if (counts.shown) counts.next = counts.compact + 2;
    fs23.mkdirSync(dir, { recursive: true, mode: 448 });
    atomic(file, JSON.stringify(counts));
    if (!counts.shown) return {};
    let reason = counts.compact ? `\u5DF2\u538B\u7F29 ${counts.compact} \u6B21` : `\u5DF2\u5B8C\u6210 ${counts.turns} \u8F6E\u5BF9\u8BDD`;
    if (counts.high) reason = "\u538B\u7F29\u540E\u4E0A\u4E0B\u6587\u5360\u7528\u4ECD\u8F83\u9AD8";
    if (counts.signal) reason = counts.signal;
    const advice = reason + "\u3002\u540C\u4E00\u4EFB\u52A1\u4ECD\u6709\u5F85\u529E\u65F6\uFF0C\u5728\u672C\u8F6E\u5B89\u5168\u505C\u987F\u70B9\u81EA\u52A8\u8C03\u7528 craft-rollover \u51C6\u5907\u4EA4\u63A5\uFF0C\u4F7F\u7528\u5BBF\u4E3B\u4EA4\u4E92\u9009\u9879\u63D0\u4F9B\u300C\u6362\u4E2A\u4F1A\u8BDD\u7EE7\u7EED\u300D\u300C\u7EE7\u7EED\u5F53\u524D\u4F1A\u8BDD\u300D\u300C\u67E5\u770B\u4EA4\u63A5\u8BE6\u60C5\u300D\u3002\u53EA\u6709\u7528\u6237\u9009\u62E9\u6362\u4F1A\u8BDD\u624D\u542F\u52A8\u3002\u5DF2\u5B8C\u6210\u3001\u72EC\u7ACB\u65B0\u9700\u6C42\u6216\u6B63\u5728\u4EA4\u63A5\u65F6\u8DF3\u8FC7\u3002";
    if (preview) return inject(advice);
    if (post || submit) return { hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: advice } };
    const action = options.host === "codex" ? "$craft-rollover" : "/craft-super-code:craft-rollover";
    return { systemMessage: `${reason}\u3002\u56DE\u590D\u300C\u6362\u4E2A\u4F1A\u8BDD\u7EE7\u7EED\u300D\u5373\u53EF\u4EA4\u63A5\uFF0C\u6216\u7528 ${action} \u67E5\u770B\u8BE6\u60C5\u3002` };
  } catch (error) {
    process.stderr.write("[craft] context advice unavailable: " + error.message + "\n");
    return {};
  }
}
function processRawContextMonitor(raw, options = {}) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
    return handleContextMonitor(payload, options);
  } catch {
    return {};
  }
}
async function runContextMonitorCli({ stdin = process.stdin, stdout = process.stdout } = {}) {
  if (stdin.isTTY) {
    stdout.write("{}\n");
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawContextMonitor(raw))}
`);
}
var invokedDirectly2 = fs23.existsSync(process.argv[1]) && fs23.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path22.basename(process.argv[1]) === "context-monitor.mjs";
if (invokedDirectly2) {
  await runContextMonitorCli();
}

// craft-super-code/scripts/craft-loop.mjs
import { createHash as createHash7 } from "node:crypto";
import fs24 from "node:fs";
import path23 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var DEFAULT_MAX_ITERATIONS = 10;
var HARD_MAX_ITERATIONS = 50;
var LOOP_STATUS = Object.freeze({
  RUNNING: "running",
  DONE: "done",
  STOPPED: "stopped",
  EXHAUSTED: "exhausted"
});
var UsageError2 = class extends Error {
};
function loopStatePath(root) {
  return path23.join(path23.resolve(root), ".super-code", "loop", "state.json");
}
function loopLedgerPath(root) {
  return path23.join(path23.resolve(root), ".super-code", "loop", "ledger.md");
}
function loopSummaryPath(root) {
  return path23.join(path23.resolve(root), ".super-code", "loop", "summary.md");
}
var VALID_CLAIM_STATUS = /* @__PURE__ */ new Set(["PROVED", "REFUTED", "OPEN", "RETRACT"]);
function appendLedgerClaim(root, { status, text: text2, locator = "", retractId = null }) {
  const normStatus = String(status || "").toUpperCase();
  if (!VALID_CLAIM_STATUS.has(normStatus)) {
    throw new UsageError2(`--status must be one of PROVED, REFUTED, OPEN, RETRACT`);
  }
  const cleanText = String(text2 || "").replace(/\s+/gu, " ").trim();
  if (!cleanText) throw new UsageError2("--text is required for ledger claim");
  if (normStatus === "RETRACT" && (!Number.isInteger(Number(retractId)) || Number(retractId) < 1)) {
    throw new UsageError2("--retract-id must be a positive integer when --status RETRACT");
  }
  const file = loopLedgerPath(root);
  fs24.mkdirSync(path23.dirname(file), { recursive: true });
  const existing = fs24.existsSync(file) ? fs24.readFileSync(file, "utf8").split(/\r?\n/u).filter((l) => /^\d+\.\s/u.test(l)) : [];
  const id = existing.length + 1;
  const prefix = normStatus === "RETRACT" ? `${id}. RETRACT ${Number(retractId)}:` : `${id}. ${normStatus}:`;
  const loc = String(locator || "").trim();
  const line = loc ? `${prefix} ${cleanText} \u2014 ${loc}` : `${prefix} ${cleanText}`;
  fs24.appendFileSync(file, `${line}
`, "utf8");
  return { id, status: normStatus, line, path: file };
}
function writeLoopSummary(root, text2) {
  const clean = String(text2 || "").trim();
  if (!clean) throw new UsageError2("--text is required for summary");
  const file = loopSummaryPath(root);
  fs24.mkdirSync(path23.dirname(file), { recursive: true });
  fs24.writeFileSync(file, `${clean}
`, "utf8");
  return { path: file, bytes: Buffer.byteLength(clean, "utf8") };
}
function checkAnswerSentinels(dir, stems, { floor = 0 } = {}) {
  const absDir = path23.resolve(dir);
  const results = [];
  let answered = 0;
  let partial = 0;
  let noAnswer = 0;
  for (const rawStem of stems) {
    const stem = String(rawStem || "").trim();
    if (!stem) continue;
    const answerFile = path23.join(absDir, `${stem}.answer.md`);
    const partialFile = path23.join(absDir, `${stem}.partial.md`);
    const sentinel = `=== END OF ANSWER ${stem} ===`;
    if (fs24.existsSync(answerFile)) {
      const content = fs24.readFileSync(answerFile, "utf8");
      const trimmedEnd = content.trimEnd();
      const lastLine = trimmedEnd.split(/\r?\n/u).at(-1)?.trim() || "";
      if (lastLine === sentinel) {
        answered += 1;
        results.push({ stem, status: "answered", file: answerFile });
        continue;
      }
      if (trimmedEnd.length > 0) {
        if (fs24.existsSync(partialFile)) {
          const prev = fs24.readFileSync(partialFile, "utf8");
          if (content.length >= prev.length) {
            fs24.renameSync(partialFile, path23.join(absDir, `${stem}.partial.prev.md`));
            fs24.renameSync(answerFile, partialFile);
          } else {
            fs24.renameSync(answerFile, path23.join(absDir, `${stem}.partial.prev.md`));
          }
        } else {
          fs24.renameSync(answerFile, partialFile);
        }
        partial += 1;
        results.push({ stem, status: "partial", file: partialFile });
        continue;
      }
      fs24.rmSync(answerFile, { force: true });
    }
    if (fs24.existsSync(partialFile) && fs24.readFileSync(partialFile, "utf8").trim().length > 0) {
      partial += 1;
      results.push({ stem, status: "partial", file: partialFile });
    } else {
      noAnswer += 1;
      results.push({ stem, status: "no_answer", file: null });
    }
  }
  const floorNum = Math.max(0, Number(floor) || 0);
  const floorTripped = floorNum > 0 && answered + partial < floorNum;
  return { total: results.length, answered, partial, noAnswer, floor: floorNum, floorTripped, results };
}
function readLoopState(root) {
  const file = loopStatePath(root);
  if (!fs24.existsSync(file)) return null;
  try {
    return JSON.parse(fs24.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeLoopState(root, state) {
  const file = loopStatePath(root);
  fs24.mkdirSync(path23.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs24.writeFileSync(temp, `${JSON.stringify(state, null, 2)}
`, "utf8");
  fs24.renameSync(temp, file);
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt).trim();
  if (!cleanPrompt) throw new UsageError2("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError2(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash7("sha256").update(`${path23.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex").slice(0, 16)}`;
  const normalizedFeatures = features.map((text2) => String(text2).trim()).filter(Boolean).map((title, idx) => ({ id: `F${idx + 1}`, title, done: false }));
  const state = {
    schema: "super-code.loop.v1",
    runId,
    prompt: cleanPrompt,
    iteration: 0,
    maxIterations,
    completionPromise: promise ? String(promise).trim() : null,
    features: normalizedFeatures,
    status: LOOP_STATUS.RUNNING,
    startedAt: nowIso,
    updatedAt: nowIso
  };
  writeLoopState(root, state);
  return state;
}
function tickLoop(root) {
  const state = readLoopState(root);
  if (!state || state.status !== LOOP_STATUS.RUNNING) {
    return { action: "stop", reason: "no active loop", state };
  }
  state.iteration += 1;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  if (state.iteration >= state.maxIterations) {
    state.status = LOOP_STATUS.EXHAUSTED;
    writeLoopState(root, state);
    return { action: "stop", reason: "max_iterations reached", state };
  }
  writeLoopState(root, state);
  return { action: "continue", reason: "next iteration", state };
}
function markFeatureDone(root, featureId) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const target2 = state.features.find((f) => f.id === featureId);
  if (!target2) return { ok: false, message: `feature not found: ${featureId}` };
  target2.done = true;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function completeLoop(root, { force = false } = {}) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const pending = state.features.filter((f) => !f.done);
  if (pending.length > 0 && !force) {
    return {
      ok: false,
      pending: pending.map((f) => f.id),
      message: `cannot mark done with pending features: ${pending.map((f) => f.id).join(", ")}`
    };
  }
  state.status = LOOP_STATUS.DONE;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function stopLoop(root) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  state.status = LOOP_STATUS.STOPPED;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function parseArgs3(argv) {
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h") {
    return { command: "help" };
  }
  const [command, ...rest] = argv;
  const args = {
    command,
    root: process.cwd(),
    prompt: "",
    max: DEFAULT_MAX_ITERATIONS,
    promise: null,
    features: [],
    featureId: "",
    status: "",
    text: "",
    locator: "",
    retractId: null,
    dir: "",
    stems: [],
    floor: 0,
    force: false,
    json: false
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--root") args.root = rest[++i];
    else if (arg === "--prompt") args.prompt = rest[++i];
    else if (arg === "--max") args.max = Number(rest[++i]);
    else if (arg === "--promise") args.promise = rest[++i];
    else if (arg === "--features") args.features = rest[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--feature") args.featureId = rest[++i];
    else if (arg === "--status") args.status = rest[++i];
    else if (arg === "--text") args.text = rest[++i];
    else if (arg === "--locator") args.locator = rest[++i];
    else if (arg === "--retract-id") args.retractId = Number(rest[++i]);
    else if (arg === "--dir") args.dir = rest[++i];
    else if (arg === "--stems") args.stems = String(rest[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--floor") args.floor = Number(rest[++i]);
    else if (arg === "--force") args.force = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") return { command: "help" };
    else throw new UsageError2(`unknown option: ${arg}`);
  }
  return args;
}
function main2(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs3(argv);
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
  if (args.command === "help") {
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|claim|summary|check-answers|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--status PROVED|REFUTED|OPEN|RETRACT --text TEXT] [--dir DIR --stems a,b --floor N] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path23.resolve(args.root);
  try {
    if (args.command === "start") {
      const state = startLoop(root, args);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "start", max: state.maxIterations, features: state.features.length } });
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STARTED | ${state.runId} | max=${state.maxIterations} features=${state.features.length}`}
`);
      return 0;
    }
    if (args.command === "status") {
      const state = readLoopState(root);
      if (!state) {
        process.stdout.write(`${args.json ? "null" : "LOOP_STATUS | none"}
`);
        return 1;
      }
      const doneCount = state.features.filter((f) => f.done).length;
      const totalCount = state.features.length;
      process.stdout.write(`${args.json ? JSON.stringify(state) : `LOOP_STATUS | ${state.status} | iter=${state.iteration}/${state.maxIterations} features=${doneCount}/${totalCount}`}
`);
      return 0;
    }
    if (args.command === "tick") {
      const res = tickLoop(root);
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.action === "continue" ? "ok" : "skipped", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "tick", action: res.action, iteration: res.state ? res.state.iteration : 0 } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_TICK | action=${res.action} | ${res.reason}`}
`);
      return res.action === "continue" ? 0 : 1;
    }
    if (args.command === "feature") {
      const res = markFeatureDone(root, args.featureId);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_FEATURE_DONE | ${args.featureId}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "claim") {
      const res = appendLedgerClaim(root, { status: args.status, text: args.text, locator: args.locator, retractId: args.retractId });
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_CLAIM | ${res.line}`}
`);
      return 0;
    }
    if (args.command === "summary") {
      const res = writeLoopSummary(root, args.text);
      process.stdout.write(`${args.json ? JSON.stringify(res) : `LOOP_SUMMARY | ${res.bytes}B -> ${res.path}`}
`);
      return 0;
    }
    if (args.command === "check-answers") {
      if (!args.dir || args.stems.length === 0) throw new UsageError2("--dir and --stems are required");
      const res = checkAnswerSentinels(args.dir, args.stems, { floor: args.floor });
      process.stdout.write(
        `${args.json ? JSON.stringify(res) : `LOOP_ANSWERS | total=${res.total} answered=${res.answered} partial=${res.partial} no_answer=${res.noAnswer}${res.floorTripped ? " | FLOOR_TRIPPED" : ""}`}
`
      );
      return res.floorTripped ? 3 : 0;
    }
    if (args.command === "done") {
      const res = completeLoop(root, { force: args.force });
      recordTrace({ plugin: "craft-super-code", cmd: "loop", outcome: res.ok ? "ok" : "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { subcmd: "done", forced: args.force } });
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_DONE | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    if (args.command === "stop") {
      const res = stopLoop(root);
      process.stdout.write(`${args.json ? JSON.stringify(res) : res.ok ? `LOOP_STOPPED | iter=${res.state.iteration}` : `craft-loop: ${res.message}`}
`);
      return res.ok ? 0 : 1;
    }
    process.stderr.write(`craft-loop: unknown command: ${args.command}
`);
    return 2;
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
}
var invokedDirectly3 = Boolean(process.argv[1]) && fs24.existsSync(process.argv[1]) && fs24.realpathSync(process.argv[1]) === fileURLToPath3(import.meta.url) && path23.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly3) {
  process.exitCode = main2();
}

// craft-super-code/hooks/stop-gate.mjs
var DEFAULT_MAX_REWORK_ROUNDS = 3;
function decideStopGate(input, options = {}) {
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "Stop" || typeof input?.terminationReason === "string";
  const allow = () => isAntigravity ? {} : { continue: true };
  const block = (reason) => isAntigravity ? { decision: "continue", reason } : { decision: "block", stopReason: reason, reason };
  if (String(env.SC_STOP_GATE || "").trim().toLowerCase() === "off") return allow();
  if (isAntigravity && input?.terminationReason && input.terminationReason !== "NO_TOOL_CALL") return allow();
  const started = performance.now();
  const root = path24.resolve(input?.cwd || options.root || (Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : "") || process.cwd());
  const host = isAntigravity ? "antigravity" : options.host;
  let managed;
  if (input?.cwd || input?.workspacePaths?.length || options.root) {
    try {
      managed = hookTask(root, input, "stop", env);
    } catch (error) {
      process.stderr.write("[craft] checkpoint failed: " + error.message + "\n");
    }
  }
  const maxRework = Math.max(1, Number(env.SC_MAX_REWORK_ROUNDS || DEFAULT_MAX_REWORK_ROUNDS));
  const state = readTaskState(root, { taskId: env.SC_TASK_ID, nowMs });
  const identity = { taskId: state.taskId };
  const session = ownerFor(input, env);
  let signal;
  if (session && !input.agent_id && env.SC_CONTINUITY !== "off") {
    try {
      const brief = updateBrief({ root, session, state, env, managed, snapshot: collectSnapshot(root), save: true });
      if (brief.rollback) signal = "\u6539\u52A8\u5927\u5E45\u51CF\u5C11\uFF0C\u8BF7\u6838\u5BF9\u56DE\u6EDA\u8303\u56F4";
      if (brief.repeated) signal = "\u76F8\u540C\u9519\u8BEF\u5DF2\u8FDE\u7EED\u51FA\u73B0\uFF0C\u8BF7\u66F4\u6362\u6392\u67E5\u65B9\u5411";
    } catch (error) {
      process.stderr.write("[craft] brief unavailable: " + error.message + "\n");
    }
  }
  const loopTick = tickLoop(root);
  if (loopTick.action === "continue") {
    const reason = `Super Code stop-gate: \u6709\u754C\u5FAA\u73AF\u8FED\u4EE3 ${loopTick.state.iteration}/${loopTick.state.maxIterations} \u8FDB\u884C\u4E2D\uFF08goal: ${loopTick.state.prompt}\uFF09\u3002\u8BF7\u7EE7\u7EED\u63A8\u8FDB\u672A\u5B8C\u6210\u9879\uFF0C\u5B8C\u6210\u540E\u8FD0\u884C craft-loop.mjs done\u3002`;
    recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "loop_continue", iteration: loopTick.state.iteration } }, { env });
    return block(reason);
  }
  if (!state.exists && !env.SC_TASK_ID && (input?.cwd || options.root || input?.workspacePaths?.length)) {
    const last = readTaskEvidence(root, "verify");
    if (last?.ok === false && !last.taskId && last.exitCode !== 3) {
      const report = evaluateDeliveryEvidence(root, { env, nowMs });
      if (report.fileClasses.executableFiles.length && bumpTaskReworkCounter(root, "unfixed_verify_softstart", maxRework, identity)) {
        return block("Super Code: \u6E90\u7801\u6709\u6539\u52A8\u4E14\u6700\u8FD1\u4E00\u6B21\u9A8C\u8BC1\u5931\u8D25\uFF0C\u5373\u4F7F\u672A\u5F00\u542F task-gate \u4E5F\u8BF7\u4FEE\u590D\u540E\u91CD\u8DD1 craft-verify\u3002");
      }
    }
  }
  if (state.effectiveApproved && (input?.cwd || options.root || input?.workspacePaths?.length || state.source === "task")) {
    const report = evaluateDeliveryEvidence(root, { ...identity, env, nowMs });
    const issue = report.blockingCheck;
    if (issue && !report.breakerTripped && bumpTaskReworkCounter(root, issue.name, maxRework, identity)) {
      const reasons = {
        missing_verify: "\u5C1A\u672A\u6267\u884C craft-verify",
        verify_failed: "\u6700\u8FD1\u4E00\u6B21\u9A8C\u8BC1\u5931\u8D25",
        coverage_below_threshold: "\u589E\u91CF\u8986\u76D6\u7387\u91CF\u5177\u672A\u8FBE\u6807",
        missing_coverage: "\u7F3A\u5C11\u589E\u91CF\u8986\u76D6\u7387",
        missing_review: "\u5C1A\u672A\u5BF9\u5F53\u524D\u589E\u91CF\u6539\u52A8\u6267\u884C\u5B50\u4EE3\u7406 Code Review",
        review_findings: "FINDINGS",
        stale_diff_hash: "\u6709\u65B0\u6539\u52A8\uFF0C\u9700\u91CD\u65B0\u9A8C\u8BC1"
      };
      const reason = reasons[issue.reason] || issue.reason;
      recordTrace({
        plugin: "craft-super-code",
        cmd: "stop-gate",
        host,
        outcome: "denied",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { reason: issue.reason }
      }, { env });
      const suggestion = signal ? ` ${signal}\u3002\u53EF\u5148\u51C6\u5907\u4EA4\u63A5\uFF0C\u4FDD\u7559\u672A\u901A\u8FC7\u7684\u68C0\u67E5\u3002` : "";
      return block(`Super Code: ${reason}\u3002\u8BF7\u91CD\u65B0\u8FD0\u884C craft-${issue.name}.mjs\u3002${suggestion}`);
    }
    const pending = report.deliveryStatus === "passed" && (state.task?.mode === "manual" || state.task?.acceptanceItems?.length && !productStatus(root, state.taskId, report.fingerprint).ready);
    const status = pending ? "pending" : report.deliveryStatus;
    updateDeliveryStatus(root, issue ? "handed_off" : status, identity);
    if (issue) return allow();
  }
  clearTaskReworkCounter(root, identity);
  recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { decision: "allow" } }, { env });
  const advice = handleContextMonitor(input, { root, host, env, state, signal, stop: true });
  return { ...allow(), ...advice };
}
function processRawStopGate(raw, options = {}) {
  try {
    if (!raw.trim()) return options.host === "antigravity" ? {} : { continue: true };
    const payload = JSON.parse(raw);
    return decideStopGate(payload, options);
  } catch {
    return options.host === "antigravity" ? {} : { continue: true };
  }
}
async function runStopGateCli({ stdin = process.stdin, stdout = process.stdout, host } = {}) {
  if (stdin.isTTY) {
    stdout.write(`${JSON.stringify(host === "antigravity" ? {} : { continue: true })}
`);
    return;
  }
  let raw = "";
  for await (const chunk of stdin) raw += chunk;
  stdout.write(`${JSON.stringify(processRawStopGate(raw, { host }))}
`);
}
var invokedDirectly4 = Boolean(process.argv[1]) && fs25.existsSync(process.argv[1]) && fs25.realpathSync(process.argv[1]) === fileURLToPath4(import.meta.url) && path24.basename(process.argv[1]) === "stop-gate.mjs";
if (invokedDirectly4) {
  const hostIdx = process.argv.indexOf("--host");
  const host = hostIdx >= 0 ? process.argv[hostIdx + 1] : void 0;
  await runStopGateCli({ host });
}
export {
  decideStopGate,
  processRawStopGate,
  runStopGateCli
};
