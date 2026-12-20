#!/usr/bin/env node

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
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage2, group, recentExpansionsOnly = false) {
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
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path2.join(os.homedir(), ".craft-traces");
  const primaryDir = path2.resolve(rawPrimary.startsWith("~/") ? path2.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path2.join(path2.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function taskSignals(root, taskId, options = {}, usage2) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage2, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-super-code/hooks/context-monitor.mjs
import fs12 from "node:fs";
import path12 from "node:path";

// craft-super-code/scripts/lib/rollover.mjs
import fs8 from "node:fs";
import path8 from "node:path";
import os3 from "node:os";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { createHash as createHash2, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync } from "node:child_process";
var digest = (data) => createHash2("sha256").update(data).digest("hex");
function atomic(file, data) {
  const temp = `${file}.${randomUUID2()}`;
  fs3.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs3.renameSync(temp, file);
}
var sensitive = (text) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text);

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import fs5 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// craft-super-code/scripts/lib/continuity.mjs
import path6 from "node:path";
import fs6 from "node:fs";
import { randomUUID as randomUUID3 } from "node:crypto";
function ownerFor(input, env = process.env) {
  return env.SC_SESSION_ID || input?.session_id || input?.sessionId || input?.conversationId;
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
import fs7 from "node:fs";
import path7 from "node:path";
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs7.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs7.readFileSync(filePath, "utf8"));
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
  const res = spawnSync3("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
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
    cursor = path7.join(cursor, part);
    if (fs7.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path7.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = path7.join(resolvedRoot, ".craft", "tmp");
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path7.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(path7.join(tmpDir, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path7.join(getTaskDir(resolvedRoot, taskId), "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(path7.join(tmpDir, "task-gate.json"));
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
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path7.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const perTask = readJsonSafe(path7.join(getTaskDir(resolvedRoot, taskId), `${kind}-last.json`));
    if (!perTask) return null;
    const task = readJsonSafe(path7.join(getTaskDir(resolvedRoot, taskId), "state.json"));
    return task?.planHash === perTask.planHash && perTask.taskId === taskId ? perTask : null;
  }
  const legacy = readJsonSafe(path7.join(resolvedRoot, ".craft", "tmp", `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}

// craft-super-code/scripts/lib/rollover.mjs
function rolloverDir(env) {
  return path8.join(env.XDG_STATE_HOME || path8.join(os3.homedir(), ".local/state"), "craft", "rollover");
}

// craft-super-code/hooks/context-monitor.mjs
import { fileURLToPath as fileURLToPath2 } from "node:url";

// craft-super-code/scripts/lib/task-brief.mjs
import fs10 from "node:fs";
import path10 from "node:path";
import os4 from "node:os";

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs9 from "node:fs";
import path9 from "node:path";
function breakerStatePath(repoRoot) {
  return path9.join(repoRoot, ".craft", "tmp", "verify-strikes.json");
}
function readBreakerState(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (!fs9.existsSync(file)) return { lastHash: null, strikes: 0, tripped: false, history: [] };
  try {
    const parsed = JSON.parse(fs9.readFileSync(file, "utf8"));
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
  const key = digest(JSON.stringify([fs10.realpathSync(root), state.currentBranch, state.taskId, session]));
  return path10.join(env.XDG_STATE_HOME || path10.join(os4.homedir(), ".local/state"), "craft", "briefs", key + ".json");
}
function savedBrief(file) {
  if (!fs10.existsSync(file)) return {};
  const stat = fs10.lstatSync(file);
  if (!stat.isFile() || stat.size > 65536) throw Error("Unsafe task brief");
  return JSON.parse(fs10.readFileSync(file, "utf8"));
}
function parseRequest(text) {
  const prompt = String(text || "").trim();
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
  const files = unique(lines([...notes.files || [], ...dirty, ...lines(task?.scopeFiles)]));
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
    files.length ? files.slice(0, 12) : ["\u672A\u8BB0\u5F55\u6587\u4EF6\uFF0C\u5148\u770B git status \u548C git diff"],
    risks.length ? risks : ["\u65E0\u989D\u5916\u8BB0\u5F55\uFF0C\u6838\u5BF9\u9879\u76EE\u89C4\u5219\u548C\u672C\u6B21\u6388\u6743"],
    next.length ? next.slice(0, 5) : ["\u4ECE\u78C1\u76D8\u6838\u5BF9\u4EFB\u52A1\u8303\u56F4\u4E0E\u6700\u65B0\u5DEE\u5F02\uFF0C\u518D\u786E\u8BA4\u5269\u4F59\u9A8C\u6536\u9879"]
  ];
  if (!goal.length) sections[0].unshift("\u76EE\u6807\u672A\u8BB0\u5F55\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u7528\u6237\u8981\u6C42");
  const content = sections.map((items, i) => "## " + headings[i] + "\n- " + items.join("\n- ")).join("\n\n") + "\n";
  if (!validBrief(content) || content.length > 6400) throw Error("\u4EA4\u63A5\u5185\u5BB9\u8FC7\u957F\u6216\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5148\u7CBE\u7B80");
  if (save && session) {
    fs10.mkdirSync(path10.dirname(file), { recursive: true, mode: 448 });
    atomic(file, JSON.stringify({ notes, content, dirty: dirty.length, head: snapshot.head }));
    if (adopted) atomic(adopted.pending, JSON.stringify({ ...adopted.seed, adopted: state.taskId }));
  }
  return { content, file, repeated, rollback };
}

// craft-super-code/scripts/handoff.mjs
import fs11 from "node:fs";
import path11 from "node:path";
import { spawnSync as spawnSync4 } from "node:child_process";
import { fileURLToPath } from "node:url";
var SCHEMA = "super-code.handoff.v1";
var DEFAULT_REASON = "manual";
var VALID_REASONS = ["context-threshold", "compact", "manual", "handover"];
var DEFAULT_OUTPUT = path11.join(".scratch", "super-code-handoff", "handoff.md");
var HANDOFF_DIR = path11.join(".scratch", "super-code-handoff");
var ARCHIVE_DIR = path11.join(HANDOFF_DIR, "archive");
var INDEX_PATH = path11.join(".super-code", "handoff-index.json");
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
function parseArgs(argv) {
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
    const parsed = JSON.parse(fs11.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonFile(filePath, value) {
  fs11.mkdirSync(path11.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.tmp`;
  fs11.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, "utf8");
  fs11.renameSync(temp, filePath);
}
function gitValue(root, args) {
  try {
    const result = spawnSync4("git", args, {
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
  const loopState = readJsonFile(path11.join(root, ".super-code", "loop", "state.json"));
  const loop = loopState ? {
    status: loopState.status ?? "unavailable",
    iteration: loopState.iteration ?? "unavailable",
    promise: loopState.completionPromise ?? loopState.promise ?? "unavailable"
  } : { status: "unavailable", iteration: "unavailable", promise: "unavailable" };
  const task = readJsonFile(path11.join(root, ".craft", "tmp", "task-gate.json"));
  const mode = task?.mode === "auto" ? "auto" : "manual";
  const presentPaths = [];
  for (const candidate of ["spec.md", "SPEC.md", "issues", "docs/spec", "spec"]) {
    if (fs11.existsSync(path11.join(root, candidate))) presentPaths.push(candidate);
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
  const text = value === null || value === void 0 ? "" : String(value);
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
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
function renderHandoff({ root, reason, data = {}, now = () => (/* @__PURE__ */ new Date()).toISOString() }) {
  const snapshot = collectSnapshot(root);
  const generatedAt = data.generated_at ? String(data.generated_at) : now();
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
  const text = String(content || "");
  if (validBrief(text)) return { ok: true, errors: [] };
  const frontmatter = parseFrontmatter(text);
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
    const match = new RegExp(`^##\\s+${section.replace(/ /g, "\\s+")}\\s*$`, "m").exec(text);
    if (!match) {
      errors.push(`\u7F3A\u5C11\u5FC5\u9700\u8282: ## ${section}`);
      continue;
    }
    const after = text.slice(match.index + match[0].length);
    const body = after.split(/^##\s+/m)[0].trim();
    if (!body) errors.push(`\u8282\u5185\u5BB9\u4E3A\u7A7A: ## ${section}`);
  }
  return { ok: errors.length === 0, errors };
}
function indexFilePath(index, root) {
  if (index && typeof index.path === "string" && index.path) {
    return path11.isAbsolute(index.path) ? index.path : path11.resolve(root, index.path);
  }
  return path11.join(root, ...DEFAULT_OUTPUT.split("/"));
}
function readIndex(root) {
  return readJsonFile(path11.join(root, ...INDEX_PATH.split("/")));
}
function writeIndex(root, entry) {
  writeJsonFile(path11.join(root, ...INDEX_PATH.split("/")), entry);
}
function readActiveHandoff(root) {
  const index = readIndex(root);
  if (!index || index.status !== "active") return null;
  const filePath = indexFilePath(index, root);
  if (!fs11.existsSync(filePath)) return null;
  const content = fs11.readFileSync(filePath, "utf8");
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
  const root = path11.resolve(args.root);
  if (!fs11.existsSync(root) || !fs11.statSync(root).isDirectory()) {
    console.error(`handoff: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const outputPath = args.output ? path11.resolve(args.output) : path11.join(root, ...DEFAULT_OUTPUT.split("/"));
  const insideWorkspace = isWithin(outputPath, path11.join(root, ".scratch")) || isWithin(outputPath, path11.join(root, ".super-code"));
  if (!insideWorkspace) {
    console.error("handoff: --output \u5FC5\u987B\u4F4D\u4E8E <root>/.scratch/ \u6216 <root>/.super-code/ \u4E0B");
    return 2;
  }
  const { content, generatedAt } = renderHandoff({ root, reason: args.reason, data });
  const check = validateContent(content);
  if (!check.ok) {
    console.error(`handoff: \u751F\u6210\u7ED3\u679C\u5185\u90E8\u6821\u9A8C\u5931\u8D25: ${check.errors.join("; ")}`);
    return 2;
  }
  fs11.mkdirSync(path11.dirname(outputPath), { recursive: true });
  fs11.writeFileSync(outputPath, content, "utf8");
  writeIndex(root, {
    schema: SCHEMA,
    path: path11.relative(root, outputPath).split(path11.sep).join("/"),
    status: "active",
    generated_at: generatedAt,
    reason: args.reason
  });
  const relative = path11.relative(root, outputPath).split(path11.sep).join("/");
  if (args.json) {
    emit({ ok: true, path: relative, generated_at: generatedAt, reason: args.reason, validation: check }, true);
  } else {
    console.log(`handoff: \u5DF2\u751F\u6210 ${relative}\uFF08generated_at=${generatedAt}, reason=${args.reason}\uFF09`);
  }
  return 0;
}
function isWithin(target, dir) {
  const rel = path11.relative(dir, target);
  return rel !== ".." && !rel.startsWith(`..${path11.sep}`) && !path11.isAbsolute(rel);
}
function cmdValidate(args) {
  const root = path11.resolve(args.root);
  const inputPath = args.input ? path11.resolve(args.input) : indexFilePath(readIndex(root), root);
  if (!fs11.existsSync(inputPath)) {
    const result2 = { ok: false, path: inputPath, errors: ["\u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728"] };
    emit(result2, args.json);
    if (!args.json) console.error(`handoff: \u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728: ${inputPath}`);
    return 1;
  }
  const content = fs11.readFileSync(inputPath, "utf8");
  const check = validateContent(content);
  const result = { ok: check.ok, path: path11.relative(root, inputPath).split(path11.sep).join("/"), errors: check.errors };
  if (args.json) {
    emit(result, true);
  } else if (check.ok) {
    console.log(`handoff: \u6821\u9A8C\u901A\u8FC7 ${result.path}`);
  } else {
    for (const error of check.errors) console.error(`handoff: ${error}`);
  }
  return check.ok ? 0 : 1;
}
function cmdResume(args) {
  const root = path11.resolve(args.root);
  const active = readActiveHandoff(root);
  if (!active) {
    emit(null, args.json);
    return 0;
  }
  const text = String(active.content);
  const goal = sectionBody(text, "Goal");
  const next = sectionBody(text, "Next");
  const open = sectionBody(text, "Open");
  const done = sectionBody(text, "Done");
  const nextLines = next.split(/\r?\n/).filter((line) => line.trim()).slice(0, 3);
  const doneLines = done === PLACEHOLDER ? [] : done.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line));
  const openCount = open === PLACEHOLDER ? 0 : open.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line)).length;
  const resumePoint = String(nextLines[0] || "\u5F85\u5B9A").replace(/^\s*[-*]\s+/, "");
  const relPath = path11.relative(root, active.filePath).split(path11.sep).join("/");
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
      generated_at: active.frontmatter.generated_at,
      reason: active.frontmatter.reason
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
  const root = path11.resolve(args.root);
  const active = readActiveHandoff(root);
  if (!active) {
    const result = { ok: false, errors: ["\u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863"] };
    emit(result, args.json);
    if (!args.json) console.error("handoff: \u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863");
    return 1;
  }
  const generatedAt = active.frontmatter.generated_at || (/* @__PURE__ */ new Date()).toISOString();
  const safeStamp = generatedAt.replace(/[^A-Za-z0-9._-]/g, "-");
  const archivePath = path11.join(root, ...ARCHIVE_DIR.split("/"), `${safeStamp}.md`);
  fs11.mkdirSync(path11.dirname(archivePath), { recursive: true });
  fs11.writeFileSync(archivePath, active.content, "utf8");
  fs11.rmSync(path11.join(root, ...INDEX_PATH.split("/")), { force: true });
  if (fs11.existsSync(path11.join(root, ...INDEX_PATH.split("/")))) {
    console.error("handoff: \u6E05\u9664\u7D22\u5F15\u5931\u8D25");
    return 2;
  }
  const relative = path11.relative(root, archivePath).split(path11.sep).join("/");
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
    args = parseArgs(argv);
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
var invokedDirectly = Boolean(process.argv[1]) && path11.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && path11.basename(process.argv[1]) === "handoff.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}

// craft-super-code/hooks/context-monitor.mjs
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
    const file = path12.join(dir, digest(session) + ".json");
    const counts = fs12.existsSync(file) ? JSON.parse(fs12.readFileSync(file, "utf8")) : { compact: 0, turns: 0 };
    if (post && !counts.pending) return {};
    const root = path12.resolve(options.root || input.cwd || input.workspacePaths?.[0] || process.cwd());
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
        fs12.mkdirSync(dir, { recursive: true, mode: 448 });
        atomic(file, JSON.stringify(counts));
        const message = request.fresh ? "\u72EC\u7ACB\u9700\u6C42\u5EFA\u8BAE\u5F00\u7A7A\u767D\u4F1A\u8BDD\uFF0C\u4E0D\u7EE7\u627F\u4E0A\u4E00\u4EFB\u52A1\u7684\u4EA4\u63A5\u548C\u6388\u6743\u3002\u82E5\u4ECD\u662F\u539F\u4EFB\u52A1\u53EF\u7EE7\u7EED\u3002" : "\u5EFA\u8BAE\u6838\u5BF9\u6700\u65B0\u5DEE\u5F02\u548C\u7528\u6237\u7EA6\u675F\uFF0C\u6536\u5C3E\u540E\u53EF\u8F93\u5165\u300C\u51C6\u5907\u4EA4\u63A5\u300D\u5728\u65B0\u4F1A\u8BDD\u7EE7\u7EED\u3002";
        return preview ? inject(message) : { systemMessage: message };
      }
      if (submit && !counts.pending) {
        const route = discover(intent, {}, env);
        if (!route) return {};
        const taskId = task?.taskId || env.SC_TASK_ID;
        const signals = taskId ? taskSignals(root, taskId, { env }).signals : taskSignals(root, "", { env: { ...env, CRAFT_TRACE: "off" }, recentExpansionsOnly: true }).signals;
        const additionalContext = discover(intent, signals, env);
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
    fs12.mkdirSync(dir, { recursive: true, mode: 448 });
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
var invokedDirectly2 = fs12.existsSync(process.argv[1]) && fs12.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path12.basename(process.argv[1]) === "context-monitor.mjs";
if (invokedDirectly2) {
  await runContextMonitorCli();
}
export {
  handleContextMonitor,
  processRawContextMonitor,
  runContextMonitorCli
};
