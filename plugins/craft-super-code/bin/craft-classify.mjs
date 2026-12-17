#!/usr/bin/env node

// craft-super-code/scripts/classify.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// ../craft-common/craft-common-base/dist/trace.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path.join(os.homedir(), ".craft-traces");
  const primaryDir = path.resolve(rawPrimary.startsWith("~/") ? path.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path.join(path.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs.rmSync(path.join(dir, name), { force: true });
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
    fs.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path.join(dir, filename);
    const isNewFile = !fs.existsSync(target);
    fs.appendFileSync(target, `${line}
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
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path.basename(path.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: input.metrics ?? {}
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

// craft-super-code/scripts/classify.mjs
var UsageError = class extends Error {
};
var SCHEMA = "super-code.classify.v1";
var DEFAULT_PROTECTED = ["infra/**", "schema/**", "migrations/**", ".github/workflows/**"];
var DEFAULT_RISK_TOPICS = ["auth", "permissions", "tenant-isolation", "public-api", "pii", "untrusted-input"];
var CORE_ARTIFACTS = ["CONTEXT.md", "CONTEXT-MAP.md"];
var ARTIFACT_KEYS = [
  "CONTEXT.md",
  "docs/adr",
  "docs/domain/aggregates.md",
  "docs/data/*.md",
  "CONTEXT-MAP.md",
  ".scratch/*/spec.md",
  ".scratch/*/issues/"
];
var CI_PATHS = [
  ".github/workflows",
  ".gitlab-ci.yml",
  "Jenkinsfile",
  ".travis.yml",
  ".circleci",
  "circle.yml",
  "azure-pipelines.yml",
  "bitbucket-pipelines.yml"
];
var TEST_DIRS = ["test", "tests"];
var TEST_CONFIG_PREFIXES = ["jest.config.", "vitest.config.", "pytest.ini"];
var STAGE_SIGNALS = [
  { stage: "sc-grill", re: /(模糊|不清|不明|澄清|发散|探讨|ambiguous|vague|unclear|clarify|clarification)/i },
  { stage: "sc-model", re: /(schema|entity|entities|实体|模型|model|domain|领域|聚合|aggregate|er图|表结构)/i },
  { stage: "sc-tdd", re: /(bug|test|测试|修复|fix|缺陷|回归|red|green)/i },
  { stage: "sc-review", re: /(review|审查|评审|audit)/i }
];
function usage() {
  return `classify.mjs \u2014 \u4EFB\u52A1\u5224\u6863\u548C\u9636\u6BB5\u95E8\u7981

\u7528\u6CD5\uFF1A
  node scripts/classify.mjs [--root DIR] [--json] [--files "a.ts,b.py"] [--keywords "auth,pii"]
  node scripts/classify.mjs --help

\u9009\u9879\uFF1A
  --root DIR       \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --json           stdout \u4EC5\u8F93\u51FA\u5355\u884C JSON
  --files LIST     \u9017\u53F7\u5206\u9694\u7684\u5F85\u6539\u6587\u4EF6\u8DEF\u5F84\uFF0C\u7528\u4E8E\u53D7\u4FDD\u62A4\u8DEF\u5F84\u547D\u4E2D
  --keywords LIST  \u9017\u53F7\u5206\u9694\u7684\u9700\u6C42\u5173\u952E\u8BCD\uFF0C\u7528\u4E8E\u98CE\u9669\u4E3B\u9898\u4E0E\u9636\u6BB5\u5EFA\u8BAE
  --mode manual|auto  \u9ED8\u8BA4 manual\uFF0Cauto \u4EC5\u7528\u4E8E\u7528\u6237\u660E\u786E\u5F00\u542F\u5168\u81EA\u52A8\u7684\u4EFB\u52A1
  --min-tier L1|L2|L3  \u4FDD\u7559\u4EFB\u52A1\u5DF2\u8FBE\u5230\u7684\u6700\u9AD8\u6863\u4F4D\uFF0C\u53EA\u5347\u4E0D\u964D
  --gate plan|acceptance  \u5F00\u5DE5\u6216\u9A8C\u6536\u95E8\u7981\u3002\u7701\u7565\u65F6\u53EA\u91C7\u96C6\u5224\u6863\u4FE1\u53F7
  --verify-exit 0|1|2|3  \u5F53\u524D\u6539\u52A8\u7684\u5B9E\u9645\u9A8C\u8BC1\u9000\u51FA\u7801
  --review-verdict VALUE  \u53D6\u81EA craft-review --json \u7684 verdict\uFF0CL3 \u53EA\u63A5\u53D7 LGTM
  --callers N      \u76F4\u63A5\u8C03\u7528\u65B9\u6570\u91CF
  --public-api-change / --state-or-concurrency  \u6807\u660E\u63A5\u53E3\u53D8\u66F4\u6216\u6838\u5FC3\u72B6\u6001\u5E76\u53D1\u98CE\u9669
  --help           \u663E\u793A\u672C\u5E2E\u52A9

\u8F93\u51FA\uFF1Astack\u3001artifacts\u3001ci\u3001tests\u3001protectedHits\u3001riskHits\u3001tierFloor\u3001
reasonCodes\u3001nextStageSuggestion\u3001human_confirmation_required\u3002
\u6309 recommendedTier \u6267\u884C\u3002\u95E8\u7981\u7ED3\u679C\u89C1 action\uFF0CREADY \u53EA\u8868\u793A\u672C\u5730\u53EF\u4EA4\u4ED8\uFF0C\u4E0D\u6388\u4E88\u5916\u90E8\u64CD\u4F5C\u6743\u9650\u3002

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u68C0\u67E5\u5931\u8D25/\u62D2\u7EDD\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
var FLOW_OPTIONS = /* @__PURE__ */ new Map([
  ["--mode", ["manual", "auto"]],
  ["--min-tier", ["L1", "L2", "L3"]],
  ["--gate", ["plan", "acceptance"]],
  ["--verify-exit", ["0", "1", "2", "3"]],
  ["--review-verdict", ["LGTM", "FINDINGS", "EMPTY", "DRY_RUN", "TRUNCATED", "UNCONFIGURED"]]
]);
function parseArgs(argv) {
  const args = { root: process.cwd(), json: false, files: [], keywords: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLOW_OPTIONS.has(arg)) {
      const key = arg.slice(2);
      const value = argv[++i];
      if (Object.hasOwn(args, key) || !FLOW_OPTIONS.get(arg).includes(value)) {
        throw new UsageError(`invalid or duplicate ${arg}`);
      }
      args[key] = value;
      continue;
    }
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--json":
        args.json = true;
        break;
      case "--files": {
        const value = argv[++i];
        if (!value) throw new UsageError("--files requires a value");
        args.files = value.split(",").map((f) => f.trim()).filter(Boolean);
        break;
      }
      case "--keywords": {
        const value = argv[++i];
        if (!value) throw new UsageError("--keywords requires a value");
        args.keywords = value.split(",").map((k) => k.trim()).filter(Boolean);
        break;
      }
      case "--callers": {
        const value = Number(argv[++i]);
        if (!Number.isSafeInteger(value) || value < 0) throw new UsageError("--callers requires a non-negative integer");
        args.callers = value;
        break;
      }
      case "--public-api-change":
        args.publicApiChange = true;
        break;
      case "--state-or-concurrency":
        args.stateOrConcurrency = true;
        break;
      case "--approve-plan":
        args.approvePlan = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
        throw new UsageError(`unexpected argument: ${arg}`);
    }
  }
  if (args.gate !== "acceptance" && (args["verify-exit"] || args["review-verdict"])) {
    throw new UsageError("check results require --gate acceptance");
  }
  if (args.approvePlan && args.gate !== "plan") {
    throw new UsageError("--approve-plan requires --gate plan");
  }
  return args;
}
function exists(p) {
  try {
    return fs2.existsSync(p);
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return fs2.existsSync(p) && fs2.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function readJsonSafe(p) {
  try {
    return JSON.parse(fs2.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/^\.\//, "");
}
function globToRegExp(glob) {
  const escaped = normalizePath(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}
function matchesGlobFlexible(file, glob) {
  const normalized = normalizePath(file);
  const re = globToRegExp(glob);
  if (re.test(normalized)) return true;
  const parts = normalized.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    if (re.test(parts.slice(i).join("/"))) return true;
  }
  return false;
}
function hasMarkdown(dir) {
  if (!isDir(dir)) return false;
  return fs2.readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && /\.md$/i.test(entry.name));
}
function scratchHas(scratchRoot, predicate) {
  if (!isDir(scratchRoot)) return false;
  return fs2.readdirSync(scratchRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).some((entry) => predicate(path2.join(scratchRoot, entry.name)));
}
function hasConfigWithPrefix(root, prefixes) {
  if (!isDir(root)) return false;
  return fs2.readdirSync(root, { withFileTypes: true }).some((entry) => entry.isFile() && prefixes.some((prefix) => entry.name.startsWith(prefix)));
}
function topicMatches(keyword, topic) {
  const k = String(keyword).trim().toLowerCase();
  const t = String(topic).trim().toLowerCase();
  if (!k || !t) return false;
  return t === k || t.includes(k) || k.includes(t);
}
function suggestStage(keywords) {
  for (const keyword of keywords) {
    for (const signal of STAGE_SIGNALS) {
      if (signal.re.test(String(keyword))) return signal.stage;
    }
  }
  return "sc-classify";
}
function collectSignals(root, options = {}) {
  const files = Array.isArray(options.files) ? options.files : [];
  const keywords = Array.isArray(options.keywords) ? options.keywords : [];
  const policy = readJsonSafe(path2.join(root, ".super-code", "policy.json"));
  const stack = policy && policy.stack && typeof policy.stack === "object" && !Array.isArray(policy.stack) ? policy.stack : null;
  const artifacts = {};
  for (const key of ARTIFACT_KEYS) artifacts[key] = false;
  artifacts["CONTEXT.md"] = exists(path2.join(root, "CONTEXT.md"));
  artifacts["CONTEXT-MAP.md"] = exists(path2.join(root, "CONTEXT-MAP.md"));
  artifacts["docs/adr"] = isDir(path2.join(root, "docs", "adr"));
  artifacts["docs/domain/aggregates.md"] = exists(path2.join(root, "docs", "domain", "aggregates.md"));
  artifacts["docs/data/*.md"] = hasMarkdown(path2.join(root, "docs", "data"));
  const scratchRoot = path2.join(root, ".scratch");
  artifacts[".scratch/*/spec.md"] = scratchHas(scratchRoot, (dir) => exists(path2.join(dir, "spec.md")));
  artifacts[".scratch/*/issues/"] = scratchHas(scratchRoot, (dir) => isDir(path2.join(dir, "issues")));
  const ci = CI_PATHS.some((p) => exists(path2.join(root, p)));
  const pkg = readJsonSafe(path2.join(root, "package.json"));
  const hasTestScript = Boolean(pkg && pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim());
  const tests = TEST_DIRS.some((dir) => isDir(path2.join(root, dir))) || hasTestScript || hasConfigWithPrefix(root, TEST_CONFIG_PREFIXES);
  const policyProtected = Array.isArray(policy?.protectedPaths) ? policy.protectedPaths.filter((p) => typeof p === "string" && p.trim()) : [];
  const protectedPatterns = [.../* @__PURE__ */ new Set([...DEFAULT_PROTECTED, ...policyProtected])];
  const protectedHits = [...new Set(files.filter((file) => protectedPatterns.some((glob) => matchesGlobFlexible(file, glob))))];
  const policyTopics = Array.isArray(policy?.riskOverrides?.topics) ? policy.riskOverrides.topics.filter((t) => typeof t === "string" && t.trim()) : [];
  const riskTopics = [.../* @__PURE__ */ new Set([...DEFAULT_RISK_TOPICS, ...policyTopics])];
  const riskHits = [...new Set(keywords.filter((keyword) => riskTopics.some((topic) => topicMatches(keyword, topic))))];
  const tierFloor = protectedHits.length > 0 || riskHits.length > 0 ? "L1" : null;
  const callers = Number.isSafeInteger(options.callers) ? options.callers : 0;
  const publicApiChange = options.publicApiChange === true;
  const stateOrConcurrency = options.stateOrConcurrency === true;
  let recommendedTier = "L1";
  if (files.length > 8 || stateOrConcurrency || protectedHits.length > 0) {
    recommendedTier = "L3";
  } else if (files.length >= 3 || publicApiChange || riskHits.length > 0) {
    recommendedTier = "L2";
  }
  const escalationRequired = callers > 5 && recommendedTier !== "L3";
  if (escalationRequired) {
    recommendedTier = recommendedTier === "L1" ? "L2" : "L3";
  }
  const reasonCodes = [];
  if (options.minTier > recommendedTier) {
    recommendedTier = options.minTier;
    reasonCodes.push("TASK_TIER_FLOOR");
  }
  if (protectedHits.length > 0) reasonCodes.push("RISK_PATH");
  if (riskHits.length > 0) reasonCodes.push("RISK_TOPIC");
  if (escalationRequired) reasonCodes.push("IMPACT_ESCALATION");
  if (CORE_ARTIFACTS.some((key) => !artifacts[key])) reasonCodes.push("ARTIFACT_GAP");
  return {
    schema: SCHEMA,
    root: path2.resolve(root),
    ok: true,
    stack,
    artifacts,
    ci,
    tests,
    protectedHits,
    riskHits,
    tierFloor,
    recommendedTier,
    callers,
    escalationRequired,
    reasonCodes,
    nextStageSuggestion: suggestStage(keywords),
    mode: options.mode === "auto" ? "auto" : "manual",
    human_confirmation_required: options.mode !== "auto"
  };
}
function gateAction(report, options) {
  const manual = report.human_confirmation_required;
  if (options.gate === "plan") return manual ? "WAIT_PLAN" : "IMPLEMENT";
  const verify = options["verify-exit"];
  const review = options["review-verdict"];
  if (verify === "3") return "STOP_BREAKER";
  if (verify === "1") return "REPAIR";
  if (verify !== "0") return "BLOCKED";
  if (review === "FINDINGS") return "REPAIR";
  if ((review || report.recommendedTier === "L3") && review !== "LGTM") return "BLOCKED";
  return manual ? "WAIT_ACCEPTANCE" : "READY";
}
function formatText(report) {
  const yesNo = (value) => value ? "YES" : "NO";
  const lines = [
    `classify: root=${report.root}`,
    `stack: ${report.stack ? JSON.stringify(report.stack) : "(none)"}`,
    `artifacts: ${ARTIFACT_KEYS.map((key) => `${key}=${yesNo(report.artifacts[key])}`).join("  ")}`,
    `ci: ${yesNo(report.ci)}  tests: ${yesNo(report.tests)}`,
    `protectedHits: ${report.protectedHits.join(", ") || "(none)"}`,
    `riskHits: ${report.riskHits.join(", ") || "(none)"}`,
    `tierFloor: ${report.tierFloor ?? "null"}  reasonCodes: ${report.reasonCodes.join(", ") || "(none)"}`,
    `nextStageSuggestion: ${report.nextStageSuggestion}`,
    `mode: ${report.mode}  recommendedTier: ${report.recommendedTier}`,
    `human_confirmation_required: ${report.human_confirmation_required}`
  ];
  if (report.action) lines.push(`action: ${report.action}`);
  return lines.join("\n");
}
function persistTaskGate(root, report, options) {
  try {
    const tmpDir = path2.join(root, ".craft", "tmp");
    fs2.mkdirSync(tmpDir, { recursive: true });
    const approved = options.gate === "plan" ? report.action === "IMPLEMENT" || options.approvePlan === true : report.action === "READY";
    const record = {
      schema: "super-code.task-gate.v1",
      at: (/* @__PURE__ */ new Date()).toISOString(),
      gate: options.gate,
      mode: report.mode,
      action: report.action,
      recommendedTier: report.recommendedTier,
      approved,
      files: options.files
    };
    fs2.writeFileSync(path2.join(tmpDir, "task-gate.json"), `${JSON.stringify(record, null, 2)}
`, "utf8");
  } catch {
  }
}
function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`classify: ${err.message}
`);
      console.error(usage());
      return 2;
    }
    throw err;
  }
  if (options.help) {
    console.log(usage());
    return 0;
  }
  const root = path2.resolve(options.root);
  if (!isDir(root)) {
    console.error(`classify: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55: ${root}`);
    return 2;
  }
  const started = performance.now();
  const report = collectSignals(root, {
    mode: options.mode,
    minTier: options["min-tier"],
    files: options.files,
    keywords: options.keywords,
    callers: options.callers,
    publicApiChange: options.publicApiChange,
    stateOrConcurrency: options.stateOrConcurrency
  });
  if (options.gate) {
    report.action = gateAction(report, options);
    report.ok = ["IMPLEMENT", "READY"].includes(report.action);
    persistTaskGate(root, report, options);
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: "classify",
    outcome: "ok",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: {
      mode: report.mode,
      action: report.action ?? "CLASSIFY",
      tier: report.recommendedTier,
      file_count: options.files.length,
      callers: report.callers,
      impact_escalated: report.escalationRequired,
      risk_hits: report.riskHits.length
    }
  });
  if (options.json) console.log(JSON.stringify(report));
  else console.log(formatText(report));
  return report.ok ? 0 : 1;
}
var invokedDirectly = fs2.existsSync(process.argv[1]) && fs2.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(`classify: unexpected error: ${err && err.stack ? err.stack : err}`);
    process.exitCode = 2;
  }
}
export {
  collectSignals,
  main
};
