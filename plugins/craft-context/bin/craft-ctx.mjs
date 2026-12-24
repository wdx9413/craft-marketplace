#!/usr/bin/env node

// craft-context/cli.ts
import path8 from "node:path";
import { existsSync as existsSync3, realpathSync as realpathSync2 } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash as createHash10 } from "node:crypto";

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
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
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
  const scope2 = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope2)).digest("hex").slice(0, 24);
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
      const file = path.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs.existsSync(file))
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

// craft-context/context-cli-store.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash8 } from "node:crypto";
import fs6 from "node:fs";
import { createRequire } from "node:module";
import os3 from "node:os";
import path6 from "node:path";

// craft-context/portable-experience.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { createHash as createHash2 } from "node:crypto";
var portableRules = /* @__PURE__ */ new Map([
  ["\u56DE\u5F52\u6D4B\u8BD5\u5E94\u5148\u590D\u73B0\u6545\u969C\u518D\u9A8C\u8BC1\u4FEE\u590D", "\u672C\u5730\u56DE\u5F52\u6D4B\u8BD5"],
  ["\u6D4B\u8BD5\u62A5\u544A\u5E94\u533A\u5206\u8DF3\u8FC7\u548C\u5B9E\u9645\u6267\u884C\u7684\u7528\u4F8B", "\u6D4B\u8BD5\u7ED3\u679C\u6838\u9A8C"],
  ["\u8D85\u65F6\u6837\u672C\u53EA\u80FD\u8BF4\u660E\u5DF2\u5173\u8054\u8BF7\u6C42\u7684\u5931\u8D25\u539F\u56E0", "\u8FD0\u884C\u65E5\u5FD7\u5206\u6790"]
]);
var portableSource = "\u72EC\u7ACB\u9879\u76EE\u91C7\u7528\u5E76\u9A8C\u8BC1\u901A\u8FC7";
var digest = (value) => createHash2("sha256").update(value).digest("hex");
function recordProof(home, proofKey, project, repository, task, evidence, blocked) {
  const file = path3.join(home, `proof-${digest(proofKey)}.json`);
  const stat = fs3.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.size > 1024 * 1024)) throw Error("Invalid proof store");
  const proofs = stat ? JSON.parse(fs3.readFileSync(file, "utf8")) : [];
  if (proofs === null) return false;
  if (!Array.isArray(proofs) || !proofs.every((p) => Array.isArray(p) && p.length === 4 && p.every((x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x)))) throw Error("Invalid proofs");
  const proof = [project, repository, digest(task), digest(evidence)];
  const independent = proofs.some((p) => p.every((value, index) => value !== proof[index]));
  if (blocked || !proofs.some((p) => p[0] === project || p[1] === repository)) {
    const temp = `${file}.${process.pid}.tmp`;
    fs3.writeFileSync(temp, JSON.stringify(blocked ? null : [...proofs, proof]), { mode: 384, flag: "wx" });
    fs3.renameSync(temp, file);
  }
  return !blocked && independent;
}
function reopenProof(home, proofKey, apply, revise) {
  const file = path3.join(home, `proof-${digest(proofKey)}.json`);
  if (!fs3.lstatSync(file).isFile() || fs3.readFileSync(file, "utf8") !== "null") throw Error("Expected suspended proof");
  const temp = `${file}.${process.pid}.tmp`;
  if (!apply) return;
  revise();
  fs3.writeFileSync(temp, "[]", { mode: 384, flag: "wx" });
  fs3.renameSync(temp, file);
}
var reviewedBoundaries = /* @__PURE__ */ new Map([
  ["\u56DE\u5F52\u6D4B\u8BD5\u5E94\u5148\u590D\u73B0\u6545\u969C\u518D\u9A8C\u8BC1\u4FEE\u590D", "\u672C\u5730\u56DE\u5F52\u6D4B\u8BD5\u4E14\u53EF\u9694\u79BB\u590D\u73B0"],
  ["\u6D4B\u8BD5\u62A5\u544A\u5E94\u533A\u5206\u8DF3\u8FC7\u548C\u5B9E\u9645\u6267\u884C\u7684\u7528\u4F8B", "\u6D4B\u8BD5\u7ED3\u679C\u6838\u9A8C\u4E14\u6709\u9010\u9879\u6267\u884C\u8BB0\u5F55"],
  ["\u8D85\u65F6\u6837\u672C\u53EA\u80FD\u8BF4\u660E\u5DF2\u5173\u8054\u8BF7\u6C42\u7684\u5931\u8D25\u539F\u56E0", "\u8FD0\u884C\u65E5\u5FD7\u5206\u6790\u4E14\u8BF7\u6C42\u6807\u8BC6\u552F\u4E00"]
]);
var statement = /^(?:单元测试|集成测试|回归测试|接口测试|性能测试|故障分析|日志分析|结果核验|代码评审|变更评审|数据校验|迁移验证)应(?:先核对|先记录|先验证|区分|比较|保留|检查|核对)(?:输入条件|输出结果|错误类型|失败样本|基准结果|执行环境|边界条件|异常分支|重试次数|请求标识|时间范围|实际结果与预期结果|失败与跳过|事实与推断)$/u;
var scope = /^(?:本地|离线|隔离|只读|自动化|手动)(?:单元测试|集成测试|回归测试|接口测试|性能测试|故障分析|日志分析|结果核验|代码评审|变更评审|数据校验|迁移验证)$/u;
var condition = /^且(?:可隔离复现|有基准结果|有逐项执行记录|请求标识唯一|输入条件一致|执行环境一致|有失败样本|时间范围一致)$/u;
function canonical(home, summary, boundary, revised) {
  if (![summary, boundary, revised].every((text2) => typeof text2 === "string" && text2.length <= 40) || !statement.test(summary) || !scope.test(boundary) || !revised.startsWith(boundary) || !condition.test(revised.slice(boundary.length))) {
    throw Error("Unsupported generic rule or scope");
  }
  const id = digest(JSON.stringify([home, summary, boundary, revised]));
  return { id, summary, boundary, revised };
}
var reviewFile = (home, summary) => path3.join(home, `review-${digest(summary)}.json`);
function reviewRule(home, summary, boundary, revised, confirmation, apply) {
  const rule = canonical(home, summary, boundary, revised);
  if (apply) {
    if (confirmation !== rule.id) throw Error("Confirm the reviewed rule with --confirm-share --id ID");
    fs3.writeFileSync(reviewFile(home, summary), JSON.stringify(rule), { mode: 384, flag: "wx" });
  }
  return { ...rule, applied: apply, requiredProjects: 2 };
}
function portableRule(home, summary) {
  const boundary = portableRules.get(summary);
  if (boundary) return { id: void 0, summary, boundary, revised: reviewedBoundaries.get(summary) };
  const file = reviewFile(home, summary);
  const stat = fs3.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile() || stat.size > 1024 || (stat.mode & 63) !== 0 || stat.uid !== process.getuid()) {
    throw Error("Unsafe local review");
  }
  const raw = fs3.readFileSync(file, "utf8");
  const saved = JSON.parse(raw);
  const rule = canonical(home, summary, saved.boundary, saved.revised);
  if (JSON.stringify(rule) !== raw) throw Error("Local review changed");
  return rule;
}

// ../craft-common/craft-common-base/dist/identity.js
import { execFileSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import { statSync } from "node:fs";
import { hostname } from "node:os";
function digest2(...parts) {
  return createHash3("sha256").update(JSON.stringify(parts)).digest("hex");
}
function projectIdentity(root, binding) {
  if (binding !== void 0 && !binding.trim())
    throw Error("Empty project binding");
  const deviceId = digest2(hostname(), process.platform, process.arch);
  function identify(directory) {
    const stat = statSync(directory, { bigint: true });
    return digest2(deviceId, String(stat.dev), String(stat.ino), String(stat.birthtimeNs));
  }
  let gitVerified = false;
  let repository = root;
  let worktree = root;
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    const paths = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2e3 }).slice(0, -1).split("\n");
    if (paths.length !== 2)
      throw Error("Ambiguous Git paths");
    [repository, worktree] = paths;
    gitVerified = true;
  } catch {
  }
  const repositoryId = identify(repository);
  return { gitVerified, deviceId, repositoryId, worktreeId: identify(worktree), projectId: gitVerified && binding ? digest2(deviceId, binding) : repositoryId };
}

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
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
    return fs4.realpathSync(abs);
  } catch {
    return abs;
  }
}
function sha(text2, len = 8) {
  return createHash4("sha256").update(String(text2)).digest("hex").slice(0, len);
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
  if (isWritableDir(preferred)) return safeRealpath(preferred);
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
function writeJsonAtomic(filePath, data) {
  fs4.mkdirSync(path4.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs4.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}
`, { encoding: "utf8", mode: 384 });
  fs4.renameSync(tmp, filePath);
}
function ensureProjectMeta(anchor) {
  if (!anchor || anchor.kind === "ephemeral") return null;
  const meta = {
    schema: "craft.project.v1",
    kind: anchor.kind,
    slug: anchor.slug,
    name: anchor.name,
    anchorPath: anchor.anchorPath,
    primaryRoot: anchor.primaryRoot,
    parentWorkspaceSlug: anchor.parentWorkspaceSlug,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  writeJsonAtomic(anchor.projectMetaFile, meta);
  return meta;
}
function readEnvProfile(cwd = process.cwd(), options = {}) {
  const anchor = options.anchor || resolveProjectAnchor(cwd, options);
  if (!fs4.existsSync(anchor.envFile)) return { anchor, env: null };
  try {
    const parsed = JSON.parse(fs4.readFileSync(anchor.envFile, "utf8"));
    return { anchor, env: parsed && typeof parsed === "object" ? parsed : null };
  } catch {
    return { anchor, env: null };
  }
}
function resetEnvProfile(cwd = process.cwd(), options = {}) {
  const anchor = options.anchor || resolveProjectAnchor(cwd, options);
  if (fs4.existsSync(anchor.envFile)) fs4.rmSync(anchor.envFile, { force: true });
  return { anchor, removed: true };
}

// ../craft-common/craft-common-base/dist/scope-policy.js
var COGNITIVE_SCOPE_KINDS = ["user", "project", "workspace", "task", "session", "team", "organization", "global"];

// ../craft-common/craft-common-base/dist/validation.js
function text(value, name) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${name} must not be empty`);
  return value.trim();
}
var SCOPE_KINDS = new Set(COGNITIVE_SCOPE_KINDS);

// ../craft-common/craft-common-base/dist/bm25.js
var IDENTIFIER = /[A-Za-z]*\d|^[0-9a-f]{8,}$|[-_/.:]{1}/u;
function tokenize(value) {
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  return value.toLowerCase().split(/[^\p{L}\p{N}_.:/-]+/u).map((token) => token.replace(/^[.:/]+|[.:/]+$/gu, "")).filter(Boolean).flatMap((word) => new RegExp("\\p{Script=Han}", "u").test(word) ? [...segmenter.segment(word)].filter((part) => part.isWordLike).map((part) => part.segment) : [word]);
}
var Bm25Index = class {
  #entries = /* @__PURE__ */ new Map();
  #totalLength = 0;
  #documentFrequency = /* @__PURE__ */ new Map();
  #postings = /* @__PURE__ */ new Map();
  #k1;
  #b;
  constructor(options = {}) {
    this.#k1 = options.k1 ?? 1.2;
    this.#b = options.b ?? 0.75;
    if (!(this.#k1 > 0))
      throw new Error("BM25 k1 must be positive");
    if (!(this.#b >= 0 && this.#b <= 1))
      throw new Error("BM25 b must be between 0 and 1");
  }
  get size() {
    return this.#entries.size;
  }
  add(id, value) {
    const key = text(id, "id");
    if (this.#entries.has(key))
      throw new Error(`BM25 document ${key} already exists`);
    const tokens = tokenize(text(value, "value"));
    const frequencies = /* @__PURE__ */ new Map();
    for (const token of tokens)
      frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    this.#entries.set(key, { length: tokens.length, joined: tokens.join(" ") });
    this.#totalLength += tokens.length;
    for (const [term, frequency] of frequencies) {
      this.#documentFrequency.set(term, (this.#documentFrequency.get(term) ?? 0) + 1);
      const posting = this.#postings.get(term) ?? /* @__PURE__ */ new Map();
      posting.set(key, frequency);
      this.#postings.set(term, posting);
    }
  }
  #averageLength() {
    return this.#totalLength / this.#entries.size;
  }
  score(query) {
    const terms = tokenize(text(query, "query"));
    if (!terms.length || !this.#entries.size)
      return [];
    const total = this.#entries.size;
    const queryIdentifiers = terms.filter((term) => IDENTIFIER.test(term));
    const scores = /* @__PURE__ */ new Map();
    const averageLength = this.#averageLength();
    for (const term of terms) {
      const posting = this.#postings.get(term);
      if (!posting)
        continue;
      const df = this.#documentFrequency.get(term);
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      for (const [id, frequency] of posting) {
        const entry = this.#entries.get(id);
        const contribution = idf * (frequency * (this.#k1 + 1) / (frequency + this.#k1 * (1 - this.#b + this.#b * (entry.length / averageLength))));
        scores.set(id, (scores.get(id) ?? 0) + contribution);
      }
    }
    const results = [];
    for (const [id, score] of scores) {
      const exact = queryIdentifiers.some((term) => this.#entries.get(id).joined.includes(term));
      results.push({ id, score: score + (exact ? 10 : 0), exact_identifier: exact });
    }
    return results.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  }
};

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

// ../craft-common/craft-common-base/dist/compact-output.js
function formatPipeLine(location, kind, detail) {
  const cleanDetail = detail.replace(/\s+/gu, " ").trim();
  return `${location.trim()} | ${kind.trim()} | ${cleanDetail}`;
}

// ../craft-common/craft-common-ontology/dist/concepts.js
var CONCEPT_KINDS = [
  "fact",
  "rule",
  "decision",
  "term",
  "preference",
  "procedure"
];
var EMPTY_PHRASES = [
  "\u76F8\u5173\u5185\u5BB9",
  "\u4E00\u4E9B\u4E1C\u897F",
  "\u5F85\u8865\u5145",
  "\u5F85\u5B9A",
  "\u5F85\u66F4\u65B0",
  "\u4EE5\u540E\u518D\u8BF4",
  "\u548C\u5176\u4ED6\u5185\u5BB9\u4E00\u6837",
  "\u89C1\u4E0A\u6587",
  "\u89C1\u4E0B\u6587",
  "\u540C\u4E0A",
  " miscellaneous ",
  " tbd ",
  " tbc "
];
function isConceptKind(value) {
  return typeof value === "string" && CONCEPT_KINDS.includes(value);
}

// ../craft-common/craft-common-ontology/dist/validation.js
var CONCEPT_MAX_LENGTH = 300;
function validateConceptBody(body, name = "body") {
  if (typeof body !== "string" || !body.trim())
    throw new Error(`${name} must be a non-empty string`);
  const lower = ` ${body.toLowerCase()} `;
  for (const phrase of EMPTY_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) {
      throw new Error(`${name} must not contain the filler phrase "${phrase.trim()}" \u2014 say what the rule actually means`);
    }
  }
  if (/^(?:这|the |this |it )?(?:个|条|些)?(?:相关的?|其他的?|上面|下面|以上)/u.test(body.trim())) {
    throw new Error(`${name} must stand on its own \u2014 it cannot rely on surrounding text`);
  }
  return body;
}
var AFFIRMATIVE_MODIFIER_RE = /^(?:(?:please|always|must|should|allow)\s+|(?:请|务必|必须|应该|应当|总是|始终|统一|优先|允许)\s*)/u;
var NEGATIVE_MODIFIER_RE = /^(?:(?:never|do not|don't|avoid|forbid|ban)\b\s*|(?:不要|禁止|严禁|不得|不能|不可以|避免|切勿|勿)\s*)/u;
function checkConceptConsistency(records) {
  const issues = [];
  const terms = /* @__PURE__ */ new Map();
  const rules = /* @__PURE__ */ new Map();
  for (const record of records) {
    if (typeof record.statement !== "string" || !record.statement.trim())
      continue;
    if (record.concept_kind === "term") {
      const key = (record.subject ?? record.statement).trim().replace(/\s+/gu, " ").toLowerCase();
      const bucket = terms.get(key) ?? [];
      bucket.push({ id: record.id, statement: record.statement });
      terms.set(key, bucket);
    }
    if (record.concept_kind === "rule") {
      const key = record.statement.trim().replace(/\s+/gu, " ").toLowerCase();
      const normalized = key.replace(AFFIRMATIVE_MODIFIER_RE, "").replace(NEGATIVE_MODIFIER_RE, "").replace(/[。.!！]$/u, "");
      const bucket = rules.get(normalized) ?? [];
      bucket.push({ id: record.id, statement: record.statement });
      rules.set(normalized, bucket);
    }
  }
  for (const [key, bucket] of terms) {
    const distinct = new Set(bucket.map((item) => item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    if (distinct.size > 1) {
      issues.push({ kind: "duplicate_term_definition", detail: `term "${key}" has ${distinct.size} distinct definitions`, recordIds: bucket.map((item) => item.id) });
    }
  }
  for (const [key, bucket] of rules) {
    if (bucket.length < 2)
      continue;
    const affirmative = bucket.filter((item) => !NEGATIVE_MODIFIER_RE.test(item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    const negative = bucket.filter((item) => NEGATIVE_MODIFIER_RE.test(item.statement.trim().replace(/\s+/gu, " ").toLowerCase()));
    if (affirmative.length && negative.length) {
      issues.push({ kind: "conflicting_rule", detail: `rules both require and forbid "${key}"`, recordIds: bucket.map((item) => item.id) });
    }
  }
  return issues;
}

// ../craft-common/craft-common-ontology/dist/value-gate.js
import { createHash as createHash5 } from "node:crypto";

// ../craft-common/craft-common-ontology/dist/evolution.js
import { createHash as createHash6 } from "node:crypto";

// ../craft-common/craft-common-ontology/dist/redlines.js
var STATIC_CODE_PATTERNS = [
  /(?:表|table)\s*[`'"\w.-]+\s*(?:包含|有|字段为|columns?\s*(?:are|include))/iu,
  /(?:类|class|interface)\s+[A-Za-z_][\w.]*\s*(?:继承|实现|extends|implements)\s+[A-Za-z_][\w.]*/iu,
  /(?:接口|路由|endpoint|route)\s*(?:路径|path)?\s*(?:是|为|is)\s*["'`]?(?:GET|POST|PUT|DELETE|PATCH)?\s*\/[\w/{}.-]+/iu,
  /(?:^|做法结论[：:]\s*)(?:本项目|这个项目|该项目|this project|the project)\s*(?:目前)?(?:使用|采用|基于)\s+(?:Spring|React|Vue|TypeScript|Java|Python|Go|MySQL|Redis|Node\.js|Next\.js|Express|FastAPI)\b/iu
];
var CONSTRAINT_OR_QUIRK_SIGNAL = /(?:坑|怪癖|quirk|workaround|必须|禁止|严禁|避免|不要|超时|死锁|内存泄漏|兼容|冲突|回滚|失败|报错|排障|根因|约定|取舍|must|never|avoid|bug|crash|gotcha)/iu;
var TRANSIENT_FLAKE_PATTERN = /(?:ETIMEDOUT|ECONNRESET|EAI_AGAIN|ECONNREFUSED|socket hang up|HTTP\s*50[234]|502 Bad Gateway|503 Service Unavailable|504 Gateway|rate limit|偶发超时|偶发失败|网络抖动|节点抖动|临时网络)/iu;
var SPECULATION_PATTERN = /(?:(?:可能|大概|猜测|估计|疑似|或许)|(?:^|\s)(?:maybe|probably|might be|i guess|presumably)(?:\s|[,.!?:;]|$))/iu;
var SECRET_PATTERN = /(?:api[_-]?key|authorization|cookie|password|secret|token)\s*[:=]\s*[^\s]{6,}|\bbearer\s+[A-Za-z0-9._-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9]{16,}/iu;
function isStaticCodeFact(text2) {
  const trimmed = text2.trim();
  if (!trimmed || CONSTRAINT_OR_QUIRK_SIGNAL.test(trimmed))
    return false;
  return STATIC_CODE_PATTERNS.some((pattern) => pattern.test(trimmed));
}
function isTransientFlake(text2) {
  return TRANSIENT_FLAKE_PATTERN.test(text2);
}
function isUnverifiedSpeculation(text2, verified) {
  if (verified)
    return false;
  return SPECULATION_PATTERN.test(text2);
}
function validateThreeSectionNote(sections) {
  const conclusion = sections.conclusion.trim();
  const boundary = sections.boundary.trim();
  const verification = sections.verification.trim();
  if (!conclusion || !boundary || !verification) {
    throw new Error("note requires all 3 non-empty sections: conclusion, boundary, verification");
  }
  const formatted = `\u505A\u6CD5\u7ED3\u8BBA\uFF1A${conclusion}
\u89E6\u53D1\u8FB9\u754C\uFF1A${boundary}
\u9A8C\u8BC1\u65B9\u5F0F\uFF1A${verification}`;
  validateConceptBody(formatted, "note");
  if (formatted.length > CONCEPT_MAX_LENGTH) {
    throw new Error(`note exceeds ${CONCEPT_MAX_LENGTH} characters (${formatted.length})`);
  }
  return formatted;
}
function checkWriteRedlines(input) {
  const violations = [];
  let formattedBody = input.text.trim();
  if (input.sections) {
    try {
      formattedBody = validateThreeSectionNote(input.sections);
    } catch (error) {
      const message = error.message;
      const code = message.includes("3 non-empty sections") ? "missing_three_sections" : message.includes("exceeds") ? "length_exceeded" : "unreadable_text";
      violations.push({ code, message });
    }
  } else if (input.requireThreeSections) {
    violations.push({ code: "missing_three_sections", message: "three-section structure (conclusion, boundary, verification) is required" });
  } else {
    try {
      validateConceptBody(formattedBody, "note");
    } catch (error) {
      violations.push({ code: "unreadable_text", message: error.message });
    }
    if (formattedBody.length > CONCEPT_MAX_LENGTH) {
      violations.push({ code: "length_exceeded", message: `note exceeds ${CONCEPT_MAX_LENGTH} characters (${formattedBody.length})` });
    }
  }
  if (SECRET_PATTERN.test(formattedBody)) {
    violations.push({ code: "secret_detected", message: "note contains credential or secret material" });
  }
  const staticTarget = input.sections ? input.sections.conclusion : formattedBody;
  if (isStaticCodeFact(staticTarget) || input.text.trim() && isStaticCodeFact(input.text)) {
    violations.push({ code: "static_code_fact", message: "static code structure or schema belongs in source code, not durable context" });
  }
  if (isTransientFlake(formattedBody)) {
    violations.push({ code: "transient_flake", message: "transient network or node flake must not be persisted as durable experience" });
  }
  if (isUnverifiedSpeculation(formattedBody, input.verified === true)) {
    violations.push({ code: "unverified_speculation", message: "unverified guess cannot be written; run verification first" });
  }
  return { allowed: violations.length === 0, violations, formattedBody };
}

// craft-datasec/dist/rules.js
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
  if (OTHER_SCHEME.test(prefix))
    return false;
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
function fold(text2) {
  return text2.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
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
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0)
        throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length)
      throw new Error("No rules enabled");
  }
  text(text2) {
    if (text2.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text2)) {
      let decoded = text2;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded)
          break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded))
        throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous)
        return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text2) ? fold(text2) : text2;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt)
        continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1])
          matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start))
        continue;
      const value = text2.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end))
        continue;
      if (match.name !== "email" && this.bypass?.(match.name, value))
        continue;
      const replacement2 = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text2.slice(end, match.start) + replacement2;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text2.slice(end);
  }
  field(key, value, depth) {
    if (typeof value === "string" && /^(?:password|passwd|pwd|api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)$/i.test(key)) {
      const name = /^(?:password|passwd|pwd)$/i.test(key) ? "password" : "api_key";
      if (value && this.rules.some((rule) => rule.name === name)) {
        if (this.bypass?.(name, value))
          return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64)
      throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string")
      return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value))
      return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-context/context-governance.ts
import fs5 from "node:fs";
import path5 from "node:path";
function assessDistillCandidate(input) {
  if (input.source === "verify_draft" && input.hasCommandEvidence !== false) {
    return {
      stage: "knowledge",
      confidence: "high",
      actionTier: "direct_upsert",
      rationale: "backed by verify failure-to-pass recovery evidence"
    };
  }
  if (input.source === "handoff_decision") {
    return {
      stage: "fact",
      confidence: "medium",
      actionTier: "confirm_first",
      rationale: "recorded decision without direct test/code verification"
    };
  }
  return {
    stage: "fact",
    confidence: "low",
    actionTier: "pending_review",
    rationale: "unverified signal; keep in pending review"
  };
}
var DEFAULT_SCOUT_CATEGORIES = Object.freeze([
  "review-nit",
  "bugfix",
  "chore",
  "test-flake",
  "docs",
  "style",
  "security",
  "tooling",
  "skill",
  "hook",
  "other"
]);
var SAFE_COUNT_RE = /^[0-9]{1,6}$/u;
var SAFE_REL_PATH_RE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;
var SAFE_GH_LINK_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/(?:pull|issues)\/[0-9]{1,10}(?:#discussion_r[0-9]{1,10})?$/u;
function validateScoutPayload(rawItems, options) {
  const maxItems = options.maxItems ?? 50;
  const categories = new Set(options.allowedCategories ?? DEFAULT_SCOUT_CATEGORIES);
  if (!Array.isArray(rawItems)) {
    return { ok: false, items: [], rejectedReason: "scout payload must be an array" };
  }
  if (rawItems.length > maxItems) {
    return { ok: false, items: [], rejectedReason: `scout payload exceeds cap (${rawItems.length} > ${maxItems})` };
  }
  const absRoot = path5.resolve(options.repoRoot);
  const validated = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== "object") {
      return { ok: false, items: [], rejectedReason: `item[${i}] is not an object` };
    }
    const category = typeof entry.category === "string" ? entry.category : "";
    if (!categories.has(category)) {
      return { ok: false, items: [], rejectedReason: `item[${i}] invalid category: ${category}` };
    }
    const countStr = String(entry.count ?? "");
    if (!SAFE_COUNT_RE.test(countStr)) {
      return { ok: false, items: [], rejectedReason: `item[${i}] invalid count: ${countStr}` };
    }
    const citation = typeof entry.citation === "string" ? entry.citation.trim() : "";
    if (!citation || citation.length > 200) {
      return { ok: false, items: [], rejectedReason: `item[${i}] missing or overlong citation` };
    }
    const isLink = SAFE_GH_LINK_RE.test(citation);
    const isPath = !isLink && citation.length <= 120 && SAFE_REL_PATH_RE.test(citation) && !citation.split("/").some((seg) => seg === "." || seg === "..") && fs5.existsSync(path5.join(absRoot, citation));
    if (!isLink && !isPath) {
      return { ok: false, items: [], rejectedReason: `item[${i}] citation failed path/link verification: ${citation}` };
    }
    validated.push({ category, count: Number(countStr), citation });
  }
  return { ok: true, items: validated };
}
function gradeOf(score) {
  if (score >= 90) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  if (score >= 30) return "D";
  return "F";
}
function findInstructionFiles(repoRoot) {
  const candidates = [];
  const names = /* @__PURE__ */ new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".claude.local.md"]);
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs5.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") && entry.name !== ".craft") continue;
        if (["node_modules", "dist", "build", "vendor", "coverage", "target"].includes(entry.name)) continue;
        walk(path5.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && names.has(entry.name)) {
        candidates.push(path5.join(dir, entry.name));
      }
    }
  };
  walk(repoRoot, 0);
  return candidates.sort();
}
function auditRepoInstructions(repoRoot) {
  const absRoot = path5.resolve(repoRoot);
  const found = findInstructionFiles(absRoot);
  const audits = [];
  for (const absFile of found) {
    const rel = path5.relative(absRoot, absFile).replace(/\\/gu, "/");
    const content = fs5.readFileSync(absFile, "utf8");
    const lines = content.split(/\r?\n/u);
    const issues = [];
    const recommendations = [];
    const hasCommands = /```[\s\S]*?(?:npm|pnpm|yarn|node|pytest|go test|mvn|gradle|cargo|make|craft-)/iu.test(content) || /(?:build|test|lint|typecheck|verify).*(?:`|command|命令)/iu.test(content);
    const commands = hasCommands ? 20 : 5;
    if (!hasCommands) {
      issues.push("Missing copy-paste build/test/verify commands");
      recommendations.push("Add exact build, lint, typecheck, and test commands in a fenced code block.");
    }
    const hasArch = /(?:architecture|structure|directory|layout|module|目录|结构|架构|边界)/iu.test(content);
    const architecture = hasArch ? 20 : 6;
    if (!hasArch) {
      issues.push("Architecture / directory map is unclear");
      recommendations.push("Document key entry points and module boundaries concisely.");
    }
    const hasGotchas = /(?:gotcha|pitfall|never|avoid|warning|注意|红线|禁止|坑|边界)/iu.test(content);
    const gotchas = hasGotchas ? 15 : 5;
    if (!hasGotchas) {
      issues.push("No non-obvious gotchas or redlines recorded");
      recommendations.push("Capture recurring pitfalls and non-obvious constraints.");
    }
    const lineCount = lines.length;
    const conciseness = lineCount <= 250 && lineCount >= 8 ? 15 : lineCount > 500 ? 5 : 10;
    if (lineCount > 500) {
      issues.push(`Instruction file is verbose (${lineCount} lines)`);
      recommendations.push("Trim boilerplate and move deep reference tables into linked docs.");
    } else if (lineCount < 8) {
      issues.push(`Instruction file is sparse (${lineCount} lines)`);
    }
    const pathRefs = [...content.matchAll(/`((?:src|scripts|packages|docs|craft-[a-z-]+)\/[A-Za-z0-9._/-]+)`/gu)].map((m) => m[1]);
    const missingRefs = pathRefs.filter((ref) => !fs5.existsSync(path5.join(absRoot, ref)));
    const currency = missingRefs.length === 0 ? 15 : Math.max(3, 15 - missingRefs.length * 4);
    if (missingRefs.length > 0) {
      issues.push(`Stale path reference(s): ${missingRefs.slice(0, 5).join(", ")}`);
      recommendations.push("Update or remove stale file path references.");
    }
    const hasActionable = /`[^`]{3,}`/u.test(content) && /^#{1,3}\s+/mu.test(content);
    const actionability = hasActionable ? 15 : 6;
    if (!hasActionable) {
      issues.push("Lacks structured headings or concrete actionable snippets");
      recommendations.push("Organize sections with clear headings and concrete inline commands/paths.");
    }
    const score = commands + architecture + gotchas + conciseness + currency + actionability;
    audits.push({
      path: rel,
      score,
      grade: gradeOf(score),
      breakdown: { commands, architecture, gotchas, conciseness, currency, actionability },
      issues,
      recommendations
    });
  }
  const averageScore = audits.length > 0 ? Math.round(audits.reduce((sum, a) => sum + a.score, 0) / audits.length) : 0;
  return { repoRoot: absRoot, filesFound: audits.length, averageScore, files: audits };
}
function formatDocsAuditReport(report) {
  if (report.filesFound === 0) {
    return `AUDIT_DOCS | files=0 | average=0/100 (no AGENTS.md/CLAUDE.md/GEMINI.md found in ${report.repoRoot})`;
  }
  const lines = [`AUDIT_DOCS | files=${report.filesFound} | average=${report.averageScore}/100`];
  for (const f of report.files) {
    lines.push(`  [${f.grade} ${f.score}/100] ${f.path} (cmd=${f.breakdown.commands} arch=${f.breakdown.architecture} gotcha=${f.breakdown.gotchas} concise=${f.breakdown.conciseness} current=${f.breakdown.currency} action=${f.breakdown.actionability})`);
    for (const issue of f.issues) lines.push(`    ISSUE | ${issue}`);
  }
  return lines.join("\n");
}

// ../craft-common/craft-common-base/dist/context-assets.js
import { realpathSync, existsSync as existsSync2 } from "node:fs";
import { resolve, relative, isAbsolute, dirname, join as join2, sep } from "node:path";

// ../craft-common/craft-common-base/dist/digest.js
import { createHash as createHash7 } from "node:crypto";

// ../craft-common/craft-common-base/dist/context-assets.js
var NOTE_SUBJECTS = ["device", "directory", "file", "project", "module", "domain", "service", "issue", "decision", "note"];
function trustedNote(status, verified, current) {
  return (status === "confirmed" || status === "active") && verified && current;
}
function knowledgeEntries(root, targets, locations = []) {
  const base = realpathSync(root);
  const dirs = /* @__PURE__ */ new Set(["."]);
  for (const target of targets.slice(0, 100)) {
    const rel = relative(base, resolve(base, target));
    if (rel.startsWith("..") || isAbsolute(rel))
      continue;
    let dir = rel;
    while (dir && dir !== ".") {
      dirs.add(dir);
      dir = dirname(dir);
    }
  }
  const candidates = /* @__PURE__ */ new Set();
  for (const file of ["AGENTS.md", "README.md"])
    for (const dir of dirs)
      candidates.add(join2(dir, file));
  for (const doc of locations.length ? locations : [
    "docs/domain",
    "docs/architecture",
    "docs/decisions",
    "docs/adr",
    "docs/contracts",
    "docs/requirements",
    "docs/testing",
    "docs/runbooks"
  ])
    candidates.add(doc);
  const found = [];
  for (const candidate of candidates) {
    const full = resolve(base, candidate);
    if (!full.startsWith(base + sep) || !existsSync2(full) || realpathSync(full) !== full)
      continue;
    found.push(candidate);
  }
  return found;
}

// craft-context/context-cli-store.ts
var cachedSqliteDb;
function getSqliteDatabaseSync() {
  if (!cachedSqliteDb) {
    const req = createRequire(import.meta.url);
    cachedSqliteDb = req("node:sqlite").DatabaseSync;
  }
  return cachedSqliteDb;
}
var verifiedInternally = /* @__PURE__ */ Symbol("verified by promotion workflow");
var VALID_MEMBERS = /* @__PURE__ */ new Set(["memory", "knowledge", "experience", "notes"]);
var VERIFY_FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var ENGINEERING_SYNONYM_GROUPS = {
  auth: ["auth", "authentication", "authorization", "oauth", "jwt", "token", "\u9274\u6743", "\u8BA4\u8BC1", "\u6388\u6743", "\u767B\u5F55\u6001"],
  test: ["test", "unittest", "pytest", "vitest", "jest", "junit", "\u5355\u6D4B", "\u6D4B\u8BD5", "\u5355\u5143\u6D4B\u8BD5", "\u7528\u4F8B"],
  build: ["build", "compile", "bundle", "webpack", "vite", "gradle", "maven", "\u6784\u5EFA", "\u7F16\u8BD1", "\u6253\u5305"],
  cache: ["cache", "redis", "memo", "ttl", "\u7F13\u5B58", "\u8FC7\u671F\u7F13\u5B58"],
  migration: ["migration", "migrate", "ddl", "schema", "alter", "\u8FC1\u79FB", "\u8868\u7ED3\u6784"],
  perf: ["perf", "performance", "latency", "slow", "oom", "gc", "\u6027\u80FD", "\u6162\u67E5\u8BE2", "\u5EF6\u8FDF", "\u5185\u5B58\u6EA2\u51FA"],
  db: ["db", "database", "sql", "mysql", "postgres", "sqlite", "\u6570\u636E\u5E93", "\u67E5\u5E93", "\u9501\u8868"],
  tx: ["tx", "transaction", "transactional", "rollback", "\u4E8B\u52A1", "\u56DE\u6EDA"],
  git: ["git", "worktree", "branch", "commit", "merge", "rebase", "\u5206\u652F", "\u63D0\u4EA4", "\u5408\u5E76", "\u5DE5\u4F5C\u6811"],
  stage: ["staged", "staging", "\u6682\u5B58", "\u6682\u5B58\u533A"],
  untracked: ["untracked", "workspace", "working-tree", "\u672A\u8DDF\u8E2A", "\u5DE5\u4F5C\u533A"],
  fingerprint: ["fingerprint", "digest", "hash", "checksum", "\u6307\u7EB9", "\u6458\u8981", "\u54C8\u5E0C"],
  docker: ["docker", "container", "colima", "k8s", "kubernetes", "\u5BB9\u5668", "\u955C\u50CF"],
  lock: ["lock", "deadlock", "mutex", "contention", "busy_timeout", "\u6B7B\u9501", "\u9501\u51B2\u7A81", "\u9501\u8D85\u65F6"],
  config: ["config", "env", "dotenv", "yaml", "settings", "\u914D\u7F6E", "\u73AF\u5883\u53D8\u91CF"],
  log: ["log", "logging", "trace", "stacktrace", "\u65E5\u5FD7", "\u5806\u6808", "\u94FE\u8DEF"],
  error: ["error", "exception", "panic", "crash", "fail", "bug", "\u62A5\u9519", "\u5F02\u5E38", "\u6545\u969C", "\u5931\u8D25"],
  lint: ["lint", "eslint", "prettier", "typecheck", "tsc", "\u9759\u6001\u68C0\u67E5", "\u7C7B\u578B\u68C0\u67E5"],
  ci: ["ci", "pipeline", "workflow", "\u6D41\u6C34\u7EBF", "\u6301\u7EED\u96C6\u6210"],
  security: ["security", "secret", "credential", "redact", "pii", "\u5B89\u5168", "\u8131\u654F", "\u51ED\u636E", "\u5BC6\u94A5"],
  api: ["api", "endpoint", "route", "rest", "grpc", "graphql", "\u63A5\u53E3", "\u8DEF\u7531", "\u5951\u7EA6"],
  async: ["async", "concurrent", "race", "parallel", "thread", "\u5E76\u53D1", "\u7ADE\u6001", "\u5F02\u6B65"],
  dep: ["dependency", "deps", "package", "pnpm", "npm", "yarn", "lockfile", "\u4F9D\u8D56", "\u9501\u6587\u4EF6"],
  coverage: ["coverage", "jacoco", "istanbul", "\u8986\u76D6\u7387"],
  review: ["review", "audit", "gate", "verify", "\u9A8C\u6536", "\u8BC4\u5BA1", "\u95E8\u7981", "\u6821\u9A8C"]
};
var SYNONYM_TERM_TO_GROUPS = (() => {
  const map = /* @__PURE__ */ new Map();
  for (const [group, terms] of Object.entries(ENGINEERING_SYNONYM_GROUPS)) {
    for (const raw of terms) {
      const term = raw.toLowerCase();
      const list = map.get(term) ?? [];
      list.push(group);
      map.set(term, list);
    }
  }
  return map;
})();
function sanitizeNoteText(text2) {
  const sanitizer = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  return sanitizer.text(text2);
}
function sourceDigest(root, target) {
  try {
    const base = fs6.realpathSync(root);
    const file = fs6.realpathSync(path6.resolve(base, target));
    if (!file.startsWith(base + path6.sep)) return void 0;
    const stat = fs6.statSync(file);
    if (!stat.isFile() || stat.size > 2e6) return void 0;
    return createHash8("sha256").update(fs6.readFileSync(file)).digest("hex");
  } catch {
    return void 0;
  }
}
function recurrenceKey(file, errorType, headline) {
  const title = sanitizeNoteText(headline).replace(/"/gu, "'").trim().slice(0, 100);
  return makeShortId("failure", JSON.stringify([file, errorType, title]));
}
function checkKey(commands) {
  if (!Array.isArray(commands) || commands.length !== 1 || typeof commands[0] !== "string" || !commands[0].trim()) return;
  return makeShortId("check", commands[0]);
}
function hashNormalizedText(text2) {
  return createHash8("sha256").update(text2.trim().toLowerCase().replace(/\s+/gu, " ")).digest("hex");
}
function verifiedRunId(run) {
  if (run.ok !== true || run.status !== "pass" || run.antiGaming !== true || run.mutatedDuringRun !== false || typeof run.at !== "string" || !run.diffHash || !Array.isArray(run.testCommands) || !run.testCommands.length) return;
  const age = Date.now() - Date.parse(run.at);
  if (!(age >= 0 && age <= VERIFY_FRESHNESS_MS)) return;
  return makeShortId("verify", JSON.stringify([run.at, run.diffHash, run.testCommands]));
}
function makeShortId(prefix, seed) {
  return `${prefix}_${createHash8("sha256").update(seed).digest("hex").slice(0, 12)}`;
}
function atomicWriteFileSync(filePath, content) {
  const dir = path6.dirname(filePath);
  fs6.mkdirSync(dir, { recursive: true });
  const tmpPath = path6.join(dir, `.${path6.basename(filePath)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`);
  fs6.writeFileSync(tmpPath, content, "utf8");
  fs6.renameSync(tmpPath, filePath);
}
function computeRepoIdentity(repoRoot) {
  const resolved = path6.resolve(repoRoot);
  const res = spawnSync2("git", ["rev-parse", "--git-common-dir"], {
    cwd: resolved,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  let identityPath = resolved;
  let repoName = path6.basename(resolved);
  if (res.status === 0 && res.stdout.trim()) {
    const commonDir = path6.resolve(resolved, res.stdout.trim());
    identityPath = commonDir;
    repoName = path6.basename(commonDir) === ".git" ? path6.basename(path6.dirname(commonDir)) : path6.basename(commonDir);
  }
  try {
    identityPath = fs6.realpathSync(identityPath);
  } catch {
  }
  const repoId = makeShortId("repo", identityPath);
  return { repoId, repoName, gitCommonDir: res.status === 0 ? identityPath : void 0, defaultRepoScope: `repo/${repoName.toLowerCase()}` };
}
function stemEnglishWord(word) {
  const lower = word.toLowerCase();
  if (lower.length < 4 || !/^[a-z]+$/u.test(lower)) return lower;
  if (lower.endsWith("ies") && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("ing") && lower.length > 5) return lower.slice(0, -3);
  if (lower.endsWith("ed") && lower.length > 4) return lower.slice(0, -2);
  if (lower.endsWith("es") && lower.length > 4) return lower.slice(0, -2);
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) return lower.slice(0, -1);
  return lower;
}
function expandPrimaryText(text2) {
  const parts = [text2];
  const asciiWords = text2.toLowerCase().match(/[a-z]{4,}/gu) ?? [];
  for (const w of asciiWords) {
    const stem = stemEnglishWord(w);
    if (stem !== w) parts.push(stem);
  }
  const hanRuns = text2.match(new RegExp("\\p{Script=Han}{2,}", "gu")) ?? [];
  for (const run of hanRuns) {
    for (let i = 0; i < run.length - 1; i += 1) {
      parts.push(run.slice(i, i + 2));
    }
  }
  return parts.join(" ");
}
function detectSynonymGroups(text2, disabledGroups) {
  const lower = text2.toLowerCase();
  const matched = /* @__PURE__ */ new Set();
  const words = lower.match(/[a-z0-9_-]+/gu) ?? [];
  for (const w of words) {
    const direct = SYNONYM_TERM_TO_GROUPS.get(w);
    if (direct) {
      for (const g of direct) {
        if (!disabledGroups?.has(g)) matched.add(g);
      }
    }
    const stemmed = stemEnglishWord(w);
    if (stemmed !== w) {
      const fromStem = SYNONYM_TERM_TO_GROUPS.get(stemmed);
      if (fromStem) {
        for (const g of fromStem) {
          if (!disabledGroups?.has(g)) matched.add(g);
        }
      }
    }
  }
  for (const [group, terms] of Object.entries(ENGINEERING_SYNONYM_GROUPS)) {
    if (disabledGroups?.has(group) || matched.has(group)) continue;
    for (const term of terms) {
      if (new RegExp("\\p{Script=Han}", "u").test(term) && lower.includes(term)) {
        matched.add(group);
        break;
      }
    }
  }
  return [...matched].sort();
}
function extractQuerySymbols(query) {
  const raw = query.match(/(?:@[A-Za-z_]\w*|[A-Za-z_][\w.-]*[/_.:-][\w./:-]+|[a-z]+(?:[A-Z][a-z0-9]+)+|[A-Z]{2,}[0-9]{2,}|[A-Za-z]+_[A-Za-z0-9_]+)/gu) ?? [];
  return [...new Set(raw.map((s) => s.toLowerCase()))];
}
function normalizeEntry(raw) {
  const revision = typeof raw.revision === "number" && raw.revision >= 1 ? raw.revision : 1;
  const trustState = raw.trustState ?? (raw.status === "superseded" ? "superseded" : raw.status === "stale" ? "stale" : "active");
  const hasProvenance = Boolean(raw.sourceSummary) || Boolean(raw.evidenceRefs && raw.evidenceRefs.length > 0);
  const needsVerification = raw.needsVerification !== void 0 ? raw.needsVerification : !hasProvenance;
  return {
    ...raw,
    revision,
    trustState,
    needsVerification
  };
}
function serializeIndexYaml(entries) {
  const header = "# craft-ctx compact index (one logical record per entry, generated deterministically)\nentries:\n";
  if (entries.length === 0) return `${header}  []
`;
  const lines = [header.trimEnd()];
  for (const e of entries) {
    lines.push(`  - ${JSON.stringify(e)}`);
  }
  return `${lines.join("\n")}
`;
}
function parseIndexYamlStrict(raw) {
  const normalized = raw.replace(/\r\n/gu, "\n");
  const lines = normalized.split("\n");
  let sawEntriesHeader = false;
  const entries = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed === "entries:") {
      sawEntriesHeader = true;
      continue;
    }
    if (!sawEntriesHeader) {
      return { ok: false, error: `unexpected line before entries header: ${trimmed.slice(0, 40)}` };
    }
    if (trimmed === "[]") continue;
    if (!trimmed.startsWith("- ")) {
      return { ok: false, error: `malformed index line: ${trimmed.slice(0, 40)}` };
    }
    try {
      const parsed = JSON.parse(trimmed.slice(2));
      if (!parsed || typeof parsed !== "object" || typeof parsed.id !== "string" || typeof parsed.member !== "string" || typeof parsed.summary !== "string") {
        return { ok: false, error: "index record missing required fields (id, member, summary)" };
      }
      entries.push(parsed);
    } catch {
      return { ok: false, error: `invalid JSON in index record: ${trimmed.slice(0, 40)}` };
    }
  }
  if (!sawEntriesHeader) {
    return { ok: false, error: "missing entries: header" };
  }
  return { ok: true, entries };
}
function freshnessFactor(updatedAt, nowMs) {
  const ts = Date.parse(updatedAt);
  if (!Number.isFinite(ts)) return 0.7;
  const ageDays = Math.max(0, (nowMs - ts) / 864e5);
  return Math.max(0.35, Math.pow(0.5, ageDays / 90));
}
function readGitHeadShort(repoRoot) {
  const res = spawnSync2("git", ["rev-parse", "--short", "HEAD"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return res.status === 0 ? res.stdout.trim() : void 0;
}
function hasGitPathChanged(repoRoot, fromHead, targetPath) {
  const res = spawnSync2("git", ["diff", "--name-only", `${fromHead}..HEAD`, "--", targetPath], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return res.status === 0 && res.stdout.trim().length > 0;
}
function isGitRepository(repoRoot) {
  const res = spawnSync2("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  return res.status === 0 && res.stdout.trim() === "true";
}
function doesGitBranchExist(repoRoot, branchRef) {
  for (const ref of [`refs/heads/${branchRef}`, `refs/remotes/origin/${branchRef}`]) {
    const res = spawnSync2("git", ["show-ref", "--verify", "--quiet", ref], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 3e3,
      windowsHide: true
    });
    if (res.status === 0) return true;
  }
  return false;
}
function extractConclusionLine(body) {
  const match = /^做法结论[：:]\s*(.+)$/mu.exec(body);
  return match ? match[1].trim() : "";
}
function replaceBoundaryLine(body, newBoundary) {
  if (/^触发边界[：:]\s*.+$/mu.test(body)) {
    return body.replace(/^触发边界[：:]\s*.+$/mu, `\u89E6\u53D1\u8FB9\u754C\uFF1A${newBoundary}`);
  }
  return `${body}
\u89E6\u53D1\u8FB9\u754C\uFF1A${newBoundary}`;
}
function feedbackFactor(entry, effectiveImpressions) {
  const positive = Math.min(0.4, entry.hitCount * 0.05);
  const penalty = Math.min(0.6, entry.failCount * 0.25);
  const impressionDecay = entry.hitCount === 0 && effectiveImpressions >= 6 ? 0.25 : 0;
  return Math.max(0.2, 1 + positive - penalty - impressionDecay);
}
function distinctTaskEvidenceCount(refs) {
  if (!refs || refs.length === 0) return 0;
  const keys = /* @__PURE__ */ new Set();
  for (const r of refs) {
    if (r.kind === "counter_example") continue;
    keys.add(r.taskId ? `task:${r.taskId}` : `ev:${r.evidenceId}`);
  }
  return keys.size;
}
function parseNoteFrontmatter(raw) {
  const norm = raw.replace(/\r\n/gu, "\n");
  if (!norm.startsWith("---\n")) return { meta: {}, body: norm.trim() };
  const endIdx = norm.indexOf("\n---\n", 4);
  if (endIdx === -1) return { meta: {}, body: norm.trim() };
  const header = norm.slice(4, endIdx);
  const body = norm.slice(endIdx + 5).trim();
  const meta = {};
  for (const line of header.split("\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { meta, body };
}
var CraftContextStore = class {
  repoRoot;
  legacyRepoId;
  worktreeId;
  repositoryId;
  projectDir;
  sharedTasks;
  repoId;
  defaultRepoScope;
  globalDir;
  staleFailThreshold;
  maxItems;
  synonymsEnabledDefault;
  constructor(repoRoot, options = {}) {
    this.repoRoot = path6.resolve(repoRoot);
    for (const sub of [".craft", ".craft/context", ".craft/tmp", ".craft/tmp/tasks"]) {
      if (fs6.lstatSync(path6.join(this.repoRoot, sub), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Context directory symlink rejected");
    }
    const identity = computeRepoIdentity(this.repoRoot);
    if (identity.gitCommonDir) this.sharedTasks = path6.join(identity.gitCommonDir, "craft", "worktrees.json");
    this.defaultRepoScope = identity.defaultRepoScope;
    const cfg = loadCraftConfig(this.repoRoot).context;
    const unifiedGlobal = path6.join(resolveCraftDataRoot(), "global");
    const legacyGlobal = path6.join(os3.homedir(), ".craft-context");
    const defaultGlobal = process.env.CRAFT_DATA_DIR || fs6.existsSync(path6.join(unifiedGlobal, "index.yaml")) || !fs6.existsSync(path6.join(legacyGlobal, "index.yaml")) ? unifiedGlobal : legacyGlobal;
    const rawGlobal = options.globalDir ?? process.env.CRAFT_CTX_GLOBAL_DIR ?? cfg.globalDir ?? defaultGlobal;
    this.globalDir = path6.resolve(rawGlobal.startsWith("~/") ? path6.join(os3.homedir(), rawGlobal.slice(2)) : rawGlobal);
    if (!identity.gitCommonDir && (process.env.CRAFT_CTX_PROJECT_BINDING || fs6.existsSync(path6.join(this.repoRoot, ".git")))) {
      throw new Error("Cannot verify Git project identity");
    }
    if (identity.gitCommonDir) {
      const { projectId, repositoryId, worktreeId, gitVerified } = projectIdentity(
        this.repoRoot,
        process.env.CRAFT_CTX_PROJECT_BINDING
      );
      if (!gitVerified) throw new Error("Cannot verify Git project identity");
      this.repositoryId = repositoryId;
      this.worktreeId = worktreeId;
      const privateHome = options.globalDir ?? process.env.CRAFT_CTX_GLOBAL_DIR ?? defaultGlobal;
      const privateRoot = path6.resolve(privateHome.startsWith("~/") ? path6.join(os3.homedir(), privateHome.slice(2)) : privateHome);
      this.projectDir = path6.join(privateRoot, "projects", projectId);
      for (const dir of [privateRoot, path6.dirname(this.projectDir), this.projectDir]) {
        if (fs6.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Project symlink rejected");
      }
    }
    this.legacyRepoId = identity.repoId;
    this.repoId = this.repositoryId ?? identity.repoId;
    this.staleFailThreshold = Math.max(1, options.staleFailThreshold ?? cfg.staleFailThreshold ?? 2);
    this.maxItems = Math.max(1, Math.min(3, options.maxItems ?? cfg.maxItems ?? 3));
    const envNoSyn = process.env.CRAFT_CTX_NO_SYNONYMS === "1" || process.env.CRAFT_CTX_NO_SYNONYMS === "true";
    this.synonymsEnabledDefault = options.synonymsEnabled ?? !envNoSyn;
  }
  tierDir(tier) {
    if (tier === "global") return this.globalDir;
    const legacy = path6.join(this.repoRoot, ".craft", "context", tier);
    if (tier === "local" && this.projectDir && (!fs6.existsSync(legacy) || fs6.existsSync(path6.join(this.projectDir, `migrated-${this.worktreeId}`)))) return this.projectDir;
    return legacy;
  }
  migrateProject(apply) {
    const source = this.tierDir("local");
    const target = this.projectDir;
    if (!target || target === source) throw new Error("Requires a legacy Git project store");
    const files = ["index.yaml"];
    const read2 = (file) => {
      const full = path6.join(source, file);
      if (!fs6.lstatSync(full).isFile()) throw new Error("Unsafe migration file");
      return fs6.readFileSync(full);
    };
    for (const dir of [source, path6.join(source, "notes")]) {
      if (!fs6.lstatSync(dir).isDirectory()) throw new Error("Unsafe migration directory");
    }
    const parsed = parseIndexYamlStrict(read2("index.yaml").toString());
    if (!parsed.ok) throw new Error("Repair local index before migration");
    for (const entry of parsed.entries) {
      this.notePath("local", entry);
      files.push(entry.file);
    }
    if (fs6.existsSync(this.tombstonesPath("local"))) {
      if (!Array.isArray(JSON.parse(read2("tombstones.json").toString()))) throw new Error("Invalid tombstones");
      files.push("tombstones.json");
    }
    if (fs6.readdirSync(path6.join(source, "notes")).some((file) => !files.includes(`notes/${file}`))) throw Error("Unindexed notes");
    const snapshot = files.map((file) => ({ file, data: read2(file) }));
    if (fs6.existsSync(target)) {
      const index = path6.join(target, "index.yaml");
      const notes = path6.join(target, "notes");
      if (!fs6.lstatSync(notes).isDirectory() || !fs6.lstatSync(index).isFile()) throw Error("Unsafe project store");
      const current = parseIndexYamlStrict(fs6.readFileSync(index, "utf8"));
      if (!current.ok) throw Error("Repair project index before merging");
      const forgotten = [...this.readTierTombstones("local"), ...this.readSharedTombstones(target)];
      const additions = [];
      const existing = new Map(current.entries.filter((entry) => !this.isTombstoned(forgotten, entry.id, entry.summary)).map((entry) => [entry.id, entry]));
      for (const entry of parsed.entries) {
        const data = read2(entry.file);
        if (this.isTombstoned(forgotten, entry.id, entry.summary, data.toString())) continue;
        const dest = path6.join(target, entry.file);
        const prior = existing.get(entry.id);
        if (prior && JSON.stringify(prior) !== JSON.stringify(entry)) throw Error("Project entry conflict");
        if (fs6.existsSync(dest) && (!fs6.lstatSync(dest).isFile() || !fs6.readFileSync(dest).equals(data))) {
          throw Error("Project note conflict");
        }
        if (!prior) additions.push(entry);
        existing.set(entry.id, entry);
      }
      if (apply) {
        for (const entry of additions) {
          const dest = path6.join(target, entry.file);
          const data = read2(entry.file);
          if (fs6.existsSync(dest)) continue;
          const stage = fs6.mkdtempSync(path6.join(target, ".copy-"));
          try {
            const copy = path6.join(stage, entry.id);
            fs6.writeFileSync(copy, data, { flag: "wx", mode: 384 });
            if (!fs6.readFileSync(copy).equals(data)) throw Error("Project copy mismatch");
            fs6.linkSync(copy, dest);
          } finally {
            fs6.rmSync(stage, { recursive: true, force: true });
          }
        }
        atomicWriteFileSync(path6.join(target, "tombstones.json"), JSON.stringify(forgotten));
        atomicWriteFileSync(index, serializeIndexYaml([...existing.values()]));
        atomicWriteFileSync(path6.join(target, `migrated-${this.worktreeId}`), "");
      }
      return { applied: apply, entries: additions.length, files: files.length, merged: true };
    }
    if (apply) {
      fs6.mkdirSync(path6.dirname(target), { recursive: true, mode: 448 });
      const stage = fs6.mkdtempSync(`${target}-stage-`);
      try {
        fs6.mkdirSync(path6.join(stage, "notes"));
        for (const { file, data } of snapshot) {
          const copy = path6.join(stage, file);
          fs6.writeFileSync(copy, data, { mode: 384 });
          if (!fs6.readFileSync(copy).equals(data) || !read2(file).equals(data)) throw new Error("Migration mismatch");
        }
        fs6.writeFileSync(path6.join(stage, `migrated-${this.worktreeId}`), "");
        fs6.renameSync(stage, target);
      } finally {
        fs6.rmSync(stage, { recursive: true, force: true });
      }
    }
    return { applied: apply, entries: parsed.entries.length, files: files.length };
  }
  // Serialize CLI writers across the entire read/modify/write, including global entries.
  withWriter(work) {
    const locks = [];
    try {
      for (const dir of /* @__PURE__ */ new Set([this.runtimeTmpDir(), ...this.projectDir ? [path6.dirname(path6.dirname(this.projectDir))] : [], this.globalDir])) {
        if (dir === this.globalDir && !this.projectDir && !fs6.existsSync(dir)) continue;
        fs6.mkdirSync(dir, { recursive: true, mode: 448 });
        const lock = path6.join(dir, ".context-writer.lock");
        for (let n = 0; ; n++) {
          try {
            fs6.mkdirSync(lock, { mode: 448 });
            break;
          } catch (err) {
            if (err.code !== "EEXIST" || n >= 80) throw err;
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
          }
        }
        locks.push(lock);
      }
      return work();
    } finally {
      for (const lock of locks.reverse()) fs6.rmdirSync(lock);
    }
  }
  runtimeTmpDir() {
    const anchor = resolveProjectAnchor(this.repoRoot);
    if (anchor.kind !== "ephemeral" || process.env.CRAFT_DATA_DIR) return anchor.worktreeTmpDir;
    return path6.join(this.repoRoot, ".craft", "tmp");
  }
  eventsPath() {
    return path6.join(this.runtimeTmpDir(), "context-events.jsonl");
  }
  sessionReceiptPath(taskId) {
    if (taskId) {
      if (!/^[\w-][\w.-]*$/u.test(taskId)) throw new Error("Invalid task id");
      const dir = path6.join(this.runtimeTmpDir(), "tasks", taskId);
      if (fs6.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Task symlink rejected");
      return path6.join(dir, "ctx-session.json");
    }
    return path6.join(this.runtimeTmpDir(), "ctx-session.json");
  }
  distillStatePath() {
    return path6.join(this.runtimeTmpDir(), "ctx-distill-state.json");
  }
  tombstonesPath(tier) {
    return path6.join(this.tierDir(tier), "tombstones.json");
  }
  exportNotes(file, ids, snapshot = false) {
    const notes = this.readTierEntries("local");
    if (!notes.accessible) throw new Error("Unreadable local index");
    const forgotten = this.readTierTombstones("local");
    const records = notes.entries.filter((e) => (snapshot || e.status === "active") && !this.isTombstoned(forgotten, e.id, e.summary) && !e.memoryTask && !e.expiresAt && (!ids.length || ids.includes(e.id))).map((e) => ({
      id: e.id,
      member: e.member,
      concept: e.concept,
      tags: e.tags,
      summary: e.summary,
      body: this.readBody(e),
      ...snapshot ? { entry: e } : {}
    }));
    const payload = JSON.stringify({
      schema: snapshot ? "craft.context.backup.v2" : "craft.context.notes.v1",
      records,
      forgotten,
      ...snapshot ? { origin: this.repoId } : {}
    });
    if (sanitizeNoteText(payload) !== payload || payload.includes("[" + TOKEN_PREFIX)) throw new Error("Sensitive archive content");
    const digest3 = createHash8("sha256").update(payload).digest("hex");
    const bytes = JSON.stringify({ digest: digest3, payload });
    if (Buffer.byteLength(bytes) > 8e6) throw new Error("Archive exceeds size limit");
    fs6.writeFileSync(file, bytes, { flag: "wx", mode: 384 });
    if (fs6.readFileSync(file, "utf8") !== bytes) throw new Error("Archive readback failed");
    return { count: records.length, digest: digest3 };
  }
  importNotes(file, apply, trustedDigest) {
    const stat = fs6.lstatSync(file);
    if (!stat.isFile() || stat.size > 8e6) throw new Error("Invalid archive file");
    const { digest: digest3, payload } = JSON.parse(fs6.readFileSync(file, "utf8"));
    if (typeof payload !== "string" || createHash8("sha256").update(payload).digest("hex") !== digest3 || sanitizeNoteText(payload) !== payload) throw new Error("Archive integrity or sensitivity check failed");
    const { schema, records, forgotten, origin } = JSON.parse(payload);
    const snapshot = schema === "craft.context.backup.v2";
    const exact = trustedDigest !== void 0;
    if (exact && (!snapshot || origin !== this.repoId || digest3 !== trustedDigest)) throw new Error("Backup identity mismatch");
    if (!snapshot && schema !== "craft.context.notes.v1" || !Array.isArray(records) || !Array.isArray(forgotten)) {
      throw new Error("Unsupported archive");
    }
    const tombstones = this.readAllTombstones();
    const additions = [];
    const hash = /^[a-f0-9]{64}$/;
    for (const item of forgotten) {
      if (!item || typeof item.summaryHash !== "string" || typeof item.forgottenAt !== "string" || typeof item.id !== "string" || !/^[\w.-]{1,128}$/.test(item.id) || !hash.test(item.summaryHash) || item.contentHash !== void 0 && (typeof item.contentHash !== "string" || !hash.test(item.contentHash)) || !["local", "global", "team"].includes(item.scopeTier) || !Number.isFinite(Date.parse(item.forgottenAt))) {
        throw new Error("Invalid archive tombstone");
      }
      if (tombstones.some((t) => t.id === item.id && t.summaryHash === item.summaryHash)) continue;
      const marker = {
        id: item.id,
        summaryHash: item.summaryHash,
        contentHash: item.contentHash,
        forgottenAt: item.forgottenAt,
        scopeTier: item.scopeTier
      };
      additions.push(marker);
      tombstones.push(marker);
    }
    const seen = /* @__PURE__ */ new Set();
    let conflicts = 0;
    const recovered = [];
    const drafts = [];
    for (const row of records) {
      if (!row || !VALID_MEMBERS.has(row.member) || !isConceptKind(row.concept) || ![row.id, row.summary, row.body].every((v) => typeof v === "string" && v.trim()) || !Array.isArray(row.tags) || !row.tags.every((tag) => typeof tag === "string" && !/[\r\n]/.test(tag))) {
        throw new Error("Invalid archive record");
      }
      if (this.isTombstoned(tombstones, row.id, row.summary, row.body)) continue;
      const fingerprint = hashNormalizedText(row.summary);
      if (seen.has(row.id) || seen.has(fingerprint) || this.findEntryAcrossTiers(row.id) || this.findSimilar("local", this.defaultRepoScope, row.tags, row.summary).length) {
        conflicts++;
        continue;
      }
      seen.add(row.id);
      seen.add(fingerprint);
      if (exact) {
        const entry = row.entry;
        if (!entry || entry.id !== row.id || entry.summary !== row.summary || entry.member !== row.member) throw new Error("Inconsistent snapshot");
        const target = this.notePath("local", entry);
        if (fs6.existsSync(target)) {
          conflicts++;
          continue;
        }
        recovered.push({ entry, body: row.body });
        continue;
      }
      drafts.push({
        member: row.member,
        concept: row.concept,
        scopeTier: "local",
        scopeTag: this.defaultRepoScope,
        tags: row.tags,
        summary: row.summary,
        draft: true,
        verified: false,
        sections: {
          conclusion: extractConclusionLine(row.body) || row.summary,
          boundary: /^触发边界[：:]\s*(.+)$/mu.exec(row.body)?.[1] ?? this.defaultRepoScope,
          verification: /^验证方式[：:]\s*(.+)$/mu.exec(row.body)?.[1] ?? "\u5F85\u590D\u6838"
        }
      });
    }
    let imported = 0;
    let backup;
    if (apply && (drafts.length || additions.length || recovered.length)) {
      const snapshots = path6.join(this.tierDir("local"), ".snapshots");
      if (fs6.lstatSync(snapshots, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe archive directory");
      fs6.mkdirSync(snapshots, { recursive: true, mode: 448 });
      backup = path6.join(fs6.mkdtempSync(path6.join(snapshots, "import-")), "notes.json");
      this.exportNotes(backup, [], true);
      if (additions.length) this.appendTombstones("local", additions);
      if (recovered.length) {
        const current = this.readTierEntries("local").entries;
        for (const row of recovered) this.writeNoteFile(row.entry, row.body);
        this.writeTierEntries("local", [...current, ...recovered.map((row) => row.entry)]);
        for (const row of recovered) {
          if (this.show(row.entry.id).body !== row.body) throw new Error("Restore readback failed");
          imported++;
        }
      }
      for (const draft of drafts) {
        const result = this.upsert(draft);
        if (result.ok && result.entry && this.show(result.entry.id).entry?.trustState === "draft") imported++;
      }
    }
    return {
      preview: !apply,
      total: records.length,
      exact,
      candidates: drafts.length + recovered.length,
      forgotten: additions.length,
      conflicts,
      imported,
      backup
    };
  }
  readLocalEvents() {
    const p = this.eventsPath();
    if (!fs6.existsSync(p)) return [];
    const events = [];
    for (const line of fs6.readFileSync(p, "utf8").split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed.eventId === "string" && typeof parsed.type === "string") {
          events.push(parsed);
        }
      } catch {
      }
    }
    return events;
  }
  appendLocalEvent(event) {
    const p = this.eventsPath();
    if (fs6.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe event log");
    fs6.mkdirSync(path6.dirname(p), { recursive: true });
    fs6.appendFileSync(p, `${JSON.stringify(event)}
`, "utf8");
  }
  computeLocalImpressionCounts(events = this.readLocalEvents()) {
    const counts = /* @__PURE__ */ new Map();
    for (const ev of events) {
      if ((ev.type === "recall" || ev.type === "display") && Array.isArray(ev.entries)) {
        for (const item of ev.entries) {
          counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
        }
      }
    }
    return counts;
  }
  readSharedTombstones(target) {
    const file = path6.join(target, "tombstones.json");
    if (!fs6.existsSync(file)) return [];
    if (!fs6.lstatSync(file).isFile()) throw Error("Unsafe project tombstones");
    const data = JSON.parse(fs6.readFileSync(file, "utf8"));
    if (!Array.isArray(data) || data.some((item) => !item?.id || !item.summaryHash)) throw Error("Invalid project tombstones");
    return data;
  }
  readTierTombstones(tier) {
    if (tier === "local" && this.projectDir) return this.readSharedTombstones(this.tierDir(tier));
    const p = this.tombstonesPath(tier);
    if (!fs6.existsSync(p)) return [];
    try {
      const parsed = JSON.parse(fs6.readFileSync(p, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  readAllTombstones() {
    const out = [];
    if (this.projectDir && this.projectDir !== this.tierDir("local")) out.push(...this.readSharedTombstones(this.projectDir));
    for (const tier of ["local", "team", "global"]) {
      out.push(...this.readTierTombstones(tier));
    }
    return out;
  }
  appendTombstones(tier, added) {
    const existing = this.readTierTombstones(tier);
    const seen = new Set(existing.map((t) => `${t.id}:${t.summaryHash}`));
    const merged = [...existing];
    for (const item of added) {
      const key = `${item.id}:${item.summaryHash}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }
    atomicWriteFileSync(this.tombstonesPath(tier), `${JSON.stringify(merged, null, 2)}
`);
  }
  isTombstoned(tombstones, id, summary, body) {
    const sumHash = summary ? hashNormalizedText(summary) : "";
    const bodyHash = body ? hashNormalizedText(body) : "";
    return tombstones.some(
      (t) => id && t.id === id || sumHash && t.summaryHash === sumHash || bodyHash && t.contentHash && t.contentHash === bodyHash
    );
  }
  rebuildTierIndex(tier) {
    const notesDir = path6.join(this.tierDir(tier), "notes");
    if (!fs6.existsSync(notesDir)) return [];
    const tombstones = this.readAllTombstones();
    const events = this.readLocalEvents();
    const revokedIds = new Set(events.filter((e) => e.type === "revoke" && e.revokedEventId).map((e) => e.revokedEventId));
    const rebuilt = [];
    const files = fs6.readdirSync(notesDir).filter((f) => f.endsWith(".md")).sort();
    for (const fname of files) {
      if (!fs6.lstatSync(path6.join(notesDir, fname)).isFile()) continue;
      const raw = fs6.readFileSync(path6.join(notesDir, fname), "utf8");
      const { meta, body } = parseNoteFrontmatter(raw);
      const id = meta.id || path6.basename(fname, ".md");
      if (fname !== id + ".md") continue;
      const conclusion = extractConclusionLine(body);
      const summary = meta.summary || conclusion || body.split("\n")[0]?.slice(0, 120) || id;
      if (this.isTombstoned(tombstones, id, summary, body)) continue;
      const member = VALID_MEMBERS.has(meta.member) ? meta.member : "notes";
      const concept = isConceptKind(meta.concept ?? "") ? meta.concept : "fact";
      const status = meta.status === "stale" || meta.status === "superseded" ? meta.status : "active";
      const trustState = meta.trust_state || (status === "superseded" ? "superseded" : status === "stale" ? "stale" : "active");
      const revision = Number(meta.revision) >= 1 ? Number(meta.revision) : 1;
      const tags = meta.tags ? meta.tags.split(",").map((t) => t.trim()).filter(Boolean) : [];
      let hitCount = 0;
      let failCount = 0;
      let consecutiveFails = 0;
      let effectiveStatus = status;
      let effectiveTrust = trustState;
      const counterExamples = [];
      for (const ev of events) {
        if (ev.type !== "feedback" || ev.entryId !== id || revokedIds.has(ev.eventId)) continue;
        if (ev.revision !== void 0 && ev.revision !== revision) continue;
        if (ev.outcome === "hit") {
          hitCount += 1;
          consecutiveFails = 0;
        } else if (ev.outcome === "fail") {
          failCount += 1;
          consecutiveFails += 1;
          if (consecutiveFails >= this.staleFailThreshold) {
            effectiveStatus = "stale";
            effectiveTrust = "stale";
          }
        } else if (ev.outcome === "misleading") {
          failCount += 1;
          effectiveTrust = "paused";
          if (ev.counterExample) {
            counterExamples.push({
              id: makeShortId("ce", `${id}|${ev.eventId}`),
              text: ev.counterExample,
              taskId: ev.taskId,
              evidenceId: ev.evidenceId,
              revision: ev.revision ?? revision,
              recordedAt: ev.at
            });
          }
        }
      }
      rebuilt.push(normalizeEntry({
        id,
        revision,
        ...meta.repo_id ? { repoId: meta.repo_id } : {},
        member,
        concept,
        scopeTier: tier,
        scopeTag: meta.scope || this.defaultRepoScope,
        tags,
        summary,
        verified: meta.verified === "true",
        status: effectiveStatus,
        trustState: effectiveTrust,
        ...meta.source_summary ? { sourceSummary: meta.source_summary } : {},
        ...counterExamples.length > 0 ? { counterExamples } : {},
        hitCount,
        failCount,
        consecutiveFails,
        updatedAt: meta.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
        file: `notes/${fname}`,
        ...meta.memory_task ? { memoryTask: meta.memory_task } : {},
        ...meta.expires_at ? { expiresAt: meta.expires_at } : {},
        ...meta.worktree_path ? { worktreePath: JSON.parse(meta.worktree_path) } : {},
        ...meta.relations ? { relations: JSON.parse(meta.relations) } : {},
        ...meta.source_digest ? { sourceDigest: meta.source_digest } : {},
        ...NOTE_SUBJECTS.includes(meta.subject_type) ? { subjectType: meta.subject_type } : {},
        ...meta.target_path ? { targetPath: meta.target_path } : {},
        ...meta.scenario_key ? { scenarioKey: meta.scenario_key } : {},
        ...meta.always_top === "true" ? { alwaysTop: true } : {}
      }));
    }
    return rebuilt;
  }
  notePath(tier, entry) {
    if (entry.scopeTier !== tier || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(entry.id) || entry.file !== `notes/${entry.id}.md`) throw new Error("Invalid note path or tier");
    const full = path6.join(this.tierDir(tier), entry.file);
    if (fs6.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Note symlink rejected");
    return full;
  }
  readTierEntries(tier) {
    const dir = this.tierDir(tier);
    const idxPath = path6.join(dir, "index.yaml");
    for (const item of [dir, idxPath, path6.join(dir, "notes")]) {
      if (fs6.lstatSync(item, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe context symlink");
    }
    let raw;
    try {
      if (!fs6.existsSync(idxPath)) return { entries: [], accessible: true };
      raw = fs6.readFileSync(idxPath, "utf8");
    } catch {
      return { entries: [], accessible: false };
    }
    const parsed = parseIndexYamlStrict(raw);
    if (parsed.ok) {
      for (const entry of parsed.entries) this.notePath(tier, entry);
      return { entries: parsed.entries.map(normalizeEntry), accessible: true };
    }
    const ts = Date.now();
    let backupPath = path6.join(dir, `index.yaml.corrupt-${ts}`);
    let seq = 1;
    while (fs6.existsSync(backupPath)) {
      backupPath = path6.join(dir, `index.yaml.corrupt-${ts}-${seq++}`);
    }
    fs6.copyFileSync(idxPath, backupPath);
    const rebuilt = this.rebuildTierIndex(tier);
    atomicWriteFileSync(idxPath, serializeIndexYaml(rebuilt));
    return { entries: rebuilt, accessible: true, recovered: true };
  }
  writeTierEntries(tier, entries) {
    const dir = this.tierDir(tier);
    atomicWriteFileSync(path6.join(dir, "index.yaml"), serializeIndexYaml(entries));
  }
  readBody(entry) {
    const full = this.notePath(entry.scopeTier, entry);
    if (!fs6.existsSync(full)) return entry.summary;
    const raw = fs6.readFileSync(full, "utf8");
    const parts = raw.split(/^---$/mu);
    return (parts.length >= 3 ? parts.slice(2).join("---") : raw).trim();
  }
  writeNoteFile(entry, body) {
    const norm = normalizeEntry(entry);
    const lines = [
      "---",
      `id: ${norm.id}`,
      `revision: ${norm.revision}`,
      ...norm.repoId ? [`repo_id: ${norm.repoId}`] : [],
      `member: ${norm.member}`,
      `concept: ${norm.concept}`,
      `scope: ${norm.scopeTag}`,
      ...norm.tags.length > 0 ? [`tags: ${norm.tags.join(",")}`] : [],
      `summary: ${norm.summary}`,
      `status: ${norm.status}`,
      `trust_state: ${norm.trustState}`,
      `verified: ${norm.verified}`,
      ...norm.sourceSummary ? [`source_summary: ${norm.sourceSummary}`] : [],
      ...norm.memoryTask ? [`memory_task: ${norm.memoryTask}`] : [],
      ...norm.expiresAt ? [`expires_at: ${norm.expiresAt}`] : [],
      ...norm.worktreePath && norm.scopeTier === "local" ? [`worktree_path: ${JSON.stringify(norm.worktreePath)}`] : [],
      ...norm.relations?.length ? [`relations: ${JSON.stringify(norm.relations)}`] : [],
      ...norm.sourceDigest ? [`source_digest: ${norm.sourceDigest}`] : [],
      ...norm.subjectType ? [`subject_type: ${norm.subjectType}`] : [],
      ...norm.targetPath ? [`target_path: ${norm.targetPath}`] : [],
      ...norm.scenarioKey ? [`scenario_key: ${norm.scenarioKey}`] : [],
      ...norm.alwaysTop ? ["always_top: true"] : [],
      `updated_at: ${norm.updatedAt}`,
      "---",
      "",
      body,
      ""
    ];
    atomicWriteFileSync(this.notePath(norm.scopeTier, norm), lines.join("\n"));
  }
  findEntryAcrossTiers(id) {
    for (const tier of ["team", "local", "global"]) {
      const loaded = this.readTierEntries(tier);
      const index = loaded.entries.findIndex((e) => e.id === id);
      if (index !== -1) {
        if (this.isTombstoned(this.readAllTombstones(), id, loaded.entries[index].summary)) return null;
        return { tier, entries: loaded.entries, index, entry: loaded.entries[index] };
      }
    }
    return null;
  }
  projectScope(entry, activeScopeTags) {
    const scopeTagLower = entry.scopeTag.toLowerCase();
    const isProjectScoped = /^(?:project|repo)\//u.test(scopeTagLower);
    const foreignByRepoId = Boolean(isProjectScoped && entry.repoId && entry.repoId !== this.repoId && entry.repoId !== this.legacyRepoId);
    const sameByRepoId = Boolean(isProjectScoped && entry.repoId && (entry.repoId === this.repoId || entry.repoId === this.legacyRepoId));
    const scopeExact = !foreignByRepoId && (sameByRepoId || activeScopeTags.has(scopeTagLower)) ? 1 : 0;
    const isForeignProjectScope = isProjectScoped && (foreignByRepoId || scopeExact === 0);
    const boundLocal = entry.scopeTier === "local" && this.projectDir && entry.repoId && (!entry.targetPath || entry.repoId === this.legacyRepoId);
    return { scopeExact, isForeignProjectScope, boundLocal };
  }
  profile(target, review = false) {
    const { entries } = this.loadAllActive({ includeDrafts: true, includeStale: true });
    const hidden = /* @__PURE__ */ new Map();
    for (const event of this.readLocalEvents()) if (event.type === "visibility" && event.visibility)
      hidden.set(event.entryId + "@" + event.revision, event.visibility);
    const tags = /* @__PURE__ */ new Set([this.defaultRepoScope, "repo/" + path6.basename(this.repoRoot).toLowerCase(), "device/" + process.platform]);
    const local = entries.filter((e) => {
      const scope2 = this.projectScope(e, tags);
      return (!scope2.isForeignProjectScope || scope2.boundLocal) && (!e.scopeTag.startsWith("device/") || tags.has(e.scopeTag.toLowerCase())) && e.scopeTier !== "global" && !e.memoryTask && !["archive", "hide"].includes(hidden.get(e.id + "@" + e.revision) || "") && (!e.worktreePath || path6.resolve(this.repoRoot, e.worktreePath) === this.repoRoot);
    });
    const check = this.sourceCheck(local);
    const prefix = path6.resolve(this.repoRoot, target || ".");
    const items = local.flatMap((entry) => {
      const file = path6.resolve(this.repoRoot, entry.targetPath || ".");
      if (target && file !== prefix && !file.startsWith(prefix + path6.sep)) return [];
      const reason = check(entry) || (!entry.sourceDigest && !entry.evidenceRefs?.length && !entry.relations?.some((r) => r.kind === "derives_from") ? "missing-source" : null) || (entry.expiresAt && !(Date.parse(entry.expiresAt) > Date.now()) ? "expired" : !entry.verified ? "unverified" : entry.trustState !== "active" ? entry.trustState : null);
      return Boolean(reason) === review ? [{ ...entry, blockedBy: reason }] : [];
    });
    const documents = knowledgeEntries(this.repoRoot, target ? [target] : []);
    return { project: this.defaultRepoScope, documents, review, items };
  }
  /** Cache only during a single operation. A pending node blocks dependency cycles. */
  sourceCheck(entries) {
    const sources = new Map(entries.map((entry) => [entry.id, entry]));
    const disputed = /* @__PURE__ */ new Set();
    for (const e of entries) for (const link of e.relations ?? []) {
      if (link.kind === "contradicts" && e.member !== "experience" && e.trustState === "active") {
        disputed.add(e.id);
        disputed.add(link.targetId);
      }
    }
    const checked = /* @__PURE__ */ new Map();
    const check = (entry, depth = 0) => {
      if (depth > 64 || disputed.has(entry.id) || entry.member === "notes" && entry.consecutiveFails > 0 || depth && entry.expiresAt && !(Date.parse(entry.expiresAt) > Date.now()) || depth && (!entry.verified || entry.trustState !== "active") || entry.member === "notes" && entry.trustState === "active" && !trustedNote(entry.status, entry.verified, Boolean(entry.sourceDigest || entry.evidenceRefs?.length))) return entry.id;
      if (checked.has(entry.id)) return checked.get(entry.id);
      checked.set(entry.id, entry.id);
      if (entry.worktreePath && path6.resolve(this.repoRoot, entry.worktreePath) !== this.repoRoot) return entry.id;
      if (entry.sourceDigest && entry.targetPath && sourceDigest(this.repoRoot, entry.targetPath) !== entry.sourceDigest) return entry.id;
      for (const relation of entry.relations ?? []) {
        if (relation.kind !== "derives_from") continue;
        const source = sources.get(relation.targetId);
        const issue = !source || relation.sourceRevision !== void 0 && source.revision !== relation.sourceRevision ? relation.targetId : check(source, depth + 1);
        if (issue) {
          checked.set(entry.id, issue);
          return issue;
        }
      }
      checked.set(entry.id, null);
      return null;
    };
    return check;
  }
  bindSources(relations) {
    return relations.map((relation) => {
      if (relation.kind !== "derives_from") return relation;
      const source = this.findEntryAcrossTiers(relation.targetId);
      return { ...relation, sourceRevision: source?.entry.revision };
    });
  }
  loadAllActive(options = {}) {
    const all = [];
    const tombstones = this.readAllTombstones();
    let globalAccessible = true;
    for (const tier of ["team", "local", "global"]) {
      const loaded = this.readTierEntries(tier);
      if (tier === "global" && !loaded.accessible) globalAccessible = false;
      for (const entry of loaded.entries) {
        if (this.isTombstoned(tombstones, entry.id, entry.summary)) continue;
        const ts = entry.trustState ?? "active";
        if (entry.status === "superseded" || ts === "superseded" || ts === "forgotten") continue;
        if (!options.includeStale && (entry.status === "stale" || ts === "stale" || ts === "paused")) continue;
        if (!options.includeDrafts && (ts === "draft" || ts === "candidate")) continue;
        all.push(entry);
      }
    }
    return { entries: all, globalAccessible };
  }
  /**
   * Record actually displayed entries (e.g. after hook output truncation) in the
   * local event log and session receipt without touching any team index files.
   */
  recordDisplayEvent(input) {
    if (input.items.length === 0) return null;
    const nowIso = new Date(input.nowMs ?? Date.now()).toISOString();
    const recallId = makeShortId("rec", `${nowIso}|${input.query}|${input.items.map((i) => `${i.id}@${i.revision}`).join(",")}`);
    this.appendLocalEvent({
      eventId: makeShortId("evt", `display|${recallId}|${Math.random()}`),
      type: "display",
      ...input.sessionId ? { sessionId: input.sessionId } : {},
      at: nowIso,
      recallId,
      ...input.taskId ? { taskId: input.taskId } : {},
      ...input.host ? { host: input.host } : {},
      query: hashNormalizedText(input.query),
      truncated: input.truncated === true,
      entries: input.items.map((i) => ({ id: i.id, revision: i.revision }))
    });
    const receipt = {
      recallId,
      at: nowIso,
      ...input.taskId ? { taskId: input.taskId } : {},
      query: hashNormalizedText(input.query),
      injectedIds: input.items.map((i) => i.id),
      entries: input.items.map((i) => ({ id: i.id, revision: i.revision })),
      settledIds: {}
    };
    atomicWriteFileSync(this.sessionReceiptPath(input.taskId), `${JSON.stringify(receipt, null, 2)}
`);
    return recallId;
  }
  /**
   * Pure-read zero-LLM weighted recall:
   *   always-top memory > exact error/path/symbol/scope > BM25 (CJK 2-gram + EN stem) > downweighted synonyms.
   * NEVER mutates `team/index.yaml`, `local/index.yaml`, or `global/index.yaml`.
   */
  search(query, options = {}) {
    const limit = Math.max(1, Math.min(3, options.limit ?? this.maxItems));
    const nowMs = options.nowMs ?? Date.now();
    if (options.taskId && !options.previewOnly && !options.reconciled && process.env.CRAFT_CTX_AUTO_LEARN !== "off") {
      this.withWriter(() => this.feedbackFromVerify(new Date(nowMs).toISOString(), void 0, {
        taskId: options.taskId
      }));
    }
    const synonymsEnabled = options.noSynonyms === true ? false : this.synonymsEnabledDefault;
    const currentPathNorm = (options.currentPath ? path6.relative(this.repoRoot, path6.resolve(this.repoRoot, options.currentPath)) : "").replace(/\\/gu, "/").replace(/^\.\//u, "");
    const activeScopeTags = /* @__PURE__ */ new Set([
      this.defaultRepoScope,
      `repo/${path6.basename(this.repoRoot).toLowerCase()}`,
      `device/${process.platform}`,
      ...(options.scopeTags ?? []).map((t) => t.toLowerCase())
    ]);
    const { entries: active, globalAccessible } = this.loadAllActive({
      includeStale: options.includeStale === true,
      includeDrafts: options.includeDrafts === true
    });
    const entries = active.filter((entry) => (!entry.worktreePath || path6.resolve(this.repoRoot, entry.worktreePath) === this.repoRoot) && (!entry.scopeTag.startsWith("device/") || activeScopeTags.has(entry.scopeTag.toLowerCase())) && (!entry.memoryTask || entry.memoryTask === options.taskId) && (!entry.expiresAt || Date.parse(entry.expiresAt) > nowMs));
    if (entries.length === 0) {
      return {
        items: [],
        globalAccessible,
        synonymsEnabled,
        note: globalAccessible ? null : "global ~/.craft-context unavailable in sandbox; searched repo context only"
      };
    }
    const queryLower = query.toLowerCase();
    const querySymbols = extractQuerySymbols(query);
    const errorKeyLower = (options.errorKey ?? "").trim().toLowerCase();
    const localEvents = this.readLocalEvents();
    const localImpressions = this.computeLocalImpressionCounts(localEvents);
    const visibility = /* @__PURE__ */ new Map();
    const workflowStates = /* @__PURE__ */ new Map();
    for (const event of localEvents) {
      if (event.type === "visibility" && event.visibility) visibility.set(event.entryId + "@" + event.revision, event.visibility);
      if (event.entryId && event.revision && (event.type === "workflow" || ["misleading", "fail"].includes(event.outcome ?? ""))) {
        workflowStates.set(event.entryId + "@" + event.revision, event.workflowState === "enabled");
      }
    }
    const scopeInfoById = /* @__PURE__ */ new Map();
    const eligible = [];
    for (const entry of entries) {
      const preference = visibility.get(entry.id + "@" + entry.revision);
      if (preference === "archive" || preference === "hide" && !options.previewOnly) continue;
      const scopeInfo = this.projectScope(entry, activeScopeTags);
      if (scopeInfo.isForeignProjectScope && !scopeInfo.boundLocal && options.allProjects !== true) continue;
      scopeInfoById.set(entry.id, scopeInfo);
      eligible.push(entry);
    }
    if (eligible.length === 0) {
      return {
        items: [],
        globalAccessible,
        synonymsEnabled,
        note: globalAccessible ? null : "global ~/.craft-context unavailable in sandbox; searched repo context only"
      };
    }
    const effectiveQuery = query.trim() || (options.errorKey ?? "").trim();
    const querySynGroups = synonymsEnabled && effectiveQuery ? detectSynonymGroups(effectiveQuery) : [];
    let bodyCandidates = eligible;
    if (eligible.length > 24 && !errorKeyLower) {
      const metaPrimary = new Bm25Index();
      const metaSyn = new Bm25Index();
      for (const entry of eligible) {
        const metaDoc = `${entry.scopeTag} ${entry.tags.join(" ")} ${entry.summary} ${entry.member} ${entry.concept} ${entry.scenarioKey ?? ""} ${entry.targetPath ?? ""}`;
        metaPrimary.add(entry.id, expandPrimaryText(metaDoc));
        if (synonymsEnabled && querySynGroups.length > 0) {
          const groups = detectSynonymGroups(metaDoc);
          if (groups.length > 0) metaSyn.add(entry.id, groups.map((g) => `syngrp_${g}`).join(" "));
        }
      }
      const metaPrimaryScores = effectiveQuery ? new Map(metaPrimary.score(expandPrimaryText(effectiveQuery)).map((h) => [h.id, h.score])) : /* @__PURE__ */ new Map();
      const metaSynScores = synonymsEnabled && querySynGroups.length > 0 && metaSyn.size > 0 ? new Map(metaSyn.score(querySynGroups.map((g) => `syngrp_${g}`).join(" ")).map((h) => [h.id, h.score])) : /* @__PURE__ */ new Map();
      const mustKeep = /* @__PURE__ */ new Set();
      const rankedMeta = [];
      for (const entry of eligible) {
        const metaLower = `${entry.scenarioKey ?? ""} ${entry.tags.join(" ")} ${entry.summary} ${entry.targetPath ?? ""}`.toLowerCase();
        const isPinned = visibility.get(entry.id + "@" + entry.revision) === "pin";
        const isAlwaysTop = entry.alwaysTop === true && entry.member === "memory";
        const isSpecificPath = entry.member === "notes" && entry.targetPath && entry.targetPath !== "." && Boolean(currentPathNorm && (currentPathNorm === entry.targetPath || currentPathNorm.startsWith(`${entry.targetPath.replace(/\/+$/u, "")}/`)));
        const isScenario = entry.member === "experience" && entry.scenarioKey && queryLower.includes(entry.scenarioKey.toLowerCase());
        const hasTagHit = entry.tags.some((t) => queryLower.includes(t.toLowerCase()));
        const hasSymHit = querySymbols.some((sym) => metaLower.includes(sym));
        const pScore = metaPrimaryScores.get(entry.id) ?? 0;
        const sScore = metaSynScores.get(entry.id) ?? 0;
        if (isPinned || isAlwaysTop || isSpecificPath || isScenario) mustKeep.add(entry.id);
        const preScore = (isPinned ? 50 : 0) + (isAlwaysTop ? 20 : 0) + (isSpecificPath ? 15 : 0) + (isScenario ? 12 : 0) + (hasSymHit ? 8 : 0) + (hasTagHit ? 5 : 0) + pScore * 3 + sScore * 1.2;
        if (preScore > 0 || !query.trim()) rankedMeta.push({ entry, preScore });
      }
      rankedMeta.sort((a, b) => b.preScore - a.preScore || a.entry.id.localeCompare(b.entry.id));
      const picked = /* @__PURE__ */ new Map();
      for (const entry of eligible) {
        if (mustKeep.has(entry.id)) picked.set(entry.id, entry);
      }
      for (const { entry } of rankedMeta) {
        if (picked.size >= 24) break;
        picked.set(entry.id, entry);
      }
      bodyCandidates = [...picked.values()];
    }
    const bodyById = /* @__PURE__ */ new Map();
    const primaryBm25 = new Bm25Index();
    const synonymBm25 = new Bm25Index();
    const entrySynGroups = /* @__PURE__ */ new Map();
    for (const entry of bodyCandidates) {
      const body = this.readBody(entry);
      bodyById.set(entry.id, body);
      const rawDoc = `${entry.scopeTag} ${entry.tags.join(" ")} ${entry.summary} ${entry.member} ${entry.concept} ${entry.scenarioKey ?? ""} ${entry.targetPath ?? ""} ${body}`;
      primaryBm25.add(entry.id, expandPrimaryText(rawDoc));
      if (synonymsEnabled) {
        const groups = detectSynonymGroups(rawDoc);
        entrySynGroups.set(entry.id, groups);
        if (groups.length > 0) {
          synonymBm25.add(entry.id, groups.map((g) => `syngrp_${g}`).join(" "));
        }
      }
    }
    const primaryMap = effectiveQuery ? new Map(primaryBm25.score(expandPrimaryText(effectiveQuery)).map((h) => [h.id, h.score])) : /* @__PURE__ */ new Map();
    const synonymMap = synonymsEnabled && querySynGroups.length > 0 && synonymBm25.size > 0 ? new Map(synonymBm25.score(querySynGroups.map((g) => `syngrp_${g}`).join(" ")).map((h) => [h.id, h.score])) : /* @__PURE__ */ new Map();
    const scored = [];
    for (const entry of bodyCandidates) {
      const { scopeExact, isForeignProjectScope } = scopeInfoById.get(entry.id);
      const body = bodyById.get(entry.id) ?? entry.summary;
      const searchableLower = `${entry.scenarioKey ?? ""} ${entry.tags.join(" ")} ${entry.summary} ${entry.targetPath ?? ""} ${body}`.toLowerCase();
      const textScore = primaryMap.get(entry.id) ?? 0;
      const synScore = synonymMap.get(entry.id) ?? 0;
      const queryTagHits = entry.tags.filter((t) => queryLower.includes(t.toLowerCase())).length;
      const tagHits = entry.tags.filter((t) => queryLower.includes(t.toLowerCase()) || activeScopeTags.has(t.toLowerCase())).length;
      const notePathMatch = entry.member === "notes" && entry.targetPath ? entry.targetPath === "." || currentPathNorm && (currentPathNorm === entry.targetPath || currentPathNorm.startsWith(`${entry.targetPath.replace(/\/+$/u, "")}/`)) ? 1 : 0 : 0;
      const specificNotePathMatch = entry.member === "notes" && entry.targetPath && entry.targetPath !== "." && Boolean(currentPathNorm && (currentPathNorm === entry.targetPath || currentPathNorm.startsWith(`${entry.targetPath.replace(/\/+$/u, "")}/`)));
      const scenarioMatch = entry.member === "experience" && entry.scenarioKey && queryLower.includes(entry.scenarioKey.toLowerCase()) ? 1 : 0;
      const errorMatch = errorKeyLower && searchableLower.includes(errorKeyLower) ? 1 : 0;
      const symbolMatch = querySymbols.some((sym) => searchableLower.includes(sym)) ? 1 : 0;
      const alwaysTopBoost = entry.alwaysTop === true && entry.member === "memory" ? 1 : 0;
      if (query.trim() && textScore === 0 && synScore === 0 && queryTagHits === 0 && !specificNotePathMatch && scenarioMatch === 0 && errorMatch === 0 && symbolMatch === 0 && alwaysTopBoost === 0) {
        continue;
      }
      const hitReason = [];
      if (alwaysTopBoost) hitReason.push("always_top");
      if (errorMatch) hitReason.push("exact_error");
      if (notePathMatch) hitReason.push("exact_path");
      if (symbolMatch) hitReason.push("exact_symbol");
      if (scenarioMatch) hitReason.push("exact_scenario");
      if (scopeExact) hitReason.push("exact_scope");
      if (textScore > 0) hitReason.push("bm25");
      if (synScore > 0) {
        const overlap = querySynGroups.filter((g) => (entrySynGroups.get(entry.id) ?? []).includes(g));
        for (const g of overlap) hitReason.push(`synonym:${g}`);
      }
      if (tagHits > 0) hitReason.push("tag_overlap");
      const trustBonus = entry.trustState === "trial" ? 1.5 : entry.verified ? 2.5 : 0.5;
      const scopePenalty = isForeignProjectScope ? 0.25 : 1;
      const errorWeight = entry.member === "experience" ? 14 : 10;
      const workflow = workflowStates.get(entry.id + "@" + entry.revision);
      if (workflow) hitReason.push("workflow");
      const base = (workflow ? 3 : 0) + alwaysTopBoost * 15 + errorMatch * errorWeight + scopeExact * 12 + notePathMatch * 10 + scenarioMatch * 8 + symbolMatch * 6 + textScore * 3 + synScore * 1.2 + tagHits * 2 + trustBonus;
      const effectiveImpressions = (entry.impressionCount ?? 0) + (localImpressions.get(entry.id) ?? 0);
      const finalScore = Number((base * scopePenalty * freshnessFactor(entry.updatedAt, nowMs) * feedbackFactor(entry, effectiveImpressions)).toFixed(4));
      scored.push({ entry, body, score: finalScore, hitReason });
    }
    const pinned = (entry) => Number(visibility.get(entry.id + "@" + entry.revision) === "pin");
    scored.sort((a, b) => pinned(b.entry) - pinned(a.entry) || b.score - a.score || a.entry.id.localeCompare(b.entry.id));
    const blockedBy = this.sourceCheck(entries);
    const selected = [];
    for (const candidate of scored.slice(0, limit * 3)) {
      const { entry } = candidate;
      if (blockedBy(entry)) continue;
      selected.push(candidate);
      if (selected.length === limit) break;
    }
    let recallId;
    if (selected.length > 0 && options.recordRecall !== false) {
      const nowIso = new Date(nowMs).toISOString();
      const entryRefs = selected.map((s) => ({ id: s.entry.id, revision: s.entry.revision ?? 1 }));
      recallId = makeShortId("rec", `${nowIso}|${query}|${entryRefs.map((e) => `${e.id}@${e.revision}`).join(",")}`);
      this.appendLocalEvent({
        eventId: makeShortId("evt", `recall|${recallId}|${Math.random()}`),
        type: "recall",
        at: nowIso,
        recallId,
        ...options.taskId ? { taskId: options.taskId } : {},
        query: hashNormalizedText(query),
        entries: entryRefs
      });
      const receipt = {
        recallId,
        at: nowIso,
        ...options.taskId ? { taskId: options.taskId } : {},
        query: hashNormalizedText(query),
        injectedIds: selected.map((s) => s.entry.id),
        entries: entryRefs,
        settledIds: {}
      };
      atomicWriteFileSync(this.sessionReceiptPath(options.taskId), `${JSON.stringify(receipt, null, 2)}
`);
    }
    return {
      items: selected,
      globalAccessible,
      synonymsEnabled,
      ...recallId ? { recallId } : {},
      note: globalAccessible ? null : "global ~/.craft-context unavailable in sandbox; searched repo context only"
    };
  }
  /** Pure read of an entry's metadata and full markdown body (never records adoption or impressions). */
  explain(id, query, options = {}) {
    const history = this.history(id);
    const entry = history.entry;
    if (!entry) throw new Error("Unknown entry");
    const selected = this.search(query, { ...options, recordRecall: false, previewOnly: true }).items.find((row) => row.entry.id === id);
    const reasons = [];
    const active = this.loadAllActive(options).entries;
    const blockedBy = this.sourceCheck(active)(entry);
    if (!selected) {
      if (entry.memoryTask && entry.memoryTask !== options.taskId) reasons.push("different-task");
      if (entry.expiresAt && Date.parse(entry.expiresAt) <= (options.nowMs ?? Date.now())) reasons.push("expired");
      if (blockedBy) {
        reasons.push("source-changed-or-unavailable");
      }
      if (!active.some((row) => row.id === id)) reasons.push("inactive-or-excluded");
      if (!reasons.length) reasons.push("outside-query-scope-or-rank");
    }
    return {
      id,
      revision: entry.revision,
      state: entry.trustState,
      selected: Boolean(selected),
      blockedBy,
      score: selected?.score ?? null,
      reasons: selected?.hitReason ?? reasons,
      uses: history.uses.filter((event) => event.revision === entry.revision).length,
      feedback: history.feedbacks.filter((event) => event.revision === entry.revision).length
    };
  }
  show(id) {
    const found = this.findEntryAcrossTiers(id);
    if (!found) {
      return { ok: false, message: `note not found: ${id}` };
    }
    return {
      ok: true,
      entry: found.entry,
      body: this.readBody(found.entry),
      message: `SHOW | ${found.entry.id}@r${found.entry.revision ?? 1} [${found.entry.scopeTier}:${found.entry.scopeTag}] ${found.entry.trustState}`
    };
  }
  rebind(id, target, apply, expected) {
    const found = this.findEntryAcrossTiers(id);
    if (!found || found.tier !== "local" || found.entry.member !== "notes" || !found.entry.sourceDigest || !target || path6.isAbsolute(target) || target.split(/[\\/]/).includes("..") || /[\r\n]/.test(target)) {
      throw new Error("Expected an indexed local file note and repository-relative path");
    }
    const entry = found.entry;
    const matches = sourceDigest(this.repoRoot, target) === entry.sourceDigest;
    const revision = entry.revision;
    if (apply) {
      if (!matches || expected !== revision) throw new Error("File content or note revision changed");
      const next = { ...entry, targetPath: target, revision: revision + 1, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      const body = this.readBody(entry);
      this.writeNoteFile(next, body);
      found.entries[found.index] = next;
      this.writeTierEntries("local", found.entries);
      const saved = this.show(id).entry;
      if (saved?.targetPath !== target) throw new Error("Rebind readback failed");
    }
    return { id, revision, previous: entry.targetPath, target, matches, applied: apply };
  }
  workflow(id, action, raw, apply) {
    const { entry, body } = this.show(id);
    if (!entry || entry.member !== "experience" || entry.status !== "active" || entry.trustState !== "active") {
      throw new Error("Active experience required");
    }
    const events = this.readLocalEvents();
    const revoked = new Set(events.map((event) => event.revokedEventId));
    const revision = entry.revision ?? 1;
    const current = events.filter((event) => event.entryId === entry.id && event.revision === revision && !revoked.has(event.eventId));
    const uses = new Map(current.filter((e) => e.type === "use" && e.useId).map((e) => [e.useId, e.taskId]));
    const tasks = /* @__PURE__ */ new Set();
    const evidence = /* @__PURE__ */ new Set();
    for (const event of current) {
      if (event.type !== "feedback" || event.outcome !== "hit" || !event.taskId || !event.evidenceId || !event.useId || uses.get(event.useId) !== event.taskId || tasks.has(event.taskId) || evidence.has(event.evidenceId)) continue;
      tasks.add(event.taskId);
      evidence.add(event.evidenceId);
    }
    const candidate = tasks.size >= 3 && !current.some((e) => e.outcome === "misleading" || e.outcome === "fail");
    const draft = candidate ? "# " + entry.summary + "\n\n" + body : null;
    const fingerprint = createHash8("sha256").update(JSON.stringify([id, revision, draft])).digest("hex");
    const history = current.filter((event) => event.type === "workflow" && event.sourceSummary === fingerprint);
    let state = history.at(-1)?.workflowState;
    if (action !== "status") {
      if (!apply || !candidate) throw new Error("Workflow change requires an eligible revision and --apply");
      let comparison;
      let taskId;
      let evidenceId;
      if (action === "evaluate") {
        const pair = JSON.parse(raw);
        const { baseline, trial } = pair;
        if (pair.fingerprint !== fingerprint || typeof pair.task !== "string" || !/^[\w.-]{1,128}$/.test(pair.task) || current.some((e) => e.taskId === pair.task) || ![baseline, trial].every((item) => typeof item?.evidence === "string" && /^[\w.-]{1,128}$/.test(item.evidence) && !evidence.has(item.evidence) && typeof item.pass === "boolean") || baseline.evidence === trial.evidence) throw new Error("Expected independent paired holdout evidence");
        comparison = { pass: baseline.pass, evidence: baseline.evidence };
        taskId = pair.task;
        evidenceId = trial.evidence;
        state = trial.pass ? "passed" : "failed";
      } else if (action === "enable" && state === "passed") state = "enabled";
      else if (action === "disable" && state === "enabled") state = "disabled";
      else throw new Error("Invalid workflow transition");
      this.appendLocalEvent({
        type: "workflow",
        eventId: makeShortId("wf", fingerprint + history.length),
        entryId: id,
        at: (/* @__PURE__ */ new Date()).toISOString(),
        revision,
        sourceSummary: fingerprint,
        taskId,
        evidenceId,
        baseline: comparison,
        workflowState: state
      });
    }
    return { candidate, independentTasks: tasks.size, fingerprint, enabled: state === "enabled", state, draft };
  }
  noteSuggestions(id) {
    const notes = this.loadAllActive().entries.filter((row) => row.member === "notes" && row.scopeTier === "local");
    const note = notes.find((row) => row.id === id);
    if (!note) throw new Error("Expected active local note");
    const related = notes.filter((row) => row.id !== id && row.scopeTag === note.scopeTag && (row.targetPath === note.targetPath || row.tags.some((tag) => note.tags.includes(tag)))).slice(0, 10).map((row) => row.id);
    const paths = [];
    let truncated = false;
    if (note.targetPath && note.sourceDigest && sourceDigest(this.repoRoot, note.targetPath) !== note.sourceDigest) {
      const git = spawnSync2("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
        cwd: this.repoRoot,
        timeout: 3e3,
        maxBuffer: 1024 * 1024,
        encoding: "utf8"
      });
      if (git.status !== 0) return { related, paths, truncated: true };
      const files = git.stdout.split("\0").filter((name) => name && !name.startsWith(".") && !name.includes("/.") && path6.extname(name) === path6.extname(note.targetPath));
      truncated = files.length > 64;
      for (const file of files.slice(0, 64)) {
        if (sourceDigest(this.repoRoot, file) === note.sourceDigest && sanitizeNoteText(file) === file) paths.push(file);
      }
    }
    return { related, paths, truncated };
  }
  visibility(id, action, apply, expected) {
    const found = this.findEntryAcrossTiers(id);
    if (!found || !["pin", "hide", "archive", "normal"].includes(action) || apply && (!expected || found.entry.revision !== expected)) throw new Error("Check action, entry and revision");
    const revision = found.entry.revision;
    const state = () => this.readLocalEvents().findLast((event) => event.type === "visibility" && event.entryId === id && event.revision === revision)?.visibility ?? "normal";
    const before = state();
    if (apply && before !== action) {
      const at = (/* @__PURE__ */ new Date()).toISOString();
      this.appendLocalEvent({
        eventId: makeShortId("vis", JSON.stringify([id, revision, at, action])),
        type: "visibility",
        entryId: id,
        revision,
        at,
        visibility: action
      });
    }
    return { before, current: state(), requested: action, revision, apply };
  }
  /** Resolve a brief's opaque use reference locally without exporting note content. */
  resolveUse(task, ref) {
    const unavailable = { status: "unavailable" };
    const file = this.eventsPath();
    const stat = fs6.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 8 * 1024 * 1024) return unavailable;
    const matches = this.readLocalEvents().filter((e) => e.type === "use" && e.taskId === task && typeof e.useId === "string" && createHash8("sha256").update(JSON.stringify(e.useId)).digest("hex") === ref);
    const [event] = matches;
    if (matches.length !== 1 || !event?.entryId || !event.actionId || !Number.isSafeInteger(event.revision) || event.revision < 1 || !(Date.parse(event.at) <= Date.now())) return unavailable;
    const active = this.loadAllActive().entries;
    const entries = active.filter((e) => e.id === event.entryId);
    const [entry] = entries;
    if (entries.length !== 1 || !entry || entry.memoryTask && entry.memoryTask !== task || entry.expiresAt && !(Date.parse(entry.expiresAt) > Date.now())) return unavailable;
    const current = entry.revision;
    if (current === void 0 || !Number.isSafeInteger(current) || current < event.revision) return unavailable;
    const versions = { adoptedRevision: event.revision, currentRevision: current };
    if (current !== event.revision) return { status: "revision-changed", ...versions };
    if (this.sourceCheck(active)(entry)) {
      return { status: "source-changed-or-unavailable", ...versions };
    }
    return { status: "current", ...versions };
  }
  /** Record explicit adoption of a specific entry revision within a task & action. */
  use(input) {
    const found = this.findEntryAcrossTiers(input.id);
    if (!found) {
      return { ok: false, message: `note not found: ${input.id}` };
    }
    const nowIso = input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
    if (found.entry.memoryTask && found.entry.memoryTask !== input.taskId || found.entry.expiresAt && !(Date.parse(found.entry.expiresAt) > Date.now())) {
      return { ok: false, message: "Temporary note outside task or lifetime" };
    }
    const revision = input.revision ?? found.entry.revision ?? 1;
    if (revision !== (found.entry.revision ?? 1)) return { ok: false, message: "Entry revision changed" };
    const active = this.loadAllActive().entries;
    if (!active.some((row) => row.id === input.id) || this.sourceCheck(active)(found.entry)) {
      return { ok: false, message: "Entry or source unavailable. Review the dependency chain with explain." };
    }
    const useId = makeShortId("use", `${input.taskId}|${input.id}|${revision}|${input.actionId}|${nowIso}|${Math.random()}`);
    this.appendLocalEvent({
      eventId: makeShortId("evt", `use|${useId}`),
      type: "use",
      at: nowIso,
      useId,
      taskId: input.taskId,
      ...input.sessionId ? { sessionId: input.sessionId } : {},
      ...input.recallId ? { recallId: input.recallId } : {},
      entryId: found.entry.id,
      revision,
      actionId: input.actionId
    });
    return {
      ok: true,
      useId,
      entryId: found.entry.id,
      revision,
      taskId: input.taskId,
      actionId: input.actionId,
      message: `USE | ${useId} | ${found.entry.id}@r${revision} task=${input.taskId} action=${input.actionId}`
    };
  }
  /** Find Top 1-2 most similar active or stale notes in the same tier for mandatory Upsert dedup / stale revival. */
  findSimilar(tier, scopeTag, tags, summary) {
    const candidates = this.readTierEntries(tier).entries.filter((e) => e.status === "active" || e.status === "stale");
    if (candidates.length === 0) return [];
    const query = `${tags.join(" ")} ${summary}`.trim();
    if (!query) return [];
    const bm25 = new Bm25Index();
    for (const entry of candidates) {
      bm25.add(entry.id, `${entry.tags.join(" ")} ${entry.summary}`);
    }
    const byId = new Map(candidates.map((e) => [e.id, e]));
    const scopeLower = scopeTag.toLowerCase();
    const hits = bm25.score(query).filter((h) => {
      const entry = byId.get(h.id);
      const sameScope = entry.scopeTag.toLowerCase() === scopeLower;
      return h.score > (sameScope ? 0.5 : 1.2);
    }).slice(0, 2);
    return hits.map((h) => byId.get(h.id));
  }
  collectConsistencyWarnings(entry) {
    if (entry.member !== "knowledge" && entry.concept !== "rule" && entry.concept !== "decision") return [];
    return this.checkConsistency().issues.filter((issue) => issue.recordIds.includes(entry.id));
  }
  /**
   * Enforce 4 write redlines + datasec redaction + optimistic revision check +
   * mandatory Top 1-2 Upsert (`UPDATE` / `SUPERSEDE`) before persisting.
   */
  persistVerified(input) {
    return this.upsert({ ...input, [verifiedInternally]: true });
  }
  upsert(input) {
    if (!input[verifiedInternally] && input.verified && !input.draft && !input.confirmedByUser && (input.member === "knowledge" || input.member === "experience")) {
      const quote = input.sections.conclusion.trim();
      const matches = quote.length >= 4 && quote === input.summary.trim();
      const file2 = input.targetPath;
      const cited = matches && file2 && sourceDigest(this.repoRoot, file2) && fs6.readFileSync(path6.resolve(this.repoRoot, file2), "utf8").includes(quote);
      const derived = matches && input.relations?.some((link) => {
        if (link.kind !== "derives_from") return false;
        const source = this.show(link.targetId).entry;
        return source?.verified && source.trustState === "active" && source.summary === quote;
      });
      if (!cited && !derived) {
        if (input.scopeTier !== "local") return { ok: false, status: "rejected", message: "Missing project evidence" };
        input = { ...input, draft: true };
      }
    }
    if (input.confirmedByUser && input.verified) input = { ...input, evidenceId: input.evidenceId || "user-confirmation" };
    if (input.member === "notes") {
      if (!NOTE_SUBJECTS.includes(input.subjectType ?? "note")) {
        return { ok: false, status: "rejected", message: "Unknown note subject" };
      }
      if (input.verified && !input.draft && !input.confirmedByUser) {
        const file2 = input.targetPath;
        const quote = input.sections.conclusion.trim();
        if (input.subjectType === "device" || !file2 || !sourceDigest(this.repoRoot, file2) || quote.length < 4 || quote !== input.summary.trim() || !fs6.readFileSync(path6.resolve(this.repoRoot, file2), "utf8").includes(quote)) {
          return { ok: false, status: "rejected", message: "Use a private draft or cite a matching project source" };
        }
      }
    }
    if (!VALID_MEMBERS.has(input.member)) {
      return { ok: false, status: "rejected", message: `invalid member: ${input.member}` };
    }
    if (!isConceptKind(input.concept)) {
      return { ok: false, status: "rejected", message: `invalid concept kind: ${input.concept}` };
    }
    if (input.scopeTier === "team" && !input.confirmShare)
      return { ok: false, status: "rejected", message: "Explicit team sharing confirmation required" };
    if ((input.draft === true || input.trustState === "draft") && input.scopeTier === "team") {
      return { ok: false, status: "rejected", message: "draft observations can only be saved to local/global scope, not team" };
    }
    const temporary = ["memory", "notes"].includes(input.member) && (input.expiresAt !== void 0 || /这次|暂时|本次|仅本轮/.test(input.summary + input.sections.boundary));
    if (temporary && (input.scopeTier !== "local" || !input.taskId || !/^[\w.-]{1,128}$/.test(input.taskId) || input.expiresAt !== void 0 && !(Date.parse(input.expiresAt) > Date.now()))) {
      return { ok: false, status: "rejected", message: "Temporary preferences require local --task and a valid future expiry" };
    }
    const binding = temporary ? {
      memoryTask: input.taskId,
      expiresAt: new Date(input.expiresAt ?? Date.now() + 864e5).toISOString()
    } : {};
    const isDraft = input.draft === true || input.trustState === "draft";
    if (input.member === "memory" && !isDraft && !temporary && !input.confirmedByUser)
      return { ok: false, status: "rejected", message: "Durable memory requires user confirmation" };
    const summaryClean = sanitizeNoteText(input.summary).trim().replace(/\s+/gu, " ").slice(0, 120);
    const sanitizedSections = {
      conclusion: sanitizeNoteText(input.sections.conclusion || (isDraft ? summaryClean : "")),
      boundary: sanitizeNoteText(input.sections.boundary || (isDraft ? input.targetPath || input.scopeTag || "\u672C\u5730\u89C2\u5BDF" : "")),
      verification: sanitizeNoteText(input.sections.verification || (isDraft ? "\u5F85\u6838\u5B9E\u8349\u7A3F" : ""))
    };
    const redline = checkWriteRedlines({
      text: summaryClean,
      verified: isDraft ? true : input.verified,
      sections: sanitizedSections,
      requireThreeSections: true
    });
    if (!redline.allowed) {
      return {
        ok: false,
        status: "rejected",
        violations: redline.violations,
        message: `write rejected by redlines: ${redline.violations.map((v) => `${v.code}(${v.message})`).join("; ")}`
      };
    }
    const nowIso = input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
    const tierEntries = this.readTierEntries(input.scopeTier).entries;
    const action = input.action ?? "create";
    if (action === "create" && !input.forceNew) {
      const similar = this.findSimilar(input.scopeTier, input.scopeTag, input.tags, summaryClean);
      if (similar.length > 0) {
        return {
          ok: false,
          status: "duplicate_check_required",
          similar,
          message: `found ${similar.length} similar note(s); re-run with --action update --target <id> or --action supersede --target <id> (or --force-new)`
        };
      }
    }
    const newEvidenceRef = input.evidenceId ? {
      evidenceId: input.evidenceId,
      ...input.taskId ? { taskId: input.taskId } : {},
      kind: input.confirmedByUser && input.evidenceId === "user-confirmation" ? "user_confirmed" : "verify",
      summary: sanitizeNoteText(input.sections.verification || "verified"),
      recordedAt: nowIso
    } : void 0;
    const shouldStampRepoId = input.scopeTag.toLowerCase() === this.defaultRepoScope || input.scopeTag.toLowerCase() === `repo/${path6.basename(this.repoRoot).toLowerCase()}`;
    if (action === "update") {
      const idx = tierEntries.findIndex((e) => e.id === input.targetId);
      if (idx === -1) return { ok: false, status: "rejected", message: `target note not found: ${input.targetId ?? "(none)"}` };
      const old = normalizeEntry(tierEntries[idx]);
      const currentRev = old.revision ?? 1;
      if (input.expectedRevision !== void 0 && currentRev !== input.expectedRevision) {
        return {
          ok: false,
          status: "revision_conflict",
          entry: old,
          message: `revision conflict on ${old.id}: expected r${input.expectedRevision}, actual r${currentRev}; please re-read before retrying`
        };
      }
      const nextRev = currentRev + 1;
      const normTargetPath2 = input.targetPath !== void 0 ? input.targetPath.replace(/\\/gu, "/").replace(/^\.\//u, "") : old.targetPath;
      const sourceHead2 = normTargetPath2 ? readGitHeadShort(this.repoRoot) : void 0;
      const digest3 = normTargetPath2 && sourceDigest(this.repoRoot, normTargetPath2);
      if (old.sourceDigest && !digest3 && normTargetPath2 !== old.targetPath) {
        return { ok: false, status: "rejected", message: "Source file unavailable. Restore or rebind before review." };
      }
      const mergedEvidence = newEvidenceRef ? [...(old.evidenceRefs ?? []).filter((e) => e.evidenceId !== newEvidenceRef.evidenceId), newEvidenceRef] : old.evidenceRefs;
      const nextCounterExamples = input.counterExample ? [
        ...old.counterExamples ?? [],
        {
          id: makeShortId("ce", `${old.id}|${nextRev}|${input.counterExample}`),
          text: sanitizeNoteText(input.counterExample),
          ...input.taskId ? { taskId: input.taskId } : {},
          ...input.evidenceId ? { evidenceId: input.evidenceId } : {},
          revision: nextRev,
          recordedAt: nowIso
        }
      ] : old.counterExamples;
      const nextTrust = isDraft ? "draft" : input.trustState ?? "active";
      const updated = normalizeEntry({
        ...old,
        ...binding,
        revision: nextRev,
        ...old.repoId ? { repoId: old.repoId } : shouldStampRepoId ? { repoId: this.repoId } : {},
        member: input.member,
        concept: input.concept,
        scopeTag: input.scopeTag,
        tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
        summary: summaryClean,
        verified: isDraft ? false : input.verified,
        status: "active",
        trustState: nextTrust,
        needsVerification: isDraft ? true : !(input.sourceSummary || old.sourceSummary || mergedEvidence && mergedEvidence.length > 0),
        ...input.sourceSummary !== void 0 ? { sourceSummary: sanitizeNoteText(input.sourceSummary) } : {},
        ...mergedEvidence ? { evidenceRefs: mergedEvidence } : {},
        ...nextCounterExamples ? { counterExamples: nextCounterExamples } : {},
        consecutiveFails: 0,
        updatedAt: nowIso,
        ...input.subjectType !== void 0 ? { subjectType: input.subjectType } : {},
        ...input.targetPath !== void 0 ? { targetPath: normTargetPath2 } : {},
        ...sourceHead2 ? { sourceHead: sourceHead2 } : {},
        ...digest3 ? { sourceDigest: digest3 } : {},
        ...input.branchRef !== void 0 ? { branchRef: input.branchRef.trim() || void 0 } : {},
        ...input.worktreePath !== void 0 ? {
          worktreePath: input.worktreePath.trim() ? path6.resolve(this.repoRoot, input.worktreePath.trim()) : void 0
        } : {},
        ...input.scenarioKey !== void 0 ? { scenarioKey: input.scenarioKey } : {},
        relations: this.bindSources(input.relations ?? old.relations ?? [])
      });
      tierEntries[idx] = updated;
      this.writeNoteFile(updated, redline.formattedBody);
      this.writeTierEntries(input.scopeTier, tierEntries);
      this.appendLocalEvent({
        eventId: makeShortId("evt", `rev|${updated.id}|${nextRev}|${nowIso}`),
        type: "revision",
        at: nowIso,
        entryId: updated.id,
        revision: nextRev,
        action: "update",
        summary: updated.summary,
        boundary: sanitizedSections.boundary,
        ...updated.sourceSummary ? { sourceSummary: updated.sourceSummary } : {},
        ...input.taskId ? { taskId: input.taskId } : {},
        ...input.evidenceId ? { evidenceId: input.evidenceId } : {}
      });
      const consumedDrafts2 = this.consumeMatchingDrafts(updated, redline.formattedBody);
      const warnings2 = this.collectConsistencyWarnings(updated);
      return {
        ok: true,
        status: "updated",
        entry: updated,
        ...warnings2.length > 0 ? { warnings: warnings2 } : {},
        ...consumedDrafts2 > 0 ? { consumedDrafts: consumedDrafts2 } : {},
        message: `UPDATED | ${updated.id}@r${nextRev} | ${updated.summary}`
      };
    }
    if (action === "supersede") {
      const idx = tierEntries.findIndex((e) => e.id === input.targetId);
      if (idx === -1) return { ok: false, status: "rejected", message: `target note not found for supersede: ${input.targetId ?? "(none)"}` };
      const old = normalizeEntry(tierEntries[idx]);
      if (input.expectedRevision !== void 0 && (old.revision ?? 1) !== input.expectedRevision) {
        return {
          ok: false,
          status: "revision_conflict",
          entry: old,
          message: `revision conflict on ${old.id}: expected r${input.expectedRevision}, actual r${old.revision ?? 1}; please re-read before retrying`
        };
      }
    }
    const id = `${input.member.slice(0, 3)}_${createHash8("sha256").update(`${input.scopeTag}|${summaryClean}|${nowIso}|${Math.random()}`).digest("hex").slice(0, 10)}`;
    const file = `notes/${id}.md`;
    const normTargetPath = input.targetPath ? input.targetPath.replace(/\\/gu, "/").replace(/^\.\//u, "") : void 0;
    const sourceHead = normTargetPath ? readGitHeadShort(this.repoRoot) : void 0;
    const initialTrust = isDraft ? "draft" : input.trustState ?? "active";
    const counterExamples = input.counterExample ? [{
      id: makeShortId("ce", `${id}|1|${input.counterExample}`),
      text: sanitizeNoteText(input.counterExample),
      ...input.taskId ? { taskId: input.taskId } : {},
      ...input.evidenceId ? { evidenceId: input.evidenceId } : {},
      revision: 1,
      recordedAt: nowIso
    }] : void 0;
    const created = normalizeEntry({
      id,
      revision: 1,
      ...shouldStampRepoId ? { repoId: this.repoId } : {},
      member: input.member,
      concept: input.concept,
      scopeTier: input.scopeTier,
      scopeTag: input.scopeTag,
      ...binding,
      tags: [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))],
      summary: summaryClean,
      verified: isDraft ? false : input.verified,
      status: "active",
      trustState: initialTrust,
      needsVerification: isDraft ? true : !(input.sourceSummary || newEvidenceRef),
      ...input.sourceSummary ? { sourceSummary: sanitizeNoteText(input.sourceSummary) } : {},
      ...newEvidenceRef ? { evidenceRefs: [newEvidenceRef] } : {},
      ...counterExamples ? { counterExamples } : {},
      hitCount: 0,
      failCount: 0,
      consecutiveFails: 0,
      updatedAt: nowIso,
      file,
      ...action === "supersede" && input.targetId ? {
        supersedes: input.targetId,
        relations: [...this.bindSources(input.relations ?? []), { kind: "supersedes", targetId: input.targetId }]
      } : input.relations?.length ? { relations: this.bindSources(input.relations) } : {},
      ...input.subjectType ? { subjectType: input.subjectType } : {},
      ...normTargetPath ? { targetPath: normTargetPath } : {},
      ...sourceHead ? { sourceHead } : {},
      ...normTargetPath ? { sourceDigest: sourceDigest(this.repoRoot, normTargetPath) } : {},
      ...input.branchRef?.trim() ? { branchRef: input.branchRef.trim() } : {},
      ...input.worktreePath?.trim() ? {
        worktreePath: path6.resolve(this.repoRoot, input.worktreePath.trim())
      } : {},
      ...input.scenarioKey ? { scenarioKey: input.scenarioKey } : {},
      ...input.alwaysTop ? { alwaysTop: true } : {}
    });
    if (action === "supersede") {
      const idx = tierEntries.findIndex((e) => e.id === input.targetId);
      tierEntries[idx] = { ...tierEntries[idx], status: "superseded", trustState: "superseded", supersededBy: id, updatedAt: nowIso };
    }
    tierEntries.push(created);
    this.writeNoteFile(created, redline.formattedBody);
    this.writeTierEntries(input.scopeTier, tierEntries);
    this.appendLocalEvent({
      eventId: makeShortId("evt", `rev|${created.id}|1|${nowIso}`),
      type: "revision",
      at: nowIso,
      entryId: created.id,
      revision: 1,
      action: action === "supersede" ? "supersede" : "create",
      summary: created.summary,
      boundary: sanitizedSections.boundary,
      ...created.sourceSummary ? { sourceSummary: created.sourceSummary } : {},
      ...input.taskId ? { taskId: input.taskId } : {},
      ...input.evidenceId ? { evidenceId: input.evidenceId } : {}
    });
    const consumedDrafts = this.consumeMatchingDrafts(created, redline.formattedBody);
    const warnings = this.collectConsistencyWarnings(created);
    return {
      ok: true,
      status: action === "supersede" ? "superseded" : "created",
      entry: created,
      ...warnings.length > 0 ? { warnings } : {},
      ...consumedDrafts > 0 ? { consumedDrafts } : {},
      message: `${action === "supersede" ? "SUPERSEDED" : "CREATED"} | ${created.id}@r1 [${created.trustState}] | ${created.summary}`
    };
  }
  // Each current-revision task contributes at most one outcome. Failure takes
  // precedence over a later successful retry so the original cost remains visible.
  effect(id) {
    const revision = this.findEntryAcrossTiers(id)?.entry.revision;
    if (!revision) return;
    const events = this.readLocalEvents();
    const revoked = new Set(events.map((e) => e.revokedEventId));
    const displayed = /* @__PURE__ */ new Set();
    const uses = /* @__PURE__ */ new Map();
    const adopted = /* @__PURE__ */ new Set();
    const successful = /* @__PURE__ */ new Set();
    const failed = /* @__PURE__ */ new Set();
    for (const event of events) {
      const { taskId, useId } = event;
      if (!taskId || revoked.has(event.eventId)) continue;
      if (event.entries?.some((ref) => ref.id === id && ref.revision === revision)) displayed.add(taskId);
      if (event.entryId !== id || event.revision !== revision || !useId) continue;
      if (event.type === "use" && event.actionId) {
        uses.set(useId, taskId);
        adopted.add(taskId);
      }
      if (event.type !== "feedback" || uses.get(useId) !== taskId || !event.evidenceId) continue;
      if (event.outcome === "fail" || event.outcome === "misleading") {
        failed.add(taskId);
        successful.delete(taskId);
      }
      if (event.outcome === "hit" && !failed.has(taskId)) successful.add(taskId);
    }
    return {
      revision,
      displayed: displayed.size,
      adopted: adopted.size,
      successful: successful.size,
      failed: failed.size,
      unknown: adopted.size - successful.size - failed.size
    };
  }
  /** Apply feedback bound to a prior `use` event ID. */
  feedbackFromUse(useId, outcome, nowIso = (/* @__PURE__ */ new Date()).toISOString(), options = {}) {
    const useEv = this.readLocalEvents().find((e) => e.type === "use" && e.useId === useId);
    if (!useEv || !useEv.entryId) {
      return { ok: false, demoted: false, message: `use record not found: ${useId}` };
    }
    if (options.taskId && options.taskId !== useEv.taskId || options.revision && options.revision !== useEv.revision) {
      return { ok: false, demoted: false, message: "Use belongs to a different task or revision" };
    }
    return this.feedback(useEv.entryId, outcome, nowIso, {
      ...options,
      useId,
      taskId: options.taskId ?? useEv.taskId,
      revision: options.revision ?? useEv.revision,
      source: "use"
    });
  }
  /**
   * Apply per-entry settled feedback to notes recorded in `.craft/tmp/ctx-session.json`.
   * Uses a per-entry `settledIds` map (Breakpoint 3 fix) so settling id1 never blocks id2
   * and retrying an already-settled ID never double-counts.
   */
  feedbackFromSession(outcome, nowIso = (/* @__PURE__ */ new Date()).toISOString(), onlyIds, options = {}) {
    const receiptPath = this.sessionReceiptPath(options.taskId);
    if (!fs6.existsSync(receiptPath)) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no active ctx-session.json receipt" };
    }
    let receipt;
    try {
      receipt = JSON.parse(fs6.readFileSync(receiptPath, "utf8"));
    } catch {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | malformed ctx-session.json receipt" };
    }
    if (receipt.consumed === true && !receipt.settledIds) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | current session receipt already recorded" };
    }
    const settledIds = { ...receipt.settledIds ?? {} };
    const revById = new Map((receipt.entries ?? []).map((e) => [e.id, e.revision]));
    let ids = Array.isArray(receipt.injectedIds) ? [...new Set(receipt.injectedIds.filter((v) => typeof v === "string" && v.trim().length > 0))] : [];
    if (onlyIds && onlyIds.length > 0) {
      const allow = new Set(onlyIds);
      ids = ids.filter((id) => allow.has(id));
    }
    if (ids.length === 0) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no matching injected note IDs in session receipt" };
    }
    const pendingIds = ids.filter((id) => !settledIds[id]);
    if (pendingIds.length === 0) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | current session receipt already recorded for requested IDs" };
    }
    const results = pendingIds.map((id) => {
      const res = this.feedback(id, outcome, nowIso, {
        ...options,
        taskId: options.taskId ?? receipt.taskId,
        revision: options.revision ?? revById.get(id),
        source: "session"
      });
      if (res.ok && !res.skipped) {
        settledIds[id] = { outcome, at: nowIso, eventId: res.eventId, revision: revById.get(id) };
      }
      return { id, ok: res.ok, demoted: res.demoted, paused: res.paused, skipped: res.skipped, message: res.message };
    });
    const allInjected = Array.isArray(receipt.injectedIds) ? receipt.injectedIds.filter((v) => typeof v === "string") : [];
    const allSettled = allInjected.length > 0 && allInjected.every((id) => Boolean(settledIds[id]));
    atomicWriteFileSync(
      receiptPath,
      `${JSON.stringify({ ...receipt, settledIds, consumed: allSettled, feedbackOutcome: outcome, feedbackAt: nowIso }, null, 2)}
`
    );
    const ok = results.every((r) => r.ok);
    const skippedAll = results.every((r) => r.skipped === true);
    return { ok, skipped: skippedAll, results, message: results.map((r) => r.message).join("\n") };
  }
  /** Remove consumed recovery drafts from `ctx-drafts.jsonl` once captured into a verified note. */
  consumeMatchingDrafts(entry, body) {
    const primary = path6.join(this.runtimeTmpDir(), "ctx-drafts.jsonl");
    const legacy = path6.join(this.repoRoot, ".craft", "tmp", "ctx-drafts.jsonl");
    const draftsPath = fs6.existsSync(primary) ? primary : legacy;
    if (!fs6.existsSync(draftsPath)) return 0;
    const rawLines = fs6.readFileSync(draftsPath, "utf8").split(/\r?\n/u).filter((l) => l.trim());
    if (rawLines.length === 0) return 0;
    const entrySummaryLower = entry.summary.toLowerCase();
    const entryBodyLower = body.toLowerCase();
    const entryTargetLower = (entry.targetPath ?? "").toLowerCase();
    const entryScenarioLower = (entry.scenarioKey ?? "").toLowerCase();
    const entryTagsLower = new Set(entry.tags.map((t) => t.toLowerCase()));
    const kept = [];
    let removed = 0;
    for (const line of rawLines) {
      let matched = false;
      try {
        const draft = JSON.parse(line);
        const err = typeof draft.errorType === "string" ? draft.errorType.trim().toLowerCase() : "";
        const file = typeof draft.file === "string" ? draft.file.trim().toLowerCase() : "";
        const headline = typeof draft.headline === "string" ? draft.headline.trim().toLowerCase() : "";
        const errMatch = Boolean(err && err !== "unknown_error" && (entryScenarioLower === err || entryTagsLower.has(err)));
        const fileMatch = Boolean(file && file !== "unknown" && (entryTargetLower === file || entrySummaryLower.includes(file) || entryBodyLower.includes(file)));
        const headPrefix = headline.slice(0, 40);
        const sumPrefix = entrySummaryLower.slice(0, 40);
        const headlineMatch = headline.length >= 8 && (headPrefix.length >= 8 && entrySummaryLower.includes(headPrefix) || sumPrefix.length >= 8 && headline.includes(sumPrefix));
        matched = errMatch || fileMatch || headlineMatch;
      } catch {
        matched = false;
      }
      if (matched) removed += 1;
      else kept.push(line);
    }
    if (removed > 0) {
      if (kept.length === 0) fs6.rmSync(draftsPath, { force: true });
      else fs6.writeFileSync(draftsPath, `${kept.join("\n")}
`, "utf8");
    }
    return removed;
  }
  /**
   * Apply verified feedback from `.craft/tmp/verify-last.json` (Breakpoint 2 fix):
   * Validates freshness (<= 24h and not older than recall), task/usage binding,
   * and deduplicates by `(taskId, entryId, revision, evidenceId)`.
   * Warns and skips cleanly when receipt is stale, unrelated, or lacks binding.
   */
  feedbackFromVerify(nowIso = (/* @__PURE__ */ new Date()).toISOString(), onlyIds, options = {}) {
    const primaryTmp = this.runtimeTmpDir();
    const legacyTmp = path6.join(this.repoRoot, ".craft", "tmp");
    const tmp = fs6.existsSync(path6.join(primaryTmp, "verify-last.json")) || !fs6.existsSync(path6.join(legacyTmp, "verify-last.json")) ? primaryTmp : legacyTmp;
    const taskFile = options.taskId && /^[\w-][\w.-]*$/u.test(options.taskId) ? path6.join(tmp, "tasks", options.taskId, "verify-last.json") : void 0;
    const verifyPath = taskFile && fs6.existsSync(taskFile) ? taskFile : path6.join(tmp, "verify-last.json");
    if (!fs6.existsSync(verifyPath)) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no verify-last.json outcome found" };
    }
    let verifyData;
    try {
      verifyData = JSON.parse(fs6.readFileSync(verifyPath, "utf8"));
    } catch {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | malformed verify-last.json" };
    }
    if (typeof verifyData.ok !== "boolean") {
      return { ok: false, skipped: true, results: [], message: "FEEDBACK | verify-last.json missing boolean ok" };
    }
    const nowMs = Date.parse(nowIso);
    const verifyAtStr = typeof verifyData.at === "string" ? verifyData.at : "";
    const verifyMs = verifyAtStr ? Date.parse(verifyAtStr) : Number.NaN;
    if (!Number.isFinite(verifyMs)) {
      return {
        ok: true,
        skipped: true,
        results: [],
        message: "FEEDBACK | WARN verify-last.json lacks valid timestamp/evidence binding; skipped scoring (supply --use-id or --evidence-id)"
      };
    }
    if (nowMs - verifyMs > VERIFY_FRESHNESS_MS || verifyMs - nowMs > 6e4) {
      return {
        ok: true,
        skipped: true,
        results: [],
        message: `FEEDBACK | WARN verify-last.json is stale (${verifyAtStr}); skipped scoring`
      };
    }
    const receiptPath = this.sessionReceiptPath(options.taskId);
    let receipt = null;
    if (fs6.existsSync(receiptPath)) {
      try {
        receipt = JSON.parse(fs6.readFileSync(receiptPath, "utf8"));
      } catch {
        receipt = null;
      }
    }
    const verifyTaskId = typeof verifyData.taskId === "string" && verifyData.taskId.trim() ? verifyData.taskId.trim() : void 0;
    const requestedTaskId = options.taskId ?? receipt?.taskId;
    if (verifyTaskId && requestedTaskId && verifyTaskId !== requestedTaskId) {
      return {
        ok: true,
        skipped: true,
        results: [],
        message: `FEEDBACK | WARN verify-last.json belongs to unrelated task (${verifyTaskId} != ${requestedTaskId}); skipped scoring`
      };
    }
    const effectiveTaskId = verifyTaskId ?? requestedTaskId;
    const verifyCtxIds = Array.isArray(verifyData.ctxSessionIds) ? verifyData.ctxSessionIds.filter((v) => typeof v === "string" && v.trim().length > 0) : [];
    const taskUses = effectiveTaskId ? this.readLocalEvents().filter((e) => e.type === "use" && e.taskId === effectiveTaskId && e.entryId) : [];
    const hasBinding = Boolean(verifyData.evidenceId) || verifyCtxIds.length > 0 || taskUses.length > 0 || Boolean(verifyTaskId && receipt?.taskId === verifyTaskId);
    if (!hasBinding) {
      return {
        ok: true,
        skipped: true,
        results: [],
        message: "FEEDBACK | WARN verify-last.json lacks task/usage/session binding; skipped scoring (run craft-ctx use or provide evidence)"
      };
    }
    if (receipt?.at) {
      const recallMs = Date.parse(receipt.at);
      if (Number.isFinite(recallMs) && verifyMs < recallMs - 5e3 && taskUses.length === 0) {
        return {
          ok: true,
          skipped: true,
          results: [],
          message: `FEEDBACK | WARN verify-last.json (${verifyAtStr}) predates current recall (${receipt.at}); skipped scoring`
        };
      }
    }
    const use = taskUses.find((e) => e.useId && e.useId === verifyData.ctxUseId);
    if (!verifyTaskId || !use?.entryId || !use.actionId || !use.revision || !Number.isFinite(Date.parse(use.at)) || Date.parse(use.at) > verifyMs) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no verified action binding; skipped scoring" };
    }
    const bound = this.findEntryAcrossTiers(use.entryId)?.entry;
    const scenario = bound?.scenarioKey;
    let evidenceId = typeof verifyData.evidenceId === "string" && verifyData.evidenceId.trim() ? verifyData.evidenceId.trim() : verifiedRunId(verifyData) ?? use.useId;
    const skip = { ok: true, skipped: true, results: [], message: "FEEDBACK | check outside recovery scope" };
    if (bound && this.sourceCheck(this.loadAllActive().entries)(bound)) return skip;
    if (bound && scenario?.startsWith("recovery:")) {
      if (bound.scopeTier !== "local" || bound.repoId !== this.repoId || bound.revision !== use.revision || bound.status !== "active" || process.env.CRAFT_CTX_AUTO_PROMOTE === "off") return skip;
      const [, check, failure] = scenario.split(":");
      if (verifyData.ok) {
        const verified = verifiedRunId(verifyData);
        if (!verified || checkKey(verifyData.testCommands) !== check) return skip;
        evidenceId = verified;
      } else {
        const { signature } = verifyData;
        if (verifyData.status !== "fail" || verifyData.exitCode !== 1 || verifyData.mutatedDuringRun !== false || !verifyData.diffHash || checkKey(verifyData.commands) !== check || !signature?.file || !signature.errorType || typeof signature.headline !== "string" || recurrenceKey(signature.file, signature.errorType, signature.headline) !== failure) {
          return skip;
        }
        evidenceId = makeShortId("recurrence", JSON.stringify([verifyTaskId, scenario]));
      }
    } else if (verifyData.status && verifyData.status !== "pass") return skip;
    const outcome = verifyData.ok ? "hit" : "fail";
    let candidateIds = [use.entryId];
    const revById = /* @__PURE__ */ new Map([[use.entryId, use.revision]]);
    if (onlyIds && onlyIds.length > 0) {
      const allow = new Set(onlyIds);
      candidateIds = candidateIds.filter((id) => allow.has(id));
    }
    if (candidateIds.length === 0) {
      return { ok: true, skipped: true, results: [], message: "FEEDBACK | no bound note IDs to score from verify-last.json" };
    }
    const results = candidateIds.map((id) => {
      const res = this.feedback(id, outcome, nowIso, {
        useId: use.useId,
        taskId: effectiveTaskId,
        evidenceId,
        revision: revById.get(id),
        source: "verify"
      });
      return { id, ok: res.ok, demoted: res.demoted, paused: res.paused, skipped: res.skipped, message: res.message };
    });
    if (receipt && receipt.taskId === effectiveTaskId && fs6.existsSync(receiptPath)) {
      const settledIds = { ...receipt.settledIds ?? {} };
      for (const r of results) {
        if (r.ok && !r.skipped) {
          settledIds[r.id] = { outcome, at: nowIso, revision: revById.get(r.id) };
        }
      }
      atomicWriteFileSync(receiptPath, `${JSON.stringify({ ...receipt, settledIds, feedbackAt: nowIso }, null, 2)}
`);
    }
    const skippedAll = results.every((r) => r.skipped === true);
    const ok = results.every((r) => r.ok);
    return { ok, skipped: skippedAll, results, message: results.map((r) => r.message).join("\n") };
  }
  reviewPortable(summary, boundary, revised, confirmation, apply) {
    if (!this.projectDir || path6.dirname(path6.dirname(this.projectDir)) !== this.globalDir) throw Error("Use a private Git context");
    return reviewRule(this.globalDir, summary, boundary, revised, confirmation, apply);
  }
  recheck(id, expectedRevision, apply) {
    const found = this.findEntryAcrossTiers(id);
    if (!found || found.entry.revision !== expectedRevision) throw Error("Expected current suspended template");
    const { entry, tier } = found;
    const rule = portableRule(this.globalDir, entry.summary);
    if (!rule || tier === "global" && entry.scenarioKey !== rule.id) throw Error("Unsupported template");
    const boundary = rule.revised;
    const proofKey = rule.id ?? entry.summary;
    if (tier === "local") {
      const global = this.readTierEntries("global");
      if (!this.projectDir || path6.dirname(path6.dirname(this.projectDir)) !== this.globalDir || entry.member !== "experience" || entry.concept !== "procedure" || entry.targetPath || !global.accessible || global.entries.some((e) => e.summary === entry.summary)) throw Error("Use suspended global template");
      reopenProof(this.globalDir, proofKey, apply, () => {
        const result = this.persistVerified({
          scopeTier: "global",
          member: "experience",
          concept: "procedure",
          summary: entry.summary,
          forceNew: true,
          verified: true,
          trustState: "paused",
          scopeTag: "personal",
          tags: ["\u901A\u7528\u7ECF\u9A8C"],
          scenarioKey: rule.id,
          sourceSummary: portableSource,
          sections: { conclusion: entry.summary, boundary, verification: "\u5F85\u4E24\u4E2A\u72EC\u7ACB\u9879\u76EE\u590D\u9A8C" }
        });
        if (!result.ok) throw Error("Cannot stage reviewed template");
      });
    } else {
      if (tier !== "global" || entry.sourceSummary !== portableSource || entry.trustState !== "paused") throw Error("Expected suspended template");
      const next = { ...entry, revision: expectedRevision + 1, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
      reopenProof(this.globalDir, proofKey, apply, () => {
        const body = this.readBody(entry).replace(/^触发边界[：:].*$/mu, `\u89E6\u53D1\u8FB9\u754C\uFF1A${boundary}`);
        this.writeNoteFile(next, body);
        found.entries[found.index] = next;
        this.writeTierEntries("global", found.entries);
      });
    }
    return { id, boundary, applied: apply, requiredProjects: 2 };
  }
  recordPortableExperience(entry, blocked, task = "", evidence = "") {
    if (!this.projectDir || path6.dirname(path6.dirname(this.projectDir)) !== this.globalDir || !this.repositoryId || entry.scopeTier !== "local" || entry.member !== "experience" || entry.concept !== "procedure" || entry.targetPath) return;
    const global = this.readTierEntries("global");
    const existing = global.entries.findIndex((e) => e.summary === entry.summary && e.sourceSummary === portableSource);
    const prior = global.entries[existing];
    const rule = blocked && prior ? { id: prior.scenarioKey, summary: prior.summary, boundary: "", revised: "" } : portableRule(this.globalDir, entry.summary);
    if (!rule || prior && prior.scenarioKey !== rule.id) return;
    let { boundary } = rule;
    const { revised, summary } = rule;
    if (prior && this.readBody(prior).includes(`\u89E6\u53D1\u8FB9\u754C\uFF1A${revised}`)) boundary = revised;
    const body = this.readBody(entry);
    if (!blocked && (extractConclusionLine(body) !== entry.summary || /^触发边界[：:]\s*(.+)$/mu.exec(body)?.[1]?.trim() !== boundary)) return;
    const ready = recordProof(
      this.globalDir,
      rule.id ?? summary,
      path6.basename(this.projectDir),
      this.repositoryId,
      task,
      evidence,
      blocked
    );
    if (!global.accessible) return;
    if (prior && (blocked || ready && prior.trustState === "paused" && boundary === revised)) {
      const paused = { ...prior, trustState: blocked ? "paused" : "active", needsVerification: blocked };
      global.entries[existing] = paused;
      this.writeNoteFile(paused, this.readBody(paused));
      this.writeTierEntries("global", global.entries);
    }
    if (!ready || global.entries.some((item) => item.summary === summary) || this.isTombstoned(this.readTierTombstones("global"), void 0, entry.summary)) return;
    this.persistVerified({
      scopeTier: "global",
      member: "experience",
      concept: "procedure",
      summary,
      forceNew: true,
      verified: true,
      scopeTag: "personal",
      tags: ["\u901A\u7528\u7ECF\u9A8C"],
      scenarioKey: rule.id,
      sourceSummary: portableSource,
      sections: { conclusion: summary, boundary, verification: portableSource }
    });
  }
  /**
   * Record per-entry feedback (`hit` | `fail` | `misleading` | `unknown`), with:
   *   - Deduplication by `(taskId, entryId, revision, evidenceId)`
   *   - Immediate `paused` trustState on explicit counter-example (`misleading` or `--counter-example`) + derived entry check
   *   - Optional boundary narrowing & split-scenario creation preserving unaffected scope
   *   - Auto-demotion to `stale` after `staleFailThreshold` consecutive failures
   */
  feedback(id, reportedOutcome, nowIso = (/* @__PURE__ */ new Date()).toISOString(), options = {}) {
    const found = this.findEntryAcrossTiers(id);
    if (!found) {
      return { ok: false, demoted: false, message: `note not found: ${id}` };
    }
    const { tier, entries, index } = found;
    const current = normalizeEntry(found.entry);
    const currentRev = current.revision ?? 1;
    const targetRev = options.revision ?? currentRev;
    const outcome = options.counterExample?.trim() ? "misleading" : reportedOutcome;
    const taskFailure = outcome === "fail" && Boolean(options.taskId);
    if (taskFailure && !options.evidenceId?.trim()) {
      return {
        ok: true,
        skipped: true,
        entry: current,
        demoted: false,
        message: "FEEDBACK | provide task failure evidence before scoring"
      };
    }
    if (options.evidenceId) {
      const events = this.readLocalEvents();
      const revokedIds = new Set(events.filter((e) => e.type === "revoke" && e.revokedEventId).map((e) => e.revokedEventId));
      const duplicate = events.some(
        (e) => e.type === "feedback" && !revokedIds.has(e.eventId) && e.entryId === current.id && (e.revision ?? 1) === targetRev && (e.taskId ?? "") === (options.taskId ?? "") && (taskFailure ? e.outcome === "fail" : e.evidenceId === options.evidenceId) && (outcome !== "misleading" || e.outcome === "misleading")
      );
      const repeatedHit = outcome === "hit" && !options.counterExample && current.evidenceRefs?.some((ref) => ref.evidenceId === options.evidenceId || options.taskId && ref.taskId === options.taskId);
      if (duplicate || repeatedHit) {
        return {
          ok: true,
          skipped: true,
          entry: current,
          demoted: false,
          message: `FEEDBACK | skipped duplicate evidence (${options.evidenceId}) for ${current.id}@r${targetRev}`
        };
      }
    }
    const eventId = makeShortId("evt", `fb|${current.id}|${targetRev}|${outcome}|${options.evidenceId ?? ""}|${nowIso}|${Math.random()}`);
    this.appendLocalEvent({
      eventId,
      type: "feedback",
      at: nowIso,
      entryId: current.id,
      revision: targetRev,
      outcome,
      ...options.taskId ? { taskId: options.taskId } : {},
      ...options.useId ? { useId: options.useId } : {},
      ...options.evidenceId ? { evidenceId: options.evidenceId } : {},
      ...options.counterExample ? { counterExample: sanitizeNoteText(options.counterExample) } : {},
      source: options.source ?? "direct"
    });
    if (targetRev !== currentRev) {
      return {
        ok: true,
        skipped: true,
        eventId,
        entry: current,
        demoted: false,
        message: `FEEDBACK | recorded for superseded revision r${targetRev} (current is r${currentRev}); current revision unchanged`
      };
    }
    if (outcome === "unknown") {
      return {
        ok: true,
        eventId,
        entry: current,
        demoted: false,
        message: `FEEDBACK | ${current.id}@r${currentRev} | outcome=unknown (neutral; hits=${current.hitCount} fails=${current.failCount})`
      };
    }
    const hasCounterExample = outcome === "misleading";
    const nextEvidenceRefs = [...current.evidenceRefs ?? []];
    if (options.evidenceId && options.evidenceId !== options.useId && outcome === "hit") {
      const dupEv = nextEvidenceRefs.some((e) => e.evidenceId === options.evidenceId && (e.taskId ?? "") === (options.taskId ?? ""));
      if (!dupEv) {
        nextEvidenceRefs.push({
          evidenceId: options.evidenceId,
          ...options.taskId ? { taskId: options.taskId } : {},
          kind: options.useId ? "use_feedback" : "verify",
          recordedAt: nowIso
        });
      }
    }
    const nextCounterExamples = [...current.counterExamples ?? []];
    if (hasCounterExample) {
      const ceText = sanitizeNoteText(options.counterExample || "marked misleading");
      nextCounterExamples.push({
        id: makeShortId("ce", `${current.id}|${currentRev}|${eventId}`),
        text: ceText,
        ...options.taskId ? { taskId: options.taskId } : {},
        ...options.evidenceId ? { evidenceId: options.evidenceId } : {},
        revision: currentRev,
        recordedAt: nowIso
      });
    }
    const isFailLike = outcome === "fail" || outcome === "misleading";
    const consecutiveFails = outcome === "fail" ? current.consecutiveFails + 1 : outcome === "hit" ? 0 : current.consecutiveFails;
    const demoted = outcome === "fail" && consecutiveFails >= this.staleFailThreshold;
    let nextRevision = currentRev;
    let nextTrust = current.trustState ?? "active";
    let nextStatus = current.status;
    let paused = false;
    if (hasCounterExample) {
      nextTrust = "paused";
      paused = true;
    } else if (demoted) {
      nextStatus = "stale";
      nextTrust = "stale";
    }
    const affectedDerivedIds = [];
    if (hasCounterExample) {
      for (const t of ["team", "local", "global"]) {
        const loaded = t === tier ? entries : this.readTierEntries(t).entries;
        let mutated = false;
        for (let i = 0; i < loaded.length; i += 1) {
          const item = loaded[i];
          if (item.relations?.some((r) => r.kind === "derives_from" && r.targetId === current.id)) {
            affectedDerivedIds.push(item.id);
            if (!item.needsVerification) {
              loaded[i] = { ...item, needsVerification: true, updatedAt: nowIso };
              mutated = true;
            }
          }
        }
        if (mutated && t !== tier) this.writeTierEntries(t, loaded);
      }
    }
    let bodyToWrite = null;
    if (options.narrowBoundary) {
      const cleanBoundary = sanitizeNoteText(options.narrowBoundary);
      bodyToWrite = replaceBoundaryLine(this.readBody(current), cleanBoundary);
      nextRevision = currentRev + 1;
      nextTrust = current.trustState === "trial" ? "trial" : "active";
      nextStatus = "active";
      paused = false;
      this.appendLocalEvent({
        eventId: makeShortId("evt", `narrow|${current.id}|${nextRevision}|${nowIso}`),
        type: "revision",
        at: nowIso,
        entryId: current.id,
        revision: nextRevision,
        action: "narrow",
        summary: current.summary,
        boundary: cleanBoundary,
        ...options.taskId ? { taskId: options.taskId } : {},
        ...options.evidenceId ? { evidenceId: options.evidenceId } : {}
      });
    }
    const updated = normalizeEntry({
      ...current,
      revision: nextRevision,
      hitCount: outcome === "hit" ? current.hitCount + 1 : current.hitCount,
      failCount: isFailLike ? current.failCount + 1 : current.failCount,
      consecutiveFails,
      status: nextStatus,
      trustState: nextTrust,
      ...nextEvidenceRefs.length > 0 ? { evidenceRefs: nextEvidenceRefs } : {},
      ...nextCounterExamples.length > 0 ? { counterExamples: nextCounterExamples } : {},
      updatedAt: nowIso
    });
    entries[index] = updated;
    if (bodyToWrite !== null) {
      this.writeNoteFile(updated, bodyToWrite);
    }
    this.writeTierEntries(tier, entries);
    let splitEntry;
    if (options.splitScenario) {
      const splitRes = this.persistVerified({
        member: current.member,
        concept: current.concept,
        scopeTier: current.scopeTier,
        scopeTag: current.scopeTag,
        tags: [.../* @__PURE__ */ new Set([...options.splitScenario.tags ?? current.tags, "counter-example"])],
        summary: options.splitScenario.summary,
        sections: {
          conclusion: options.splitScenario.conclusion,
          boundary: options.splitScenario.boundary,
          verification: options.splitScenario.verification
        },
        verified: true,
        trustState: "active",
        sourceSummary: `split counter-example from ${current.id}@r${currentRev}`,
        evidenceId: options.evidenceId,
        taskId: options.taskId,
        relations: [{ kind: "contradicts", targetId: current.id }],
        forceNew: true,
        nowIso
      });
      if (splitRes.ok) splitEntry = splitRes.entry;
    }
    const promotionEligible = updated.trustState === "trial" && distinctTaskEvidenceCount(updated.evidenceRefs) >= 2;
    if (promotionEligible && process.env.CRAFT_CTX_AUTO_PROMOTE !== "off" && tier === "local" && current.member === "experience" && current.status === "active" && current.verified && !nextCounterExamples.length && outcome === "hit" && options.useId && options.taskId && options.evidenceId?.trim() && options.evidenceId !== options.useId && !options.narrowBoundary && !current.needsVerification && !current.failCount && current.evidenceRefs?.some((ref) => ref.taskId && ref.taskId !== options.taskId && ref.evidenceId !== options.evidenceId && ["fail_to_pass", "use_feedback", "verify"].includes(ref.kind ?? "")) && !current.evidenceRefs.some((ref) => ref.evidenceId === options.evidenceId)) {
      const result = this.promote({
        entryId: id,
        expectedRevision: currentRev,
        taskId: options.taskId,
        nowIso
      });
      if (result.ok && result.entry) {
        this.recordPortableExperience(result.entry, false, options.taskId, options.evidenceId);
        return {
          ok: true,
          eventId,
          entry: result.entry,
          demoted: false,
          promotionEligible,
          message: result.message
        };
      }
    }
    if (hasCounterExample || demoted) this.recordPortableExperience(current, true);
    const message = paused ? `PAUSED | ${updated.id}@r${updated.revision} paused due to counter-example${affectedDerivedIds.length > 0 ? ` (derived to re-verify: ${affectedDerivedIds.join(",")})` : ""}` : demoted ? `STALE | ${updated.id} auto-demoted after ${consecutiveFails} consecutive failures` : options.narrowBoundary ? `NARROWED | ${updated.id}@r${updated.revision} boundary narrowed & counter-example preserved${splitEntry ? ` (split=${splitEntry.id})` : ""}` : `FEEDBACK | ${updated.id}@r${updated.revision} | hits=${updated.hitCount} fails=${updated.failCount}${promotionEligible ? " [promotion-eligible]" : ""}`;
    return {
      ok: true,
      eventId,
      entry: updated,
      demoted,
      paused,
      promotionEligible,
      ...affectedDerivedIds.length > 0 ? { affectedDerivedIds } : {},
      ...splitEntry ? { splitEntry } : {},
      message
    };
  }
  /** Show revisions, uses, feedbacks, revokes, evidence, and relations for an entry (pure read). */
  history(id) {
    const found = this.findEntryAcrossTiers(id);
    if (!found) {
      return { ok: false, revisions: [], uses: [], feedbacks: [], revokes: [], incomingRelations: [], message: `note not found: ${id}` };
    }
    const events = this.readLocalEvents().filter((e) => e.entryId === id);
    const revisions = events.filter((e) => e.type === "revision");
    const uses = events.filter((e) => e.type === "use");
    const feedbacks = events.filter((e) => e.type === "feedback");
    const revokes = events.filter((e) => e.type === "revoke");
    const incomingRelations = [];
    for (const tier of ["team", "local", "global"]) {
      for (const other of this.readTierEntries(tier).entries) {
        for (const rel of other.relations ?? []) {
          if (rel.targetId === id) {
            incomingRelations.push({ fromId: other.id, kind: rel.kind });
          }
        }
      }
    }
    return {
      ok: true,
      entry: found.entry,
      revisions,
      uses,
      feedbacks,
      revokes,
      incomingRelations,
      message: `HISTORY | ${found.entry.id}@r${found.entry.revision ?? 1} [${found.entry.trustState}] revisions=${revisions.length} uses=${uses.length} feedbacks=${feedbacks.length} revokes=${revokes.length}`
    };
  }
  /** Undo a mistaken feedback event and deterministically recompute hit/fail/trustState. */
  revoke(id, eventId, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
    const found = this.findEntryAcrossTiers(id);
    if (!found) {
      return { ok: false, message: `note not found: ${id}` };
    }
    const events = this.readLocalEvents();
    const alreadyRevoked = new Set(events.filter((e) => e.type === "revoke" && e.entryId === id && e.revokedEventId).map((e) => e.revokedEventId));
    const activeFeedbacks = events.filter((e) => e.type === "feedback" && e.entryId === id && !alreadyRevoked.has(e.eventId));
    const target = eventId ? activeFeedbacks.find((e) => e.eventId === eventId) : activeFeedbacks[activeFeedbacks.length - 1];
    if (!target) {
      return { ok: false, message: `no revocable feedback event found for ${id}${eventId ? ` (event=${eventId})` : ""}` };
    }
    this.appendLocalEvent({
      eventId: makeShortId("evt", `revoke|${id}|${target.eventId}|${nowIso}`),
      type: "revoke",
      at: nowIso,
      entryId: id,
      revokedEventId: target.eventId
    });
    const remaining = activeFeedbacks.filter((e) => e.eventId !== target.eventId);
    const current = normalizeEntry(found.entry);
    const nextHitCount = target.outcome === "hit" ? Math.max(0, current.hitCount - 1) : current.hitCount;
    const nextFailCount = target.outcome === "fail" || target.outcome === "misleading" ? Math.max(0, current.failCount - 1) : current.failCount;
    let consecutiveFails = 0;
    for (const ev of remaining) {
      if (ev.outcome === "fail") consecutiveFails += 1;
      else if (ev.outcome === "hit") consecutiveFails = 0;
    }
    const nextEvidenceRefs = target.evidenceId ? (current.evidenceRefs ?? []).filter((ref) => !(ref.evidenceId === target.evidenceId && ref.recordedAt === target.at)) : current.evidenceRefs;
    const nextCounterExamples = target.outcome === "misleading" || target.counterExample ? (current.counterExamples ?? []).filter((ce) => ce.recordedAt !== target.at) : current.counterExamples;
    let nextStatus = current.status;
    let nextTrust = current.trustState ?? "active";
    if (nextStatus === "stale" && consecutiveFails < this.staleFailThreshold) {
      nextStatus = "active";
      nextTrust = "active";
    }
    if (nextTrust === "paused" && (!nextCounterExamples || nextCounterExamples.length === 0)) {
      nextTrust = "active";
    }
    if (target.outcome === "hit" && current.member === "experience" && found.tier === "local" && target.evidenceId && distinctTaskEvidenceCount(nextEvidenceRefs) < 2) {
      this.recordPortableExperience(current, true);
      if (nextTrust === "active") nextTrust = "trial";
    }
    const updated = normalizeEntry({
      ...current,
      hitCount: nextHitCount,
      failCount: nextFailCount,
      consecutiveFails,
      status: nextStatus,
      trustState: nextTrust,
      ...nextEvidenceRefs ? { evidenceRefs: nextEvidenceRefs } : {},
      ...nextCounterExamples ? { counterExamples: nextCounterExamples } : {},
      updatedAt: nowIso
    });
    found.entries[found.index] = updated;
    if (updated.trustState !== current.trustState) {
      this.writeNoteFile(updated, this.readBody(current));
    }
    this.writeTierEntries(found.tier, found.entries);
    return {
      ok: true,
      entry: updated,
      revokedEventId: target.eventId,
      message: `REVOKED | ${target.eventId} on ${updated.id} | hits=${updated.hitCount} fails=${updated.failCount} trust=${updated.trustState}`
    };
  }
  /**
   * Preview (`apply=false`) or execute (`apply=true`) forgetting an entry and its
   * derived records, writing bodyless anti-replay hash tombstones so old handoffs
   * or drafts can never resurrect the forgotten content.
   */
  forget(id, apply = false, nowIso = (/* @__PURE__ */ new Date()).toISOString()) {
    const found = this.findEntryAcrossTiers(id);
    if (!found) {
      return { ok: false, applied: false, targetId: id, derivedIds: [], affectedIds: [], eventCount: 0, message: `note not found: ${id}` };
    }
    const allById = /* @__PURE__ */ new Map();
    for (const tier of ["team", "local", "global"]) {
      for (const e of this.readTierEntries(tier).entries) {
        allById.set(e.id, { tier, entry: e });
      }
    }
    const derivedIds = [];
    const queue = [id];
    const visited = /* @__PURE__ */ new Set([id]);
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const [otherId, info] of allById.entries()) {
        if (visited.has(otherId)) continue;
        if (info.entry.sourceSummary === portableSource && info.entry.summary === allById.get(cur)?.entry.summary || info.entry.relations?.some((r) => r.kind === "derives_from" && r.targetId === cur)) {
          visited.add(otherId);
          derivedIds.push(otherId);
          queue.push(otherId);
        }
      }
    }
    const affectedIds = [id, ...derivedIds];
    const eventCount = this.readLocalEvents().filter((e) => e.entryId && visited.has(e.entryId)).length;
    if (!apply) {
      return {
        ok: true,
        applied: false,
        targetId: id,
        scopeTier: found.tier,
        derivedIds,
        affectedIds,
        eventCount,
        message: `FORGET_PREVIEW | ${id} [${found.tier}:${found.entry.scopeTag}] derived=${derivedIds.length} events=${eventCount} (re-run with --apply to erase)`
      };
    }
    const tombstoneHashes = [];
    const byTier = /* @__PURE__ */ new Map();
    for (const aid of affectedIds) {
      const info = allById.get(aid);
      const body = this.readBody(info.entry);
      const summaryHash = hashNormalizedText(info.entry.summary);
      const contentHash = hashNormalizedText(body);
      const tombstone = {
        id: aid,
        summaryHash,
        contentHash,
        forgottenAt: nowIso,
        scopeTier: info.tier
      };
      tombstoneHashes.push(summaryHash);
      this.appendTombstones(info.tier, [tombstone]);
      if (info.tier !== "local") {
        this.appendTombstones("local", [tombstone]);
      }
      this.recordPortableExperience(info.entry, true);
      const notePath = this.notePath(info.tier, info.entry);
      if (fs6.existsSync(notePath)) fs6.rmSync(notePath, { force: true });
      const set = byTier.get(info.tier) ?? /* @__PURE__ */ new Set();
      set.add(aid);
      byTier.set(info.tier, set);
    }
    for (const [tier, idSet] of byTier.entries()) {
      const remaining = this.readTierEntries(tier).entries.filter((e) => !idSet.has(e.id));
      this.writeTierEntries(tier, remaining);
    }
    const taskDir = path6.join(this.runtimeTmpDir(), "tasks");
    const taskReceipts = fs6.existsSync(taskDir) ? fs6.readdirSync(taskDir, { withFileTypes: true }).filter((d) => d.isDirectory() && /^[\w-][\w.-]*$/u.test(d.name)).map((d) => this.sessionReceiptPath(d.name)) : [];
    for (const receiptPath of [this.sessionReceiptPath(), ...taskReceipts]) {
      if (!fs6.existsSync(receiptPath)) continue;
      try {
        const receipt = JSON.parse(fs6.readFileSync(receiptPath, "utf8"));
        const filteredIds = Array.isArray(receipt.injectedIds) ? receipt.injectedIds.filter((v) => typeof v === "string" && !visited.has(v)) : [];
        const filteredEntries = (receipt.entries ?? []).filter((e) => !visited.has(e.id));
        atomicWriteFileSync(receiptPath, `${JSON.stringify({ ...receipt, injectedIds: filteredIds, entries: filteredEntries }, null, 2)}
`);
      } catch {
      }
    }
    const state = this.readDistillState();
    const tombstones = this.readAllTombstones();
    let stateMutated = false;
    for (const [cid, cand] of Object.entries(state.candidates)) {
      if (this.isTombstoned(tombstones, void 0, cand.summary, cand.conclusion)) {
        delete state.candidates[cid];
        stateMutated = true;
      }
    }
    if (stateMutated) this.writeDistillState(state);
    return {
      ok: true,
      applied: true,
      targetId: id,
      scopeTier: found.tier,
      derivedIds,
      affectedIds,
      tombstoneHashes,
      eventCount,
      message: `FORGOTTEN | ${id} (+${derivedIds.length} derived) erased and tombstoned`
    };
  }
  /**
   * Read-only, snapshot-first, idempotent migration bridge from legacy `~/.craft_data/` SQLite
   * stores into `craft-ctx` `index.yaml` + Markdown, respecting forget tombstones.
   */
  migrateFromLegacy(legacyDataDir, targetTier = "global", dryRun = false) {
    const rootDir = path6.resolve(legacyDataDir);
    const dbCandidates = [
      path6.join(rootDir, "db", "craft.db"),
      path6.join(rootDir, "memory", "memory.db"),
      path6.join(rootDir, "knowledge", "knowledge.db"),
      path6.join(rootDir, "experience", "experience.db")
    ].filter((p) => fs6.existsSync(p));
    const kindMap = {
      memory_ledger: { member: "memory", concept: "preference" },
      knowledge_claim: { member: "knowledge", concept: "rule" },
      experience_procedure: { member: "experience", concept: "procedure" },
      craft_note: { member: "notes", concept: "fact" },
      craft_notes_location: { member: "notes", concept: "fact" }
    };
    const tierDir = this.tierDir(targetTier);
    const idxPath = path6.join(tierDir, "index.yaml");
    const snapshots = path6.join(tierDir, ".snapshots");
    for (const location of [tierDir, idxPath, snapshots, path6.join(tierDir, "notes")]) {
      if (fs6.lstatSync(location, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe migration target");
    }
    const original = fs6.existsSync(idxPath) ? fs6.readFileSync(idxPath, "utf8") : serializeIndexYaml([]);
    const parsed = parseIndexYamlStrict(original);
    if (!parsed.ok) throw new Error("Repair target index before migration");
    const existing = parsed.entries.map(normalizeEntry);
    for (const entry of existing) this.notePath(targetTier, entry);
    let snapshotPath = null;
    if (!dryRun) {
      fs6.mkdirSync(snapshots, { recursive: true, mode: 448 });
      snapshotPath = path6.join(fs6.mkdtempSync(path6.join(snapshots, "pre-migrate-")), "index.yaml");
      fs6.writeFileSync(snapshotPath, original, { flag: "wx", mode: 384 });
    }
    const pending = [];
    const boundedSource = (source) => {
      const real = fs6.realpathSync(path6.resolve(rootDir, source));
      const relative2 = path6.relative(fs6.realpathSync(rootDir), real);
      if (relative2.startsWith("..") || path6.isAbsolute(relative2) || !fs6.statSync(real).isFile()) {
        throw new Error("Legacy source outside data directory");
      }
      return real;
    };
    const seenIds = new Set(existing.map((e) => e.id));
    const tombstones = this.readAllTombstones();
    let imported = 0;
    let skipped = 0;
    let failed = 0;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    for (const dbFile of dbCandidates) {
      let db = null;
      try {
        const SqliteDb = getSqliteDatabaseSync();
        db = new SqliteDb(boundedSource(dbFile), { readOnly: true });
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'records'").all();
        if (tables.length === 0) continue;
        const cols = db.prepare("PRAGMA table_info(records)").all().map((c) => c.name);
        const payloadCol = cols.includes("payload_json") ? "payload_json" : cols.includes("payload") ? "payload" : null;
        if (!payloadCol) continue;
        const rows = db.prepare(`SELECT kind, id, ${payloadCol} AS payload FROM records ORDER BY version DESC`).all();
        const latestSeen = /* @__PURE__ */ new Set();
        for (const row of rows) {
          const mapped = kindMap[row.kind];
          if (!mapped) continue;
          const dedupKey = `${row.kind}:${row.id}`;
          if (latestSeen.has(dedupKey)) continue;
          latestSeen.add(dedupKey);
          let payload;
          try {
            payload = JSON.parse(row.payload);
          } catch {
            failed += 1;
            continue;
          }
          const status = String(payload.status ?? "active");
          if (["revoked", "expired", "superseded", "rejected", "archived"].includes(status)) {
            skipped += 1;
            continue;
          }
          let rawText = String(payload.statement ?? payload.content ?? payload.note ?? payload.summary ?? payload.title ?? "").trim();
          if (!rawText && payload.content_ref && typeof payload.content_ref === "object") {
            const refPath = payload.content_ref.path;
            if (typeof refPath === "string" && fs6.existsSync(path6.resolve(rootDir, refPath))) {
              rawText = fs6.readFileSync(boundedSource(refPath), "utf8").replace(/^---[\s\S]*?---/u, "").trim();
            }
          }
          if (!rawText) {
            skipped += 1;
            continue;
          }
          if (/^#\s+/u.test(rawText) && rawText.length > 160) {
            skipped += 1;
            continue;
          }
          const sanitized = sanitizeNoteText(rawText).replace(/\s+/gu, " ").slice(0, 260);
          if (isStaticCodeFact(sanitized) || isTransientFlake(sanitized)) {
            skipped += 1;
            continue;
          }
          const migratedId = `mig_${createHash8("sha256").update(dedupKey).digest("hex").slice(0, 10)}`;
          if (seenIds.has(migratedId) || this.isTombstoned(tombstones, migratedId, sanitized.slice(0, 120), sanitized)) {
            skipped += 1;
            continue;
          }
          const conceptRaw = typeof payload.concept_kind === "string" && isConceptKind(payload.concept_kind) ? payload.concept_kind : mapped.concept;
          const scopeObj = payload.scope && typeof payload.scope === "object" ? payload.scope : {};
          const scopeTag = typeof scopeObj.id === "string" && scopeObj.id ? `${String(scopeObj.kind ?? "project")}/${scopeObj.id}` : `legacy/${mapped.member}`;
          const entry = normalizeEntry({
            id: migratedId,
            revision: 1,
            member: mapped.member,
            concept: conceptRaw,
            scopeTier: targetTier,
            scopeTag,
            tags: [mapped.member, "migrated"],
            summary: sanitized.slice(0, 120),
            verified: status === "confirmed" || status === "reviewed" || status === "active",
            status: "active",
            trustState: "active",
            needsVerification: true,
            sourceSummary: `migrated from ${row.kind}:${row.id}`,
            hitCount: 0,
            failCount: 0,
            consecutiveFails: 0,
            updatedAt: typeof payload.updated_at === "string" ? payload.updated_at : nowIso,
            file: `notes/${migratedId}.md`
          });
          const body = `\u505A\u6CD5\u7ED3\u8BBA\uFF1A${sanitized}
\u89E6\u53D1\u8FB9\u754C\uFF1A\u81EA\u5386\u53F2 ${row.kind} (${row.id}) \u8FC1\u79FB
\u9A8C\u8BC1\u65B9\u5F0F\uFF1A\u5386\u53F2\u5DF2\u786E\u8BA4\u8BB0\u5F55`;
          if (fs6.existsSync(this.notePath(targetTier, entry))) throw new Error("Would overwrite a note");
          pending.push({ entry, body: body.slice(0, 300) });
          existing.push(entry);
          seenIds.add(migratedId);
          imported += 1;
        }
      } catch {
        failed += 1;
      } finally {
        db?.close();
      }
    }
    const manifest = pending.map(({ entry, body }) => ({
      id: entry.id,
      member: entry.member,
      scope: entry.scopeTag,
      sha256: createHash8("sha256").update(body).digest("hex")
    }));
    if (!dryRun && !failed && imported > 0) {
      const created = [];
      try {
        for (const { entry, body } of pending) {
          this.writeNoteFile(entry, body);
          created.push(this.notePath(targetTier, entry));
          if (this.readBody(entry) !== body.trim()) throw new Error("Note readback mismatch");
        }
        this.writeTierEntries(targetTier, existing);
      } catch (error) {
        for (const file of created) fs6.rmSync(file, { force: true });
        throw error;
      }
    }
    return { planned: pending.length, manifest, imported: dryRun || failed ? 0 : imported, skipped, failed, snapshotPath, sources: dbCandidates };
  }
  /** Read pending troubleshooting experience drafts captured by `craft-verify` after FAIL -> PASS recovery. */
  readPendingDrafts() {
    const primary = path6.join(this.runtimeTmpDir(), "ctx-drafts.jsonl");
    const legacy = path6.join(this.repoRoot, ".craft", "tmp", "ctx-drafts.jsonl");
    const draftsPath = fs6.existsSync(primary) ? primary : legacy;
    if (!fs6.existsSync(draftsPath)) return [];
    const drafts = [];
    for (const line of fs6.readFileSync(draftsPath, "utf8").split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed.headline === "string" && parsed.headline.trim()) {
          drafts.push({
            at: typeof parsed.at === "string" ? parsed.at : "",
            command: typeof parsed.command === "string" ? parsed.command : "",
            file: typeof parsed.file === "string" ? parsed.file : "unknown",
            errorType: typeof parsed.errorType === "string" ? parsed.errorType : "unknown_error",
            headline: parsed.headline,
            strikes: typeof parsed.strikes === "number" ? parsed.strikes : 1,
            ...typeof parsed.taskId === "string" ? { taskId: parsed.taskId } : {},
            ...typeof parsed.evidenceId === "string" ? { evidenceId: parsed.evidenceId } : {},
            ...typeof parsed.source === "string" ? { source: parsed.source } : {}
          });
        }
      } catch {
      }
    }
    return drafts;
  }
  /**
   * Zero-LLM maintenance pass (code-anchored staleness, unused-age decay,
   * local-event impression decay, ontology conflict audit, and pending draft summary).
   */
  maintain(options = {}) {
    const staleDays = Math.max(1, options.staleDays ?? 180);
    const apply = options.apply === true;
    const nowMs = options.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const autoReconciledFeedback = apply && process.env.SC_TASK_ID ? this.feedbackFromVerify(nowIso, void 0, { taskId: process.env.SC_TASK_ID }).results.length : 0;
    const consistency = this.checkConsistency();
    const gitRepo = isGitRepository(this.repoRoot);
    const currentRepoScope = `repo/${path6.basename(this.repoRoot).toLowerCase()}`;
    const blockedBy = this.sourceCheck(this.loadAllActive().entries);
    const staleCandidates = [];
    const demotedIds = [];
    const localImpressions = this.computeLocalImpressionCounts();
    for (const tier of ["team", "local", "global"]) {
      const entries = this.readTierEntries(tier).entries;
      const seenSummaryKeys = /* @__PURE__ */ new Set();
      let mutated = false;
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.status !== "active") continue;
        let candidate = null;
        if (entry.trustState === "paused") {
          candidate = { id: entry.id, scopeTier: tier, reason: "paused_review", detail: "entry paused pending counter-example review" };
        }
        if (!candidate && entry.tags.includes("migrated") && /^#\s+/u.test(entry.summary)) {
          candidate = { id: entry.id, scopeTier: tier, reason: "readme_bloat", detail: "migrated Markdown README heading excerpt" };
        }
        const summaryKey = `${entry.scopeTag.toLowerCase()}::${entry.summary.trim().toLowerCase()}`;
        if (!candidate && seenSummaryKeys.has(summaryKey)) {
          candidate = { id: entry.id, scopeTier: tier, reason: "duplicate_summary", detail: `duplicate summary in ${entry.scopeTag}` };
        }
        seenSummaryKeys.add(summaryKey);
        const inWorktree = !entry.worktreePath || path6.resolve(this.repoRoot, entry.worktreePath) === this.repoRoot;
        if (!candidate && inWorktree && tier !== "global" && entry.targetPath) {
          const absTarget = path6.resolve(this.repoRoot, entry.targetPath);
          const relCheck = path6.relative(this.repoRoot, absTarget);
          const insideRepo = relCheck !== "" && !relCheck.startsWith("..") && !path6.isAbsolute(relCheck);
          if (insideRepo) {
            if (!fs6.existsSync(absTarget)) {
              candidate = { id: entry.id, scopeTier: tier, reason: "target_missing", detail: `target path removed: ${entry.targetPath}` };
            } else if (entry.sourceHead && hasGitPathChanged(this.repoRoot, entry.sourceHead, entry.targetPath)) {
              candidate = { id: entry.id, scopeTier: tier, reason: "code_changed", detail: `${entry.targetPath} changed since ${entry.sourceHead}` };
            }
          }
        }
        if (!candidate && tier === "local" && inWorktree) {
          const source = blockedBy(entry);
          if (source) candidate = { id: entry.id, scopeTier: tier, reason: "code_changed", detail: `Review source ${source}` };
        }
        const belongsToCurrentRepo = tier !== "global" || entry.scopeTag.toLowerCase() === currentRepoScope;
        if (!candidate && belongsToCurrentRepo && gitRepo && entry.branchRef) {
          if (!doesGitBranchExist(this.repoRoot, entry.branchRef)) {
            candidate = { id: entry.id, scopeTier: tier, reason: "branch_deleted", detail: `git branch deleted: ${entry.branchRef}` };
          }
        }
        if (!candidate && belongsToCurrentRepo && entry.worktreePath) {
          const absWt = path6.isAbsolute(entry.worktreePath) ? entry.worktreePath : path6.resolve(this.repoRoot, entry.worktreePath);
          if (!fs6.existsSync(absWt)) {
            candidate = { id: entry.id, scopeTier: tier, reason: "worktree_missing", detail: `worktree removed: ${entry.worktreePath}` };
          }
        }
        const effectiveImpressions = (entry.impressionCount ?? 0) + (localImpressions.get(entry.id) ?? 0);
        if (!candidate && entry.hitCount === 0 && effectiveImpressions >= 10) {
          candidate = { id: entry.id, scopeTier: tier, reason: "unused_impressions", detail: `injected ${effectiveImpressions} times with 0 hits` };
        }
        if (!candidate && entry.hitCount === 0) {
          const ts = Date.parse(entry.updatedAt);
          if (Number.isFinite(ts) && (nowMs - ts) / 864e5 >= staleDays) {
            candidate = { id: entry.id, scopeTier: tier, reason: "aged_unused", detail: `unused for >= ${staleDays} days` };
          }
        }
        if (candidate) {
          staleCandidates.push(candidate);
          if (apply && candidate.reason !== "paused_review") {
            entries[i] = { ...entry, status: "stale", trustState: "stale", updatedAt: nowIso };
            demotedIds.push(entry.id);
            mutated = true;
          }
        }
      }
      if (mutated) this.writeTierEntries(tier, entries);
    }
    const pendingDrafts = this.readPendingDrafts();
    return {
      ok: consistency.issues.length === 0 && staleCandidates.length === 0,
      applied: apply,
      activeCount: consistency.activeCount - demotedIds.length,
      staleCount: consistency.staleCount + demotedIds.length,
      staleCandidates,
      demotedIds,
      consistencyIssues: consistency.issues,
      pendingDrafts,
      ...autoReconciledFeedback > 0 ? { autoReconciledFeedback } : {}
    };
  }
  readDistillState() {
    const p = this.distillStatePath();
    if (!fs6.existsSync(p)) {
      return { seenFingerprints: {}, rejectedIds: [], promotedIds: {}, candidates: {} };
    }
    try {
      const parsed = JSON.parse(fs6.readFileSync(p, "utf8"));
      return {
        seenFingerprints: parsed.seenFingerprints ?? {},
        rejectedIds: Array.isArray(parsed.rejectedIds) ? parsed.rejectedIds : [],
        promotedIds: parsed.promotedIds ?? {},
        candidates: parsed.candidates ?? {}
      };
    } catch {
      return { seenFingerprints: {}, rejectedIds: [], promotedIds: {}, candidates: {} };
    }
  }
  writeDistillState(state) {
    atomicWriteFileSync(this.distillStatePath(), `${JSON.stringify(state, null, 2)}
`);
  }
  detectCandidateConflicts(summary, conclusion, concept, subject) {
    const active = this.loadAllActive({ includeStale: false, includeDrafts: false }).entries;
    const records = [
      { id: "__candidate__", concept_kind: concept, statement: summary, subject }
    ];
    if (conclusion && conclusion.toLowerCase() !== summary.toLowerCase()) {
      records.push({ id: "__candidate__", concept_kind: concept, statement: conclusion, subject });
    }
    for (const entry of active) {
      const entrySub = entry.tags[0] ?? entry.scopeTag;
      records.push({ id: entry.id, concept_kind: entry.concept, statement: entry.summary, subject: entrySub });
      const c = extractConclusionLine(this.readBody(entry));
      if (c && c.toLowerCase() !== entry.summary.toLowerCase()) {
        records.push({ id: entry.id, concept_kind: entry.concept, statement: c, subject: entrySub });
      }
    }
    const issues = checkConceptConsistency(records);
    const conflictIds = /* @__PURE__ */ new Set();
    const normalize = (v) => v.trim().toLowerCase().replace(/^(?:never |do not |禁止|严禁)/u, "");
    for (const entry of active) {
      if (normalize(entry.summary) === normalize(summary) && entry.summary.trim().toLowerCase() !== summary.trim().toLowerCase()) conflictIds.add(entry.id);
    }
    for (const issue of issues) {
      if (issue.recordIds.includes("__candidate__")) {
        for (const rid of issue.recordIds) {
          if (rid !== "__candidate__") conflictIds.add(rid);
        }
      }
    }
    return [...conflictIds];
  }
  /** Reject a distilled candidate by stable `candidateId` so it is excluded from future distill output. */
  rejectCandidate(candidateId) {
    const state = this.readDistillState();
    if (!state.rejectedIds.includes(candidateId)) {
      state.rejectedIds.push(candidateId);
    }
    delete state.candidates[candidateId];
    this.writeDistillState(state);
    return { ok: true, message: `REJECTED | ${candidateId}` };
  }
  /**
   * Distill candidate lessons from:
   *   1. `.craft/tmp/ctx-drafts.jsonl` (verify FAIL->PASS drafts & user corrections)
   *   2. `.tmp/craft/super-code-handoff/handoff.md` (BOTH `## Decided` AND `## Decisions` — Breakpoint 1 fix!)
   *   3. `.craft/tmp/diagnose-ledger.json` (confirmed root causes)
   *   4. `.craft/tmp/ctx-corrections.jsonl` (user correction drafts)
   * Assigns deterministic stable `candidateId`, deduplicates across repeated runs via event cursor,
   * respects forget tombstones, and keeps unconfirmed decisions as `draft`.
   */
  archivedDecisions(selectedTask) {
    const file = this.sharedTasks;
    if (!file || !fs6.existsSync(file)) return [];
    try {
      const stat = fs6.lstatSync(file);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || fs6.realpathSync(file) !== file) return [];
      const data = JSON.parse(fs6.readFileSync(file, "utf8"));
      if (data?.version !== 1 || !Array.isArray(data.tasks)) return [];
      return data.tasks.flatMap((task) => {
        if (typeof task.taskId !== "string" || !/^task-[a-f0-9-]+$/u.test(task.taskId) || !task.archivedAt || !task.mergedInto || !Array.isArray(task.decisions) || selectedTask && selectedTask !== task.taskId && selectedTask !== task.gateId) return [];
        const lines = task.decisions.filter((d) => typeof d === "string" && !/[\r\n]/u.test(d) && d !== "[redacted]");
        return [{ taskId: task.taskId, raw: "## Decisions\n" + lines.map((d) => "- " + d).join("\n") }];
      });
    } catch {
      return [];
    }
  }
  // Mirror Usage's expansion threshold. Never adopt an external suggestion or persist it as knowledge.
  usageTrial(taskId, forDisplay = false) {
    if (!taskId || process.env.CRAFT_CTX_AUTO_LEARN === "off" || process.env.CRAFT_CTX_USAGE_ADVICE === "off") return;
    const report = taskSignals(this.repoRoot, taskId, { recentExpansionsOnly: true });
    const { counts, source } = report.signals.compression;
    if (report.incomplete || source !== "trace" || !counts || !(counts.expansions >= 2) || forDisplay && counts.advised) return;
    return {
      advisory: true,
      strategy: "retain_more_context",
      expansions: counts.expansions,
      expandedChars: counts.expandedChars,
      stage: "trial"
    };
  }
  reconcile(taskId) {
    const capture = this.capturePending(taskId);
    const { entries } = this.loadAllActive();
    const blockedBy = this.sourceCheck(entries);
    let direct = 0;
    let derived = 0;
    for (const entry of entries) {
      const issue = blockedBy(entry);
      if (issue === entry.id) direct++;
      else if (issue) derived++;
    }
    return { capture, direct, derived, optimization: this.usageTrial(taskId) };
  }
  handoffPath() {
    return path6.join(this.repoRoot, ".tmp", "craft", "super-code-handoff", "handoff.md");
  }
  capturePending(taskId) {
    if (process.env.CRAFT_CTX_AUTO_LEARN === "off") return "disabled";
    const dir = this.runtimeTmpDir();
    const target = path6.dirname(this.sessionReceiptPath(taskId));
    const inputs = [
      ...this.sharedTasks ? [this.sharedTasks] : [],
      path6.join(target, "diagnose-ledger.json"),
      path6.join(dir, "ctx-drafts.jsonl"),
      path6.join(dir, "ctx-corrections.jsonl"),
      this.handoffPath()
    ];
    if (taskId) inputs.push(path6.join(target, "verify-last.json"));
    const files = inputs.map((file) => fs6.lstatSync(file, { throwIfNoEntry: false }));
    if (!files.some(Boolean)) return "empty";
    if (files.some((f) => f && (!f.isFile() || f.size > 256 * 1024))) {
      const receipt = files.at(-1);
      if (taskId && receipt?.isFile() && receipt.size <= 256 * 1024) {
        this.withWriter(() => this.learn(taskId, false));
        return "feedback-only";
      }
      return "unavailable";
    }
    const cursor = path6.join(target, "ctx-capture.json");
    const key = hashNormalizedText(JSON.stringify([
      process.env.CRAFT_CTX_AUTO_PROMOTE,
      files.map((f) => f && [f.ino, f.size, f.ctimeMs, f.mtimeMs])
    ]));
    const stat = fs6.lstatSync(cursor, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.size < 256 && fs6.readFileSync(cursor, "utf8") === JSON.stringify(key) && fs6.existsSync(this.distillStatePath())) return "unchanged";
    return this.withWriter(() => {
      const trial = this.learn(taskId);
      atomicWriteFileSync(cursor, JSON.stringify(key));
      return trial ? "trial" : "processed";
    });
  }
  // A draft alone is not evidence. Only one matching task-bound recovery may enter project trial.
  learn(taskId, includeDrafts = true) {
    const candidates = includeDrafts ? this.distill(void 0, taskId).candidates : [];
    if (!taskId) return;
    const receipt = path6.join(path6.dirname(this.sessionReceiptPath(taskId)), "verify-last.json");
    const stat = fs6.lstatSync(receipt, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 256 * 1024) return;
    const check = JSON.parse(fs6.readFileSync(receipt, "utf8"));
    if (check.taskId !== taskId) return;
    if (check.ctxUseId) this.feedbackFromVerify(void 0, void 0, { taskId });
    if (process.env.CRAFT_CTX_AUTO_PROMOTE === "off") return;
    const evidenceId = verifiedRunId(check);
    if (!evidenceId) return;
    const command = checkKey(check.testCommands);
    if (!command || !check.recoveredFromFailure || !this.projectDir) return;
    const matches = candidates.filter((c) => c.source === "verify_draft" && c.trustState === "trial" && c.conflictIds.length === 0 && c.evidenceRefs.length === 1 && c.evidenceRefs[0].taskId === taskId && c.evidenceRefs[0].recordedAt === check.at);
    if (matches.length !== 1) return;
    const [candidate] = matches;
    if (candidate.verification !== check.testCommands[0]) return;
    const failure = candidate.targetPath && candidate.scenarioKey !== "unknown_error" ? recurrenceKey(candidate.targetPath, candidate.tags[0], candidate.summary) : "unattributed";
    const guidance = (/* @__PURE__ */ new Map([
      ["AssertionError", "\u65AD\u8A00\u5931\u8D25\u65F6\u4FDD\u7559\u5B9E\u9645\u503C\u4E0E\u9884\u671F\u503C\uFF0C\u4FEE\u590D\u540E\u91CD\u8DD1\u539F\u65AD\u8A00\u5E76\u68C0\u67E5\u8FB9\u754C\u8F93\u5165"],
      ["TypeError", "\u7C7B\u578B\u9519\u8BEF\u65F6\u4FDD\u7559\u89E6\u53D1\u8F93\u5165\uFF0C\u4FEE\u590D\u540E\u7528\u540C\u4E00\u5165\u53E3\u9A8C\u8BC1\u7C7B\u578B\u548C\u7A7A\u503C\u8FB9\u754C"],
      ["ReferenceError", "\u5F15\u7528\u9519\u8BEF\u65F6\u4FDD\u7559\u539F\u52A0\u8F7D\u987A\u5E8F\uFF0C\u518D\u4ECE\u5E72\u51C0\u8FDB\u7A0B\u9A8C\u8BC1\u4F9D\u8D56\u521D\u59CB\u5316"]
    ])).get(candidate.tags[0]);
    const summary = `\u56DE\u5F52\u9A8C\u8BC1\u5DF2\u4ECE\u5931\u8D25\u6062\u590D\uFF0C\u590D\u7528\u524D\u8BF7\u6838\u5BF9\u89E6\u53D1\u6761\u4EF6\uFF08${candidate.candidateId}\uFF09`;
    if (this.isTombstoned(this.readAllTombstones(), void 0, summary)) return;
    const result = this.persistVerified({
      member: "experience",
      concept: "procedure",
      scopeTier: "local",
      scopeTag: this.defaultRepoScope,
      trustState: "trial",
      verified: true,
      taskId,
      evidenceId,
      summary,
      tags: ["\u56DE\u5F52\u9A8C\u8BC1"],
      scenarioKey: `recovery:${command}:${failure}`,
      sourceSummary: candidate.candidateId,
      sections: {
        conclusion: guidance ?? "\u4FDD\u7559\u5931\u8D25\u6837\u672C\uFF0C\u4F7F\u7528\u76F8\u540C\u6D4B\u8BD5\u5165\u53E3\u590D\u6838\u4FEE\u590D",
        boundary: "\u672C\u9879\u76EE\u540C\u4E00\u56DE\u5F52\u573A\u666F",
        verification: "\u72EC\u7ACB\u4EFB\u52A1\u91C7\u7528\u540E\u590D\u9A8C"
      }
    });
    if (!result.entry) return;
    const state = this.readDistillState();
    state.promotedIds[candidate.candidateId] = result.entry.id;
    delete state.candidates[candidate.candidateId];
    this.writeDistillState(state);
    return result.entry;
  }
  distill(nowIso = (/* @__PURE__ */ new Date()).toISOString(), selectedTask) {
    const repoScope = this.defaultRepoScope;
    const tombstones = this.readAllTombstones();
    const state = this.readDistillState();
    const rejectedSet = new Set(state.rejectedIds);
    const candidatesById = /* @__PURE__ */ new Map();
    let skippedTombstoned = 0;
    for (const [cid, existing] of Object.entries(state.candidates)) {
      if (rejectedSet.has(cid) || state.promotedIds[cid]) continue;
      if (this.isTombstoned(tombstones, void 0, existing.summary, existing.conclusion)) {
        skippedTombstoned += 1;
        continue;
      }
      candidatesById.set(cid, existing);
    }
    const upsertCandidate = (cand, sourceFingerprint) => {
      if (this.isTombstoned(tombstones, void 0, cand.summary, cand.conclusion)) {
        skippedTombstoned += 1;
        return;
      }
      if (rejectedSet.has(cand.candidateId) || state.promotedIds[cand.candidateId]) return;
      const existing = candidatesById.get(cand.candidateId);
      const alreadySeenFp = Boolean(state.seenFingerprints[sourceFingerprint]);
      state.seenFingerprints[sourceFingerprint] = cand.candidateId;
      const mergedEvidence = [...existing?.evidenceRefs ?? []];
      if (!alreadySeenFp || !existing) {
        for (const ev of cand.evidenceRefs) {
          const dup = mergedEvidence.some(
            (e) => ev.taskId && e.taskId === ev.taskId || e.evidenceId === ev.evidenceId
          );
          if (!dup) mergedEvidence.push(ev);
        }
      }
      const subject = cand.tags[0] ?? cand.scopeTag;
      const conflictIds = this.detectCandidateConflicts(cand.summary, cand.conclusion, cand.concept, subject);
      candidatesById.set(cand.candidateId, {
        ...cand,
        ...assessDistillCandidate({ source: cand.source, detail: cand.detail }),
        evidenceRefs: mergedEvidence,
        evidenceCount: distinctTaskEvidenceCount(mergedEvidence),
        conflictIds
      });
    };
    for (const draft of this.readPendingDrafts()) {
      if (selectedTask && draft.taskId && draft.taskId !== selectedTask) continue;
      const safeSummary = sanitizeNoteText(draft.headline).replace(/"/gu, "'").trim().slice(0, 100);
      if (!safeSummary) continue;
      const isCorrection = draft.source === "user_correction";
      const retrospective = draft.source === "retrospective";
      const origin = isCorrection ? "user_correction" : "verify_draft";
      const source = retrospective ? "retrospective" : origin;
      const keySeed = `${source}|${draft.errorType.toLowerCase()}|${safeSummary.toLowerCase()}`;
      const candidateId = makeShortId("cand", keySeed);
      const evidenceId = draft.evidenceId ?? makeShortId("ev", `${source}|${draft.file}|${draft.command}|${draft.at}|${safeSummary}`);
      const fp = hashNormalizedText(`${source}|${draft.taskId ?? ""}|${evidenceId}|${safeSummary}`);
      const initialTrust = draft.command || draft.evidenceId || draft.strikes >= 1 ? "trial" : "draft";
      upsertCandidate(
        {
          candidateId,
          source,
          member: isCorrection ? "memory" : "experience",
          concept: isCorrection ? "preference" : "procedure",
          trustState: isCorrection || retrospective ? "candidate" : initialTrust,
          summary: safeSummary,
          conclusion: safeSummary,
          boundary: draft.file || repoScope,
          verification: draft.command || "craft-verify FAIL->PASS",
          detail: `${draft.file} [${draft.errorType}] (cmd: ${draft.command})`,
          targetScope: "local",
          scopeTag: repoScope,
          tags: [draft.errorType],
          scenarioKey: draft.errorType,
          ...!retrospective && draft.file && draft.file !== "unknown" ? { targetPath: draft.file } : {},
          evidenceRefs: [{
            evidenceId,
            ...draft.taskId ? { taskId: draft.taskId } : {},
            ...retrospective ? {} : { kind: isCorrection ? "user_confirmed" : "fail_to_pass" },
            summary: draft.command || "verify recovery",
            recordedAt: draft.at || nowIso
          }],
          missingConditions: [],
          suggestedCommand: `craft-ctx promote --candidate ${candidateId} --scope local --conclusion "<root-cause & fix>"`
        },
        fp
      );
    }
    const handoffPath = this.handoffPath();
    const handoffs = this.archivedDecisions(selectedTask);
    const archiveIds = new Set(handoffs.map((h) => h.taskId));
    if (fs6.existsSync(handoffPath)) handoffs.push({ raw: fs6.readFileSync(handoffPath, "utf8") });
    for (const { raw, taskId: archiveTask } of handoffs) {
      const sectionRe = /^##\s+(?:Decided|Decisions)\s*\r?\n([\s\S]*?)(?=\r?\n##\s+|$)/gimu;
      let match;
      while ((match = sectionRe.exec(raw)) !== null) {
        const section = match[1];
        for (const line of section.split(/\r?\n/u)) {
          const item = line.replace(/^\s*[-*]\s+/u, "").trim();
          if (item.length < 8 || /^[(（].*[)）]$/u.test(item)) continue;
          const safeSummary = sanitizeNoteText(item).replace(/"/gu, "'").trim().slice(0, 100);
          const normItem = safeSummary.toLowerCase().replace(/\s+/gu, " ");
          const candidateId = makeShortId("cand", `handoff_decision|${normItem}`);
          const fp = hashNormalizedText(`handoff_decision|${archiveTask ?? ""}|${normItem}`);
          upsertCandidate(
            {
              candidateId,
              source: "handoff_decision",
              member: "knowledge",
              concept: "decision",
              trustState: "draft",
              summary: safeSummary,
              conclusion: safeSummary,
              boundary: repoScope,
              verification: "pending decision confirmation",
              ...archiveTask ? { fromArchive: true } : {},
              detail: archiveTask ? "archived task decision (unconfirmed draft)" : "from active handoff ## Decided/Decisions (unconfirmed draft)",
              targetScope: "local",
              scopeTag: repoScope,
              tags: ["decision"],
              evidenceRefs: [{
                evidenceId: makeShortId("ev", `handoff|${archiveTask ?? ""}|${normItem}`),
                ...archiveTask ? { taskId: archiveTask } : {},
                kind: archiveTask ? "legacy" : "user_confirmed",
                summary: "handoff decision draft",
                recordedAt: nowIso
              }],
              missingConditions: ["confirm_decision"],
              suggestedCommand: `craft-ctx promote --candidate ${candidateId} --scope local`
            },
            fp
          );
        }
      }
    }
    if (selectedTask && !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(selectedTask)) throw new Error("Invalid task");
    const primaryLedger = path6.join(this.runtimeTmpDir(), ...selectedTask ? ["tasks", selectedTask] : [], "diagnose-ledger.json");
    const legacyLedger = path6.join(this.repoRoot, ".craft", "tmp", ...selectedTask ? ["tasks", selectedTask] : [], "diagnose-ledger.json");
    const ledgerPath = fs6.existsSync(primaryLedger) ? primaryLedger : legacyLedger;
    if (fs6.existsSync(ledgerPath)) {
      try {
        const parsed = JSON.parse(fs6.readFileSync(ledgerPath, "utf8"));
        const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.hypotheses) ? parsed.hypotheses : [];
        for (const rawItem of list) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const h = rawItem;
          if (h.status !== "confirmed" && h.confirmed !== true) continue;
          const rawText = String(h.text ?? h.conclusion ?? h.summary ?? "").trim();
          if (!rawText) continue;
          const safeSummary = sanitizeNoteText(rawText).replace(/"/gu, "'").slice(0, 100);
          const normText = safeSummary.toLowerCase().replace(/\s+/gu, " ");
          const candidateId = makeShortId("cand", `diagnose_root_cause|${normText}`);
          const taskId = typeof h.taskId === "string" ? h.taskId : void 0;
          const evText = String(h.evidence ?? h.verification ?? "diagnose hypothesis confirmed");
          const evidenceId = typeof h.id === "string" ? `diag_${h.id}` : makeShortId("ev", `diag|${normText}`);
          const fp = hashNormalizedText(`diagnose_root_cause|${taskId ?? ""}|${evidenceId}|${normText}`);
          const errorSig = typeof h.errorSig === "string" ? h.errorSig : "diagnose";
          upsertCandidate(
            {
              candidateId,
              source: "diagnose_root_cause",
              member: "experience",
              concept: "procedure",
              trustState: "trial",
              summary: safeSummary,
              conclusion: safeSummary,
              boundary: typeof h.file === "string" ? h.file : repoScope,
              verification: sanitizeNoteText(evText),
              detail: `confirmed diagnose root cause (${evidenceId})`,
              targetScope: "local",
              scopeTag: repoScope,
              tags: [errorSig, "diagnose"],
              scenarioKey: errorSig,
              ...typeof h.file === "string" ? { targetPath: h.file } : {},
              evidenceRefs: [{
                evidenceId,
                ...taskId ? { taskId } : {},
                kind: "fail_to_pass",
                summary: sanitizeNoteText(evText),
                recordedAt: typeof h.updatedAt === "string" ? h.updatedAt : nowIso
              }],
              missingConditions: [],
              suggestedCommand: `craft-ctx promote --candidate ${candidateId} --scope local`
            },
            fp
          );
        }
      } catch {
      }
    }
    const primaryCorr = path6.join(this.runtimeTmpDir(), "ctx-corrections.jsonl");
    const legacyCorr = path6.join(this.repoRoot, ".craft", "tmp", "ctx-corrections.jsonl");
    const correctionsPath = fs6.existsSync(primaryCorr) ? primaryCorr : legacyCorr;
    if (fs6.existsSync(correctionsPath)) {
      for (const line of fs6.readFileSync(correctionsPath, "utf8").split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const item = JSON.parse(trimmed);
          const rawSummary = String(item.summary ?? item.conclusion ?? "").trim();
          if (!rawSummary) continue;
          const safeSummary = sanitizeNoteText(rawSummary).replace(/"/gu, "'").slice(0, 100);
          const norm = safeSummary.toLowerCase().replace(/\s+/gu, " ");
          const candidateId = makeShortId("cand", `user_correction|${norm}`);
          const taskId = typeof item.taskId === "string" ? item.taskId : void 0;
          const evidenceId = typeof item.evidenceId === "string" ? item.evidenceId : makeShortId("ev", `corr|${norm}`);
          const fp = hashNormalizedText(`user_correction|${taskId ?? ""}|${evidenceId}|${norm}`);
          const member = VALID_MEMBERS.has(item.member) ? item.member : "memory";
          const concept = isConceptKind(String(item.concept ?? "")) ? item.concept : "preference";
          upsertCandidate(
            {
              candidateId,
              source: "user_correction",
              member,
              concept,
              trustState: "candidate",
              summary: safeSummary,
              conclusion: sanitizeNoteText(String(item.conclusion ?? safeSummary)),
              boundary: sanitizeNoteText(String(item.boundary ?? repoScope)),
              verification: "\u7528\u6237\u660E\u786E\u7EA0\u6B63",
              detail: "from user correction draft",
              targetScope: "local",
              scopeTag: typeof item.scopeTag === "string" ? item.scopeTag : repoScope,
              tags: ["correction"],
              evidenceRefs: [{
                evidenceId,
                ...taskId ? { taskId } : {},
                kind: "user_confirmed",
                summary: "user correction",
                recordedAt: typeof item.at === "string" ? item.at : nowIso
              }],
              missingConditions: [],
              suggestedCommand: `craft-ctx promote --candidate ${candidateId} --scope local`
            },
            fp
          );
        } catch {
        }
      }
    }
    const candidates = [...candidatesById.values()];
    state.candidates = Object.fromEntries(candidates.map((c) => [c.candidateId, c]));
    this.writeDistillState(state);
    const visible = selectedTask ? candidates.filter((c) => !c.fromArchive || c.evidenceRefs.some((e) => e.taskId && archiveIds.has(e.taskId))) : candidates;
    return { count: visible.length, candidates: visible, skippedTombstoned };
  }
  /**
   * Promote a distilled candidate (by stable `candidateId`, NEVER numeric index)
   * or an existing entry (by `entryId`, e.g. `trial` -> `active` or `local` -> `team`).
   * Enforces independent-task evidence dedup, conflict pause, and explicit `--confirm-share`
   * for `team` or `global` scope.
   */
  promote(input) {
    const nowIso = input.nowIso ?? (/* @__PURE__ */ new Date()).toISOString();
    if (input.candidateId !== void 0 && /^\d+$/u.test(input.candidateId.trim())) {
      return {
        ok: false,
        status: "rejected",
        message: "promote requires a stable candidateId (cand_...) or --id <entryId>; numeric list index promotion is forbidden"
      };
    }
    if (input.candidateId) {
      this.distill(nowIso);
      const state = this.readDistillState();
      const cand = state.candidates[input.candidateId];
      if (!cand) {
        return { ok: false, status: "rejected", message: `candidate not found: ${input.candidateId}` };
      }
      const targetScope2 = input.scopeTier ?? cand.targetScope;
      if ((targetScope2 === "team" || targetScope2 === "global") && input.confirmShare !== true) {
        return {
          ok: false,
          status: "confirmation_required",
          missingConditions: ["confirm_share"],
          message: `promoting to ${targetScope2} scope requires explicit --confirm-share authorization`
        };
      }
      if (cand.conflictIds.length > 0 && input.action !== "supersede") {
        for (const cid of cand.conflictIds) {
          const found2 = this.findEntryAcrossTiers(cid);
          if (found2 && found2.entry.trustState !== "paused") {
            found2.entries[found2.index] = { ...found2.entry, trustState: "paused", updatedAt: nowIso };
            this.writeTierEntries(found2.tier, found2.entries);
          }
        }
        return {
          ok: false,
          status: "conflict_paused",
          conflictIds: cand.conflictIds,
          message: `promotion paused due to conflict with existing entry (${cand.conflictIds.join(",")}); resolve via --action supersede --target <id>`
        };
      }
      const conclusion = input.conclusion?.trim() || cand.conclusion;
      const boundary = input.boundary?.trim() || cand.boundary;
      const verification = input.verification?.trim() || cand.verification;
      const evRefs = [...cand.evidenceRefs];
      if (input.evidenceId && !evRefs.some((e) => e.evidenceId === input.evidenceId)) {
        evRefs.push({
          evidenceId: input.evidenceId,
          ...input.taskId ? { taskId: input.taskId } : {},
          kind: "verify",
          recordedAt: nowIso
        });
      }
      const distinctEvidence = distinctTaskEvidenceCount(evRefs);
      const trustState = cand.member === "experience" ? distinctEvidence >= 2 ? "active" : "trial" : "active";
      const upsertRes = this.persistVerified({
        member: cand.member,
        concept: cand.concept,
        scopeTier: targetScope2,
        confirmShare: input.confirmShare,
        scopeTag: cand.scopeTag,
        tags: cand.tags,
        summary: cand.summary,
        sections: { conclusion, boundary, verification },
        verified: true,
        trustState,
        sourceSummary: `distilled from ${cand.source} (${cand.candidateId})`,
        evidenceId: evRefs[0]?.evidenceId,
        taskId: input.taskId ?? evRefs[0]?.taskId,
        expectedRevision: input.expectedRevision,
        action: input.action ?? "create",
        targetId: input.targetId,
        targetPath: cand.targetPath,
        scenarioKey: cand.scenarioKey,
        forceNew: input.action === void 0,
        nowIso
      });
      if (!upsertRes.ok || !upsertRes.entry) {
        return {
          ok: false,
          status: upsertRes.status === "revision_conflict" ? "revision_conflict" : "rejected",
          message: upsertRes.message
        };
      }
      if (evRefs.length > 1) {
        const found2 = this.findEntryAcrossTiers(upsertRes.entry.id);
        if (found2) {
          found2.entries[found2.index] = { ...found2.entry, evidenceRefs: evRefs };
          this.writeTierEntries(found2.tier, found2.entries);
        }
      }
      state.promotedIds[cand.candidateId] = upsertRes.entry.id;
      delete state.candidates[cand.candidateId];
      this.writeDistillState(state);
      return {
        ok: true,
        status: "promoted",
        entry: upsertRes.entry,
        message: `PROMOTED | ${cand.candidateId} -> ${upsertRes.entry.id}@r${upsertRes.entry.revision ?? 1} [${targetScope2}:${trustState}]`
      };
    }
    if (!input.entryId) {
      return { ok: false, status: "rejected", message: "promote requires --candidate <candidateId> or --id <entryId>" };
    }
    const found = this.findEntryAcrossTiers(input.entryId);
    if (!found) {
      return { ok: false, status: "rejected", message: `note not found: ${input.entryId}` };
    }
    const current = normalizeEntry(found.entry);
    const currentRev = current.revision ?? 1;
    if (input.expectedRevision !== void 0 && currentRev !== input.expectedRevision) {
      return {
        ok: false,
        status: "revision_conflict",
        entry: current,
        message: `revision conflict on ${current.id}: expected r${input.expectedRevision}, actual r${currentRev}; please re-read before retrying`
      };
    }
    if (current.sourceSummary === portableSource && current.trustState === "paused") {
      return { ok: false, status: "rejected", message: "Use recheck and revalidate in two independent projects" };
    }
    const targetScope = input.scopeTier ?? found.tier;
    if (targetScope !== found.tier && (targetScope === "team" || targetScope === "global") && input.confirmShare !== true) {
      return {
        ok: false,
        status: "confirmation_required",
        missingConditions: ["confirm_share"],
        message: `expanding ${current.id} to ${targetScope} scope requires explicit --confirm-share authorization`
      };
    }
    const evidenceCount = distinctTaskEvidenceCount(current.evidenceRefs);
    if (current.member === "experience" && current.trustState === "trial" && evidenceCount < 2) {
      return {
        ok: false,
        status: "insufficient_evidence",
        missingConditions: ["independent_task_reuse_evidence"],
        message: `cannot promote trial experience ${current.id} to active: requires >= 2 independent task evidences (current=${evidenceCount})`
      };
    }
    const body = this.readBody(current);
    const alreadyPromoted = targetScope === found.tier && current.trustState === "active" && this.readLocalEvents().some((e) => e.entryId === current.id && e.revision === currentRev && e.action === "promote");
    const nextRev = alreadyPromoted ? currentRev : currentRev + 1;
    const regressionCaseDraft = current.member === "experience" ? {
      entryId: current.id,
      revision: nextRev,
      triggerCondition: current.scenarioKey || current.tags.join(",") || current.scopeTag,
      positiveCase: `Verify conclusion holds within boundary: ${current.summary}`,
      negativeCase: current.counterExamples?.[0]?.text ?? "Verify scope outside boundary is not falsely matched",
      rollbackMethod: `craft-ctx revoke --id ${current.id} or craft-ctx upsert --action update --target ${current.id} --expected-revision ${nextRev}`
    } : void 0;
    if (alreadyPromoted) return { ok: true, status: "promoted", entry: current, regressionCaseDraft, message: "Already promoted" };
    if (targetScope !== found.tier) {
      const conclusionMatch = /^做法结论[：:]\s*(.+)$/mu.exec(body);
      const boundaryMatch = /^触发边界[：:]\s*(.+)$/mu.exec(body);
      const verifyMatch = /^验证方式[：:]\s*(.+)$/mu.exec(body);
      const created = this.persistVerified({
        member: current.member,
        concept: current.concept,
        scopeTier: targetScope,
        confirmShare: input.confirmShare,
        scopeTag: current.scopeTag,
        tags: current.tags,
        summary: current.summary,
        sections: {
          conclusion: input.conclusion ?? conclusionMatch?.[1] ?? current.summary,
          boundary: input.boundary ?? boundaryMatch?.[1] ?? current.scopeTag,
          verification: input.verification ?? verifyMatch?.[1] ?? "independent task verified"
        },
        verified: true,
        trustState: "active",
        sourceSummary: `promoted from ${current.scopeTier}:${current.id}@r${currentRev}`,
        relations: [{ kind: "derives_from", targetId: current.id }],
        scenarioKey: current.scenarioKey,
        targetPath: current.targetPath,
        forceNew: true,
        nowIso
      });
      if (!created.ok || !created.entry) {
        return { ok: false, status: "rejected", message: created.message };
      }
      return {
        ok: true,
        status: "promoted",
        entry: created.entry,
        ...regressionCaseDraft ? { regressionCaseDraft } : {},
        message: `PROMOTED | ${current.id} -> ${created.entry.id}@r1 [${targetScope}:active]`
      };
    }
    const promoted = normalizeEntry({
      ...current,
      revision: nextRev,
      verified: true,
      status: "active",
      trustState: "active",
      needsVerification: false,
      updatedAt: nowIso
    });
    found.entries[found.index] = promoted;
    this.writeNoteFile(promoted, body);
    this.writeTierEntries(found.tier, found.entries);
    this.appendLocalEvent({
      eventId: makeShortId("evt", `promote|${promoted.id}|${nextRev}|${nowIso}`),
      type: "revision",
      at: nowIso,
      entryId: promoted.id,
      revision: nextRev,
      action: "promote",
      summary: promoted.summary,
      ...input.taskId ? { taskId: input.taskId } : {},
      ...input.evidenceId ? { evidenceId: input.evidenceId } : {}
    });
    return {
      ok: true,
      status: "promoted",
      entry: promoted,
      ...regressionCaseDraft ? { regressionCaseDraft } : {},
      message: `PROMOTED | ${promoted.id}@r${nextRev} [${found.tier}:active]`
    };
  }
  /** Run read-only Knowledge/Ontology consistency diagnostics across active entries (summary + conclusion body). */
  checkConsistency() {
    const active = this.loadAllActive({ includeStale: false, includeDrafts: false }).entries;
    const allInclStale = this.loadAllActive({ includeStale: true, includeDrafts: false }).entries;
    const staleCount = allInclStale.length - active.length;
    const records = [];
    for (const entry of active) {
      const subject = entry.tags[0] ?? entry.scopeTag;
      records.push({ id: entry.id, concept_kind: entry.concept, statement: entry.summary, subject });
      const conclusion = extractConclusionLine(this.readBody(entry));
      if (conclusion && conclusion.toLowerCase() !== entry.summary.trim().toLowerCase()) {
        records.push({ id: entry.id, concept_kind: entry.concept, statement: conclusion, subject });
      }
    }
    const rawIssues = checkConceptConsistency(records);
    const issues = rawIssues.map((issue) => ({ ...issue, recordIds: [...new Set(issue.recordIds)] })).filter((issue) => issue.recordIds.length > 1);
    return { ok: issues.length === 0, activeCount: active.length, staleCount, issues };
  }
};
function formatSearchResults(res) {
  const lines = [];
  if (res.note) lines.push(`NOTE | ${res.note}`);
  if (res.items.length === 0) {
    lines.push("(no relevant context notes recalled for this query/scope; verify current code directly)");
    return lines.join("\n");
  }
  for (const item of res.items) {
    const e = item.entry;
    const reasonTag = item.hitReason.length > 0 ? `, via=${item.hitReason.join("+")}` : "";
    const stateTag = e.trustState && e.trustState !== "active" ? `, state=${e.trustState}` : "";
    lines.push(formatPipeLine(
      `${e.id}@r${e.revision ?? 1} [${e.scopeTier}:${e.scopeTag}]`,
      `${e.member}/${e.concept}`,
      `${e.summary} (score=${item.score}, verified=${e.verified}${stateTag}${reasonTag})`
    ));
    lines.push(item.body);
  }
  return lines.join("\n");
}

// craft-context/host-memory-sync.ts
import { createHash as createHash9 } from "node:crypto";
import fs7 from "node:fs";
import os4 from "node:os";
import path7 from "node:path";
var HOT_CODEX_SECTIONS = /* @__PURE__ */ new Set(["user profile", "user preferences", "general tips"]);
function redactText(raw) {
  const sanitizer = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`);
  return sanitizer.text(raw).trim();
}
function sha256(text2) {
  return createHash9("sha256").update(text2).digest("hex");
}
function syncStatePath(options = {}) {
  return path7.join(resolveCraftDataRoot(options), "runtime", "host-memory-sync.json");
}
function readHostSyncState(options = {}) {
  const file = syncStatePath(options);
  if (!fs7.existsSync(file)) {
    return { schema: "craft.host-sync.v1", syncedAt: "", files: {}, hotItems: [], sessionArchives: [] };
  }
  try {
    const parsed = JSON.parse(fs7.readFileSync(file, "utf8"));
    return {
      schema: "craft.host-sync.v1",
      syncedAt: typeof parsed.syncedAt === "string" ? parsed.syncedAt : "",
      files: parsed.files && typeof parsed.files === "object" ? parsed.files : {},
      hotItems: Array.isArray(parsed.hotItems) ? parsed.hotItems : [],
      sessionArchives: Array.isArray(parsed.sessionArchives) ? parsed.sessionArchives : []
    };
  } catch {
    return { schema: "craft.host-sync.v1", syncedAt: "", files: {}, hotItems: [], sessionArchives: [] };
  }
}
function writeAtomic(filePath, content) {
  fs7.mkdirSync(path7.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs7.writeFileSync(tmp, content, { encoding: "utf8", mode: 384 });
  fs7.renameSync(tmp, filePath);
}
function parseMarkdownSections(text2) {
  const sections = [];
  let heading = "";
  let buf = [];
  for (const line of text2.split(/\r?\n/u)) {
    const m = line.match(/^##\s+(.+)$/u);
    if (m) {
      if (heading && buf.join("\n").trim()) sections.push({ heading, body: buf.join("\n").trim() });
      heading = m[1].trim();
      buf = [];
    } else if (heading) {
      buf.push(line);
    }
  }
  if (heading && buf.join("\n").trim()) sections.push({ heading, body: buf.join("\n").trim() });
  return sections;
}
function decodeClaudeProjectDir(encoded) {
  if (!encoded.startsWith("-")) return null;
  const segments = encoded.slice(1).split("-").filter(Boolean);
  let cur = "/";
  let i = 0;
  while (i < segments.length) {
    let matched = false;
    for (let end = segments.length; end > i; end -= 1) {
      const candidate = path7.join(cur, segments.slice(i, end).join("-"));
      if (fs7.existsSync(candidate)) {
        cur = candidate;
        i = end;
        matched = true;
        break;
      }
    }
    if (!matched) return null;
  }
  return fs7.existsSync(cur) ? cur : null;
}
function parseCodexRolloutSummary(filePath, raw, options) {
  const lines = raw.split(/\r?\n/u);
  let threadId = "";
  let updatedAt = "";
  let cwd = "";
  let bodyStart = 0;
  for (let i = 0; i < Math.min(lines.length, 15); i += 1) {
    const line = lines[i].trim();
    if (line.startsWith("thread_id:")) {
      threadId = line.slice("thread_id:".length).trim();
      bodyStart = i + 1;
    } else if (line.startsWith("updated_at:")) {
      updatedAt = line.slice("updated_at:".length).trim();
      bodyStart = i + 1;
    } else if (line.startsWith("cwd:")) {
      cwd = line.slice("cwd:".length).trim();
      bodyStart = i + 1;
    } else if (line.startsWith("rollout_path:")) {
      bodyStart = i + 1;
    }
  }
  const stem = path7.basename(filePath, ".md");
  const title = stem.replace(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[A-Za-z0-9]+-/u, "").replace(/_/gu, " ").trim() || stem;
  const body = redactText(lines.slice(bodyStart).join("\n")).slice(0, 900);
  const anchor = cwd && fs7.existsSync(cwd) ? resolveProjectAnchor(cwd, options) : null;
  const projectSlug = anchor && anchor.kind !== "ephemeral" ? anchor.slug : null;
  return {
    id: `codex-session-${sha256(filePath).slice(0, 12)}`,
    sourceHost: "codex",
    threadId,
    cwd,
    projectSlug,
    title,
    excerpt: body,
    sourceFile: filePath,
    updatedAt: updatedAt || (/* @__PURE__ */ new Date()).toISOString()
  };
}
function syncHostMemories(options = {}) {
  const homeDir = options.homeDir || os4.homedir();
  const dataRoot = resolveCraftDataRoot({ dataDir: options.dataDir, homeDir });
  const sources = new Set(options.sources && options.sources.length ? options.sources : ["codex", "claude"]);
  const codexDir = options.codexDir || path7.join(homeDir, ".codex", "memories_v2");
  const claudeProjectsDir = options.claudeProjectsDir || path7.join(homeDir, ".claude", "projects");
  const state = readHostSyncState({ dataDir: dataRoot, homeDir });
  const hotById = new Map(state.hotItems.map((item) => [item.id, item]));
  const archiveById = new Map(state.sessionArchives.map((item) => [item.id, item]));
  const nextFiles = { ...state.files };
  let updatedHot = 0;
  let updatedCold = 0;
  let skipped = 0;
  const isUnchanged = (filePath, mtimeMs, digest3) => {
    const prev = nextFiles[filePath];
    return Boolean(prev && prev.mtimeMs === mtimeMs && prev.sha256 === digest3);
  };
  if (sources.has("codex") && fs7.existsSync(codexDir)) {
    const summaryPath = path7.join(codexDir, "memory_summary.md");
    if (fs7.existsSync(summaryPath)) {
      const st = fs7.statSync(summaryPath);
      const raw = fs7.readFileSync(summaryPath, "utf8");
      const digest3 = sha256(raw);
      if (isUnchanged(summaryPath, st.mtimeMs, digest3)) {
        skipped += 1;
      } else {
        const sections = parseMarkdownSections(raw).filter((s) => HOT_CODEX_SECTIONS.has(s.heading.toLowerCase()));
        const prefBlocks = [];
        for (const sec of sections) {
          const clean = redactText(sec.body).slice(0, 1500);
          if (!clean) continue;
          const id = `codex-global-${sec.heading.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`;
          hotById.set(id, {
            id,
            sourceHost: "codex",
            scope: "global",
            projectSlug: null,
            title: `Codex ${sec.heading}`,
            body: clean,
            sourceFile: summaryPath,
            updatedAt: new Date(st.mtimeMs).toISOString()
          });
          prefBlocks.push(`## ${sec.heading}

${clean}`);
          updatedHot += 1;
        }
        if (!options.dryRun && prefBlocks.length > 0) {
          writeAtomic(path7.join(dataRoot, "global", "preferences.md"), `# Preferences (Synced)

${prefBlocks.join("\n\n")}
`);
        }
        nextFiles[summaryPath] = { mtimeMs: st.mtimeMs, sha256: digest3 };
      }
    }
    const rolloutsDir = path7.join(codexDir, "rollout_summaries");
    if (fs7.existsSync(rolloutsDir)) {
      for (const name of fs7.readdirSync(rolloutsDir).filter((f) => f.endsWith(".md")).sort()) {
        const full = path7.join(rolloutsDir, name);
        let st;
        try {
          st = fs7.statSync(full);
        } catch {
          continue;
        }
        const prev = nextFiles[full];
        if (prev && prev.mtimeMs === st.mtimeMs) {
          skipped += 1;
          continue;
        }
        const raw = fs7.readFileSync(full, "utf8");
        const digest3 = sha256(raw);
        if (isUnchanged(full, st.mtimeMs, digest3)) {
          skipped += 1;
          continue;
        }
        const archive = parseCodexRolloutSummary(full, raw, { dataDir: dataRoot, homeDir });
        archiveById.set(archive.id, archive);
        nextFiles[full] = { mtimeMs: st.mtimeMs, sha256: digest3 };
        updatedCold += 1;
      }
    }
  }
  if (sources.has("claude") && fs7.existsSync(claudeProjectsDir)) {
    for (const dirEntry of fs7.readdirSync(claudeProjectsDir, { withFileTypes: true })) {
      if (!dirEntry.isDirectory()) continue;
      const memDir = path7.join(claudeProjectsDir, dirEntry.name, "memory");
      if (!fs7.existsSync(memDir)) continue;
      const decoded = decodeClaudeProjectDir(dirEntry.name);
      const anchor = decoded ? resolveProjectAnchor(decoded, { dataDir: dataRoot, homeDir }) : null;
      const formal = anchor && anchor.kind !== "ephemeral" ? anchor : null;
      for (const fileName of fs7.readdirSync(memDir).filter((f) => f.endsWith(".md")).sort()) {
        if (fileName === "MEMORY.md") continue;
        const full = path7.join(memDir, fileName);
        let st;
        try {
          st = fs7.statSync(full);
        } catch {
          continue;
        }
        const prev = nextFiles[full];
        if (prev && prev.mtimeMs === st.mtimeMs) {
          skipped += 1;
          continue;
        }
        const raw = fs7.readFileSync(full, "utf8");
        const digest3 = sha256(raw);
        if (isUnchanged(full, st.mtimeMs, digest3)) {
          skipped += 1;
          continue;
        }
        const clean = redactText(raw).slice(0, 1500);
        if (!clean) continue;
        const id = `claude-${sha256(full).slice(0, 12)}`;
        const item = {
          id,
          sourceHost: "claude",
          scope: formal ? "project" : "global",
          projectSlug: formal ? formal.slug : null,
          title: path7.basename(fileName, ".md"),
          body: clean,
          sourceFile: full,
          updatedAt: new Date(st.mtimeMs).toISOString()
        };
        hotById.set(id, item);
        if (!options.dryRun) {
          const outDir = formal ? formal.knowledgeDir : path7.join(dataRoot, "global", "knowledge");
          if (formal) ensureProjectMeta(formal);
          writeAtomic(path7.join(outDir, `claude-${path7.basename(fileName)}`), `${clean}
`);
        }
        nextFiles[full] = { mtimeMs: st.mtimeMs, sha256: digest3 };
        updatedHot += 1;
      }
    }
  }
  const nextState = {
    schema: "craft.host-sync.v1",
    syncedAt: (/* @__PURE__ */ new Date()).toISOString(),
    files: nextFiles,
    hotItems: [...hotById.values()],
    sessionArchives: [...archiveById.values()]
  };
  if (!options.dryRun) {
    writeAtomic(syncStatePath({ dataDir: dataRoot, homeDir }), `${JSON.stringify(nextState, null, 2)}
`);
  }
  return {
    dataRoot,
    dryRun: options.dryRun === true,
    updatedHot,
    updatedCold,
    skipped,
    totalHot: nextState.hotItems.length,
    totalCold: nextState.sessionArchives.length
  };
}
function queryTokens(query) {
  const raw = String(query || "").toLowerCase();
  const ascii = raw.match(/[a-z0-9_./-]{2,}/gu) || [];
  const cjkRuns = raw.match(/[\u4e00-\u9fff]{2,}/gu) || [];
  const cjk = cjkRuns.flatMap((run) => {
    const grams = [run];
    for (let i = 0; i < run.length - 1; i += 1) grams.push(run.slice(i, i + 2));
    return grams;
  });
  return [.../* @__PURE__ */ new Set([...ascii, ...cjk])].slice(0, 24);
}
function scoreText(tokens, hay) {
  if (tokens.length === 0) return 0;
  const lower = hay.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}
function searchHostKnowledge(query, options = {}) {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];
  const state = readHostSyncState(options);
  if (state.hotItems.length === 0) return [];
  const anchor = options.cwd ? resolveProjectAnchor(options.cwd, options) : null;
  const allowedSlugs = /* @__PURE__ */ new Set();
  if (anchor && anchor.kind !== "ephemeral") {
    allowedSlugs.add(anchor.slug);
    if (anchor.parentWorkspaceSlug) allowedSlugs.add(anchor.parentWorkspaceSlug);
  }
  const host = String(options.currentHost || "").toLowerCase();
  const scored = [];
  for (const item of state.hotItems) {
    if (host && item.sourceHost === host) continue;
    if (item.scope === "project" && item.projectSlug && allowedSlugs.size > 0 && !allowedSlugs.has(item.projectSlug)) {
      continue;
    }
    const base = scoreText(tokens, `${item.title}
${item.body}`);
    if (base <= 0) continue;
    const boost = item.projectSlug && anchor?.slug === item.projectSlug ? 1.25 : 1;
    scored.push({ ...item, score: Number((base * boost).toFixed(3)) });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 3);
}
function searchSessionArchives(query, options = {}) {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return [];
  const state = readHostSyncState(options);
  const anchor = options.cwd ? resolveProjectAnchor(options.cwd, options) : null;
  const scored = [];
  for (const item of state.sessionArchives) {
    const base = scoreText(tokens, `${item.title}
${item.excerpt}
${item.cwd}`);
    if (base <= 0) continue;
    const boost = anchor && item.projectSlug && (item.projectSlug === anchor.slug || item.projectSlug === anchor.parentWorkspaceSlug) ? 1.2 : 1;
    scored.push({ ...item, score: Number((base * boost).toFixed(3)) });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 5);
}

// craft-context/cli.ts
var VALID_OUTCOMES = /* @__PURE__ */ new Set(["hit", "fail", "misleading", "unknown"]);
function runCraftCtx(argv, defaultRoot = process.cwd()) {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    return {
      exitCode: 0,
      output: "Usage: craft-ctx <profile|review|audit-docs|search|show|upsert|note|suggest|visibility|use|resolve-use|feedback|distill|promote|effect|history|revoke|forget|check|maintain|migrate|migrate-project|learn|reconcile|review-rule|recheck|health|conflicts|workflow|rebind|explain|export|backup|import|restore> [options]"
    };
  }
  let root = defaultRoot;
  let globalDir;
  let json = false;
  let limit;
  const scopeTags = [];
  let member = "experience";
  let kind = "procedure";
  let scopeTier;
  let scopeTag = "";
  let tags = [];
  let summary = "";
  let conclusion = "";
  let boundary = "";
  let verify = "";
  let verified = false;
  let draft = false;
  let trustState;
  let actionRaw;
  let targetId;
  let forceNew = false;
  let id = "";
  let useId = "";
  let candidateId = "";
  let rejectId = "";
  let eventId;
  let onlyIds;
  let fromSession = false;
  let fromVerify = false;
  let outcome = "hit";
  let staleDays;
  let dryRun = false;
  let apply = false;
  let fromDir = "";
  let targetPath;
  let branchRef;
  let worktreePath;
  let subjectType;
  let scenarioKey;
  let allProjects = false;
  let includeDrafts = false;
  let includeStale = false;
  let noSynonyms = false;
  let errorKey;
  let expiresAt;
  let alwaysTop = false;
  let expectedRevision;
  let revision;
  let sourceSummary;
  let evidenceId;
  let taskId = process.env.SC_TASK_ID;
  let recallId;
  let sessionId;
  let counterExample;
  let narrowBoundary;
  let confirmedByUser = false;
  let confirmShare = false;
  let includeHistory = false;
  let hostFilter = "";
  let resetFlag = false;
  const relations = [];
  let inputJson = "";
  const positional = [];
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = argv[++i] ?? "";
    else if (arg === "--global-dir") globalDir = argv[++i] ?? "";
    else if (arg === "--from") fromDir = argv[++i] ?? "";
    else if (arg === "--path") targetPath = argv[++i] ?? "";
    else if (arg === "--branch") branchRef = argv[++i] ?? "";
    else if (arg === "--worktree") worktreePath = argv[++i] ?? "";
    else if (arg === "--subject") subjectType = argv[++i] ?? "directory";
    else if (arg === "--scenario") scenarioKey = argv[++i] ?? "";
    else if (arg === "--history") includeHistory = true;
    else if (arg === "--host") hostFilter = argv[++i] ?? "";
    else if (arg === "--reset") resetFlag = true;
    else if (arg === "--show") {
    } else if (arg === "--json") json = true;
    else if (arg === "--limit") limit = Number(argv[++i]);
    else if (arg === "--scope-tag") {
      scopeTag = argv[++i] ?? "";
      scopeTags.push(scopeTag);
    } else if (arg === "--scope") scopeTier = argv[++i] ?? "local";
    else if (arg === "--member") member = argv[++i] ?? "experience";
    else if (arg === "--kind") kind = argv[++i] ?? "procedure";
    else if (arg === "--tags") tags = (argv[++i] ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    else if (arg === "--summary") summary = argv[++i] ?? "";
    else if (arg === "--conclusion") conclusion = argv[++i] ?? "";
    else if (arg === "--boundary") boundary = argv[++i] ?? "";
    else if (arg === "--verify") verify = argv[++i] ?? "";
    else if (arg === "--verified") verified = true;
    else if (arg === "--draft") draft = true;
    else if (arg === "--trust-state") trustState = argv[++i] ?? "";
    else if (arg === "--action") actionRaw = argv[++i] ?? "";
    else if (arg === "--target") targetId = argv[++i] ?? "";
    else if (arg === "--force-new") forceNew = true;
    else if (arg === "--id") id = argv[++i] ?? "";
    else if (arg === "--use-id") useId = argv[++i] ?? "";
    else if (arg === "--candidate" || arg === "--promote") candidateId = argv[++i] ?? "";
    else if (arg === "--reject") rejectId = argv[++i] ?? "";
    else if (arg === "--event") eventId = argv[++i] ?? "";
    else if (arg === "--ids") onlyIds = String(argv[++i]).split(",").map((v) => v.trim()).filter(Boolean);
    else if (arg === "--from-session") fromSession = true;
    else if (arg === "--from-verify") fromVerify = true;
    else if (arg === "--stale-days") staleDays = Number(argv[++i]);
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--apply") apply = true;
    else if (arg === "--all-projects") allProjects = true;
    else if (arg === "--include-drafts") includeDrafts = true;
    else if (arg === "--include-stale") includeStale = true;
    else if (arg === "--no-synonyms") noSynonyms = true;
    else if (arg === "--error") errorKey = argv[++i] ?? "";
    else if (arg === "--always-top") alwaysTop = true;
    else if (arg === "--expected-revision") expectedRevision = Number(argv[++i]);
    else if (arg === "--revision") revision = Number(argv[++i]);
    else if (arg === "--source") sourceSummary = argv[++i] ?? "";
    else if (arg === "--evidence-id") evidenceId = argv[++i] ?? "";
    else if (arg === "--expires") expiresAt = argv[++i] ?? "";
    else if (arg === "--task") taskId = argv[++i] ?? "";
    else if (arg === "--recall-id") recallId = argv[++i] ?? "";
    else if (arg === "--session") sessionId = argv[++i] ?? "";
    else if (arg === "--counter-example") counterExample = argv[++i] ?? "";
    else if (arg === "--narrow-boundary") narrowBoundary = argv[++i] ?? "";
    else if (arg === "--confirm-user") confirmedByUser = true;
    else if (arg === "--confirm-share") confirmShare = true;
    else if (arg === "--derives-from") relations.push({ kind: "derives_from", targetId: argv[++i] ?? "" });
    else if (arg === "--supports") relations.push({ kind: "supports", targetId: argv[++i] ?? "" });
    else if (arg === "--contradicts") relations.push({ kind: "contradicts", targetId: argv[++i] ?? "" });
    else if (arg === "--outcome") outcome = argv[++i] ?? "hit";
    else if (arg === "--input") inputJson = argv[++i] ?? "";
    else if (arg.startsWith("-")) return { exitCode: 2, output: `craft-ctx: unknown option ${arg}` };
    else positional.push(arg);
  }
  if (dryRun && cmd !== "migrate") return { exitCode: 2, output: "--dry-run only supports migrate" };
  const started = performance.now();
  const taskMetric = taskId ? {
    task_hash: createHash10("sha256").update(JSON.stringify([path8.resolve(root), taskId])).digest("hex").slice(0, 24)
  } : {};
  const store = new CraftContextStore(root, { globalDir });
  if (cmd === "reconcile") {
    if (!taskId) return { exitCode: 2, output: "Expected --task ID" };
    try {
      return { exitCode: 0, output: JSON.stringify(store.reconcile(taskId)) };
    } catch {
      return { exitCode: 1, output: "Reconciliation unavailable" };
    }
  }
  const execute = () => {
    if (["export", "backup", "import", "restore"].includes(cmd)) {
      if (!positional[0]) return { exitCode: 2, output: "Archive path required" };
      try {
        const result = cmd === "export" || cmd === "backup" ? store.exportNotes(positional[0], positional.slice(1), cmd === "backup") : store.importNotes(positional[0], apply, cmd === "restore" ? sourceSummary : void 0);
        return { exitCode: 0, output: JSON.stringify(result) };
      } catch {
        return { exitCode: 1, output: "Archive operation failed. Check integrity, content and paths." };
      }
    }
    if (cmd === "rebind") {
      const result = store.rebind(id || positional[0], targetPath ?? "", apply, expectedRevision);
      return { exitCode: 0, output: JSON.stringify(result) };
    }
    if (cmd === "workflow") {
      const entry = id || positional.shift() || "";
      const result = store.workflow(entry, positional[0] ?? "status", inputJson, apply);
      return { exitCode: 0, output: JSON.stringify(result) };
    }
    if (cmd === "profile" || cmd === "review") {
      const view = store.profile(targetPath, cmd === "review");
      return { exitCode: 0, output: json ? JSON.stringify(view) : [
        "# " + view.project + (view.review ? " \u5F85\u590D\u6838" : " \u9879\u76EE\u6863\u6848"),
        ...view.documents.map((file) => "- " + file),
        ...view.items.map((e) => "- [" + (e.subjectType ?? e.member) + "] " + e.summary + " \xB7 " + e.id + " @" + e.revision + " \xB7 " + (e.targetPath || e.sourceSummary || "\u6765\u6E90\u5F85\u786E\u8BA4") + (e.blockedBy ? " \xB7 \u5F85\u590D\u6838 " + e.blockedBy : ""))
      ].join("\n") };
    }
    if (cmd === "env") {
      if (resetFlag) {
        const res2 = resetEnvProfile(root);
        return { exitCode: 0, output: json ? JSON.stringify(res2, null, 2) : `ENV_RESET | ${res2.anchor.slug} (${res2.anchor.envFile})` };
      }
      const res = readEnvProfile(root);
      return {
        exitCode: 0,
        output: json ? JSON.stringify(res, null, 2) : res.env ? `ENV | ${res.anchor.slug} | ${JSON.stringify(res.env)}` : `ENV | ${res.anchor.slug} | (empty)`
      };
    }
    if (cmd === "sync-hosts") {
      const parsedSources = fromDir ? fromDir.split(",").map((s) => s.trim().toLowerCase()).filter((s) => s === "codex" || s === "claude") : void 0;
      const res = syncHostMemories({ sources: parsedSources, dryRun });
      return {
        exitCode: 0,
        output: json ? JSON.stringify(res, null, 2) : `SYNCED | hot_updated=${res.updatedHot} cold_updated=${res.updatedCold} skipped=${res.skipped} total_hot=${res.totalHot} total_cold=${res.totalCold}${res.dryRun ? " (dry-run)" : ""}`
      };
    }
    if (cmd === "search") {
      const query = positional.join(" ");
      const res = store.search(query, {
        scopeTags,
        currentPath: targetPath,
        limit,
        allProjects,
        includeDrafts,
        includeStale,
        noSynonyms,
        errorKey,
        taskId
      });
      const hostHits = searchHostKnowledge(query, { cwd: root, currentHost: hostFilter || void 0, limit: limit ?? 3 });
      const historyHits = includeHistory ? searchSessionArchives(query, { cwd: root, limit: limit ?? 5 }) : [];
      const output = json ? JSON.stringify({ ...res, ...hostHits.length ? { hostKnowledge: hostHits } : {}, ...includeHistory ? { sessionArchives: historyHits } : {} }, null, 2) : [
        formatSearchResults(res),
        ...hostHits.map((h) => `HOST[${h.sourceHost}/${h.scope}] ${h.title} (${h.score}): ${h.body.replace(/\s+/gu, " ").slice(0, 180)}`),
        ...historyHits.map((a) => `ARCHIVE[${a.sourceHost}] ${a.title} (${a.updatedAt.slice(0, 10)}): ${a.excerpt.replace(/\s+/gu, " ").slice(0, 180)}`)
      ].filter(Boolean).join("\n");
      recordTrace({
        plugin: "craft-context",
        cmd: "search",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: {
          ...taskMetric,
          hit_count: res.items.length,
          top_score: res.items[0]?.score ?? 0,
          output_chars: output.length,
          global_accessible: res.globalAccessible
        }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "explain") {
      const entry = id || positional.shift() || "";
      const result = store.explain(entry, positional.join(" "), {
        scopeTags,
        currentPath: targetPath,
        limit,
        allProjects,
        includeDrafts,
        includeStale,
        noSynonyms,
        errorKey,
        taskId
      });
      return { exitCode: 0, output: JSON.stringify(result) };
    }
    if (cmd === "show") {
      const showId = id || positional[0] || "";
      if (!showId) return { exitCode: 2, output: "craft-ctx show requires <ID> or --id <ID>" };
      const res = store.show(showId);
      if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
      if (!res.ok || !res.entry) return { exitCode: 1, output: res.message };
      const e = res.entry;
      const lines = [
        res.message,
        `  member=${e.member}/${e.concept} verified=${e.verified} hits=${e.hitCount} fails=${e.failCount} needsVerification=${Boolean(e.needsVerification)}`,
        ...e.sourceSummary ? [`  source=${e.sourceSummary}`] : [],
        ...e.evidenceRefs?.length ? [`  evidence=${e.evidenceRefs.map((r) => `${r.evidenceId}${r.taskId ? `@${r.taskId}` : ""}`).join(",")}`] : [],
        ...e.counterExamples?.length ? [`  counterExamples=${e.counterExamples.map((c) => c.text).join("; ")}`] : [],
        ...e.relations?.length ? [`  relations=${e.relations.map((r) => `${r.kind}:${r.targetId}`).join(",")}`] : [],
        res.body ?? ""
      ];
      return { exitCode: 0, output: lines.join("\n") };
    }
    if (cmd === "upsert" || cmd === "note") {
      const isNote = cmd === "note";
      const resolvedSubject = isNote ? subjectType ?? "note" : subjectType;
      const resolvedScopeTag = resolvedSubject === "device" ? `device/${process.platform}` : scopeTag || store.defaultRepoScope;
      const resolvedAction = actionRaw ?? "create";
      const resolvedTier = scopeTier ?? "local";
      if (resolvedTier === "team" && !confirmShare) return { exitCode: 2, output: "Explicit --confirm-share required" };
      if (!isNote && member === "memory" && !draft && !confirmedByUser && !(taskId && (expiresAt || /这次|暂时|本次|仅本轮/.test(summary + boundary))))
        return { exitCode: 2, output: "Explicit --confirm-user required for durable memory" };
      if (isNote && !verified) draft = true;
      const res = store.upsert({
        confirmedByUser,
        confirmShare,
        member: isNote ? "notes" : member,
        concept: isNote ? "rule" : kind,
        scopeTier: resolvedTier,
        scopeTag: resolvedScopeTag,
        tags: isNote ? [.../* @__PURE__ */ new Set([...tags, resolvedSubject ?? "note"])] : tags,
        summary,
        expiresAt,
        sections: { conclusion, boundary, verification: verify },
        verified,
        draft,
        trustState,
        expectedRevision: Number.isFinite(expectedRevision) ? expectedRevision : void 0,
        sourceSummary,
        evidenceId,
        taskId,
        counterExample,
        action: resolvedAction,
        targetId,
        forceNew,
        subjectType: resolvedSubject,
        targetPath,
        branchRef,
        worktreePath,
        scenarioKey,
        alwaysTop,
        ...relations.length > 0 ? { relations } : {}
      });
      recordTrace({
        plugin: "craft-context",
        cmd,
        outcome: res.ok ? "ok" : res.status === "duplicate_check_required" ? "duplicate" : "denied",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: {
          ...taskMetric,
          member: isNote ? "notes" : member,
          action: resolvedAction,
          status: res.status,
          redline_codes: (res.violations ?? []).map((v) => v.code),
          conflict_count: res.warnings?.length ?? 0
        }
      });
      if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
      const lines = [res.message];
      if (res.similar?.length) {
        for (const s of res.similar) lines.push(`  SIMILAR | ${s.id} [${s.status}] | ${s.scopeTag} | ${s.summary}`);
      }
      if (res.warnings?.length) {
        for (const w of res.warnings) lines.push(`  CONFLICT | ${w.kind} | ${w.detail} (${w.recordIds.join(",")})`);
      }
      return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
    }
    if (cmd === "suggest") {
      return { exitCode: 0, output: JSON.stringify(store.noteSuggestions(id)) };
    }
    if (cmd === "visibility") {
      const result = store.visibility(id, actionRaw ?? "", apply, expectedRevision);
      return { exitCode: 0, output: JSON.stringify(result) };
    }
    if (cmd === "resolve-use") {
      const [ref] = positional;
      if (!taskId || positional.length !== 1 || !ref || !/^[a-f0-9]{64}$/u.test(ref)) {
        return { exitCode: 2, output: "Usage: craft-ctx resolve-use SHA256 --task ID" };
      }
      try {
        return { exitCode: 0, output: JSON.stringify(store.resolveUse(taskId, ref)) };
      } catch {
        return { exitCode: 1, output: JSON.stringify({ status: "unavailable" }) };
      }
    }
    if (cmd === "use") {
      const useEntryId = id || positional[0] || "";
      if (!useEntryId || !taskId || !actionRaw) {
        return { exitCode: 2, output: "craft-ctx use requires --id <ID> --task <taskId> --action <actionId>" };
      }
      const res = store.use({
        id: useEntryId,
        taskId,
        actionId: actionRaw,
        revision: Number.isFinite(revision) ? revision : void 0,
        recallId,
        sessionId
      });
      recordTrace({
        plugin: "craft-context",
        cmd: "use",
        outcome: res.ok ? "ok" : "fail",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, adopted: res.ok }
      });
      return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
    }
    if (cmd === "feedback") {
      if (fromVerify) {
        const res2 = store.feedbackFromVerify(void 0, onlyIds, { taskId });
        const demotedCount = res2.results.filter((r) => r.demoted).length;
        recordTrace({
          plugin: "craft-context",
          cmd: "feedback",
          outcome: res2.skipped ? "skipped" : demotedCount > 0 ? "stale" : "ok",
          durationMs: performance.now() - started,
          repoRoot: root,
          metrics: { ...taskMetric, from_verify: true, count: res2.results.length, demoted_stale: demotedCount }
        });
        return { exitCode: res2.ok ? 0 : 1, output: json ? JSON.stringify(res2, null, 2) : res2.message };
      }
      if (!VALID_OUTCOMES.has(outcome)) {
        return { exitCode: 2, output: "craft-ctx feedback requires --outcome <hit|fail|misleading|unknown>" };
      }
      if (useId) {
        const res2 = store.feedbackFromUse(useId, outcome, void 0, {
          taskId,
          evidenceId,
          counterExample,
          narrowBoundary,
          revision: Number.isFinite(revision) ? revision : void 0
        });
        recordTrace({
          plugin: "craft-context",
          cmd: "feedback",
          outcome: !res2.ok ? "fail" : res2.skipped ? "skipped" : res2.demoted ? "stale" : "ok",
          durationMs: performance.now() - started,
          repoRoot: root,
          metrics: { ...taskMetric, from_use: true, feedback_outcome: outcome, paused: Boolean(res2.paused), demoted_stale: res2.demoted ? 1 : 0 }
        });
        return { exitCode: res2.ok ? 0 : 1, output: json ? JSON.stringify(res2, null, 2) : res2.message };
      }
      if (fromSession) {
        const res2 = store.feedbackFromSession(outcome, void 0, onlyIds, {
          taskId,
          evidenceId,
          counterExample,
          narrowBoundary
        });
        const demotedCount = res2.results.filter((r) => r.demoted).length;
        recordTrace({
          plugin: "craft-context",
          cmd: "feedback",
          outcome: res2.skipped ? "skipped" : demotedCount > 0 ? "stale" : "ok",
          durationMs: performance.now() - started,
          repoRoot: root,
          metrics: { ...taskMetric, from_session: true, feedback_outcome: outcome, count: res2.results.length, demoted_stale: demotedCount }
        });
        return { exitCode: res2.ok ? 0 : 1, output: json ? JSON.stringify(res2, null, 2) : res2.message };
      }
      if (!id) {
        return { exitCode: 2, output: "craft-ctx feedback requires --use-id <ID>, --id <ID>, --from-session, or --from-verify" };
      }
      const res = store.feedback(id, outcome, void 0, {
        taskId,
        evidenceId,
        counterExample,
        narrowBoundary,
        revision: Number.isFinite(revision) ? revision : void 0
      });
      recordTrace({
        plugin: "craft-context",
        cmd: "feedback",
        outcome: !res.ok ? "fail" : res.skipped ? "skipped" : res.demoted ? "stale" : "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, from_session: false, feedback_outcome: outcome, paused: Boolean(res.paused), demoted_stale: res.demoted ? 1 : 0 }
      });
      return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
    }
    if (cmd === "promote" || cmd === "distill" && candidateId) {
      const resolvedAction = actionRaw ? actionRaw : void 0;
      const res = store.promote({
        candidateId: candidateId || void 0,
        entryId: !candidateId ? id || positional[0] || void 0 : void 0,
        scopeTier,
        confirmShare,
        expectedRevision: Number.isFinite(expectedRevision) ? expectedRevision : void 0,
        conclusion: conclusion || void 0,
        boundary: boundary || void 0,
        verification: verify || void 0,
        taskId,
        evidenceId,
        action: resolvedAction,
        targetId
      });
      recordTrace({
        plugin: "craft-context",
        cmd: "promote",
        outcome: res.ok ? "ok" : "denied",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, status: res.status }
      });
      return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
    }
    if (cmd === "distill") {
      if (rejectId) {
        const rej = store.rejectCandidate(rejectId);
        return { exitCode: rej.ok ? 0 : 1, output: json ? JSON.stringify(rej, null, 2) : rej.message };
      }
      const res = store.distill(void 0, taskId);
      recordTrace({
        plugin: "craft-context",
        cmd: "distill",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, candidates: res.count, skipped_tombstoned: res.skippedTombstoned }
      });
      if (json) return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      const lines = [`DISTILL | candidates=${res.count}`];
      for (const c of res.candidates) {
        lines.push(`  [${c.source}] ${c.candidateId} (${c.trustState}) ${c.member}/${c.concept} | ${c.summary}`);
        lines.push(`    -> ${c.suggestedCommand}`);
      }
      return { exitCode: 0, output: lines.join("\n") };
    }
    if (cmd === "effect") {
      const result = store.effect(id || positional[0]);
      return result ? { exitCode: 0, output: JSON.stringify(result) } : { exitCode: 1, output: "Unknown entry" };
    }
    if (cmd === "history") {
      const histId = id || positional[0] || "";
      if (!histId) return { exitCode: 2, output: "craft-ctx history requires <ID> or --id <ID>" };
      const res = store.history(histId);
      if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
      if (!res.ok || !res.entry) return { exitCode: 1, output: res.message };
      const lines = [res.message];
      for (const r of res.revisions) lines.push(`  REV | r${r.revision ?? 1} ${r.action ?? "create"} | ${r.summary ?? ""}`);
      for (const f of res.feedbacks) lines.push(`  FB  | ${f.eventId} r${f.revision ?? 1} ${f.outcome} ${f.evidenceId ? `ev=${f.evidenceId}` : ""}`);
      for (const rv of res.revokes) lines.push(`  REVOKED | ${rv.revokedEventId}`);
      for (const rel of res.entry.relations ?? []) lines.push(`  REL | -> ${rel.kind} ${rel.targetId}`);
      for (const inc of res.incomingRelations) lines.push(`  REL | <- ${inc.kind} ${inc.fromId}`);
      return { exitCode: 0, output: lines.join("\n") };
    }
    if (cmd === "revoke") {
      const revId = id || positional[0] || "";
      if (!revId) return { exitCode: 2, output: "craft-ctx revoke requires --id <ID>" };
      const res = store.revoke(revId, eventId);
      recordTrace({
        plugin: "craft-context",
        cmd: "revoke",
        outcome: res.ok ? "ok" : "fail",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, revoked: true }
      });
      return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
    }
    if (cmd === "forget") {
      const forgetId = id || positional[0] || "";
      if (!forgetId) return { exitCode: 2, output: "craft-ctx forget requires --id <ID>" };
      const res = store.forget(forgetId, apply);
      recordTrace({
        plugin: "craft-context",
        cmd: "forget",
        outcome: res.ok ? "ok" : "fail",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, applied: res.applied, affected_count: res.affectedIds.length }
      });
      return { exitCode: res.ok ? 0 : 1, output: json ? JSON.stringify(res, null, 2) : res.message };
    }
    if (cmd === "maintain") {
      const res = store.maintain({ staleDays: Number.isFinite(staleDays) ? staleDays : void 0, apply });
      recordTrace({
        plugin: "craft-context",
        cmd: "maintain",
        outcome: res.ok ? "ok" : "fail",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: {
          ...taskMetric,
          applied: res.applied,
          stale_candidates: res.staleCandidates.length,
          demoted_count: res.demotedIds.length,
          issues_count: res.consistencyIssues.length,
          pending_drafts: res.pendingDrafts.length
        }
      });
      if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
      const lines = [
        `MAINTAIN | active=${res.activeCount} stale=${res.staleCount} candidates=${res.staleCandidates.length} demoted=${res.demotedIds.length} issues=${res.consistencyIssues.length} drafts=${res.pendingDrafts.length} \u2014 ${res.ok ? "OK" : "ATTENTION"}`
      ];
      for (const c of res.staleCandidates) lines.push(`  STALE_CANDIDATE | ${c.id} [${c.reason}] | ${c.detail}`);
      for (const w of res.consistencyIssues) lines.push(`  CONFLICT | ${w.kind} | ${w.detail} (${w.recordIds.join(",")})`);
      for (const d of res.pendingDrafts.slice(-3)) lines.push(`  DRAFT | ${d.file} | ${d.errorType} | ${d.headline}`);
      return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
    }
    if (cmd === "check" || cmd === "health" || cmd === "conflicts") {
      const res = store.checkConsistency();
      recordTrace({
        plugin: "craft-context",
        cmd: "check",
        outcome: res.ok ? "ok" : "fail",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, active_count: res.activeCount, stale_count: res.staleCount, issues_count: res.issues.length }
      });
      if (json) return { exitCode: res.ok ? 0 : 1, output: JSON.stringify(res, null, 2) };
      const lines = [`CHECK | active=${res.activeCount} stale=${res.staleCount} issues=${res.issues.length} \u2014 ${res.ok ? "OK" : "CONFLICTS"}`];
      for (const issue of res.issues) lines.push(`  CONFLICT | ${issue.kind} | ${issue.detail} (${issue.recordIds.join(",")})`);
      return { exitCode: res.ok ? 0 : 1, output: lines.join("\n") };
    }
    if (cmd === "audit-docs") {
      const report = auditRepoInstructions(root);
      recordTrace({
        plugin: "craft-context",
        cmd: "audit-docs",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { files: report.filesFound, avg_score: report.averageScore }
      });
      return { exitCode: 0, output: json ? JSON.stringify(report, null, 2) : formatDocsAuditReport(report) };
    }
    if (cmd === "validate-scout") {
      if (!inputJson) return { exitCode: 2, output: "craft-ctx validate-scout requires --input '<json array>'" };
      let parsed;
      try {
        parsed = JSON.parse(inputJson);
      } catch {
        return { exitCode: 2, output: "craft-ctx validate-scout: invalid JSON in --input" };
      }
      const res = validateScoutPayload(parsed, { repoRoot: root });
      return {
        exitCode: res.ok ? 0 : 1,
        output: json ? JSON.stringify(res, null, 2) : res.ok ? `SCOUT_OK | items=${res.items.length}` : `SCOUT_REJECTED | ${res.rejectedReason}`
      };
    }
    if (cmd === "learn") {
      return { exitCode: 0, output: JSON.stringify({ trial: store.learn(taskId) }) };
    }
    if (cmd === "review-rule") {
      const rule = store.reviewPortable(summary, boundary, narrowBoundary ?? "", confirmShare ? id : "", apply && !dryRun);
      return { exitCode: 0, output: JSON.stringify(rule) };
    }
    if (cmd === "recheck") {
      return { exitCode: 0, output: JSON.stringify(store.recheck(id, expectedRevision, apply)) };
    }
    if (cmd === "migrate-project") {
      return { exitCode: 0, output: JSON.stringify(store.migrateProject(apply)) };
    }
    if (cmd === "migrate") {
      if (!fromDir) return { exitCode: 2, output: "craft-ctx migrate requires --from <legacy_craft_data_dir>" };
      const res = store.migrateFromLegacy(fromDir, scopeTier ?? "local", dryRun);
      if (dryRun) return { exitCode: res.failed ? 1 : 0, output: json ? JSON.stringify(res) : `PREVIEW | planned=${res.planned} skipped=${res.skipped} failed=${res.failed}` };
      recordTrace({
        plugin: "craft-context",
        cmd: "migrate",
        outcome: res.failed ? "fail" : "ok",
        durationMs: performance.now() - started,
        repoRoot: root,
        metrics: { ...taskMetric, imported: res.imported, skipped: res.skipped, failed: res.failed, sources: res.sources.length }
      });
      return {
        exitCode: res.failed ? 1 : 0,
        output: json ? JSON.stringify(res, null, 2) : `MIGRATED | imported=${res.imported} skipped=${res.skipped} failed=${res.failed} sources=${res.sources.length}`
      };
    }
    return { exitCode: 2, output: `craft-ctx: unsupported command ${cmd}` };
  };
  if (["profile", "review", "audit-docs", "show", "history", "check", "search", "resolve-use", "env", "sync-hosts"].includes(cmd)) return execute();
  try {
    return dryRun ? execute() : store.withWriter(execute);
  } catch (err) {
    return { exitCode: 1, output: "craft-ctx: " + err.message };
  }
}
var invokedDirectly = Boolean(process.argv[1]) && existsSync3(process.argv[1]) && realpathSync2(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const result = runCraftCtx(process.argv.slice(2));
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runCraftCtx
};
