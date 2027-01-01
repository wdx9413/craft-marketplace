#!/usr/bin/env node

// craft-super-code/scripts/lib/task-brief.mjs
import fs27 from "node:fs";
import path25 from "node:path";
import os5 from "node:os";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs from "node:fs";
import path from "node:path";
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
  const dir = path.join(parent, name);
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs.renameSync(temp, file);
}
var forbidden = /(^|\/)(?:\.git|\.craft|\.super-code|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.pnpm-store|node_modules|dist|vendor|coverage|build|target|id_rsa|id_ed25519|credentials|secrets?)(?:[./_-]|$)|\.(?:pem|key|pfx|p12|jks|sqlite|db|log|lock)$|(?:pnpm-lock|package-lock)\./iu;
var allowed = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|c|cpp|h|rb|php|swift|vue|css|scss|html|sql|sh|md|txt|json|yaml|yml|toml)$/iu;
var sensitive = (text3) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text3);
function target(root, name) {
  if (!name || name.startsWith(".tmp/craft/") || /[\\\u0000-\u001f\ufffd]/u.test(name) || forbidden.test(name) || path.isAbsolute(name) || name.split("/").some((part) => !part || part === "." || part === "..")) return null;
  let full = root;
  for (const part of name.split("/")) {
    full = path.join(full, part);
    if (fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return full;
}
function checkedRead(dir, hash4) {
  if (!/^[a-f0-9]{64}$/u.test(hash4)) throw Error("Invalid snapshot digest");
  const file = path.join(dir, hash4);
  if (!fs.lstatSync(file).isFile()) throw Error("Invalid snapshot file");
  const data = fs.readFileSync(file);
  if (digest(data) !== hash4) throw Error("Corrupt snapshot");
  return data;
}
function capture(root, store, task) {
  const head = git(root, "rev-parse", "HEAD");
  const split = (raw) => raw.split("\0").filter(Boolean);
  const changed = () => `${git(root, "diff", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "ls-files", "--others", "--exclude-standard", "-z")}`;
  const initial = changed();
  const names = [...new Set(split(initial))];
  const objects = directory(store, "objects");
  const rows = [];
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
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.size > 1024 * 1024 || stat.nlink > 1)) continue;
    const [mode, oid] = byName.get(name) ?? [];
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const work = stat ? fs.readFileSync(file) : null;
    if (work && !ok(work)) continue;
    if (oid && Number(git(root, "cat-file", "-s", oid)) > 1024 * 1024) continue;
    const staged = oid ? execFileSync("git", ["-C", root, "cat-file", "blob", oid], { timeout: 2e3 }) : null;
    if (staged && !ok(staged)) continue;
    bytes += (work?.length ?? 0) + (staged?.length ?? 0);
    if (bytes > 12 * 1024 * 1024) throw Error("Checkpoint exceeds 12 MiB");
    rows.push({ name, mode, index: staged && save(staged), work: work && save(work), executable: Boolean(stat?.mode & 73) });
  }
  if (head !== git(root, "rev-parse", "HEAD") || initial !== changed() || names.length && index !== git(root, "ls-files", "--stage", "-z", "--", ...names)) throw Error("Workspace changed during checkpoint");
  for (const row of rows) {
    const file = target(root, row.name);
    if (!file || (row.work ? digest(fs.readFileSync(file)) !== row.work : fs.existsSync(file))) throw Error("Workspace changed during checkpoint");
  }
  const skipped = names.length - rows.length;
  const id2 = save(Buffer.from(JSON.stringify({ taskId: task.taskId, head, rows, skipped })));
  for (const [key, data] of pending) {
    const file = path.join(objects, key);
    if (fs.existsSync(file)) checkedRead(objects, key);
    else atomic(file, data);
  }
  git(root, "update-ref", `refs/craft/checkpoints/${id2}`, head);
  return { id: id2, head, skipped, files: rows.length, at: (/* @__PURE__ */ new Date()).toISOString() };
}

// craft-super-code/scripts/lib/project-policy.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { createHash as createHash2 } from "node:crypto";
var coverageRisks = {
  critical: { lineThreshold: 100, branchThreshold: 100 },
  high: { lineThreshold: 95, branchThreshold: 90 },
  normal: { lineThreshold: 90, branchThreshold: 85 },
  low: { lineThreshold: 85, branchThreshold: 75 }
};
var defaultTestStrategy = Object.freeze({
  maxRepairRounds: 2,
  maxRepairTokens: null,
  smallChangeLines: 20,
  smallChangeBranches: 5,
  requireBehaviorAssertions: true,
  mutationTesting: "high-risk",
  detectRedundantTests: true,
  protectProductionCode: true
});
function readStrategy(input) {
  const strategy = { ...defaultTestStrategy, ...input };
  for (const key of ["maxRepairRounds", "maxRepairTokens", "smallChangeLines", "smallChangeBranches"]) {
    const value = strategy[key];
    if (key === "maxRepairTokens" && value === null) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw Error(`Invalid testStrategy.${key}`);
  }
  for (const key of ["requireBehaviorAssertions", "detectRedundantTests", "protectProductionCode"]) {
    if (typeof strategy[key] !== "boolean") throw Error(`Invalid testStrategy.${key}`);
  }
  if (!["high-risk", "always", "off"].includes(strategy.mutationTesting)) throw Error("Invalid testStrategy.mutationTesting");
  return strategy;
}
var criticalPath = /\b(?:auth(?:n|z|entication|ori[sz](?:e|ation))?|oauth2?|permissions?|rbac|acl|access control|grants?|tenants?|isolation|rls|billing|payments?|pay|refunds?|wallets?|money|funds?|transfers?|ledger|payouts?|withdrawals?|balances?|delet(?:e|ion)s?|purge|erase|drop|truncate|outbound|egress|webhooks?|exports?|pii|exfiltration)\b|授权|鉴权|权限|租户|隔离|支付|退款|资金|转账|删除|外发|导出/iu;
var highPath = /\b(?:state machine|workflow|migrations?|schema|contracts?|security|secrets?|tokens?|guard|polic(?:y|ies))\b|状态机|迁移|核心契约/iu;
function stronger(left, right) {
  return (coverageRisks[left]?.lineThreshold ?? 0) >= (coverageRisks[right]?.lineThreshold ?? 0) ? left : right;
}
function resolveThresholds({ riskPolicy: policy, overrides }, risk) {
  const thresholds = {}, sources = {};
  for (const [key, standard] of Object.entries(coverageRisks.normal)) {
    const base = risk ? coverageRisks[risk][key] : overrides[key] ?? policy.project[key] ?? standard;
    const value = Math.max(base, overrides[key] ?? 0, policy.project[key] ?? 0, policy.floor[key] ?? 0);
    thresholds[key] = value;
    sources[key] = value === policy.floor[key] ? "ci.coverage" : value === policy.project[key] ? ".super-code/policy.json" : value === overrides[key] ? "task" : risk ? `risk.${risk}` : "default";
  }
  return { thresholds, sources };
}
function coverageForPath(config, file) {
  const normalized = file.replaceAll("\\", "/");
  const words = normalized.replace(/([A-Z])([A-Z][a-z])/gu, "$1 $2").replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[_-]/gu, " ");
  const policy = config.riskPolicy;
  if (!policy) return { thresholds: config.thresholds, sources: config.sources };
  let risk = policy.risk;
  for (const [pattern, tier] of Object.entries(policy.paths)) {
    if (path2.posix.matchesGlob(normalized, pattern)) risk = stronger(risk, tier);
  }
  if (criticalPath.test(words)) risk = "critical";
  else if (highPath.test(words)) risk = stronger(risk, "high");
  return { ...resolveThresholds(config, risk), risk: risk ?? "normal" };
}
function projectPolicy(root, options = {}, previous, probe = false) {
  const file = path2.join(root, ".super-code", "policy.json");
  const raw = fs2.existsSync(file) ? fs2.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash2("sha256").update(raw).digest("hex");
  const overrides = {};
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.verify, policy.ci?.coverage, policy.testStrategy]) {
    if (section !== void 0 && (!section || typeof section !== "object" || Array.isArray(section)))
      throw Error("Invalid project policy");
  }
  for (const key of ["lineThreshold", "branchThreshold"]) {
    const project2 = policy.coverage?.[key];
    const floor = policy.ci?.coverage?.[key];
    const task = options[key] ?? previous?.overrides?.[key];
    for (const value of [task, project2, floor]) {
      if (value !== void 0 && (!Number.isFinite(value) || value < 0 || value > 100))
        throw Error("Invalid coverage." + key);
    }
    if (task !== void 0) overrides[key] = task;
  }
  const docs2 = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs2.existsSync(path2.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs2)) if (Object.hasOwn(policy.docs ?? {}, key)) docs2[key] = policy.docs[key];
  for (const dir of Object.values(docs2)) {
    if (typeof dir !== "string" || !dir.trim() || path2.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
      throw Error("Expected repository-relative docs paths");
  }
  const rawLang = options.docsLanguage ?? process.env.SC_DOCS_LANGUAGE ?? policy.docs?.language ?? "zh-CN";
  if (typeof rawLang !== "string" || !rawLang.trim()) throw Error("Invalid docs.language");
  const docsLanguage = rawLang.trim();
  const rawReviewMode = String(policy.review?.mode ?? "smart").trim().toLowerCase();
  if (!["smart", "auto", "always", "off"].includes(rawReviewMode)) throw Error("Invalid review.mode");
  const maxSmallFiles = policy.review?.maxSmallFiles ?? 2;
  const maxSmallLines = policy.review?.maxSmallLines ?? 80;
  if (!Number.isInteger(maxSmallFiles) || maxSmallFiles < 0) throw Error("Invalid review.maxSmallFiles");
  if (!Number.isInteger(maxSmallLines) || maxSmallLines < 0) throw Error("Invalid review.maxSmallLines");
  const review = {
    mode: rawReviewMode === "auto" ? "smart" : rawReviewMode,
    maxSmallFiles,
    maxSmallLines
  };
  const rawIsolation = String(policy.git?.isolation ?? "auto").trim().toLowerCase();
  if (!["auto", "branch", "worktree"].includes(rawIsolation)) throw Error("Invalid git.isolation");
  const git2 = {
    isolation: rawIsolation,
    reuseActiveBranch: policy.git?.reuseActiveBranch !== false
  };
  const rawVerifyScope = String(policy.verify?.scope ?? "incremental").trim().toLowerCase();
  if (!["incremental", "full"].includes(rawVerifyScope)) throw Error("Invalid verify.scope");
  const verify = {
    scope: rawVerifyScope,
    mavenDisableJacocoCheck: policy.verify?.mavenDisableJacocoCheck !== false
  };
  const authoritative = Object.keys(docs2).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
  const testStrategy = readStrategy(policy.testStrategy);
  const { risk, paths = {}, ...project } = policy.coverage ?? {};
  const chosen = options.coverageRisk ?? previous?.overrides?.coverageRisk;
  if (!paths || typeof paths !== "object" || Array.isArray(paths) || Object.keys(paths).some((pattern) => !pattern.trim() || pattern.startsWith("/") || pattern.includes("\\") || pattern.split("/").includes(".."))) throw Error("Invalid coverage.paths");
  for (const value of [risk, chosen, ...Object.values(paths)]) {
    if (value !== void 0 && (typeof value !== "string" || !Object.hasOwn(coverageRisks, value))) throw Error("Invalid coverage.risk");
  }
  if (chosen) overrides.coverageRisk = chosen;
  const riskPolicy = { risk: stronger(chosen, risk), paths, project, floor: policy.ci?.coverage ?? {} };
  const base = resolveThresholds({ riskPolicy, overrides }, riskPolicy.risk);
  return {
    ...base,
    overrides,
    docs: docs2,
    docsLanguage,
    review,
    git: git2,
    verify,
    authoritative,
    digest: digest2,
    invalid,
    scope: "repository-diff",
    riskPolicy,
    testStrategy
  };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path9 from "node:path";
import fs8 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs7 from "node:fs";
import path8 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash4 } from "node:crypto";
import path4 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash3, randomUUID as randomUUID2 } from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";
import { StringDecoder } from "node:string_decoder";
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
function read(file, limit) {
  if (!path3.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs3.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs3.readFileSync(file, "utf8");
}
function applyEventToBucket(bucket, event2) {
  const m = event2.metrics ?? {};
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
  switch (event2.plugin) {
    case "craft-context":
      if (event2.cmd === "hook-recall")
        bump("recall", "displayed", m.displayed_count);
      if (event2.cmd === "use")
        bump("recall", "adoptions", Number(m.adopted === true));
      break;
    case "craft-codebase":
      if (event2.cmd === "impact") {
        bump("impact", "callers", m.callers);
        bump("impact", "truncated", Number(m.truncated === true));
      }
      break;
    case "craft-slim":
      if (event2.cmd === "expand") {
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
      bump("protection", "denials", Number(event2.outcome === "denied"));
      bump("protection", "stopRequests", Number(m.decision === "stop_requested"));
      bump("protection", "redactions", Number(m.decision === "redacted"));
      break;
    case "craft-super-code":
      if (event2.cmd === "verify")
        bump("verification", event2.outcome === "ok" ? "passes" : "failures", 1);
      break;
  }
}
function updateDailySummary(dir, dayStr, jsonlPath, event2, appendedBytes) {
  const th = typeof event2.metrics?.task_hash === "string" ? event2.metrics.task_hash : "";
  const summaryPath = path3.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs3.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs3.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs3.existsSync(summaryPath)) {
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
  const atMs = event2.at ? Date.parse(event2.at) : NaN;
  if (Number.isFinite(atMs)) {
    data.minAtMs = data.minAtMs === void 0 ? atMs : Math.min(data.minAtMs, atMs);
    data.maxAtMs = data.maxAtMs === void 0 ? atMs : Math.max(data.maxAtMs, atMs);
  }
  if (th) {
    const bucket = data.tasks[th] ?? {};
    applyEventToBucket(bucket, event2);
    if (Object.keys(bucket).length > 0)
      data.tasks[th] = bucket;
  }
  data.jsonlBytes = jsonlStat.size;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > MAX_SUMMARY_BYTES) {
    invalidate();
    return;
  }
  const tmp = `${summaryPath}.${randomUUID2()}.tmp`;
  try {
    fs3.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs3.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs3.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path3.resolve(root), taskId];
  return createHash3("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash4("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event2) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path4.resolve(root)).slice(0, 24);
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
    traceId: linked && parent ? parent[1] : opaque("trace", task, linked && run || event2).slice(0, 32),
    spanId: opaque("span", event2).slice(0, 16),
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
import { createHash as createHash5, randomUUID as randomUUID3 } from "node:crypto";
import fs4 from "node:fs";
import os from "node:os";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path5.join(env.CRAFT_DATA_DIR?.trim() || path5.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path5.resolve(/^~[\\/]/u.test(rawPrimary) ? path5.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path5.resolve(options.repoRoot);
  const scope = createHash5("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path5.resolve(os.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative2 = path5.relative(repo, fallbackDir);
  const outside = path5.isAbsolute(relative2) || relative2.split(path5.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs4.readdirSync(dir)) {
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs4.rmSync(path5.join(dir, name), { force: true });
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
    fs4.mkdirSync(dir, { recursive: true, mode: 448 });
    const target2 = path5.join(dir, filename);
    const isNewFile = !fs4.existsSync(target2);
    fs4.appendFileSync(target2, `${line}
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
  const eventId = randomUUID3();
  const host = input.host ?? detectTraceHost(env);
  const event2 = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now2.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path5.basename(path5.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    ...linkEvent(input, env, repoRoot, host, eventId)
  };
  const day = formatDayUtc(now2);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event2);
  const appendedBytes = Buffer.byteLength(`${line}
`, "utf8");
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now2.getTime());
  if (primaryWritten) {
    try {
      updateDailySummary(primaryDir, day, primaryWritten, event2, appendedBytes);
    } catch {
    }
    return { written: true, path: primaryWritten, event: event2 };
  }
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now2.getTime());
    if (fallbackWritten) {
      try {
        updateDailySummary(fallbackDir, day, fallbackWritten, event2, appendedBytes);
      } catch {
      }
      return { written: true, path: fallbackWritten, event: event2 };
    }
  }
  return { written: false, path: null, event: event2 };
}

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs6 from "node:fs";
import path7 from "node:path";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash6 } from "node:crypto";
import fs5 from "node:fs";
import os2 from "node:os";
import path6 from "node:path";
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
  const abs = path6.resolve(p || process.cwd());
  try {
    return fs5.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text3, len = 8) {
  return createHash6("sha256").update(String(text3)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs5.mkdirSync(dir, { recursive: true });
    fs5.accessSync(dir, fs5.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path6.join(options.homeDir || os2.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs5.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path6.dirname(preferred);
        fs5.accessSync(parent, fs5.constants.W_OK | fs5.constants.X_OK);
        return path6.join(fs5.realpathSync(parent), path6.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs5.realpathSync(preferred);
  const fallback = path6.join(os2.tmpdir(), "craft-data");
  try {
    fs5.mkdirSync(fallback, { recursive: true });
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
  const lines2 = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines2.length < 2) return null;
  const commonRaw = lines2[0];
  const topRaw = lines2[1];
  const commonDir = safeRealpath(path6.isAbsolute(commonRaw) ? commonRaw : path6.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path6.basename(commonDir) === ".git" ? path6.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path6.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs5.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs5.existsSync(path6.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs5.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs5.existsSync(path6.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path6.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path6.sep) || path6.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path6.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path6.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash4 = sha(realCwd, 12);
    const dir = path6.join(ephemeralRoot, hash4);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash4}`,
      name: path6.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash4,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path6.join(dataRoot, "global", "knowledge"),
      envFile: path6.join(dir, "env.json"),
      projectMetaFile: path6.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path6.join(dir, "tmp"),
      codeIndexDb: path6.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path6.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path6.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path6.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path6.join(dataRoot, "projects", slug);
    const worktreeDir = path6.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path6.join(projectDir, "knowledge"),
      envFile: path6.join(projectDir, "env.json"),
      projectMetaFile: path6.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path6.join(worktreeDir, "tmp"),
      codeIndexDb: path6.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path6.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path6.join(dataRoot, "projects", slug);
    const worktreeDir = path6.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path6.join(projectDir, "knowledge"),
      envFile: path6.join(projectDir, "env.json"),
      projectMetaFile: path6.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path6.join(worktreeDir, "tmp"),
      codeIndexDb: path6.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path7.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path7.relative(dataRoot, worktreeTmpDir).split(path7.sep)) {
    dir = path7.join(dir, part);
    if (fs6.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path7.join(resolveRuntimeTmpDir(root, { deferCreate: true }), ...parts);
  if (fs6.existsSync(primary)) return primary;
  const legacy = path7.join(path7.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs6.existsSync(legacy) ? legacy : primary;
}
function resolveRuntimeStatePath(root, ...parts) {
  return path7.join(resolveRuntimeTmpDir(root), ...parts);
}

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
function safeRuntimePath(root, file) {
  return safePath(resolveRuntimeTmpDir(root), file);
}
function safePath(root, file) {
  const full = path8.resolve(root, file);
  const rel = path8.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path8.isAbsolute(rel) && !rel.split(path8.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path8.sep)) {
    cursor = path8.join(cursor, part);
    requireInput(!fs7.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/source-baseline.mjs
function repositoryPath(root, file) {
  const full = safePath(root, file);
  requireInput(path9.relative(root, full).split(path9.sep).join("/") === file, "\u4F7F\u7528\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84");
  return full;
}
function text(value) {
  return typeof value === "string" && value.length && value.trim() === value;
}
function collect(values, target2) {
  requireInput(Array.isArray(values) && values.length && values.every(text) && new Set(values).size === values.length, "\u9700\u6C42\u6E05\u5355\u7684\u573A\u666F\u548C\u8303\u56F4\u987B\u4E3A\u975E\u7A7A\u3001\u65E0\u91CD\u590D\u7684\u5B57\u7B26\u4E32\u6570\u7EC4");
  for (const value of values) target2.add(value);
}
function match(label2, source, planned) {
  const selected = new Set(planned);
  const missing = [...source].filter((name) => !selected.has(name)).length;
  const extra = [...selected].filter((name) => !source.has(name)).length;
  requireInput(!missing && !extra, `\u8BA1\u5212\u4E0E\u539F\u59CB\u9700\u6C42\u7684${label2}\u4E0D\u4E00\u81F4\uFF0C\u9057\u6F0F ${missing} \u9879\uFF0C\u989D\u5916 ${extra} \u9879`);
}
function loadSource(root, file) {
  let rows;
  let raw;
  try {
    const full = repositoryPath(root, file);
    const stat = fs8.statSync(full);
    requireInput(stat.isFile() && stat.size <= 262144, "\u6587\u4EF6\u8FC7\u5927\u6216\u7C7B\u578B\u9519\u8BEF");
    raw = fs8.readFileSync(full);
    rows = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u68C0\u67E5\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84\u3001\u6587\u4EF6\u7C7B\u578B\u3001\u5927\u5C0F\u548C JSON \u683C\u5F0F");
  }
  return { rows, fingerprint: digest(raw) };
}
function compareBaseline(root, rows, acceptance, files) {
  requireInput(Array.isArray(rows) && rows.length, "\u539F\u59CB\u9700\u6C42\u6E05\u5355\u987B\u4E3A\u975E\u7A7A\u6570\u7EC4");
  const ids = /* @__PURE__ */ new Set();
  const cases = /* @__PURE__ */ new Set();
  const scope = /* @__PURE__ */ new Set();
  for (const row of rows) {
    requireInput(text(row?.id) && !ids.has(row.id), "\u539F\u59CB\u9700\u6C42\u6807\u8BC6\u7F3A\u5931\u6216\u91CD\u590D");
    ids.add(row.id);
    collect(row.acceptance, cases);
    collect(row.scopeFiles, scope);
  }
  for (const name of scope) repositoryPath(root, name);
  match("\u573A\u666F", cases, acceptance);
  match("\u8303\u56F4", scope, files);
  return ids.size;
}
function matchesBaselineMap(rows, mapping) {
  return mapping.every(({ item, files, tests }) => {
    const matches = rows.filter((row) => row.acceptance.includes(item));
    const scope = new Set(matches.flatMap((row) => row.scopeFiles));
    return [...files, ...tests].every((file) => scope.has(file));
  });
}
function baselineProblem(root, task, mapping) {
  const baseline = task.requirementsBaseline;
  try {
    const { rows, fingerprint: fingerprint2 } = loadSource(root, baseline.file);
    if (fingerprint2 !== baseline.digest) throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u5DF2\u6539\u53D8\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u8BA1\u5212");
    compareBaseline(root, rows, task.acceptanceItems, task.scopeFiles);
    if (mapping && !matchesBaselineMap(rows, mapping)) {
      return { name: "map", reason: "\u5B9E\u73B0\u6216\u6D4B\u8BD5\u4E0E\u539F\u59CB\u9700\u6C42\u7684\u573A\u666F\u8303\u56F4\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u6620\u5C04" };
    }
  } catch (error) {
    return { name: "requirements_source", reason: error.message };
  }
}

// craft-super-code/scripts/lib/repair-budget.mjs
import { createHash as createHash7 } from "node:crypto";

// craft-super-code/scripts/lib/report.mjs
import fs9 from "node:fs";
function readEvidence(root, file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs9.constants;
  const fd = fs9.openSync(safePath(root, file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs9.fstatSync(fd);
    requireInput(stat.isFile() && stat.size <= limit, "Expected bounded evidence");
    const bytes = Buffer.alloc(stat.size + 1);
    const size = fs9.readSync(fd, bytes);
    requireInput(size === stat.size, "Incomplete evidence");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    fs9.closeSync(fd);
  }
}

// craft-super-code/scripts/lib/progress.mjs
import fs18 from "node:fs";

// craft-super-code/scripts/lib/evidence-integrity.mjs
var testPath = /(?:^|\/)(?:tests?\/|__tests__\/|test[-_.])|(?:[.-](?:spec|test)\.|Test\.java$|_test\.)/iu;
function linksImplementation(files, tests, verify) {
  const sources = files.filter((f) => /\.[cm]?[jt]sx?$/u.test(f) && !testPath.test(f));
  const measured = verify.testCommands.some((cmd) => cmd.startsWith("node --test ") && cmd.split(/[\s'"]+/u).some((token) => tests.includes(token.replace(/^\.\//u, ""))));
  if (!sources.length || !measured) return true;
  const reached = /* @__PURE__ */ new Set();
  for (const group of verify.nodeExecution ?? []) {
    if (group.truncated) continue;
    for (const worker of group.workers) {
      if (tests.includes(worker.test)) {
        for (const file of worker.files) reached.add(file);
      }
    }
    if (group.workers.length && group.workers.every((worker) => tests.includes(worker.test))) {
      for (const file of group.unassigned) reached.add(file);
    }
  }
  return sources.every((f) => reached.has(f));
}

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash8 } from "node:crypto";
import fs10 from "node:fs";
import path10 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.tmp\/craft)\//u;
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
  const res = spawnSync2("git", args, {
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
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = normalizeRelPath(token.slice(3));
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
    const token = tokens[i];
    if (!token.startsWith("-	-	")) continue;
    let filePath = token.slice(4);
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
  let stat;
  try {
    stat = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat.isSymbolicLink()) {
    try {
      const target2 = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash8("sha256").update(`SYMLINK\0${target2}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest2 = createHash8("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest: digest2, binary };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
function makeUnknownResult({ scope, baseSha = null, headSha = null, treeSha = null, branch = null, files = [], untrackedHashed = [], binaryFiles = [], unknownReasons }) {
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
    files,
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
  const hasher = createHash8("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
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
  const fsOps = options.fsOps || fs10;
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
  const hasher = createHash8("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path10.join(root, entry.path);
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
  const files = entries.map((e) => e.path);
  if (unknownReasons.length > 0) {
    return makeUnknownResult({
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      files,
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
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons: []
  };
}
function classifyChangedFiles(root, options = {}) {
  let files;
  let status = "ok";
  let ok = true;
  if (Array.isArray(options.files)) {
    files = [...new Set(options.files.map(normalizeRelPath).filter((f) => f && !isInternalMetaPath(f)))].sort();
  } else {
    const fp = options.fingerprint || computeTargetFingerprint(root, options);
    ok = fp.ok;
    status = fp.status;
    files = fp.files;
  }
  const docFiles = [];
  const executableFiles = [];
  const configOrCiFiles = [];
  const otherFiles = [];
  for (const rel of files) {
    const base = path10.posix.basename(rel);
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
  const hasAnyChanges = files.length > 0;
  const isPureDocs = hasAnyChanges && docFiles.length === files.length;
  const hasExecutableChanges = executableFiles.length > 0;
  const requiresVerification = hasAnyChanges && !isPureDocs;
  const requiresCoverage = hasExecutableChanges;
  return {
    ok,
    status,
    files,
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

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs12 from "node:fs";
import os3 from "node:os";
import path12 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// craft-super-code/scripts/test-quality-check.mjs
import fs11 from "node:fs";
import path11 from "node:path";
import { execFileSync as execFileSync3 } from "node:child_process";
import { parseArgs as parseArgs2 } from "node:util";
import { fileURLToPath } from "node:url";
var rules = [
  ["disabled-test", /(?:\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(|@pytest\.mark\.skip|unittest\.skip)/u],
  ["vacuous-assertion", /\b(?:assert\s+(?:True|1)\b|(?:assertTrue|assertEqual[s]?)\s*\(\s*(?:true\s*\)|([\w.]+)\s*,\s*\1\s*\)))/u],
  ["sleep-in-test", /(?:\bThread\.sleep\s*\(|\btime\.sleep\s*\(|\bawait\s+sleep\s*\(|\bsetTimeout\s*\(\s*\d+\s*\)\s*\))/u],
  ["snapshot-only", /toMatchSnapshot\s*\(/u]
];
var codeFile = /\.(?:[cm]?[jt]sx?|java|kt|go|py)$/u;
function isTestFile(file) {
  return /(?:^|\/)(?:(?:__tests__|tests?|specs?)\/|test[-_.])|(?:\.(?:test|spec)\.|_test\.(?:py|go)$|(?:Tests?|IT)\.(?:java|kt)$)/u.test(file);
}
function projectFile(root, file) {
  let full = root;
  for (const part of file.split("/")) {
    if (!part || /[\\:\0-\x1f]|[. ]$|^(?:\.git|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part)) throw Error("unsafe project path");
    full = path11.join(full, part);
    if (fs11.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text3) => text3.replace(
  /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gu,
  (token) => /["'`]/u.test(token[0]) ? token : ""
);
function argumentsAt(body, open) {
  const args = [];
  let from = open + 1, depth = 0;
  for (let i = from; i < Math.min(body.length, open + 8192); i++) {
    const c = body[i];
    if (!depth && (c === "," || c === ")")) {
      args.push([from, i]);
      if (c === ")") return { args, end: i + 1 };
      from = i + 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
  }
}
var identifier = /[\p{L}$_]/u;
function dynamic(code) {
  return identifier.test(code.replace(/\b(?:true|false|null|undefined|NaN|Infinity|0x[\da-f]+|\d+(?:e[+-]?\d+)?n?)\b|\b\w+(?=\s*:)/giu, ""));
}
var comparison = /^(?:not)?(?:deep)?(?:strict)?equal[s]?$|^(?:doesNotMatch|match|to(?:Be|Equal|StrictEqual|Match|Contain|HaveLength|BeGreaterThan|BeLessThan))$/iu;
function weakness(method, operands, literal, mocks) {
  const [a, b] = operands;
  const left = a.code.trim();
  if (/^(.+?)\s*(?:===?|!==?|>=|<=)\s*\1$/u.test(a.text)) return "vacuous-assertion";
  if (/^toHaveBeen|^toBeCalled|^toReturn/u.test(method) || /\.mock\b|\b(?:jest|vi|sinon)\./u.test(left) || mocks.has(/^[\w$]+/u.exec(left)?.[0])) return "mock-only";
  if (/^(?:doesNotThrow|doesNotReject|ifError|fail|toBeDefined|toBeTruthy|toBeFalsy|not\.toThrow|expect)$/u.test(method) || !comparison.test(method) && !/^(?:assert|ok|throws|rejects|toThrow)$/u.test(method)) return "ineffective-assertion";
  if (!left || comparison.test(method) && !b?.code.trim() || b && a.text === b.text || /\|\|\s*(?:true|1)\b|\b(?:true|1)\s*\|\|/u.test(left) || !operands.some(({ code }) => dynamic(code) && !literal.has(code.trim()))) return "vacuous-assertion";
}
function inspectAssertions(raw, body = maskCode(raw)) {
  const literal = /* @__PURE__ */ new Set(), mocks = /* @__PURE__ */ new Set(), rows = [];
  for (const [, name, value] of body.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*([^;\n]+)/gu)) {
    if (!dynamic(value)) literal.add(name);
    if (/\b(?:mock(?:ito)?|jest|vi|sinon|spyOn|createMock|mockReturnValue|mockResolvedValue)\b/iu.test(value)) mocks.add(name);
  }
  const call = /(?<![\w$.])((?:assert(?:\.\w+)?|strictEqual|deepStrictEqual|expect))\s*\(/gu;
  for (const match2 of body.matchAll(call)) {
    const first = argumentsAt(body, match2.index + match2[0].length - 1);
    if (!first) continue;
    let method = match2[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match2.index, call: match2[1], method, operands, rule: weakness(method, operands, literal, mocks) });
    if (rows.length > 2048) break;
  }
  return rows;
}
function duplicateTests(raw, body, seen, emit3) {
  for (const m of body.matchAll(/\b(?:it|test)\s*\(/gu)) {
    const callback = argumentsAt(body, m.index + m[0].length - 1)?.args.at(-1);
    if (!callback) continue;
    const key = normalize(raw.slice(...callback));
    if (!/=>|function/u.test(key)) continue;
    if (seen.has(key)) emit3(m.index, "duplicate-test");
    seen.add(key);
  }
}
var testBranch = /\b(?:isTest(?:ing|Mode|Env)?|testOnly|forTesting|skipAuth|bypassAuth|TESTING|TEST_MODE|JEST_WORKER_ID|NODE_TEST_CONTEXT|PYTEST_CURRENT_TEST|VITEST)\b|\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b\s*(?:===?|is)\s*['"]test['"]/iu;
function scanQuality(root, files, strategy = {}, changed) {
  const findings = [], seen = /* @__PURE__ */ new Set();
  const sources = [], scanned = [], incomplete = [];
  let bytes = 0;
  for (const file of new Set(files)) {
    if (!codeFile.test(file)) continue;
    const full = projectFile(root, file);
    const stat = fs11.statSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat.size;
    if (!stat.isFile() || stat.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs11.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit3 = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id2, re] of rules) if (re.test(line)) emit3(i + 1, id2);
      } else if (strategy.protectProductionCode !== false && /\b(?:if|when|unless|case)\b|\?|&&|\|\|/u.test(line) && (testBranch.test(line) || /\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b/u.test(line) && testBranch.test(original[i]))) emit3(i + 1, "production-test-branch");
    }
    if (test && /\.[cm]?[jt]sx?$/u.test(file)) {
      const at = (offset, rule) => emit3(body.slice(0, offset).split("\n").length, rule);
      for (const row of inspectAssertions(raw, body)) if (row.rule) at(row.offset, row.rule);
      if (strategy.detectRedundantTests !== false) duplicateTests(raw, body, seen, at);
    }
  }
  return { scanned, sources, findings, incomplete, ok: !findings.length && !incomplete.length };
}
function main() {
  const { values } = parseArgs2({ options: {
    root: { type: "string" },
    base: { type: "string" },
    diff: { type: "string" },
    files: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log("test-quality-check.mjs [--root DIR] [--base REF | --diff FILE | --files a,b] [--strict] [--json]");
  const root = path11.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs11.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync3("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path11.basename(process.argv[1]) === "test-quality-check.mjs" && path11.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
function assertionOffsets(file) {
  const stat = fs12.statSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) return [];
  const raw = fs12.readFileSync(file, "utf8");
  const body = maskCode(raw);
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  const rows = inspectAssertions(raw, body);
  return rows.length > 2048 || rows.some((row) => row.rule) ? [] : rows.map((row) => row.offset);
}
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/gate-edit-check.mjs
import fs13 from "node:fs";
import path13 from "node:path";
import { spawnSync as spawnSync3 } from "node:child_process";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage() {
  return `gate-edit-check.mjs \u2014 \u68C0\u6D4B"\u653E\u5BBD\u8D28\u91CF\u95E8"\u5F0F\u6539\u52A8

\u7528\u6CD5\uFF1A
  node scripts/gate-edit-check.mjs [--root DIR] [--base REF] [--patch FILE]
                                   [--strict] [--fail-on high|medium] [--json] [--help]

\u8F93\u5165\u6765\u6E90\uFF08\u4E8C\u9009\u4E00\uFF09\uFF1A
  --base REF     \u4E0E REF\uFF08\u9ED8\u8BA4 HEAD\uFF09\u6BD4\u8F83\uFF0C\u8BFB\u53D6 git diff --unified=0
  --patch FILE   \u76F4\u63A5\u8BFB\u53D6\u7EDF\u4E00 diff \u6587\u672C

\u89C4\u5219\u6458\u8981\uFF1A
  high    \u65B0\u589E skip/only\u3001\u5220\u9664\u65AD\u8A00\u3001\u964D\u4F4E\u9608\u503C
  medium  \u65B0\u589E lint/type ignore\u3001\u541E\u9519\u914D\u7F6E\u3001\u5220\u6D4B\u8BD5\u3001skip \u914D\u7F6E

\u9000\u51FA\u7B56\u7565\uFF1A
  --strict            \u4EFB\u610F\u547D\u4E2D \u2192 exit 1
  --fail-on LEVEL     \u547D\u4E2D\u8FBE\u5230 high|medium \u7EA7\u522B \u2192 exit 1
  \u9ED8\u8BA4                \u53EA\u62A5\u544A\uFF0Cexit 0

\u9000\u51FA\u7801\uFF1A0 \u65E0\u547D\u4E2D\u6216\u672A\u8FBE\u9608\u503C\uFF0C1 \u547D\u4E2D\u5E76\u89E6\u53D1\u9000\u51FA\u7B56\u7565\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs3(argv) {
  const args = {
    root: process.cwd(),
    base: "HEAD",
    patch: null,
    strict: false,
    failOn: null,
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
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError("--fail-on \u5FC5\u987B\u662F high|medium");
        break;
      }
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
var SEVERITY_RANK = { medium: 1, high: 2 };
var ADDED_RULES = [
  [/\bit\.skip\s*\(/, "added_it_skip", "high"],
  [/\bdescribe\.skip\s*\(/, "added_describe_skip", "high"],
  [/\btest\.skip\s*\(/, "added_test_skip", "high"],
  [/\bxit\s*\(/, "added_xit", "high"],
  [/\.only\s*\(/, "added_test_only", "high"],
  [/eslint-disable/, "added_eslint_disable", "medium"],
  [/@ts-ignore/, "added_ts_ignore", "medium"],
  [/@ts-expect-error/, "added_ts_expect_error", "medium"],
  [/#\s*type:\s*ignore/, "added_py_type_ignore", "medium"],
  [/\/\/\s*nolint|\/\*\s*nolint/i, "added_nolint", "medium"],
  [/noinspection\b/, "added_noinspection", "medium"],
  [/pylint:\s*disable/, "added_pylint_disable", "medium"],
  [/\|\|\s*true\b/, "added_or_true", "medium"],
  [/continue-on-error:\s*true/, "added_continue_on_error", "medium"],
  [/if:\s*always\(\)/, "added_if_always", "medium"],
  [/set\s*\+\s*e\b/, "added_set_plus_e", "medium"],
  [/allow_failure:\s*true/, "added_allow_failure", "medium"],
  [/\bskip:\s*true\b/, "added_skip_true", "medium"],
  [/--passWithNoTests\b/, "added_pass_with_no_tests", "medium"],
  [/--no-verify\b/, "added_no_verify", "medium"]
];
var THRESHOLD_KEYS = [
  [/--threshold[=\s]/, "lowered_threshold"],
  [/coverageThreshold/, "lowered_coverage_threshold"],
  [/--min-[a-z-]+[=\s]/i, "lowered_min_flag"],
  [/fail_under[=\s:]/, "lowered_fail_under"]
];
function firstNumber(text3) {
  const match2 = String(text3).match(/-?\d+(?:\.\d+)?/);
  return match2 === null ? null : Number(match2[0]);
}
function parseUnifiedDiff(text3) {
  const lines2 = String(text3).split(/\r?\n/);
  const files = [];
  let current = null;
  let original;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines2) {
    if (line === "") continue;
    if (line.startsWith("--- a/")) original = line.slice(6);
    const fileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (fileMatch) {
      if (original && fileMatch[1] === "/dev/null") fileMatch[1] = original;
      original = null;
      current = { file: fileMatch[1].replace(/^"|"$/g, ""), hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    const hunkMatch = line.match(/^@@\s*-(\d+)(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/);
    if (hunkMatch && current) {
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      hunk = { lines: [], newFileStart: Number(hunkMatch[2]) === 0 };
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      hunk = null;
      continue;
    }
    if (line.startsWith("+")) {
      hunk.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return files;
}
function analyzeDiff(parsedFiles) {
  const findings = [];
  for (const parsed of parsedFiles) {
    const file = parsed.file;
    const isTestFile2 = /(?:^|\/)test[-_]|(^|[/\\])(test|tests|spec|__tests__)([/\\.]|$)|\.(test|spec)\.[a-z]+$/i.test(file);
    const parsedLines = parsed.hunks.flatMap((hunk) => hunk.lines);
    const deleted = parsedLines.filter((entry) => entry.type === "del");
    const added = parsedLines.filter((entry) => entry.type === "add");
    const wholeFileDeleted = parsed.hunks.length > 0 && parsed.hunks.every((hunk) => hunk.newFileStart) && deleted.length > 0;
    if (isTestFile2 && wholeFileDeleted) {
      findings.push({
        file,
        line: deleted[0].oldNo ?? 1,
        rule: "deleted_test_file",
        severity: "medium",
        evidence: `\u6D4B\u8BD5\u6587\u4EF6\u88AB\u6574\u4F53\u5220\u9664\uFF08${deleted.length} \u884C\u5220\u9664\uFF0C0 \u884C\u65B0\u589E\uFF09`
      });
      continue;
    }
    for (const entry of added) {
      for (const [regex, rule, severity] of ADDED_RULES) {
        const definition = `[${regex}, "${rule}", "${severity}"]`;
        if (entry.text.trim().replace(/,$/u, "") === definition) continue;
        if (regex.test(entry.text)) {
          findings.push({
            file,
            line: entry.newNo ?? 0,
            rule,
            severity,
            evidence: `+ ${entry.text.trim().slice(0, 200)}`
          });
        }
      }
    }
    const removedLines = deleted.map((entry) => entry.text);
    const addedTexts = added.map((entry) => entry.text);
    for (const [keyRegex, rule] of THRESHOLD_KEYS) {
      const oldValues = [];
      for (const text3 of removedLines) {
        if (keyRegex.test(text3)) {
          const value = firstNumber(text3);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text3 of addedTexts) {
        if (!keyRegex.test(text3)) continue;
        const value = firstNumber(text3);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text3)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text3.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text3) => /\b(expect\(|assert\.)\b/.test(text3) && !/^\s*(\/\/|#|\/\*)/.test(text3)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text3) => /^\s*(\/\/|#|\/\*)/.test(text3) && text3.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
        );
        const reAdded = hunkAdded.includes(entry.text.trim());
        if (hunkAddedAssertions >= hunkDeletedAssertions && !commentedInAdd) continue;
        if (!reAdded) {
          findings.push({
            file,
            line: entry.oldNo ?? 0,
            rule: "removed_assertion",
            severity: "high",
            evidence: commentedInAdd ? `\u65AD\u8A00\u88AB\u6CE8\u91CA\uFF1A- ${entry.text.trim().slice(0, 160)}\uFF08\u65B0\u884C\u4E3A\u6CE8\u91CA\uFF09` : `\u65AD\u8A00\u88AB\u5220\u9664\uFF1A- ${entry.text.trim().slice(0, 160)}`
          });
        }
      }
    }
    for (const entry of deleted) {
      if (/\b(test|it)\s*\(\s*["'`]/.test(entry.text)) {
        findings.push({
          file,
          line: entry.oldNo ?? 0,
          rule: "removed_test_definition",
          severity: "medium",
          evidence: `- ${entry.text.trim().slice(0, 200)}`
        });
      }
    }
  }
  return findings;
}
function readPatchOrGitDiff(args, root) {
  if (args.patch) {
    const patchPath = path13.isAbsolute(args.patch) ? args.patch : path13.resolve(root, args.patch);
    try {
      return fs13.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe = spawnSync3("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe.status !== 0 || String(probe.stdout).trim() !== "true") {
    log("\u5F53\u524D\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93\uFF0C\u89C6\u4E3A\u65E0\u6539\u52A8");
    return "";
  }
  const diff = spawnSync3("git", ["diff", "--unified=0", args.base, "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (diff.error || diff.status === null) {
    log(`git diff \u6267\u884C\u5931\u8D25: ${diff.error ? diff.error.message : "\u65E0\u72B6\u6001"}`);
    process.exit(2);
  }
  if (diff.status !== 0) {
    log(`git diff \u5931\u8D25 (exit ${diff.status}): ${String(diff.stderr || "").trim().slice(0, 200)}`);
    process.exit(2);
  }
  return String(diff.stdout || "");
}
function main2(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs3(argv);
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
  const root = path13.resolve(args.root);
  if (!fs13.existsSync(root) || !fs13.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const diffText = readPatchOrGitDiff(args, root);
  const parsedFiles = parseUnifiedDiff(diffText);
  const findings = analyzeDiff(parsedFiles);
  let failed = false;
  let reason = "";
  if (args.strict && findings.length > 0) {
    failed = true;
    reason = `--strict\uFF1A\u547D\u4E2D ${findings.length} \u6761`;
  } else if (args.failOn && findings.some((finding) => (SEVERITY_RANK[finding.severity] ?? 0) >= SEVERITY_RANK[args.failOn])) {
    failed = true;
    reason = `\u547D\u4E2D\u8FBE\u5230 --fail-on ${args.failOn} \u7EA7\u522B`;
  }
  const ok = !failed;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, findings })}
`);
  } else {
    console.log(`gate-edit-check: root=${root} \u68C0\u51FA ${parsedFiles.length} \u4E2A\u6587\u4EF6\uFF0C\u547D\u4E2D ${findings.length} \u6761`);
    for (const finding of findings) {
      console.log(`  ${finding.severity.toUpperCase().padEnd(6)} ${finding.file}:${finding.line} [${finding.rule}] ${finding.evidence}`);
    }
    if (failed) console.log(`\u7ED3\u8BBA: FAIL \u2014 ${reason}`);
    else console.log(`\u7ED3\u8BBA: PASS`);
  }
  return failed ? 1 : 0;
}
var invokedDirectly = Boolean(process.argv[1]) && path13.resolve(process.argv[1]) === fileURLToPath3(import.meta.url) && path13.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly) {
  try {
    process.exitCode = main2();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/lib/steering.mjs
import fs14 from "node:fs";
import path14 from "node:path";

// craft-usage/transcripts.ts
import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, lstat } from "node:fs/promises";
import { homedir } from "node:os";

// craft-usage/metering.ts
function count(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function sum(...parts) {
  let total = 0;
  for (const part of parts) {
    if (part === null) return null;
    total += part;
    if (!Number.isSafeInteger(total)) throw new RangeError("Unsafe token total");
  }
  return total;
}
function rawTokens(usage3) {
  return {
    input_tokens: count(usage3.input_tokens),
    output_tokens: count(usage3.output_tokens),
    cache_read_tokens: count(usage3.cache_read_tokens),
    cache_write_tokens: count(usage3.cache_write_tokens),
    reasoning_tokens: count(usage3.reasoning_tokens)
  };
}
function normalizeTokens(record) {
  const {
    input_tokens: input,
    output_tokens: output,
    cache_read_tokens: read3,
    cache_write_tokens: write,
    reasoning_tokens: reasoning
  } = rawTokens(record.usage);
  const separateCache = record.host === "claude" || record.inputKind === "separate";
  const totalInput = separateCache ? sum(input, read3, write) : input;
  const cached = write === null ? read3 : sum(read3, write);
  const uncached = separateCache ? input : input === null || cached === null ? null : count(input - cached);
  const visibleOnly = record.outputKind === "visible";
  const totalOutput = visibleOnly ? sum(output, reasoning) : output;
  const visible = visibleOnly ? output : output === null || reasoning === null ? null : count(output - reasoning);
  return {
    total_input_tokens: totalInput,
    uncached_input_tokens: uncached,
    cache_read_tokens: read3,
    cache_write_tokens: write,
    total_output_tokens: totalOutput,
    reasoning_tokens: reasoning,
    visible_output_tokens: visible,
    total_tokens: sum(totalInput, totalOutput)
  };
}
var dimensions = Object.keys(normalizeTokens({ host: "codex", usage: {} }));

// craft-usage/request-metadata.ts
import { createHash as createHash9 } from "node:crypto";

// craft-usage/transcripts.ts
import { join, relative, sep } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, lstat as lstat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash11 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash10 } from "node:crypto";
import fs15 from "node:fs";
import os4 from "node:os";
import path15 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path16 from "node:path";
import fs16 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs17 from "node:fs";
import path17 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
function load(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = safePath(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs17.existsSync(file) ? JSON.parse(fs17.readFileSync(file, "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read3 = (kind) => {
    const receipt = readTaskEvidence(root, kind, state);
    if (kind === "verify" && fp.scope === "commit" && receipt?.cleanHead !== fp.headSha) return null;
    return receipt?.diffHash === fp.digest && !receipt.mutatedDuringRun ? receipt : null;
  };
  const verify = read3("verify");
  const review = read3("review");
  const evidence = hash([verify, review, read3("coverage"), data.rows, data.author]);
  return { items, file, data, verify, review, evidence, managed: task.lifecycle };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token) => token.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify, managed) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)) && (!managed || linksImplementation(
    row.files.filter((f) => fs17.existsSync(safePath(root, f))),
    row.tests,
    verify
  )));
}
var downstream = ["deployment", "runtime", "reproduction", "followUp"];
function followUp(observations) {
  const rows = downstream.map((stage) => observations[stage]).filter(Boolean);
  const missing = downstream.filter((stage) => observations[stage]?.result !== "pass");
  const mixed = new Set(rows.map((row) => row.target)).size > 1;
  const state = !rows.length ? "unobserved" : mixed ? "mixed-targets" : rows.some((row) => row.result === "fail") ? "failed" : rows.some((row) => row.result === "paused") ? "paused" : missing.length ? "pending" : "reported";
  return { state, missing, authorized: false };
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review, evidence, managed } = load(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify, managed));
  const fresh2 = tested && data.verification === hash([evidence, data.qa, data.reviewer]);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh2 && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh2 && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, followUp: followUp(observations), verification, ready: rows.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows };
}

// craft-super-code/scripts/lib/progress.mjs
function implementationFiles(root, files) {
  const { docFiles } = classifyChangedFiles(root, { files });
  return files.filter((file) => !docFiles.includes(file) && !testPath.test(file));
}
function targets(root, files) {
  const behavior = implementationFiles(root, files);
  if (behavior.length) return behavior;
  const classified = classifyChangedFiles(root, { files });
  return classified.isPureDocs ? classified.docFiles : classified.executableFiles;
}
function localProof(root, task, fp, item, verify) {
  const expected = targets(root, item.files);
  const changed = expected.filter((f) => fp.files.includes(f));
  if (!changed.length || changed.length !== expected.length) return { reason: "missing_implementation", expected };
  if (classifyChangedFiles(root, { files: item.files }).isPureDocs) return { changed };
  const tests = new Set(item.files.filter((f) => testPath.test(f)));
  const fresh2 = verify?.ok && verify.status === "pass" && verify.antiGaming === true && checkReceiptFreshness(verify, { fp, taskId: task.taskId, currentBranch: task.branch }).fresh;
  if (fresh2 && verify.retirement) {
    for (const decision of verify.retirement.decisions) {
      for (const deleted of decision.deleted) {
        if (tests.delete(deleted)) tests.add(decision.replacement);
      }
    }
  }
  return {
    changed,
    tests: [...tests],
    reason: fresh2 ? "select_executed_tests" : "verify_current_diff",
    verification: fresh2 ? verify : null
  };
}

// craft-context/verification-receipts.ts
import { createHash as createHash12 } from "node:crypto";
import { spawnSync as spawnSync4 } from "node:child_process";
import fs20 from "node:fs";
import path19 from "node:path";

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
var FULLWIDTH = /[０-９＠]/;
function fold(text3) {
  return text3.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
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
  constructor(rules3, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active2 = rules3.filter((rule) => rule.enabled !== false);
    for (const rule of DEFAULT_RULES) {
      if ((rule.name === "password" || rule.name === "api_key") && active2.some((item) => item.name === rule.name)) {
        const prefix = rule.pattern.split(String.raw`\s*[:=]`)[0];
        active2.push({ ...rule, pattern: prefix + String.raw`\s*[:=]\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`, group: 2 });
      }
    }
    this.rules = active2.map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0)
        throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length)
      throw new Error("No rules enabled");
  }
  text(text3) {
    if (text3.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text3)) {
      let decoded = text3;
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
    const subject = FULLWIDTH.test(text3) ? fold(text3) : text3;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match2) => this.isProtected === void 0 || this.isProtected(match2[0])).map((match2) => [match2.index, match2.index + match2[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt)
        continue;
      for (const match2 of subject.matchAll(rule.regex)) {
        const range = match2.indices[rule.group];
        if (range && range[0] < range[1])
          matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    let protectedIndex = 0;
    for (const match2 of matches) {
      if (match2.start < end)
        continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match2.start)
        protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match2.end > protectedRanges[protectedIndex][0])
        continue;
      const value = text3.slice(match2.start, match2.end);
      const candidate = subject.slice(match2.start, match2.end);
      if (match2.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match2.name === "email" && isGitSshAddress(subject, match2.start, match2.end))
        continue;
      if (match2.name !== "email" && this.bypass?.(match2.name, value))
        continue;
      const replacement = match2.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match2.name, value);
      result += text3.slice(end, match2.start) + replacement;
      end = match2.end;
      this.count++;
      this.names.add(match2.name);
      this.values.push({ name: match2.name, value });
    }
    return result + text3.slice(end);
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

// craft-context/fs-lock.ts
import fs19 from "node:fs";
import { randomUUID as randomUUID4 } from "node:crypto";
import path18 from "node:path";
var DEFAULT_LOCK_STALE_MS = 10 * 60 * 1e3;

// craft-context/verification-receipts.ts
var VERIFY_FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_BYTES = 256 * 1024;

// craft-super-code/scripts/lib/document-impact.mjs
import fs21 from "node:fs";
import path20 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";
var rules2 = [
  [/domain|business|rules?|workflow|pricing|payment|业务|行为/i, ["domain", "requirements", "testing"]],
  [/(?:^|[^a-z])api(?:[^a-z]|$)|contract|openapi|event|\.proto$|接口|事件/i, ["contracts"]],
  [/schema|migration|\.sql$|数据结构/i, ["contracts", "data", "runbooks"]],
  [/architecture|module|架构|决策/i, ["architecture", "adr"]],
  [/docker|deploy|cron|monitor|发布|监控/i, ["runbooks"]],
  [/package\.json|pom\.xml|pyproject|build|构建/i, ["README.md", "AGENTS.md"]],
  [/bugfix|修复|缺陷/i, ["testing", "runbooks"]],
  [/refactor|重构/i, ["architecture"]]
];
function documentImpact(files, goal = "") {
  const sources = files.filter((f) => !/\.(?:mdx?|txt|rst|adoc|css|scss)$|(?:^|\/)(?:tests?|__tests__)\/|[.-]test\./i.test(f));
  const targets2 = /* @__PURE__ */ new Set();
  for (const file of sources) {
    for (const [pattern, keys] of rules2) if (pattern.test(file) || pattern.test(goal)) keys.forEach((k) => targets2.add(k));
  }
  return { sources, targets: [...targets2] };
}

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs22 from "node:fs";
var hash2 = (value) => digest(JSON.stringify(value));
var unique = (list) => Array.isArray(list) && new Set(list).size === list.length;
var label = (s) => typeof s === "string" && s.trim().length > 0 && s.length <= 500 && !sensitive(s);
function suggest({ acceptanceItems, scopeFiles }) {
  const combined = () => [{
    id: "main",
    goal: acceptanceItems.length === 1 ? acceptanceItems[0] : `\u8054\u5408\u9A8C\u8BC1 ${acceptanceItems.length} \u4E2A\u9A8C\u6536\u573A\u666F`,
    scenarios: acceptanceItems,
    files: scopeFiles,
    needs: [],
    check: "\u9010\u9879\u9A8C\u8BC1\u5B9E\u9645\u5165\u53E3\u4E0E\u9884\u671F\u7ED3\u679C"
  }];
  if (acceptanceItems.length === 1 || acceptanceItems.length > 64) return combined();
  const mentions = acceptanceItems.map((s) => new Set(s.split(/[\s`，。、,]+/u)));
  const shared = scopeFiles.filter((f) => !mentions.some((words) => words.has(f)));
  const plan = acceptanceItems.map((goal, i) => {
    const files = scopeFiles.filter((f) => mentions[i].has(f) || shared.includes(f));
    return {
      id: `result-${i + 1}`,
      goal,
      scenarios: [goal],
      files: files.length ? files : scopeFiles,
      needs: [],
      check: `\u4ECE\u5B9E\u9645\u5165\u53E3\u6838\u9A8C\u300C${goal}\u300D\u53CA\u5F02\u5E38\u53CD\u4F8B`.slice(0, 500)
    };
  });
  return JSON.stringify(plan).length > 32e3 ? combined() : plan;
}
function assess(items) {
  const ancestors = /* @__PURE__ */ new Map();
  const writers = /* @__PURE__ */ new Map();
  const signatures = /* @__PURE__ */ new Map();
  const notices = /* @__PURE__ */ new Set();
  for (const { id: id2, goal, scenarios, files, needs, check } of items) {
    if (/(?:新增|新建|引入).{0,12}(?:页面|模块|入口|规则库|插件|平台)/u.test(goal)) {
      notices.add(`${id2} \u6838\u5B9E\u5DF2\u6709\u80FD\u529B\u3001\u914D\u7F6E\u548C\u6570\u636E\u80FD\u5426\u590D\u7528\uFF0C\u8BF4\u660E\u65B0\u589E\u6982\u5FF5\u7684\u5FC5\u8981\u6027\u3002`);
    }
    if (/跳转|绕开|绕过|改用其他/u.test(goal)) notices.add(`${id2} \u4ECE\u539F\u5165\u53E3\u9A8C\u6536\u7528\u6237\u76EE\u6807\uFF0C\u786E\u8BA4\u662F\u5426\u5141\u8BB8\u6539\u53D8\u64CD\u4F5C\u8DEF\u5F84\u3002`);
    if (scenarios.length > 1) notices.add(`${id2} \u542B\u591A\u4E2A\u573A\u666F\uFF0C\u786E\u8BA4\u80FD\u5426\u72EC\u7ACB\u9A8C\u6536\u5E76\u5206\u522B\u4EA4\u4ED8\u3002`);
    if ([goal, check].some((value) => /^(?:todo|待定|待补充|通过)$/iu.test(value.trim()))) {
      notices.add(`${id2} \u8BF7\u5199\u660E\u53EF\u89C2\u5BDF\u7ED3\u679C\u3001\u5B9E\u9645\u5165\u53E3\u548C\u5931\u8D25\u6761\u4EF6\u3002`);
    }
    const indirect = new Set(needs.flatMap((dep) => [...ancestors.get(dep)]));
    for (const dep of needs) {
      if (indirect.has(dep)) notices.add(`${id2} \u5DF2\u95F4\u63A5\u4F9D\u8D56 ${dep}\uFF0C\u68C0\u67E5\u662F\u5426\u9700\u8981\u76F4\u63A5\u4F9D\u8D56\u3002`);
    }
    const upstream = /* @__PURE__ */ new Set([...indirect, ...needs]);
    ancestors.set(id2, upstream);
    const signature = hash2([[...scenarios].sort(), [...files].sort()]);
    if (signatures.has(signature)) {
      notices.add(`${id2} \u548C ${signatures.get(signature)} \u573A\u666F\u4E0E\u5199\u5165\u8303\u56F4\u76F8\u540C\uFF0C\u8003\u8651\u5408\u5E76\u6216\u660E\u786E\u5404\u81EA\u7ED3\u679C\u3002`);
    }
    signatures.set(signature, id2);
    for (const file of files) {
      const others = writers.get(file) ?? [];
      const conflict = others.find((other) => !upstream.has(other));
      if (conflict) notices.add(`${id2} \u548C ${conflict} \u5171\u4EAB\u5199\u5165\u6587\u4EF6\uFF0C\u9700\u4E32\u884C\u6267\u884C\u6216\u5212\u5206\u6587\u4EF6\u8303\u56F4\u3002`);
      writers.set(file, [...others, id2]);
    }
  }
  return [...notices];
}
function organize(task, input) {
  requireInput(Array.isArray(input) && input.length > 0 && input.length <= 64, "\u5B9E\u65BD\u8BA1\u5212\u9700\u8981 1 \u81F3 64 \u4E2A\u4EA4\u4ED8\u9879");
  const ids = /* @__PURE__ */ new Set();
  const covered = /* @__PURE__ */ new Set();
  const writes = /* @__PURE__ */ new Set();
  const pending = input.map((item) => {
    requireInput(item && typeof item.id === "string" && /^[a-zA-Z][\w-]{0,39}$/u.test(item.id) && !ids.has(item.id), "\u4EA4\u4ED8\u9879\u6807\u8BC6\u65E0\u6548\u6216\u91CD\u590D");
    const { id: id2, goal, scenarios, files, needs, check } = item;
    ids.add(id2);
    requireInput(label(goal) && label(check) && unique(needs), "\u8BF7\u8865\u5145\u76EE\u6807\u3001\u9A8C\u8BC1\u65B9\u5F0F\u548C\u4E0D\u91CD\u590D\u7684\u4F9D\u8D56");
    requireInput(
      unique(scenarios) && scenarios.length && scenarios.every((s) => task.acceptanceItems.includes(s)),
      "\u9A8C\u6536\u573A\u666F\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    requireInput(
      unique(files) && files.length && files.every((file) => task.scopeFiles.includes(file)),
      "\u5199\u5165\u6587\u4EF6\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    for (const s of scenarios) covered.add(s);
    for (const f of files) writes.add(f);
    return { id: id2, goal, scenarios, files, needs, check };
  });
  requireInput(task.acceptanceItems.every((s) => covered.has(s)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u9A8C\u6536\u573A\u666F");
  requireInput(task.scopeFiles.every((f) => writes.has(f)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u8303\u56F4\u5185\u6587\u4EF6");
  const ordered = [];
  const done = /* @__PURE__ */ new Set();
  while (pending.length) {
    const index = pending.findIndex((item2) => item2.needs.every((id2) => done.has(id2)));
    requireInput(index >= 0, "\u4EA4\u4ED8\u4F9D\u8D56\u672A\u77E5\u6216\u6210\u73AF");
    const [item] = pending.splice(index, 1);
    done.add(item.id);
    ordered.push(item);
  }
  requireInput(JSON.stringify(ordered).length <= 32e3, "\u5B9E\u65BD\u8BA1\u5212\u8FC7\u957F\uFF0C\u8BF7\u6309\u91CC\u7A0B\u7891\u7F29\u5C0F\u8303\u56F4");
  return ordered;
}
function snapshot(root, file) {
  const name = safePath(root, file);
  const stat = fs22.statSync(name, { throwIfNoEntry: false });
  if (!stat) return null;
  requireInput(stat.isFile() && stat.size <= 16777216, "\u4EA4\u4ED8\u9879\u9700\u8981\u53EF\u6838\u9A8C\u7684\u666E\u901A\u6587\u4EF6");
  return digest(fs22.readFileSync(name));
}
function testSnapshot(root, tests) {
  return hash2(tests.map((file) => [file, snapshot(root, file)]));
}
function schedule(root, ordered, saved, key, changed) {
  const completed = /* @__PURE__ */ new Map();
  const occupied2 = /* @__PURE__ */ new Set();
  const parallel = [];
  const waiting = [];
  let next;
  for (const item of ordered) {
    const { id: id2, files, needs } = item;
    if (!needs.every((dep) => completed.has(dep))) {
      waiting.push(id2);
      continue;
    }
    const binding = hash2([
      key,
      id2,
      needs.map((dep) => completed.get(dep)),
      files.map((f) => snapshot(root, f))
    ]);
    const receipt = saved[`deliver-${id2}`];
    const fresh2 = receipt?.binding === binding && (!receipt.tests || testSnapshot(root, receipt.tests) === receipt.testSnapshot);
    const status = fresh2 ? receipt.result : "unverified";
    if (status === "pass") {
      completed.set(id2, hash2(receipt));
      continue;
    }
    if (files.some((file) => occupied2.has(file))) {
      waiting.push(id2);
      continue;
    }
    for (const file of files) occupied2.add(file);
    if (next && next.status === "blocked" && status !== "blocked") {
      waiting.push(next.current.id);
      next = void 0;
    }
    if (!next) {
      next = {
        stage: "deliver",
        title: "\u5B9E\u73B0\u5E76\u9A8C\u8BC1\u4EA4\u4ED8\u9879",
        current: item,
        binding,
        status,
        criteria: ["\u5B9E\u73B0\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u9488\u5BF9\u6027\u6D4B\u8BD5\u548C\u53CD\u4F8B\u8BC1\u636E"],
        changed: files.some((f) => changed.includes(f))
      };
    } else if (status === "blocked") waiting.push(id2);
    else parallel.push(id2);
  }
  return {
    next,
    progress: { items: ordered, completed: [...completed.keys()], parallel, waiting },
    binding: hash2([...completed])
  };
}

// craft-super-code/scripts/lib/lifecycle.mjs
import fs23 from "node:fs";
import path21 from "node:path";
var criteria = {
  requirements: ["\u7528\u6237\u76EE\u6807\u4E0E\u6210\u529F\u6307\u6807", "\u975E\u76EE\u6807\u4E0E\u7EA6\u675F", "\u6B63\u5E38\u8DEF\u5F84\u548C\u5F02\u5E38\u573A\u666F"],
  model: ["\u9886\u57DF\u672F\u8BED\u4E0E\u5DF2\u6709\u5B9A\u4E49", "\u4E1A\u52A1\u4E0D\u53D8\u91CF\u4E0E\u8FB9\u754C"],
  design: ["\u7528\u6237\u8DEF\u5F84\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u5907\u9009\u65B9\u6848\u53CA\u53D6\u820D", "\u517C\u5BB9\u6027\u4E0E\u5931\u8D25\u6062\u590D"],
  design_review: ["\u72EC\u7ACB\u590D\u8FF0\u76EE\u6807", "\u53CD\u4F8B\u4E0E\u9057\u6F0F\u68C0\u67E5", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  outcomes: ["\u53EF\u72EC\u7ACB\u9A8C\u6536\u7684\u5207\u7247", "\u4F9D\u8D56\u987A\u5E8F\u548C\u56DE\u5F52\u8303\u56F4"],
  implement: ["\u5148\u89C2\u5BDF\u5931\u8D25", "\u6700\u5C0F\u5B9E\u73B0\u4E0E\u56DE\u5F52"],
  verify: ["\u5B9E\u9645\u9879\u76EE\u547D\u4EE4\u548C\u65AD\u8A00\u6709\u6548\u6027"],
  coverage: ["\u589E\u91CF\u5355\u5143\u6D4B\u8BD5\u884C\u3001\u5206\u652F\u5206\u522B\u8FBE\u5230\u8BA1\u5212\u9608\u503C"],
  review: ["\u5F53\u524D\u589E\u91CF\u72EC\u7ACB\u8BC4\u5BA1\u901A\u8FC7"],
  audit: ["\u5206\u652F\u57FA\u7EBF\u4E0E\u8303\u56F4", "\u98CE\u9669\u4E0E\u5F02\u5E38\u8DEF\u5F84", "\u53EF\u7EF4\u62A4\u6027\u4E0E\u4F9D\u8D56\u65B9\u5411", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  documentation: ["\u6309\u53D8\u66F4\u8BF4\u660E\u6587\u6863\u5F71\u54CD\u6216\u65E0\u9700\u66F4\u65B0\u7684\u7406\u7531", "\u6838\u5BF9\u6743\u5A01\u6765\u6E90\u3001\u4EE3\u7801\u3001\u56DE\u5F52\u7ED3\u679C\u4E0E\u53D7\u5F71\u54CD\u7684\u5386\u53F2\u77E5\u8BC6"],
  qa: ["\u72EC\u7ACB\u9A8C\u6536\u6BCF\u4E2A\u573A\u666F\u53CA\u53EF\u89C2\u5BDF\u7ED3\u679C"],
  retro: ["\u95EE\u9898\u6216\u65E0\u5F02\u5E38\u7684\u8BC1\u636E", "\u6839\u56E0\u4E0E\u53CD\u4F8B", "\u9884\u9632\u63AA\u65BD\u6216\u65E0\u9700\u6C89\u6DC0\u7684\u4F9D\u636E"],
  learn: ["\u9002\u7528\u8303\u56F4", "\u590D\u9A8C\u65B9\u5F0F", "\u5931\u6548\u6761\u4EF6"],
  acceptance_gate: ["\u9A8C\u6536\u9879\u5168\u90E8\u901A\u8FC7\u4E14\u8BC1\u636E\u4ECD\u6709\u6548"]
};
var titles = {
  requirements: "\u9700\u6C42\u8BF4\u660E",
  model: "\u4E1A\u52A1\u6A21\u578B",
  design: "\u6280\u672F\u65B9\u6848",
  design_review: "\u65B9\u6848\u8BC4\u5BA1",
  outcomes: "\u5B9E\u65BD\u8BA1\u5212",
  implement: "\u7F16\u7801\u5B9E\u73B0",
  verify: "\u6D4B\u8BD5\u9A8C\u8BC1",
  coverage: "\u589E\u91CF\u8986\u76D6\u7387",
  review: "\u4EE3\u7801\u8BC4\u5BA1",
  audit: "\u5206\u652F\u5BA1\u8BA1",
  documentation: "\u6587\u6863\u7EF4\u62A4",
  qa: "\u72EC\u7ACB\u9A8C\u6536",
  retro: "\u590D\u76D8",
  learn: "\u7ECF\u9A8C\u6C89\u6DC0",
  acceptance_gate: "\u6574\u4F53\u9A8C\u6536"
};
var native = /* @__PURE__ */ new Set(["implement", "verify", "coverage", "review", "qa", "acceptance_gate"]);
var independent = /* @__PURE__ */ new Set(["audit", "design_review"]);
var hash3 = (value) => digest(JSON.stringify(value));
var docs = /\.(?:mdx?|rst|adoc|txt)$/iu;
function lifecyclePlan(checks, files) {
  const high = checks.some((c) => ["\u63A5\u53E3\u517C\u5BB9", "\u72B6\u6001\u4E0E\u5E76\u53D1", "\u5B89\u5168\u8FB9\u754C", "\u8C03\u7528\u65B9\u56DE\u5F52"].includes(c));
  const light = !high && files.length > 0 && files.every((f) => /\.(?:mdx?|rst|adoc|css|scss)$/iu.test(f));
  const stages = [
    ...light ? [] : ["requirements", ...high ? ["model", "design", "design_review", "outcomes"] : ["design", "outcomes"]],
    "implement",
    "verify",
    "coverage",
    "review",
    ...high ? ["audit"] : [],
    "documentation",
    "qa",
    "retro",
    "learn",
    "acceptance_gate"
  ];
  return stages.map((stage) => ({
    stage,
    title: titles[stage],
    criteria: criteria[stage],
    independent: independent.has(stage),
    native: native.has(stage),
    conditional: stage === "learn" || stage === "retro" && !high
  }));
}
function read2(root, file) {
  const target2 = safePath(root, file);
  const stat = fs23.lstatSync(target2, { throwIfNoEntry: false });
  if (!stat) return {};
  requireInput(stat.isFile() && stat.size <= 262144, "Invalid stage evidence");
  return JSON.parse(fs23.readFileSync(target2, "utf8"));
}
var planning = ["requirements", "design", "outcomes"];
var standardChecks = ["\u9A8C\u8BC1", "\u589E\u91CF\u8986\u76D6\u7387", "\u72EC\u7ACB\u8BC4\u5BA1", "\u4EA7\u54C1\u9A8C\u6536"];
var riskSignal = /(?:^|[^a-z\d])(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|schema|hook|guard|policy|prisma|dbproxy|tenant|concurren|read[-_ ]only)|权限|鉴权|授权|认证|租户|隐私|敏感|资金|支付|退款|迁移|状态机|并发|只读|禁止写入/iu;
function concrete(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  const text3 = value.replace(/\[L[0-5]\]/giu, "").trim();
  return text3.length >= 4 && !sensitive(value) && !riskSignal.test(value) && !/^(?:todo|tbd|none|pass|passed|skip|done|ok|通过|待补充|符合预期|已完成)?$/iu.test(text3.replace(/[\s\p{P}\p{S}]/gu, ""));
}
function smallWorkspace(root, fp, limit) {
  if (fp.clean) return true;
  let lines2 = 0;
  const pending = new Set(fp.files);
  for (const row of git(root, "diff", "--numstat", "--no-renames", "-z", fp.baseSha, "--").split("\0")) {
    if (!row) continue;
    const match2 = /^(\d+)\t(\d+)\t(.+)$/u.exec(row);
    if (!match2 || !pending.delete(match2[3])) return false;
    lines2 += Number(match2[1]) + Number(match2[2]);
  }
  for (const file of fp.untrackedHashed) {
    if (!pending.delete(file)) return false;
    const text3 = fs23.readFileSync(safePath(root, file), "utf8");
    if (text3) lines2 += text3.split("\n", limit + 2).length - Number(text3.endsWith("\n"));
  }
  return !pending.size && lines2 > 0 && lines2 <= limit;
}
function canReusePlan(root, task, fp, saved) {
  const { configuration, scopeFiles: files, planSummary, acceptanceItems, checks } = task;
  if (task.mode !== "auto" || task.strictLifecycle !== false || process.env.SC_STRICT_LIFECYCLE === "1" || task.requirementsBaseline || planning.some((stage) => Object.hasOwn(saved, stage)) || task.gate !== "plan" || task.action !== "IMPLEMENT" || task.approved !== true || !task.planHash || task.planHash !== task.approvedPlanHash) return false;
  if (checks.length !== standardChecks.length || !standardChecks.every((check) => checks.includes(check)) || task.constraints?.some((rule) => rule !== "scope-only") || acceptanceItems.length !== 1 || !concrete(planSummary) || !concrete(acceptanceItems[0])) return false;
  const review = configuration?.review;
  if (configuration?.invalid !== false || !review || review.maxSmallLines <= 0 || !files.length || files.length > Math.min(2, review.maxSmallFiles) || fp.scope !== "workspace" || !fp.ok || !task.baseSha || fp.baseSha !== task.baseSha || fp.binaryFiles.length || fp.files.some((file) => !files.includes(file))) return false;
  const scope = classifyChangedFiles(root, { files });
  const impact = documentImpact(files, `${planSummary}
${acceptanceItems[0]}`);
  if (scope.files.length !== files.length || scope.configOrCiFiles.length || scope.otherFiles.length || !scope.executableFiles.some((file) => !testPath.test(file)) || impact.targets.some((key) => ["domain", "contracts"].includes(key) || configuration.authoritative.includes(key))) return false;
  try {
    for (const file of files) {
      if (coverageForPath(configuration, file).risk !== "low" || riskSignal.test(file) || /[*?\[\]{}]/u.test(file)) return false;
      const full = safePath(root, file);
      if (path21.relative(root, full).split(path21.sep).join("/") !== file || fp.files.includes(file) && !fs23.statSync(full).isFile()) return false;
    }
    return smallWorkspace(root, fp, Math.min(80, review.maxSmallLines));
  } catch {
    return false;
  }
}
function inspectStages(root, dir, task, fp, receipts, product, { strictLifecycle } = {}) {
  const plan = lifecyclePlan(task.checks, task.scopeFiles);
  const high = plan.some((r) => r.stage === "audit");
  const file = path21.join(dir, "stages.json");
  const saved = read2(dir, file);
  const correction = read2(dir, path21.join(dir, "correction.json"));
  const reasons = [.../* @__PURE__ */ new Set([
    ...task.retrospective ?? [],
    ...correction.plan === task.planHash ? ["correction"] : [],
    ...receipts.verify?.recoveredFromFailure ? ["recovery"] : []
  ])];
  let key = hash3([task.taskId, task.branch, task.planVersion, task.planHash, task.baseSha]);
  const completed = [];
  let progress;
  const reuse = !high && !strictLifecycle && !reasons.includes("replan") && canReusePlan(root, task, fp, saved);
  if (reuse) {
    const items = organize(task, [{ ...suggest(task)[0], goal: task.planSummary, check: task.acceptanceItems[0] }]);
    progress = { items, assessment: assess(items) };
    key = hash3([key, items]);
  }
  let candidate = false;
  let before = true;
  for (const row of plan) {
    const { stage } = row;
    if (reuse && planning.includes(stage)) continue;
    if (stage === "implement") {
      before = false;
      key = hash3([key, fp.scope, fp.digest, fp.headSha, receipts]);
    }
    if (stage === "qa") key = hash3([key, product?.rows, reasons]);
    if (row.native || stage === "retro" && !high && !reasons.length || stage === "learn" && !candidate) continue;
    const entry = saved[stage];
    if (entry?.binding !== key || entry.result !== "pass") {
      const status = entry?.binding === key ? entry.result : "unverified";
      const next = {
        ...row,
        binding: key,
        before,
        status,
        reasons,
        completed,
        documents: fp.files.filter((f) => docs.test(f)),
        impact: documentImpact(fp.files, task.planSummary),
        requiresDocument: task.checks.includes("\u63A5\u53E3\u517C\u5BB9") || documentImpact(fp.files, task.planSummary).targets.some((key2) => ["contracts", "domain"].includes(key2) || task.configuration?.authoritative?.includes(key2)),
        documentTargets: task.scopeFiles.filter((f) => docs.test(f)),
        scenarios: task.acceptanceItems
      };
      if (stage === "design" || stage === "requirements") {
        next.guidance = [
          ...task.acceptanceItems.length > 1 ? ["\u9010\u9879\u6838\u5BF9\u6210\u529F\u4E0E\u5931\u8D25\u573A\u666F\uFF0C\u627E\u51FA\u8DE8\u573A\u666F\u7EA6\u675F"] : [],
          ...high ? ["\u5217\u51FA\u5173\u952E\u4F9D\u8D56\u3001\u6062\u590D\u8DEF\u5F84\u548C\u72EC\u7ACB\u8BC4\u5BA1\u6240\u9700\u7684\u8BBE\u8BA1\u4F9D\u636E"] : [],
          ...next.requiresDocument && !next.documentTargets.length ? ["\u5C06\u516C\u5F00\u63A5\u53E3\u6587\u6863\u7EB3\u5165\u8BA1\u5212\u540E\u518D\u5F00\u59CB\u5B9E\u73B0"] : []
        ];
      }
      if (stage === "outcomes") {
        next.suggested = suggest(task);
        next.assessment = assess(next.suggested);
      }
      return { next, file, saved, progress, author: product?.author };
    }
    completed.push(stage);
    key = hash3([key, entry]);
    if (stage === "outcomes") {
      const items = organize(task, entry.outcomes);
      if (items.length > 1) {
        const work = schedule(root, items, saved, key, fp.files);
        progress = work.progress;
        if (work.next) {
          const proof = localProof(root, task, fp, work.next.current, receipts.verify);
          const required = { ...proof };
          delete required.verification;
          return { next: { ...work.next, progress, required, completed }, progress, file, saved, proof };
        }
        key = hash3([key, work.binding]);
      } else progress = { items };
      progress.assessment = assess(items);
    }
    if (stage === "retro") candidate = Boolean(entry.lesson);
  }
  return { completed, progress, saved };
}

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync5 } from "node:child_process";
import { createHash as createHash13 } from "node:crypto";
import fs25 from "node:fs";
import path23 from "node:path";

// craft-super-code/scripts/lib/context-settlement.mjs
import fs24 from "node:fs";
import { createRequire } from "node:module";
import path22 from "node:path";
function settleTaskContext(root, taskId, owner, { env = process.env, input = {}, managed } = {}) {
  const session = input.session_id ?? input.sessionId ?? input.conversationId;
  if (!owner || !taskId || !/^[\w-][\w.-]{0,127}$/u.test(taskId) || session && session !== owner || env.SC_TASK_ID && env.SC_TASK_ID !== taskId || env.SC_SESSION_ID && env.SC_SESSION_ID !== owner || env.SC_AGENT_ID || env.CODEX_AGENT_ID || env.CLAUDE_CODE_AGENT_ID || !managed && [env.CODEX_THREAD_ID, env.CLAUDE_SESSION_ID, env.ANTIGRAVITY_CONVERSATION_ID].some((id2) => id2 && id2 !== owner) || env.SC_CONTINUITY === "off" || env.CRAFT_CTX_AUTO_LEARN === "off" || env.CRAFT_CTX_READ_ONLY === "1" || input.readOnly || input.agent_id || input.stop_hook_active || input.stopHookActive || !input.cwd && input.workspacePaths?.length > 1) return 0;
  try {
    const dir = resolveRuntimeTmpDir(root, { deferCreate: true });
    const queue = path22.join(dir, "tasks", taskId, "ctx-verifications.json");
    if (!fs24.lstatSync(queue, { throwIfNoEntry: false })?.isFile() || fs24.realpathSync(queue) !== queue) return 0;
    const module = path22.basename(import.meta.dirname) === "lib" ? "../settle-context.mjs" : "./settle-context.mjs";
    return createRequire(import.meta.url)(module).settle(root, taskId, owner, managed, env);
  } catch {
    process.stderr.write("[craft] Context settlement unavailable. Retry craft-ctx learn with the original task.\n");
    return 0;
  }
}

// craft-super-code/scripts/lib/task-state.mjs
function meetsThreshold(covered, total, threshold) {
  return total === 0 || covered * 100 / total >= threshold;
}
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
var TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:^|\/)test-[^/]+$|\.(?:test|spec)\.[^.]+$|_test\.go$|Test\.java$/iu;
var HIGH_RISK_PATH_RE = /(?:^|\/)(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|migrations|schema|hook|hooks|guard|policy|prisma|dbproxy)[^/]*|(?:^|\/).*\.sql$/iu;
function countChangedLines(root, fp) {
  let args;
  if (fp.scope === "staged") {
    args = ["diff", "--cached", "--numstat", fp.baseSha || "HEAD"];
  } else if (fp.scope === "commit") {
    args = ["diff", "--numstat", fp.baseSha || "HEAD~1", fp.targetRef || "HEAD"];
  } else {
    args = ["diff", "--numstat", "HEAD"];
  }
  const res = spawnSync5("git", args, { cwd: root, encoding: "utf8", timeout: 3e3, windowsHide: true });
  if (res.error || res.status !== 0) return Number.POSITIVE_INFINITY;
  let total = 0;
  const seen = /* @__PURE__ */ new Set();
  for (const line of String(res.stdout || "").split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const parts = line.split("	");
    if (parts.length < 3) continue;
    const add = Number(parts[0]);
    const del = Number(parts[1]);
    if (Number.isFinite(add)) total += add;
    if (Number.isFinite(del)) total += del;
    seen.add(parts.slice(2).join("	"));
  }
  for (const rel of fp.files || []) {
    if (seen.has(rel)) continue;
    try {
      const full = path23.join(root, rel);
      const stat = fs25.lstatSync(full, { throwIfNoEntry: false });
      if (stat && stat.isFile() && stat.size <= 512 * 1024) {
        total += fs25.readFileSync(full, "utf8").split(/\r?\n/u).length;
      }
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }
  return total;
}
function readJsonSafe(filePath) {
  if (!fs25.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs25.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id2 = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id2)) throw new Error("invalid task id");
  return id2;
}
function getCurrentBranch(root) {
  const res = spawnSync5("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId, { deferCreate = false } = {}) {
  const base = resolveRuntimeTmpDir(root, { deferCreate });
  let cursor = base;
  for (const part of ["tasks", sanitizeTaskId(taskId)]) {
    cursor = path23.join(cursor, part);
    if (fs25.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path23.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path23.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path23.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path23.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path23.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, "task-gate.json"));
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
  if (task.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    freshness.planChanged = true;
    freshness.effectiveApproved = false;
    freshness.staleReasons.push("configuration_changed");
  }
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}
function readTaskFile(dir, name) {
  const info = fs25.lstatSync(path23.join(dir, name), { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1) throw new Error("Unsafe task file");
  const data = readEvidence(dir, name, 8 * 1024 * 1024);
  try {
    return JSON.parse(data);
  } catch {
    throw new Error("Invalid task JSON");
  }
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path23.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const dir = getTaskDir(resolvedRoot, taskId, { deferCreate: true });
    const before = fs25.lstatSync(dir, { bigint: true, throwIfNoEntry: false });
    if (!before) return null;
    const perTask = readTaskFile(dir, `${kind}-last.json`);
    if (perTask?.taskId !== taskId) return null;
    const task = readTaskFile(dir, "state.json");
    if (!task) {
      if (kind !== "verify" || perTask.standalone !== true || perTask.planHash !== void 0 || perTask.planVersion !== void 0) return null;
    } else if (task.taskId !== taskId || !task.planHash || !Number.isSafeInteger(task.planVersion) || task.planVersion < 1 || task.planHash !== perTask.planHash || task.planVersion !== perTask.planVersion) return null;
    if (dir !== getTaskDir(resolvedRoot, taskId, { deferCreate: true })) return null;
    const after = fs25.lstatSync(dir, { bigint: true });
    return before.dev === after.dev && before.ino === after.ino ? perTask : null;
  }
  const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function resolveCoverageBase(root, ref) {
  const result = spawnSync5(
    "git",
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
    { cwd: root, encoding: "utf8", windowsHide: true, timeout: 3e3 }
  );
  return result.status === 0 ? result.stdout.trim() : null;
}
function checkReceiptFreshness(receipt, { fp, currentBranch, taskId, root }) {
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
  const customBase = receipt.base && receipt.base !== "HEAD" && receipt.base !== fp.baseSha;
  if (receipt.baseSha !== void 0 && receipt.baseSha !== fp.baseSha || receipt.base === null || customBase && fp.scope !== "commit" && (!root || resolveCoverageBase(root, receipt.base) !== fp.baseSha)) {
    reasons.push("base_mismatch");
  }
  const recordedHash = receipt.diffHash ?? receipt.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}
var coverageMetrics = ["lines", "branches"];
function validCounts(row) {
  return coverageMetrics.every((key) => {
    const item = row[key];
    return Number.isSafeInteger(item?.total) && Number.isSafeInteger(item.covered) && item.covered >= 0 && item.covered <= item.total && item.status !== "unverified";
  }) && row.lines.total > 0;
}
function meetsPair(row, thresholds) {
  return meetsThreshold(row.lines.covered, row.lines.total, thresholds.lineThreshold) && meetsThreshold(row.branches.covered, row.branches.total, thresholds.branchThreshold);
}
function hasBehavior(verify, taskState, fp) {
  return taskState.effectiveApproved && verify?.taskId === taskState.taskId && verify.ok === true && verify.diffHash === fp.digest && verify.status === "pass" && verify.exitCode === 0 && verify.checks?.tests === "pass" && verify.checks.behavior === "pass" && verify.scope === fp.scope && verify.branch === fp.branch && verify.baseSha === fp.baseSha && fp.baseSha === taskState.task.baseSha && checkReceiptFreshness(verify, { fp, currentBranch: fp.branch, taskId: taskState.taskId }).fresh;
}
function coverageDecision(report, config, { fp, taskState, verify }) {
  const incomplete = { status: "unverified", reason: "incomplete_coverage" };
  if (report.status === "unverified" || report.missingDiffFiles?.length || report.missingFiles?.length || report.staleReports?.length || report.missingLineData?.length || report.missingBranchData?.length) return incomplete;
  const files = classifyChangedFiles(null, { fingerprint: fp }).executableFiles;
  const excluded = new Set(Array.isArray(report.excluded) ? report.excluded : []);
  if (report.executedTests?.length && (!hasBehavior(verify, taskState, fp) || !Array.isArray(verify.behaviorLinks) || !report.executedTests.every((test) => verify.behaviorLinks.some((link) => link.test === test && !excluded.has(link.file))))) return incomplete;
  if (report.status === "not_applicable" && report.lines?.total === 0 && report.branches?.total === 0 && files.every((file) => excluded.has(file))) {
    return { status: "not_applicable", reason: "no_executable_changes" };
  }
  if (!validCounts(report)) return incomplete;
  const groups = report.groups;
  const failed = { status: "fail", reason: "coverage_below_threshold" };
  const passed = { status: "pass", reason: "ok" };
  if (groups === void 0) {
    if (report.thresholdMet !== void 0 || config.riskPolicy.risk || Object.keys(config.riskPolicy.paths).length) return incomplete;
    return files.every((file) => meetsPair(report, coverageForPath(config, file).thresholds)) ? passed : failed;
  }
  if (!Array.isArray(groups) || !groups.length || groups.some((g) => !g || !validCounts(g) || !Array.isArray(g.files) || !g.files.length)) return incomplete;
  const measured = new Set(groups.flatMap((group) => group.files));
  if (report.base !== null && files.some((file) => !measured.has(file) && !excluded.has(file))) return incomplete;
  if (coverageMetrics.some((key) => !Array.isArray(report[key].uncovered)) || [...measured].some((file) => typeof file !== "string")) return incomplete;
  if (coverageMetrics.some((key) => ["total", "covered"].some((field) => groups.reduce((n, group) => n + group[key][field], 0) !== report[key][field]))) return incomplete;
  let thresholdMet = true, low = true;
  for (const group of groups) {
    for (const file of group.files) {
      const policy = coverageForPath(config, file);
      if (policy.risk !== group.risk) return incomplete;
      thresholdMet &&= meetsPair(group, policy.thresholds);
      low &&= policy.risk === "low";
    }
  }
  const { smallChangeLines, smallChangeBranches } = config.testStrategy;
  const lines2 = report.lines.total < smallChangeLines;
  const branches = report.branches.total < smallChangeBranches;
  const { project, floor } = config.riskPolicy;
  const hard = (key) => Math.max(project[key] ?? 0, floor[key] ?? 0, config.overrides[key] ?? 0);
  const minimums = { lineThreshold: hard("lineThreshold"), branchThreshold: hard("branchThreshold") };
  const reason = thresholdMet ? "threshold_met" : !low ? "not_low_risk" : !lines2 || !branches ? "not_small" : !meetsPair(report, minimums) ? "explicit_floor" : !report.lines.covered || report.branches.total && !report.branches.covered ? "missing_hits" : report.base === null || !hasBehavior(verify, taskState, fp) ? "missing_behavior" : "verified_low_risk";
  const applied = reason === "verified_low_risk";
  const items = [...lines2 ? report.lines.uncovered : [], ...branches ? report.branches.uncovered : []].map((item) => ({ ...item, reason }));
  if (applied && items.length !== report.lines.total - report.lines.covered + report.branches.total - report.branches.covered) return incomplete;
  const smallChange = { lines: lines2, branches, smallChangeLines, smallChangeBranches, applied, reason, items };
  return { ...thresholdMet || applied ? passed : failed, thresholdMet, smallChange };
}
function evaluateDeliveryEvidence(root, options = {}) {
  const resolvedRoot = path23.resolve(root);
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
    if (verifyRec.checks?.behavior === "fail") {
      verify = { status: "fail", reason: "behavior_failed", receipt: verifyRec };
    } else if (verifyRec.status === "unverified" || fileClasses.requiresCoverage && verifyRec.ok && verifyRec.checks && verifyRec.checks.tests !== "pass") {
      verify = { status: "unverified", reason: verifyRec.reason || "missing_test_results", receipt: verifyRec };
    } else if (verifyRec.ok !== true || verifyRec.status === "fail") {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else if (!fresh2.fresh) {
      verify = { status: "unverified", reason: fresh2.reasons[0] || "unverified", reasons: fresh2.reasons, receipt: verifyRec };
    } else {
      verify = { status: "pass", reason: "ok", diffHash: fresh2.recordedHash, receipt: verifyRec };
    }
  }
  const covRequired = hasChanges && fileClasses.requiresCoverage;
  const config = task?.configuration ?? projectPolicy(resolvedRoot, task?.thresholds, void 0, true);
  let coverage;
  if (!hasChanges) {
    coverage = { status: "not_applicable", reason: "no_changes", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    coverage = { status: "not_applicable", reason: "pure_docs", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && !fileClasses.requiresCoverage) {
    coverage = { status: "not_applicable", reason: "no_executable_source", required: false, receipt: covRec };
  } else if (fp.status === "unknown") {
    coverage = { status: "unverified", reason: "target_unknown", required: covRequired, reasons: fp.unknownReasons, receipt: covRec };
  } else if (task?.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    coverage = { status: "unverified", reason: "configuration_changed", required: true, receipt: covRec };
  } else if (!covRec) {
    coverage = { status: "unverified", reason: "missing_coverage", required: true, receipt: null };
  } else if (covRec.status !== "unverified" && (covRec.ok !== true || covRec.status === "fail")) {
    coverage = { status: "fail", reason: "coverage_below_threshold", required: covRequired, receipt: covRec };
  } else {
    const fresh2 = checkReceiptFreshness(covRec, { fp, currentBranch, taskId, root: resolvedRoot });
    if (!fresh2.fresh) {
      coverage = { status: "unverified", reason: fresh2.reasons[0] || "stale_diff_hash", reasons: fresh2.reasons, required: covRequired, receipt: covRec };
    } else {
      const decision = coverageDecision(covRec, config, { fp, taskState, verify: verifyRec });
      coverage = { ...decision, required: covRequired, diffHash: fresh2.recordedHash, receipt: covRec };
    }
  }
  let policyReview = { mode: "smart", maxSmallFiles: 2, maxSmallLines: 80 };
  try {
    policyReview = projectPolicy(resolvedRoot, {}, task?.configuration, true).review ?? policyReview;
  } catch {
  }
  const rawReviewMode = String(options.autoReviewMode ?? env.SC_AUTO_REVIEW ?? policyReview.mode ?? "smart").trim().toLowerCase();
  const autoReviewMode = rawReviewMode === "auto" ? "smart" : rawReviewMode;
  let review;
  if (autoReviewMode === "off") {
    review = { status: "not_applicable", reason: "review_disabled", receipt: reviewRec };
  } else if (!hasChanges) {
    review = { status: "not_applicable", reason: "no_changes", receipt: reviewRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs && autoReviewMode !== "always") {
    review = { status: "not_applicable", reason: "pure_docs", receipt: reviewRec };
  } else if (fp.status === "unknown") {
    review = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: reviewRec };
  } else {
    const nonDocFiles = fileClasses.files.filter((f) => !fileClasses.docFiles.includes(f));
    const isPureTests = nonDocFiles.length > 0 && nonDocFiles.every((f) => TEST_FILE_RE.test(f));
    const hasHighRiskPath = nonDocFiles.some((f) => HIGH_RISK_PATH_RE.test(f) || coverageForPath(config, f).risk === "critical") || task?.publicApiChange === true || task?.stateOrConcurrency === true;
    const isSmartExempt = autoReviewMode === "smart" && !task?.strictLifecycle && (isPureTests || !hasHighRiskPath && nonDocFiles.length <= policyReview.maxSmallFiles && countChangedLines(resolvedRoot, fp) <= policyReview.maxSmallLines);
    if (isSmartExempt) {
      const fresh2 = reviewRec ? checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId }) : null;
      if (fresh2?.fresh && (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail")) {
        review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
      } else {
        review = { status: "not_applicable", reason: isPureTests ? "pure_tests" : "low_risk_small_diff", receipt: reviewRec };
      }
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
  }
  const checks = { verify, coverage, review };
  const breakerTripped = verify.breakerTripped === true;
  const ordered = [
    ["verify", verify],
    ["coverage", coverage],
    ["review", review]
  ];
  let lifecycle;
  let mapping;
  if (task?.lifecycle && !task.acceptanceItems.length) {
    ordered.push(["acceptance", { status: "unverified", reason: "missing_acceptance_items" }]);
  }
  if (task?.lifecycle && taskState.effectiveApproved && fp.ok && task.acceptanceItems.length) {
    const product = hasChanges && !fileClasses.isPureDocs ? productStatus(resolvedRoot, taskId, fp) : { ready: true };
    if (product.author) mapping = product.rows;
    lifecycle = inspectStages(
      resolvedRoot,
      getTaskDir(resolvedRoot, taskId),
      task,
      fp,
      { verify: verifyRec, coverage: covRec, review: reviewRec },
      product,
      { strictLifecycle: options.strictLifecycle }
    );
    const next = lifecycle.next;
    const items = lifecycle.progress?.items;
    if (product.author && review.status === "pass" && (!reviewRec.actor || reviewRec.actor === product.author)) {
      ordered.unshift(["review", { status: "unverified", reason: "independent_review_required" }]);
    }
    if (product.author && items && product.rows.some((row) => items.some((item) => item.scenarios.includes(row.item) && !targets(resolvedRoot, item.files).some((f) => row.files.includes(f))))) {
      ordered.unshift(["map", { status: "unverified", reason: "scenario_files_mismatch" }]);
    }
    if (product.author && ordered[0][0] !== "map" && targets(resolvedRoot, fp.files).some((file) => !product.rows.some((row) => row.files.includes(file)))) {
      ordered.unshift(["map", { status: "unverified", reason: "unmapped_implementation" }]);
    }
    const missing = targets(resolvedRoot, task.scopeFiles).filter((file) => !fp.files.includes(file));
    if (hasChanges && missing.length) {
      ordered.unshift(["implement", { status: "unverified", reason: "missing_implementation", missing }]);
    }
    if (next?.before || next?.stage === "deliver") ordered.unshift([next.stage, { status: "unverified", reason: next.stage }]);
    else if (hasChanges) {
      if (next && ["audit", "documentation"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
      if (!product.ready) ordered.push(["qa", { status: "unverified", reason: "product_acceptance_pending" }]);
      else if (next && ["retro", "learn"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
    }
  }
  if (lifecycle && fp.files.some((file) => !task.scopeFiles.includes(file))) {
    ordered.unshift(["scope", { status: "unverified", reason: "revise_scope" }]);
  }
  if (task?.lifecycle && fp.clean && task.acceptanceItems.length) {
    ordered.push(["implement", { status: "unverified", reason: "no_changes" }]);
  }
  if (task?.requirementsBaseline) {
    const issue = baselineProblem(resolvedRoot, task, mapping);
    if (issue) ordered.unshift([issue.name, { status: "unverified", reason: issue.reason }]);
  }
  if (lifecycle && options.inspect) options.inspect(lifecycle);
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
    maintenance: lifecycle?.completed?.includes("documentation") ? lifecycle.saved.documentation.maintenance : lifecycle?.next?.stage === "documentation" && lifecycle.next.status !== "blocked" ? "pending" : "unknown",
    stage: lifecycle?.next,
    progress: lifecycle?.progress,
    blockingCheck: blockingEntry ? { name: blockingEntry[0], ...blockingEntry[1] } : null
  };
}

// craft-super-code/scripts/lib/circuit-breaker.mjs
import fs26 from "node:fs";
import path24 from "node:path";
function breakerStatePath(scope) {
  return typeof scope === "string" ? safeRuntimePath(scope, "verify-strikes.json") : safePath(getTaskDir(scope.root, scope.taskId), "verify-strikes.json");
}
function emptyState(pending = []) {
  return { lastHash: null, strikes: 0, tripped: false, history: [], pending };
}
function readBreakerState(repoRoot) {
  const file = breakerStatePath(repoRoot);
  if (!fs26.existsSync(file)) return emptyState();
  try {
    const parsed = JSON.parse(fs26.readFileSync(file, "utf8"));
    return {
      lastHash: typeof parsed.lastHash === "string" ? parsed.lastHash : null,
      strikes: Number.isSafeInteger(parsed.strikes) ? parsed.strikes : 0,
      tripped: parsed.tripped === true,
      history: Array.isArray(parsed.history) ? parsed.history : [],
      pending: Array.isArray(parsed.pending) ? parsed.pending.filter((row) => row?.commandHash && Array.isArray(row.caseIds)) : []
    };
  } catch {
    return emptyState();
  }
}

// craft-super-code/scripts/lib/task-brief.mjs
var headings = ["\u76EE\u6807\u4E0E\u8FDB\u5EA6", "\u6838\u5FC3\u6587\u4EF6", "\u786C\u7EA6\u675F\u4E0E\u8E29\u5751", "\u4E0B\u4E00\u6B65"];
var fields = ["goal", "done", "files", "constraints", "decided", "watch_out", "dead_ends", "open", "next", "skills", "focus"];
var scrubBriefText = (raw) => {
  const clean = new Sanitizer(EXTENDED_RULES, (name) => `[REDACTED_${name.toUpperCase()}]`).text(String(raw || ""));
  return clean.replace(/\r?\n+/gu, " ").trim();
};
var lines = (value) => [value].flat().filter((item) => typeof item === "string" && item.trim()).map((item) => {
  const scrubbed = scrubBriefText(item);
  if (sensitive(scrubbed.normalize("NFKC"))) return "\u5DF2\u7701\u7565\u654F\u611F\u5185\u5BB9\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u539F\u59CB\u8981\u6C42";
  return scrubbed.length > 400 ? `${scrubbed.slice(0, 397)}...` : scrubbed;
});
var unique2 = (items) => [...new Set(items)];
function briefFile(root, state, session, env) {
  const key = digest(JSON.stringify([fs27.realpathSync(root), state.currentBranch, state.taskId, session]));
  return path25.join(env.XDG_STATE_HOME || path25.join(os5.homedir(), ".local/state"), "craft", "briefs", key + ".json");
}
function savedBrief(file) {
  if (!fs27.existsSync(file)) return {};
  const stat = fs27.lstatSync(file);
  if (!stat.isFile() || stat.size > 65536) throw Error("Unsafe task brief");
  return JSON.parse(fs27.readFileSync(file, "utf8"));
}
function repeatedFailure(root, state) {
  const breaker = readBreakerState(state.taskId ? { root, taskId: state.taskId } : root);
  const verify = readTaskEvidence(root, "verify", state);
  return breaker.strikes >= 2 && breaker.lastHash && verify?.ok === false && (verify.breakerTripped || verify.signature?.hash === breaker.lastHash);
}
function handoffChecks(root, taskId) {
  const { taskState, checks, fingerprint: fingerprint2 } = evaluateDeliveryEvidence(root, { taskId, autoReviewMode: "always" });
  const status = (check, label2, failed) => {
    const row = check.receipt;
    if (!row) return "none";
    if (row.ok === false || row.status === "fail" || row.verdict === "FINDINGS") return failed;
    if (taskState.stale || taskState.planChanged || check.status !== "pass" || !fingerprint2.ok || row.scope !== fingerprint2.scope || row.branch !== fingerprint2.branch || row.baseSha !== fingerprint2.baseSha || (row.taskId ?? null) !== taskState.taskId) return "unverified";
    return label2;
  };
  return {
    verify: status(checks.verify, "PASS", `FAIL(${checks.verify.receipt?.exitCode ?? "?"})`),
    coverage: status(checks.coverage, "PASS", "FAIL"),
    review: status(checks.review, "LGTM", "FINDINGS")
  };
}
function validBrief(content) {
  const parts = content.trim().split(/^## /mu);
  return parts.length === 5 && !parts[0] && headings.every((title, index) => parts[index + 1].startsWith(title + "\n- ") && parts[index + 1].slice(title.length + 3).trim());
}
function updateBrief({ root, session, env, state, snapshot: snapshot2, managed, data = {}, save = false }) {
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
  for (const field of fields) {
    if (data[field] === void 0) continue;
    const items = lines(data[field]);
    notes[field] = field === "constraints" ? unique2([...notes.constraints || [], ...items]) : items;
    if (notes[field].length > 12) throw Error("\u8BF7\u5148\u5408\u5E76\u540C\u7C7B\u4EA4\u63A5\u8981\u70B9\uFF0C\u6BCF\u9879\u6700\u591A 12 \u6761");
  }
  const task = state.stale ? null : state.task;
  const dirty = snapshot2.uncommitted.split("\n").filter((s) => !["unavailable", "(clean)"].includes(s)).map((s) => s.replace(/^[ MADRCU?!]{1,2} /u, "")).filter((s) => !/^(?:\.tmp\/craft|\.craft|\.super-code|\.env)(?:[./]|$)/u.test(s));
  const files = unique2(lines([...notes.files || [], ...dirty, ...lines(task?.scopeFiles)]));
  const repeated = !state.stale && repeatedFailure(root, state);
  const rollback = snapshot2.head !== "unavailable" && snapshot2.uncommitted !== "unavailable" && previous.head === snapshot2.head && previous.dirty >= 4 && dirty.length * 4 <= previous.dirty;
  const goal = lines(notes.goal || task?.planSummary || managed?.topic);
  const progress = lines(notes.done || managed?.progress);
  if (rollback) notes.rollback = snapshot2.head;
  const verify = readTaskEvidence(root, "verify", state);
  if (verify && !state.stale) {
    const passed = verify.ok && handoffChecks(root, state.taskId).verify === "PASS";
    progress.unshift(passed ? "\u5F53\u524D\u5DEE\u5F02\u6700\u8FD1\u9A8C\u8BC1\u901A\u8FC7\uFF0C\u4ECD\u9700\u6838\u5BF9\u9A8C\u6536\u9879" : verify.ok === false ? "\u6700\u8FD1\u9A8C\u8BC1\u672A\u901A\u8FC7\uFF0C\u5148\u6838\u5BF9\u5931\u8D25\u8BC1\u636E" : "\u9A8C\u8BC1\u8BC1\u636E\u5F85\u590D\u9A8C\uFF0C\u4E0D\u80FD\u6CBF\u7528\u65E7\u7ED3\u8BBA");
  }
  const risks = unique2(lines([
    ...notes.constraints || [],
    ...notes.decided || [],
    ...lines(managed?.decisions),
    ...(notes.dead_ends || []).map((d) => `\u5DF2\u6392\u9664: ${d}`),
    ...notes.watch_out || [],
    ...notes.open || []
  ]));
  if (state.stale || state.planChanged) risks.unshift("\u4EFB\u52A1\u8BA1\u5212\u6216\u5206\u652F\u5DF2\u53D8\uFF0C\u91CD\u65B0\u6838\u5BF9\u8303\u56F4\u548C\u6388\u6743");
  if (repeated) risks.unshift("\u9A8C\u8BC1\u8FDE\u7EED\u91CD\u590D\u540C\u4E00\u9519\u8BEF\uFF0C\u5148\u590D\u73B0\u5E76\u66F4\u6362\u6392\u67E5\u65B9\u5411");
  if (notes.rollback === snapshot2.head) risks.unshift("\u540C\u4E00\u63D0\u4EA4\u4E0B\u6539\u52A8\u6587\u4EF6\u5927\u5E45\u51CF\u5C11\uFF0C\u5148\u6838\u5BF9\u662F\u5426\u56DE\u6EDA");
  if (task) progress.push(state.effectiveApproved ? "\u5DF2\u8BB0\u5F55\u8BA1\u5212\uFF0C\u9A8C\u6536\u548C\u53D1\u5E03\u9700\u5355\u72EC\u6838\u5B9E" : "\u5F85\u6838\u5BF9\u8BA1\u5212\u5BA1\u6279");
  if (task?.mode === "manual" && task.approved) risks.push("\u9A8C\u8BC1\u901A\u8FC7\u540E\u4ECD\u9700\u4EBA\u5DE5\u9A8C\u6536");
  const next = unique2(lines([
    ...(notes.focus || []).map((f) => `\u4E0B\u8F6E\u805A\u7126: ${f}`),
    ...notes.next || managed?.next || task?.acceptanceItems || [],
    ...notes.skills?.length ? [`\u5EFA\u8BAE\u6280\u80FD: ${notes.skills.join(", ")}`] : []
  ]));
  if (state.stale || state.planChanged) next.unshift("\u91CD\u65B0\u786E\u8BA4\u76EE\u6807\u3001\u7EA6\u675F\u4E0E\u6388\u6743\u540E\u518D\u7EE7\u7EED");
  if (repeated) next.unshift("\u590D\u73B0\u5931\u8D25\u5E76\u9A8C\u8BC1\u65B0\u7684\u6839\u56E0\u5047\u8BBE\uFF0C\u907F\u514D\u91CD\u590D\u4FEE\u6539");
  const sections = [
    [...goal.slice(0, 2), ...progress.slice(0, 12), ...lines([`\u5206\u652F ${snapshot2.branch}\uFF0CHEAD ${snapshot2.head}`])],
    files.length ? files.slice(0, 16) : ["\u672A\u8BB0\u5F55\u6587\u4EF6\uFF0C\u5148\u770B git status \u548C git diff"],
    risks.length ? risks : ["\u65E0\u989D\u5916\u8BB0\u5F55\uFF0C\u6838\u5BF9\u9879\u76EE\u89C4\u5219\u548C\u672C\u6B21\u6388\u6743"],
    next.length ? next.slice(0, 12) : ["\u4ECE\u78C1\u76D8\u6838\u5BF9\u4EFB\u52A1\u8303\u56F4\u4E0E\u6700\u65B0\u5DEE\u5F02\uFF0C\u518D\u786E\u8BA4\u5269\u4F59\u9A8C\u6536\u9879"]
  ];
  if (!goal.length) sections[0].unshift("\u76EE\u6807\u672A\u8BB0\u5F55\uFF0C\u7EE7\u7EED\u524D\u6838\u5BF9\u7528\u6237\u8981\u6C42");
  const content = sections.map((items, i) => "## " + headings[i] + "\n- " + items.join("\n- ")).join("\n\n") + "\n";
  if (!validBrief(content) || content.length > 6400) throw Error("\u4EA4\u63A5\u5185\u5BB9\u8FC7\u957F\u6216\u4E0D\u5B8C\u6574\uFF0C\u8BF7\u5148\u7CBE\u7B80");
  if (save && session) {
    fs27.mkdirSync(path25.dirname(file), { recursive: true, mode: 448 });
    atomic(file, JSON.stringify({ notes, content, dirty: dirty.length, head: snapshot2.head }));
    if (adopted) atomic(adopted.pending, JSON.stringify({ ...adopted.seed, adopted: state.taskId }));
  }
  return { content, file, repeated, rollback };
}

// craft-super-code/scripts/craft-loop.mjs
import { spawnSync as spawnSync6 } from "node:child_process";
import { createHash as createHash14 } from "node:crypto";
import fs28 from "node:fs";
import path26 from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";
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
  return safeRuntimePath(root, "loop/state.json");
}
function loopLedgerPath(root) {
  return safeRuntimePath(root, "loop/ledger.md");
}
function loopSummaryPath(root) {
  return safeRuntimePath(root, "loop/summary.md");
}
function findLoopStatePath(root) {
  const current = loopStatePath(root);
  if (fs28.existsSync(current)) return current;
  const previous = safeRuntimePath(root, "ralph-loop/state.json");
  if (fs28.existsSync(previous)) return previous;
  const legacy = safePath(root, ".super-code/loop/state.json");
  return fs28.existsSync(legacy) ? legacy : current;
}
var VALID_CLAIM_STATUS = /* @__PURE__ */ new Set(["PROVED", "REFUTED", "OPEN", "RETRACT"]);
function appendLedgerClaim(root, { status, text: text3, locator = "", retractId = null }) {
  const normStatus = String(status || "").toUpperCase();
  if (!VALID_CLAIM_STATUS.has(normStatus)) {
    throw new UsageError2(`--status must be one of PROVED, REFUTED, OPEN, RETRACT`);
  }
  const cleanText = String(text3 || "").replace(/\s+/gu, " ").trim();
  if (!cleanText) throw new UsageError2("--text is required for ledger claim");
  if (normStatus === "RETRACT" && (!Number.isInteger(Number(retractId)) || Number(retractId) < 1)) {
    throw new UsageError2("--retract-id must be a positive integer when --status RETRACT");
  }
  const file = loopLedgerPath(root);
  fs28.mkdirSync(path26.dirname(file), { recursive: true });
  const existing = fs28.existsSync(file) ? fs28.readFileSync(file, "utf8").split(/\r?\n/u).filter((l) => /^\d+\.\s/u.test(l)) : [];
  const id2 = existing.length + 1;
  const prefix = normStatus === "RETRACT" ? `${id2}. RETRACT ${Number(retractId)}:` : `${id2}. ${normStatus}:`;
  const loc = String(locator || "").trim();
  const line = loc ? `${prefix} ${cleanText} \u2014 ${loc}` : `${prefix} ${cleanText}`;
  fs28.appendFileSync(file, `${line}
`, "utf8");
  return { id: id2, status: normStatus, line, path: file };
}
function writeLoopSummary(root, text3) {
  const clean = String(text3 || "").trim();
  if (!clean) throw new UsageError2("--text is required for summary");
  const file = loopSummaryPath(root);
  fs28.mkdirSync(path26.dirname(file), { recursive: true });
  fs28.writeFileSync(file, `${clean}
`, "utf8");
  return { path: file, bytes: Buffer.byteLength(clean, "utf8") };
}
function checkAnswerSentinels(dir, stems, { floor = 0 } = {}) {
  const absDir = path26.resolve(dir);
  const results = [];
  let answered = 0;
  let partial = 0;
  let noAnswer = 0;
  for (const rawStem of stems) {
    const stem = String(rawStem || "").trim();
    if (!stem) continue;
    if (/[\\/:]/u.test(stem) || stem === "..") throw new UsageError2("invalid answer stem");
    const answerFile = path26.join(absDir, `${stem}.answer.md`);
    const partialFile = path26.join(absDir, `${stem}.partial.md`);
    const sentinel = `=== END OF ANSWER ${stem} ===`;
    if (fs28.existsSync(answerFile)) {
      const content = fs28.readFileSync(answerFile, "utf8");
      const trimmedEnd = content.trimEnd();
      const lastLine = trimmedEnd.split(/\r?\n/u).at(-1)?.trim() || "";
      if (lastLine === sentinel) {
        answered += 1;
        results.push({ stem, status: "answered", file: answerFile });
        continue;
      }
      if (trimmedEnd.length > 0) {
        if (fs28.existsSync(partialFile)) {
          const prev = fs28.readFileSync(partialFile, "utf8");
          if (content.length >= prev.length) {
            fs28.renameSync(partialFile, path26.join(absDir, `${stem}.partial.prev.md`));
            fs28.renameSync(answerFile, partialFile);
          } else {
            fs28.renameSync(answerFile, path26.join(absDir, `${stem}.partial.prev.md`));
          }
        } else {
          fs28.renameSync(answerFile, partialFile);
        }
        partial += 1;
        results.push({ stem, status: "partial", file: partialFile });
        continue;
      }
      fs28.rmSync(answerFile, { force: true });
    }
    if (fs28.existsSync(partialFile) && fs28.readFileSync(partialFile, "utf8").trim().length > 0) {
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
  try {
    const file = findLoopStatePath(root);
    const stat = fs28.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 256 * 1024) return null;
    const state = JSON.parse(fs28.readFileSync(file, "utf8"));
    if (!Number.isInteger(state?.maxIterations) || state.maxIterations < 1 || state.maxIterations > HARD_MAX_ITERATIONS || !Number.isInteger(state.iteration) || state.iteration < 0 || !Object.values(LOOP_STATUS).includes(state.status)) return null;
    state.features ??= [];
    return Array.isArray(state.features) && state.features.every((f) => typeof f?.id === "string") ? state : null;
  } catch {
    return null;
  }
}
function writeLoopState(root, state, action) {
  const file = loopStatePath(root);
  fs28.mkdirSync(path26.dirname(file), { recursive: true, mode: 448 });
  atomic(file, JSON.stringify(state, null, 2) + "\n");
  if (!action || process.env.CRAFT_LOOP_MCP !== "on") return;
  const local = path26.join(import.meta.dirname, "loop-tick-bridge.mjs");
  const bridge = fs28.existsSync(local) ? local : path26.resolve(import.meta.dirname, "../hooks/loop-tick-bridge.mjs");
  const result = spawnSync6(
    process.execPath,
    [bridge, action, state.runId, path26.resolve(root), String(state.maxIterations)],
    { timeout: 4e3, windowsHide: true, stdio: "ignore" }
  );
  if (result.status !== 0) process.stderr.write("craft-loop: optional MCP sync unavailable; local state saved\n");
}
function fingerprint(root) {
  const snapshot2 = computeTargetFingerprint(root);
  return snapshot2.ok ? `${snapshot2.headSha}:${snapshot2.digest}` : null;
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) throw new UsageError2("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError2(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash14("sha256").update(`${path26.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex")}`;
  const normalizedFeatures = features.map((text3) => String(text3).trim()).filter(Boolean).map((title, idx) => ({ id: `F${idx + 1}`, title, done: false }));
  const state = {
    schema: "super-code.loop.v1",
    runId,
    prompt: cleanPrompt,
    iteration: 0,
    maxIterations,
    completionPromise: promise ? String(promise).trim() : null,
    features: normalizedFeatures,
    fingerprint: fingerprint(root),
    noProgressCount: 0,
    status: LOOP_STATUS.RUNNING,
    startedAt: nowIso,
    updatedAt: nowIso
  };
  writeLoopState(root, state, "start");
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
    writeLoopState(root, state, "tick");
    return { action: "stop", reason: "max_iterations reached", state };
  }
  const current = fingerprint(root);
  state.noProgressCount = current !== null && current === state.fingerprint ? (state.noProgressCount ?? 0) + 1 : 0;
  state.fingerprint = current;
  if (state.noProgressCount >= 3) {
    state.status = LOOP_STATUS.STOPPED;
    state.stopReason = "no_progress";
    writeLoopState(root, state, "stop");
    return { action: "stop", reason: state.stopReason, state };
  }
  writeLoopState(root, state, "tick");
  return { action: "continue", reason: "next iteration", state };
}
function markFeatureDone(root, featureId) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  const target2 = state.features.find((f) => f.id === featureId);
  if (!target2) return { ok: false, message: `feature not found: ${featureId}` };
  if (!target2.done) state.noProgressCount = 0;
  target2.done = true;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state);
  return { ok: true, state };
}
function completeLoop(root, { force = false, evidence, verifyCmd } = {}) {
  const state = readLoopState(root);
  if (state?.status !== LOOP_STATUS.RUNNING) return { ok: false, message: "no active loop" };
  const pending = state.features.filter((f) => !f.done);
  if (pending.length > 0 && !force) {
    return {
      ok: false,
      pending: pending.map((f) => f.id),
      message: `cannot mark done with pending features: ${pending.map((f) => f.id).join(", ")}`
    };
  }
  const text3 = evidence?.trim();
  if (verifyCmd !== void 0 && verifyCmd !== null) {
    if (!verifyCmd.trim()) return { ok: false, message: "--verify-cmd requires a command" };
    const result = spawnSync6(verifyCmd, { cwd: root, shell: true, timeout: 12e4, windowsHide: true, stdio: "ignore" });
    if (result.status !== 0) return { ok: false, message: `--verify-cmd failed (exit ${result.status ?? "error"})` };
    state.verifiedBy = "command";
    state.commandDigest = createHash14("sha256").update(verifyCmd).digest("hex");
  } else {
    if (!text3) return { ok: false, message: "done requires --evidence TEXT or --verify-cmd CMD" };
    state.verifiedBy = "declaration";
  }
  if (text3) state.evidence = text3.slice(0, 4e3);
  state.status = LOOP_STATUS.DONE;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state, "done");
  return { ok: true, state };
}
function stopLoop(root) {
  const state = readLoopState(root);
  if (!state) return { ok: false, message: "no active loop" };
  state.status = LOOP_STATUS.STOPPED;
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  writeLoopState(root, state, "stop");
  return { ok: true, state };
}
function parseArgs4(argv) {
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
    else if (arg === "--evidence" || arg === "--verify-cmd") {
      const value = rest[++i];
      if (!value || value.startsWith("--")) throw new UsageError2(`${arg} requires a value`);
      args[arg === "--evidence" ? "evidence" : "verifyCmd"] = value;
    } else if (arg === "--force") args.force = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") return { command: "help" };
    else throw new UsageError2(`unknown option: ${arg}`);
  }
  return args;
}
function main3(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs4(argv);
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
  if (args.command === "help") {
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|claim|summary|check-answers|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--status PROVED|REFUTED|OPEN|RETRACT --text TEXT] [--dir DIR --stems a,b --floor N] [done: --evidence TEXT | --verify-cmd CMD] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path26.resolve(args.root);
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
      const res = completeLoop(root, args);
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
var invokedDirectly2 = Boolean(process.argv[1]) && fs28.existsSync(process.argv[1]) && fs28.realpathSync(process.argv[1]) === fileURLToPath4(import.meta.url) && path26.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly2) {
  process.exitCode = main3();
}

// craft-super-code/scripts/handoff.mjs
import fs29 from "node:fs";
import path27 from "node:path";
import { spawnSync as spawnSync7 } from "node:child_process";
import { fileURLToPath as fileURLToPath5 } from "node:url";
var SCHEMA = "super-code.handoff.v1";
var DEFAULT_REASON = "manual";
var VALID_REASONS = ["context-threshold", "compact", "manual", "handover"];
var LEGACY_INDEX_PATH = path27.join(".super-code", "handoff-index.json");
function defaultOutputPath(root) {
  return resolveRuntimeStatePath(root, "handoff", "handoff.md");
}
function indexFilePathFor(root) {
  return resolveRuntimeStatePath(root, "handoff-index.json");
}
function archiveDirFor(root) {
  return resolveRuntimeStatePath(root, "handoff", "archive");
}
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
var UsageError3 = class extends Error {
};
function usage2() {
  return `handoff.mjs \u2014 \u8DE8 session \u4EA4\u63A5\u6E05\u5355\u5DE5\u5177

Usage:
  node scripts/handoff.mjs generate --root DIR [--reason REASON] [--data '<json>'] [--output PATH] [--json]
  node scripts/handoff.mjs validate --root DIR [--input PATH] [--json]
  node scripts/handoff.mjs resume --root DIR [--json]
  node scripts/handoff.mjs clear --root DIR [--json]
  node scripts/handoff.mjs --help

REASON: context-threshold | compact | manual | handover\uFF08\u9ED8\u8BA4 manual\uFF09
\u9ED8\u8BA4\u8F93\u51FA: <CRAFT_DATA_DIR>/projects/<slug>/worktrees/<wt>/tmp/handoff/handoff.md
\u7D22\u5F15:     <CRAFT_DATA_DIR>/projects/<slug>/worktrees/<wt>/tmp/handoff-index.json

Exit codes: 0 \u6210\u529F/pass, 1 \u68C0\u67E5\u5931\u8D25\u6216\u62D2\u7EDD, 2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs5(argv) {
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
        if (!args.root) throw new UsageError3("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--reason":
        args.reason = rest[++i];
        if (!args.reason) throw new UsageError3("--reason \u9700\u8981\u4E00\u4E2A\u503C");
        if (!VALID_REASONS.includes(args.reason)) {
          throw new UsageError3(`--reason \u5FC5\u987B\u662F ${VALID_REASONS.join(" | ")} \u4E4B\u4E00`);
        }
        break;
      case "--data":
        args.data = rest[++i];
        if (args.data === void 0) throw new UsageError3("--data \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--output":
        args.output = rest[++i];
        if (!args.output) throw new UsageError3("--output \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--input":
        args.input = rest[++i];
        if (!args.input) throw new UsageError3("--input \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError3(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError3(`\u591A\u4F59\u7684\u53C2\u6570: ${arg}`);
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
    throw new UsageError3(`--data \u4E0D\u662F\u5408\u6CD5 JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new UsageError3("--data \u5FC5\u987B\u662F\u4E00\u4E2A JSON \u5BF9\u8C61");
  }
  return parsed;
}
function readJsonFile(filePath) {
  try {
    const parsed = JSON.parse(fs29.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonFile(filePath, value) {
  fs29.mkdirSync(path27.dirname(filePath), { recursive: true, mode: 448 });
  atomic(filePath, `${JSON.stringify(value, null, 2)}
`);
}
function gitValue(root, args) {
  try {
    const result = spawnSync7("git", args, {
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
  let branch = "unavailable";
  let head = "unavailable";
  let uncommitted = "unavailable";
  const v2 = gitValue(root, ["status", "--porcelain=v2", "--branch"]);
  if (v2 !== null) {
    const dirtyLines = [];
    for (const line of v2.split(/\r?\n/u)) {
      if (!line) continue;
      if (line.startsWith("# branch.oid ")) {
        const oid = line.slice("# branch.oid ".length).trim();
        head = oid === "(initial)" ? "unavailable" : oid;
      } else if (line.startsWith("# branch.head ")) {
        const b = line.slice("# branch.head ".length).trim();
        branch = b === "(detached)" ? "HEAD" : b;
      } else if (line.startsWith("# ")) {
        continue;
      } else if (line.startsWith("? ")) {
        dirtyLines.push(`?? ${line.slice(2)}`);
      } else if (line.startsWith("1 ") || line.startsWith("2 ")) {
        const parts = line.split(" ");
        const xy = (parts[1] || "??").replace(/\./gu, " ");
        const filePath = line.startsWith("2 ") ? parts.slice(9).join(" ").split("	")[0] : parts.slice(8).join(" ");
        dirtyLines.push(`${xy} ${filePath}`);
      } else if (line.startsWith("u ")) {
        const parts = line.split(" ");
        const xy = parts[1] || "UU";
        dirtyLines.push(`${xy} ${parts.slice(10).join(" ")}`);
      }
    }
    uncommitted = dirtyLines.length === 0 ? "(clean)" : dirtyLines.join("\n");
  }
  const loopState = readLoopState(root);
  const loop = loopState ? {
    status: loopState.status ?? "unavailable",
    iteration: loopState.iteration ?? "unavailable",
    promise: loopState.completionPromise ?? loopState.promise ?? "unavailable"
  } : { status: "unavailable", iteration: "unavailable", promise: "unavailable" };
  const task = readJsonFile(findRuntimeFile(root, "task-gate.json"));
  const mode = task?.mode === "manual" ? "manual" : "auto";
  return {
    branch,
    head,
    uncommitted,
    loop,
    mode
  };
}
function yamlScalar(value) {
  const text3 = value === null || value === void 0 ? "" : String(value);
  return `"${text3.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"`;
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
function renderSnapshot(snapshot2) {
  const lines2 = [
    `- Git \u5206\u652F: ${snapshot2.branch}`,
    `- Git HEAD: ${snapshot2.head}`,
    `- \u672A\u63D0\u4EA4\u6587\u4EF6 (git status --porcelain): ${snapshot2.uncommitted}`,
    `- Loop \u72B6\u6001: ${snapshot2.loop.status}; \u8FED\u4EE3: ${snapshot2.loop.iteration}; promise: ${snapshot2.loop.promise}`,
    `- Mode: ${snapshot2.mode}`
  ];
  return `## Context snapshot

${lines2.join("\n")}`;
}
function renderHandoff({ root, reason, data = {}, now: now2 = () => (/* @__PURE__ */ new Date()).toISOString() }) {
  const snapshot2 = collectSnapshot(root);
  const generatedAt = data.generated_at ? String(data.generated_at) : now2();
  const frontmatter = [
    "---",
    `schema: ${yamlScalar(SCHEMA)}`,
    `reason: ${yamlScalar(reason)}`,
    `status: ${yamlScalar("active")}`,
    `generated_at: ${yamlScalar(generatedAt)}`,
    `mode: ${yamlScalar(snapshot2.mode)}`,
    `branch: ${yamlScalar(data.branch ?? snapshot2.branch)}`,
    `head: ${yamlScalar(data.head ?? snapshot2.head)}`,
    "---"
  ];
  return {
    content: `${frontmatter.join("\n")}

${bodyFromData(data)}

${renderSnapshot(snapshot2)}
`,
    generatedAt,
    snapshot: snapshot2
  };
}
function parseFrontmatter(content) {
  const lines2 = String(content || "").split(/\r?\n/);
  if (lines2[0] !== "---") return null;
  const end = lines2.indexOf("---", 1);
  if (end === -1) return null;
  const result = {};
  for (const line of lines2.slice(1, end)) {
    const match2 = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!match2) continue;
    let value = match2[2].trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    result[match2[1]] = value;
  }
  return result;
}
function validateContent(content) {
  const errors = [];
  const text3 = String(content || "");
  if (validBrief(text3)) return { ok: true, errors: [] };
  if (/^#\s+\S/u.test(text3.trim()) && /生成时间|Timestamp/iu.test(text3) && /^##\s+\S/mu.test(text3)) {
    return { ok: true, errors: [] };
  }
  const frontmatter = parseFrontmatter(text3);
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
    const match2 = new RegExp(`^##\\s+${section.replace(/ /g, "\\s+")}\\s*$`, "m").exec(text3);
    if (!match2) {
      errors.push(`\u7F3A\u5C11\u5FC5\u9700\u8282: ## ${section}`);
      continue;
    }
    const after = text3.slice(match2.index + match2[0].length);
    const body = after.split(/^##\s+/m)[0].trim();
    if (!body) errors.push(`\u8282\u5185\u5BB9\u4E3A\u7A7A: ## ${section}`);
  }
  return { ok: errors.length === 0, errors };
}
function safeInside(baseDir, target2) {
  const base = path27.resolve(baseDir);
  const abs = path27.resolve(target2);
  if (!isWithin(abs, base)) return null;
  const rel = path27.relative(base, abs);
  let cursor = base;
  for (const part of rel.split(path27.sep).filter(Boolean)) {
    cursor = path27.join(cursor, part);
    if (fs29.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return abs;
}
function resolveHandoffTarget(root, target2) {
  const inside = safeInside(resolveRuntimeStatePath(root), target2);
  if (inside) return inside;
  if (!safeInside(root, target2)) return null;
  return safeInside(path27.join(root, ".tmp", "craft"), target2) || safeInside(path27.join(root, ".super-code"), target2);
}
function indexFilePath(index, root) {
  const raw = index?.path;
  const target2 = raw ? path27.isAbsolute(raw) ? path27.resolve(raw) : path27.resolve(root, raw) : defaultOutputPath(root);
  return resolveHandoffTarget(root, target2);
}
function readIndex(root) {
  const primary = indexFilePathFor(root);
  const file = fs29.lstatSync(primary, { throwIfNoEntry: false }) ? primary : safeInside(root, path27.join(root, LEGACY_INDEX_PATH));
  const stat = file && fs29.lstatSync(file, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size <= 64 * 1024 ? readJsonFile(file) : null;
}
function writeIndex(root, entry) {
  writeJsonFile(indexFilePathFor(root), entry);
}
function readIndexedHandoff(root) {
  const index = readIndex(root);
  if (index?.status !== "active" || typeof index.path !== "string" || !index.path) return null;
  const filePath = indexFilePath(index, root);
  const stat = filePath && fs29.lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 512 * 1024) return null;
  return { filePath, content: fs29.readFileSync(filePath, "utf8"), index };
}
function readActiveHandoff(root) {
  const active2 = readIndexedHandoff(root);
  if (!active2) return null;
  const frontmatter = parseFrontmatter(active2.content);
  if (frontmatter?.status !== "active") return null;
  return { ...active2, frontmatter };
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
  const root = path27.resolve(args.root);
  if (!fs29.existsSync(root) || !fs29.statSync(root).isDirectory()) {
    console.error(`handoff: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const outputPath = args.output ? path27.resolve(args.output) : defaultOutputPath(root);
  if (!resolveHandoffTarget(root, outputPath)) {
    console.error("handoff: --output \u5FC5\u987B\u4F4D\u4E8E craft \u8FD0\u884C\u65F6\u72B6\u6001\u76EE\u5F55\uFF08~/.craft_data\uFF09\u6216 <root>/.tmp/craft|.super-code \u5143\u6570\u636E\u76EE\u5F55\u4E0B");
    return 2;
  }
  const { content, generatedAt } = renderHandoff({ root, reason: args.reason, data });
  const check = validateContent(content);
  if (!check.ok) {
    console.error(`handoff: \u751F\u6210\u7ED3\u679C\u5185\u90E8\u6821\u9A8C\u5931\u8D25: ${check.errors.join("; ")}`);
    return 2;
  }
  fs29.mkdirSync(path27.dirname(outputPath), { recursive: true, mode: 448 });
  atomic(outputPath, content);
  const insideRoot = isWithin(outputPath, path27.resolve(root));
  writeIndex(root, {
    schema: SCHEMA,
    path: insideRoot ? path27.relative(root, outputPath).split(path27.sep).join("/") : outputPath,
    status: "active",
    generated_at: generatedAt,
    reason: args.reason
  });
  const relative2 = path27.relative(root, outputPath).split(path27.sep).join("/");
  if (args.json) {
    emit({ ok: true, path: relative2, generated_at: generatedAt, reason: args.reason, validation: check }, true);
  } else {
    console.log(`handoff: \u5DF2\u751F\u6210 ${relative2}\uFF08generated_at=${generatedAt}, reason=${args.reason}\uFF09`);
  }
  return 0;
}
function isWithin(target2, dir) {
  const rel = path27.relative(dir, target2);
  return rel !== ".." && !rel.startsWith(`..${path27.sep}`) && !path27.isAbsolute(rel);
}
function cmdValidate(args) {
  const root = path27.resolve(args.root);
  const inputPath = args.input ? path27.resolve(args.input) : indexFilePath(readIndex(root), root);
  if (!inputPath || !fs29.existsSync(inputPath)) {
    const result2 = { ok: false, path: inputPath, errors: ["\u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728"] };
    emit(result2, args.json);
    if (!args.json) console.error(`handoff: \u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728: ${inputPath}`);
    return 1;
  }
  const content = fs29.readFileSync(inputPath, "utf8");
  const check = validateContent(content);
  const result = { ok: check.ok, path: path27.relative(root, inputPath).split(path27.sep).join("/"), errors: check.errors };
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
  const root = path27.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    emit(null, args.json);
    return 0;
  }
  const text3 = String(active2.content);
  const goal = sectionBody(text3, "Goal");
  const next = sectionBody(text3, "Next");
  const open = sectionBody(text3, "Open");
  const done = sectionBody(text3, "Done");
  const nextLines = next.split(/\r?\n/).filter((line) => line.trim()).slice(0, 3);
  const doneLines = done === PLACEHOLDER ? [] : done.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line));
  const openCount = open === PLACEHOLDER ? 0 : open.split(/\r?\n/).filter((line) => /^\s*[-*]\s+/.test(line)).length;
  const resumePoint = String(nextLines[0] || "\u5F85\u5B9A").replace(/^\s*[-*]\s+/, "");
  const relPath = path27.relative(root, active2.filePath).split(path27.sep).join("/");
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
  const match2 = new RegExp(`^##\\s+${heading}\\s*$`, "m").exec(content);
  if (!match2) return PLACEHOLDER;
  const after = content.slice(match2.index + match2[0].length);
  return after.split(/^##\s+/m)[0].trim() || PLACEHOLDER;
}
function cmdClear(args) {
  const root = path27.resolve(args.root);
  const active2 = readActiveHandoff(root);
  if (!active2) {
    const result = { ok: false, errors: ["\u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863"] };
    emit(result, args.json);
    if (!args.json) console.error("handoff: \u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863");
    return 1;
  }
  const generatedAt = active2.frontmatter.generated_at || (/* @__PURE__ */ new Date()).toISOString();
  const safeStamp = generatedAt.replace(/[^A-Za-z0-9._-]/g, "-");
  const archivePath = path27.join(archiveDirFor(root), `${safeStamp}.md`);
  fs29.mkdirSync(path27.dirname(archivePath), { recursive: true, mode: 448 });
  atomic(archivePath, active2.content);
  if (fs29.readFileSync(archivePath, "utf8") !== active2.content) throw new Error("Archive readback failed");
  if (fs29.existsSync(path27.join(root, LEGACY_INDEX_PATH))) writeIndex(root, { status: "archived", generated_at: generatedAt });
  else fs29.rmSync(indexFilePathFor(root), { force: true });
  if (readActiveHandoff(root)) {
    console.error("handoff: \u6E05\u9664\u7D22\u5F15\u5931\u8D25");
    return 2;
  }
  const insideRoot = isWithin(archivePath, path27.resolve(root));
  const relative2 = insideRoot ? path27.relative(root, archivePath).split(path27.sep).join("/") : archivePath;
  if (args.json) {
    emit({ ok: true, archived: relative2 }, true);
  } else {
    console.log(`handoff: \u5DF2\u5F52\u6863\u81F3 ${relative2} \u5E76\u6E05\u9664\u6D3B\u52A8\u7D22\u5F15`);
  }
  return 0;
}
function main4(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs5(argv);
  } catch (err) {
    if (err instanceof UsageError3) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage2());
      return 2;
    }
    throw err;
  }
  if (args.help || !args.command) {
    console.log(usage2());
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
        throw new UsageError3(`\u672A\u77E5\u5B50\u547D\u4EE4: ${args.command}`);
    }
  } catch (err) {
    if (err instanceof UsageError3) {
      console.error(`handoff: ${err.message}
`);
      console.error(usage2());
      return 2;
    }
    console.error(`handoff: \u610F\u5916\u9519\u8BEF: ${err && err.stack ? err.stack : err}`);
    return 2;
  }
}
var invokedDirectly3 = Boolean(process.argv[1]) && path27.resolve(process.argv[1]) === fileURLToPath5(import.meta.url) && path27.basename(process.argv[1]) === "handoff.mjs";
if (invokedDirectly3) {
  process.exitCode = main4();
}

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync8 } from "node:child_process";
import fs30 from "node:fs";
import os6 from "node:os";
import path28 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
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
function parseSimpleYaml(text3) {
  const lines2 = text3.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
  const res = spawnSync8("git", args, {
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
    const st = fs30.lstatSync(filePath);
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
function mergeWorkflows(baseFlows, overrideFlows, mainBranch, roles) {
  const merged = {};
  for (const [k, v] of Object.entries(baseFlows)) {
    merged[k] = {
      prefix: v.prefix,
      base: v.base || mainBranch,
      promote: v.promote.map((b) => roles[b]).filter(Boolean)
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
  const repoScope = `repo/${path28.basename(path28.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os6.homedir();
  const roots = [
    path28.join(homeDir, ".craft-context"),
    path28.join(repoRoot, ".craft", "context", "team"),
    path28.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path28.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs30.readFileSync(indexPath, "utf8");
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
        const notePath = path28.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs30.readFileSync(notePath, "utf8")}`;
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
    const parsed = parseSimpleYaml(fs30.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
    throw Error("Cannot read Git topology config");
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path28.resolve(repoRoot);
  const sources = [];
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
  const applyLayer = (label2, layer) => {
    if (!layer || Object.keys(layer).length === 0) return;
    sources.push(label2);
    if (typeof layer.mainBranch === "string") record("trunk", { branch: layer.mainBranch.trim() }, label2);
    const mapping = layer.branchRoles;
    if (mapping !== void 0 && (!mapping || typeof mapping !== "object" || Array.isArray(mapping))) {
      throw Error("Expected git.branchRoles mapping");
    }
    const roles = Object.entries(mapping ?? {});
    if (roles.length > 32) throw Error("Too many git.branchRoles entries");
    for (const [role, row] of roles) record(role, row, label2);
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
  const shared = (dir, file, label2) => {
    const config = readGitConfigLayer(path28.join(dir, file));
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
    applyLayer(label2, layer);
  };
  const trees = runGit(absRoot, ["worktree", "list", "--porcelain", "-z"]);
  const primary = trees.stdout.split("\0")[0].replace(/^worktree /u, "");
  if (primary && fs30.existsSync(primary) && canon(primary) !== canon(absRoot)) {
    shared(primary, "craft-branches.yaml", "primary/craft-branches.yaml");
    shared(primary, ".craft/config.yaml", "primary/.craft/config.yaml");
  }
  shared(absRoot, "craft-branches.yaml", "craft-branches.yaml");
  applyLayer(".craft/config.yaml", readGitConfigLayer(path28.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path28.join(absRoot, ".craft", "config.local.yaml")));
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
    sources
  };
}
function protectedBranch(config, branch) {
  return Boolean(branch && (branch.startsWith("release/") || config.protectedBranches.includes(branch)));
}

// craft-super-code/scripts/lib/continuity.mjs
import path29 from "node:path";
import os7 from "node:os";
import fs31 from "node:fs";
import { randomUUID as randomUUID5 } from "node:crypto";
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var text2 = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var canon = (p) => {
  try {
    return fs31.realpathSync.native(p);
  } catch {
    return fs31.realpathSync(p);
  }
};
var common = (root) => canon(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load2(dir) {
  const file = path29.join(dir, "worktrees.json");
  const stat = fs31.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs31.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
var LOCK_STALE_MS = 15e3;
var LOCK_RETRIES = 5;
var LOCK_BACKOFF_MS = 30;
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms);
}
function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}
function acquireLock(lock) {
  const token = `${process.pid}:${Date.now()}:${randomUUID5().slice(0, 8)}`;
  let lastError;
  for (let attempt = 0; attempt <= LOCK_RETRIES; attempt += 1) {
    try {
      fs31.writeFileSync(lock, token, { flag: "wx", mode: 384 });
      return token;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      lastError = err;
      let recovered = false;
      try {
        const stat = fs31.lstatSync(lock);
        const raw = fs31.readFileSync(lock, "utf8").trim();
        const pid = Number(raw.split(":")[0]);
        const ageMs = Date.now() - stat.mtimeMs;
        if (ageMs > LOCK_STALE_MS || Number.isSafeInteger(pid) && pid > 0 && !isPidAlive(pid)) {
          fs31.unlinkSync(lock);
          recovered = true;
        }
      } catch (inspectErr) {
        if (inspectErr?.code === "ENOENT") recovered = true;
      }
      if (recovered) {
        try {
          fs31.writeFileSync(lock, token, { flag: "wx", mode: 384 });
          return token;
        } catch (retryErr) {
          if (retryErr?.code !== "EEXIST") throw retryErr;
          lastError = retryErr;
        }
      }
      if (attempt < LOCK_RETRIES) sleepSync(LOCK_BACKOFF_MS * (attempt + 1));
    }
  }
  throw lastError || Error(`Failed to acquire lock: ${lock}`);
}
function releaseLock(lock, token) {
  try {
    if (fs31.readFileSync(lock, "utf8").trim() === token) fs31.unlinkSync(lock);
  } catch {
  }
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path29.join(dir, "writer.lock");
  const token = acquireLock(lock);
  try {
    const tasks = load2(dir);
    const save = () => atomic(path29.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    releaseLock(lock, token);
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
  const taskId = `task-${randomUUID5().slice(0, 12)}`;
  return {
    taskId,
    branch,
    worktreePath,
    topic: text2(opts.topic || branch),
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
  if (opts.owner) task.lease = { key: ownerKey(opts.owner), host: text2(opts.host || "cli"), until: new Date(Date.now() + 30 * 60 * 1e3).toISOString() };
  for (const key of ["progress", "next", "ticket", "topic"]) if (opts[key]) task[key] = text2(opts[key]);
  if (opts.decision && !task.decisions.includes(text2(opts.decision))) task.decisions.push(text2(opts.decision));
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id2) => /^[\w-]{1,80}$/u.test(id2))])];
}
function verifyPath(root, task) {
  const wt = task.worktreePath;
  if (!wt || !fs31.existsSync(wt) || common(root) !== common(wt) || branchOf(wt) !== task.branch || canon(wt) !== canon(git(wt, "rev-parse", "--show-toplevel"))) throw Error("Worktree missing or branch changed; use doctor");
  return wt;
}
function observe(root, task) {
  const wt = verifyPath(root, task);
  task.head = git(wt, "rev-parse", "HEAD");
  task.lastCommitAt = git(wt, "log", "-1", "--format=%cI");
  task.dirtyCount = git(wt, "status", "--porcelain", "--untracked-files=all", "-z").split("\0").filter(Boolean).length;
  const tmp = resolveRuntimeTmpDir(wt);
  const read3 = (name) => {
    try {
      const file = name + ".json";
      const runtime = path29.join(tmp, file);
      const current = fs31.existsSync(runtime);
      const target2 = current ? runtime : path29.join(wt, ".craft", "tmp", file);
      const expected = current ? canon(tmp) : path29.join(canon(wt), ".craft", "tmp");
      if (canon(target2) !== path29.join(expected, file)) return {};
      const stat = fs31.lstatSync(target2, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 512 * 1024) return {};
      return JSON.parse(fs31.readFileSync(target2, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const gate = read3("task-gate");
  if (gate.taskId && gate.branch === task.branch) {
    task.gateId = text2(gate.taskId);
    task.delivery = text2(gate.deliveryStatus);
    const state = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/u.test(gate.taskId) ? read3(`tasks/${gate.taskId}/state`) : {};
    if (!task.progress) task.progress = text2(state.planSummary);
    if (!task.next && Array.isArray(state.acceptanceItems)) task.next = text2(state.acceptanceItems.join(", "));
    const verify = read3("verify-last");
    const review = read3("review-last");
    if (verify.taskId === gate.taskId && verify.planHash === gate.planHash) {
      task.verification = verify.ok === true ? "pass" : "fail";
      task.verifiedAt = text2(verify.at);
    }
    if (review.taskId === gate.taskId && review.planHash === gate.planHash) task.review = text2(review.verdict);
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
function rolloverDir(env) {
  return path29.join(env.XDG_STATE_HOME || path29.join(os7.homedir(), ".local/state"), "craft", "rollover");
}
function observationFile(env, owner, root, fingerprint2) {
  const key = digest(JSON.stringify([owner, canon(root), fingerprint2]));
  return path29.join(rolloverDir(env), key + ".readonly");
}
function checkObservation(env, owner, root, task) {
  if (!owner || !task?.lease || task.lease.key === ownerKey(owner)) return;
  const file = observationFile(env, owner, root, digest(JSON.stringify([task.taskId, task.lease])));
  if (fs31.lstatSync(file, { throwIfNoEntry: false })) throw Error("Handoff is read-only for this repository. Review the original task before claiming it.");
}
function hookTask(root, input, kind, env = process.env, protectedBranches = [], hostHint) {
  if (env.SC_CONTINUITY === "off" || !fs31.existsSync(path29.join(root, ".git"))) return;
  const branch = branchOf(root);
  if (!branch || protectedBranches.includes(branch)) return;
  if (protectedBranch(loadGitTopologyConfig(root), branch)) return;
  const owner = ownerFor(input, env);
  return transaction(root, (tasks, dir) => {
    const wt = canon(root);
    const task = active(tasks, branch) ?? fresh(root, branch, wt, {});
    if (!fs31.existsSync(task.worktreePath) || canon(task.worktreePath) !== wt) throw Error("Worktree path changed; check doctor");
    task.worktreePath = wt;
    checkObservation(env, owner, root, task);
    let host = hostHint;
    if (!host && input?.hookEventName) host = "antigravity";
    if (!host && (env.CLAUDE_PLUGIN_ROOT || env.CLAUDECODE || env.CLAUDE_SESSION_ID)) host = "claude";
    if (!host && (env.CODEX_HOME || env.CODEX_THREAD_ID)) host = "codex";
    const existing = task.lease?.key === ownerKey(owner) && Date.parse(task.lease.until) > Date.now();
    if (existing && host && task.lease.host !== "cli" && task.lease.host !== host) return;
    update(task, { owner, host: host || existing && task.lease.host || "cli" });
    if (kind === "open" || env.SC_SNAPSHOT === "off") {
      observe(root, task);
      event(task, kind);
    } else checkpoint(root, dir, task, kind);
    if (!tasks.includes(task)) tasks.push(task);
    if (kind === "stop") settleTaskContext(wt, task.gateId, owner, { env, input, managed: task });
    return task;
  });
}

// craft-super-code/hooks/pre-compact.mjs
import { existsSync as existsSync3, readFileSync as readFileSync3, writeSync } from "node:fs";
import { resolve } from "node:path";
function log2(message) {
  try {
    writeSync(2, `[super-code pre-compact] ${message}
`);
  } catch {
  }
}
function emit2(payload) {
  try {
    writeSync(1, `${JSON.stringify(payload)}
`);
  } catch {
  }
}
async function readInput(argv) {
  const arg = (argv[2] || "").trim();
  if (arg) {
    try {
      if (arg.startsWith("{")) return JSON.parse(arg);
      if (existsSync3(arg)) return JSON.parse(readFileSync3(arg, "utf8"));
    } catch {
    }
  }
  if (process.stdin.isTTY) return {};
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  try {
    return JSON.parse(data.trim() || "{}");
  } catch {
    return {};
  }
}
async function main5() {
  const input = await readInput(process.argv);
  const root = resolve(input.cwd || process.cwd());
  try {
    const managed = hookTask(root, input, "compact");
    const session = ownerFor(input);
    if (session && !input.agent_id && process.env.SC_CONTINUITY !== "off") {
      const state = readTaskState(root, { taskId: process.env.SC_TASK_ID });
      updateBrief({ root, session, state, env: process.env, managed, snapshot: collectSnapshot(root), save: true });
    }
  } catch (error) {
    log2("Checkpoint failed: " + error.message);
  }
  emit2({ continue: true });
}
main5().catch((error) => {
  log2(`hook \u9519\u8BEF\uFF0Cfail-open\uFF1A${error && error.message ? error.message : error}`);
  emit2({ continue: true });
});
