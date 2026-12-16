#!/usr/bin/env node

// craft-super-code/scripts/classify.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  return `classify.mjs \u2014 \u5224\u6863\u786E\u5B9A\u6027\u4FE1\u53F7\u91C7\u96C6\uFF08\u4FE1\u53F7\u4EC5\u4F9B\u53C2\u8003\uFF0C\u6863\u4F4D\u5FC5\u987B\u4EBA\u786E\u8BA4\uFF09

\u7528\u6CD5\uFF1A
  node scripts/classify.mjs [--root DIR] [--json] [--files "a.ts,b.py"] [--keywords "auth,pii"]
  node scripts/classify.mjs --help

\u9009\u9879\uFF1A
  --root DIR       \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --json           stdout \u4EC5\u8F93\u51FA\u5355\u884C JSON
  --files LIST     \u9017\u53F7\u5206\u9694\u7684\u5F85\u6539\u6587\u4EF6\u8DEF\u5F84\uFF0C\u7528\u4E8E\u53D7\u4FDD\u62A4\u8DEF\u5F84\u547D\u4E2D
  --keywords LIST  \u9017\u53F7\u5206\u9694\u7684\u9700\u6C42\u5173\u952E\u8BCD\uFF0C\u7528\u4E8E\u98CE\u9669\u4E3B\u9898\u4E0E\u9636\u6BB5\u5EFA\u8BAE
  --help           \u663E\u793A\u672C\u5E2E\u52A9

\u8F93\u51FA\uFF1Astack\u3001artifacts\u3001ci\u3001tests\u3001protectedHits\u3001riskHits\u3001tierFloor\u3001
reasonCodes\u3001nextStageSuggestion\u3001human_confirmation_required\u3002
tierFloor \u53EA\u6709 L1 \u6216 null\uFF0C\u4E14\u53EA\u662F\u4E0B\u9650\uFF1B\u5FC5\u987B\u4EBA\u5DE5\u786E\u8BA4\u6700\u7EC8\u6863\u4F4D\u3002

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u68C0\u67E5\u5931\u8D25/\u62D2\u7EDD\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), json: false, files: [], keywords: [], help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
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
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
        throw new UsageError(`unexpected argument: ${arg}`);
    }
  }
  return args;
}
function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function readJsonSafe(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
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
  return fs.readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && /\.md$/i.test(entry.name));
}
function scratchHas(scratchRoot, predicate) {
  if (!isDir(scratchRoot)) return false;
  return fs.readdirSync(scratchRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).some((entry) => predicate(path.join(scratchRoot, entry.name)));
}
function hasConfigWithPrefix(root, prefixes) {
  if (!isDir(root)) return false;
  return fs.readdirSync(root, { withFileTypes: true }).some((entry) => entry.isFile() && prefixes.some((prefix) => entry.name.startsWith(prefix)));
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
  const policy = readJsonSafe(path.join(root, ".super-code", "policy.json"));
  const stack = policy && policy.stack && typeof policy.stack === "object" && !Array.isArray(policy.stack) ? policy.stack : null;
  const artifacts = {};
  for (const key of ARTIFACT_KEYS) artifacts[key] = false;
  artifacts["CONTEXT.md"] = exists(path.join(root, "CONTEXT.md"));
  artifacts["CONTEXT-MAP.md"] = exists(path.join(root, "CONTEXT-MAP.md"));
  artifacts["docs/adr"] = isDir(path.join(root, "docs", "adr"));
  artifacts["docs/domain/aggregates.md"] = exists(path.join(root, "docs", "domain", "aggregates.md"));
  artifacts["docs/data/*.md"] = hasMarkdown(path.join(root, "docs", "data"));
  const scratchRoot = path.join(root, ".scratch");
  artifacts[".scratch/*/spec.md"] = scratchHas(scratchRoot, (dir) => exists(path.join(dir, "spec.md")));
  artifacts[".scratch/*/issues/"] = scratchHas(scratchRoot, (dir) => isDir(path.join(dir, "issues")));
  const ci = CI_PATHS.some((p) => exists(path.join(root, p)));
  const pkg = readJsonSafe(path.join(root, "package.json"));
  const hasTestScript = Boolean(pkg && pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim());
  const tests = TEST_DIRS.some((dir) => isDir(path.join(root, dir))) || hasTestScript || hasConfigWithPrefix(root, TEST_CONFIG_PREFIXES);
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
  if (protectedHits.length > 0) reasonCodes.push("RISK_PATH");
  if (riskHits.length > 0) reasonCodes.push("RISK_TOPIC");
  if (escalationRequired) reasonCodes.push("IMPACT_ESCALATION");
  if (CORE_ARTIFACTS.some((key) => !artifacts[key])) reasonCodes.push("ARTIFACT_GAP");
  return {
    schema: SCHEMA,
    root: path.resolve(root),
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
    human_confirmation_required: true
  };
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
    "human_confirmation_required: true\uFF08\u4FE1\u53F7\u4EC5\u4F9B\u53C2\u8003\uFF0C\u6700\u7EC8\u6863\u4F4D\u5FC5\u987B\u7531\u4EBA\u786E\u8BA4\uFF09"
  ];
  return lines.join("\n");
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
  const root = path.resolve(options.root);
  if (!isDir(root)) {
    console.error(`classify: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55: ${root}`);
    return 2;
  }
  const report = collectSignals(root, {
    files: options.files,
    keywords: options.keywords,
    callers: options.callers,
    publicApiChange: options.publicApiChange,
    stateOrConcurrency: options.stateOrConcurrency
  });
  if (options.json) console.log(JSON.stringify(report));
  else console.log(formatText(report));
  return 0;
}
var invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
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
