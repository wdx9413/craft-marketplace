#!/usr/bin/env node

// craft-super-code/hooks/context-monitor.mjs
import fs5 from "node:fs";
import path5 from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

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

// craft-super-code/scripts/handoff.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
var SCHEMA = "super-code.handoff.v1";
var DEFAULT_REASON = "manual";
var VALID_REASONS = ["context-threshold", "compact", "manual", "handover"];
var DEFAULT_OUTPUT = path2.join(".scratch", "super-code-handoff", "handoff.md");
var HANDOFF_DIR = path2.join(".scratch", "super-code-handoff");
var ARCHIVE_DIR = path2.join(HANDOFF_DIR, "archive");
var INDEX_PATH = path2.join(".super-code", "handoff-index.json");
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
var FRONTMATTER_FIELDS = ["schema", "reason", "status", "generated_at", "tier", "branch", "head"];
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
    const parsed = JSON.parse(fs2.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonFile(filePath, value) {
  fs2.mkdirSync(path2.dirname(filePath), { recursive: true });
  const temp = `${filePath}.${process.pid}.tmp`;
  fs2.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, "utf8");
  fs2.renameSync(temp, filePath);
}
function gitValue(root, args) {
  try {
    const result = spawnSync("git", args, {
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
  const loopState = readJsonFile(path2.join(root, ".super-code", "loop", "state.json"));
  const loop = loopState ? {
    status: loopState.status ?? "unavailable",
    iteration: loopState.iteration ?? "unavailable",
    promise: loopState.completionPromise ?? loopState.promise ?? "unavailable"
  } : { status: "unavailable", iteration: "unavailable", promise: "unavailable" };
  const policy = readJsonFile(path2.join(root, ".super-code", "policy.json"));
  const tier = policy && policy.tier ? String(policy.tier) : "unavailable";
  const presentPaths = [];
  for (const candidate of ["spec.md", "SPEC.md", "issues", "docs/spec", "spec"]) {
    if (fs2.existsSync(path2.join(root, candidate))) presentPaths.push(candidate);
  }
  return {
    branch,
    head,
    uncommitted,
    loop,
    tier,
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
    const lines = items.filter((item) => item !== null && item !== void 0 && String(item).trim() !== "").map((item) => String(item).replace(/\r?\n/g, " ").trim());
    const body = Array.isArray(value) ? lines.map((line) => `- ${line}`).join("\n") : lines.join("\n");
    sections.push(`## ${SECTION_HEADINGS[key]}

${body || PLACEHOLDER}`);
  }
  return sections.join("\n\n");
}
function renderSnapshot(snapshot) {
  const lines = [
    `- Git \u5206\u652F: ${snapshot.branch}`,
    `- Git HEAD: ${snapshot.head}`,
    `- \u672A\u63D0\u4EA4\u6587\u4EF6 (git status --porcelain): ${snapshot.uncommitted}`,
    `- Loop \u72B6\u6001: ${snapshot.loop.status}; \u8FED\u4EE3: ${snapshot.loop.iteration}; promise: ${snapshot.loop.promise}`,
    `- Tier: ${snapshot.tier}`,
    `- spec/issues \u8DEF\u5F84: ${snapshot.spec_issues_paths}`
  ];
  return `## Context snapshot

${lines.join("\n")}`;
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
    `tier: ${yamlScalar(data.tier ?? snapshot.tier)}`,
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
  const lines = String(content || "").split(/\r?\n/);
  if (lines[0] !== "---") return null;
  const end = lines.indexOf("---", 1);
  if (end === -1) return null;
  const result = {};
  for (const line of lines.slice(1, end)) {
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
    return path2.isAbsolute(index.path) ? index.path : path2.resolve(root, index.path);
  }
  return path2.join(root, ...DEFAULT_OUTPUT.split("/"));
}
function readIndex(root) {
  return readJsonFile(path2.join(root, ...INDEX_PATH.split("/")));
}
function writeIndex(root, entry) {
  writeJsonFile(path2.join(root, ...INDEX_PATH.split("/")), entry);
}
function readActiveHandoff(root) {
  const index = readIndex(root);
  if (!index || index.status !== "active") return null;
  const filePath = indexFilePath(index, root);
  if (!fs2.existsSync(filePath)) return null;
  const content = fs2.readFileSync(filePath, "utf8");
  const frontmatter = parseFrontmatter(content);
  if (!frontmatter || frontmatter.status !== "active") return null;
  return { filePath, content, frontmatter, index };
}
function isFresh(generatedAt, nowMs = Date.now()) {
  const timestamp = Date.parse(String(generatedAt || ""));
  if (Number.isNaN(timestamp)) return false;
  return nowMs - timestamp >= 0 && nowMs - timestamp <= FRESHNESS_MS;
}
function hasFreshHandoff(root, nowMs = Date.now()) {
  const active = readActiveHandoff(root);
  return Boolean(active && isFresh(active.frontmatter.generated_at, nowMs));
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
  const root = path2.resolve(args.root);
  if (!fs2.existsSync(root) || !fs2.statSync(root).isDirectory()) {
    console.error(`handoff: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const outputPath = args.output ? path2.resolve(args.output) : path2.join(root, ...DEFAULT_OUTPUT.split("/"));
  const insideWorkspace = isWithin(outputPath, path2.join(root, ".scratch")) || isWithin(outputPath, path2.join(root, ".super-code"));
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
  fs2.mkdirSync(path2.dirname(outputPath), { recursive: true });
  fs2.writeFileSync(outputPath, content, "utf8");
  writeIndex(root, {
    schema: SCHEMA,
    path: path2.relative(root, outputPath).split(path2.sep).join("/"),
    status: "active",
    generated_at: generatedAt,
    reason: args.reason
  });
  const relative = path2.relative(root, outputPath).split(path2.sep).join("/");
  if (args.json) {
    emit({ ok: true, path: relative, generated_at: generatedAt, reason: args.reason, validation: check }, true);
  } else {
    console.log(`handoff: \u5DF2\u751F\u6210 ${relative}\uFF08generated_at=${generatedAt}, reason=${args.reason}\uFF09`);
  }
  return 0;
}
function isWithin(target, dir) {
  const rel = path2.relative(dir, target);
  return rel !== ".." && !rel.startsWith(`..${path2.sep}`) && !path2.isAbsolute(rel);
}
function cmdValidate(args) {
  const root = path2.resolve(args.root);
  const inputPath = args.input ? path2.resolve(args.input) : indexFilePath(readIndex(root), root);
  if (!fs2.existsSync(inputPath)) {
    const result2 = { ok: false, path: inputPath, errors: ["\u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728"] };
    emit(result2, args.json);
    if (!args.json) console.error(`handoff: \u4EA4\u63A5\u6587\u4EF6\u4E0D\u5B58\u5728: ${inputPath}`);
    return 1;
  }
  const content = fs2.readFileSync(inputPath, "utf8");
  const check = validateContent(content);
  const result = { ok: check.ok, path: path2.relative(root, inputPath).split(path2.sep).join("/"), errors: check.errors };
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
  const root = path2.resolve(args.root);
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
  const relPath = path2.relative(root, active.filePath).split(path2.sep).join("/");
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
  const root = path2.resolve(args.root);
  const active = readActiveHandoff(root);
  if (!active) {
    const result = { ok: false, errors: ["\u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863"] };
    emit(result, args.json);
    if (!args.json) console.error("handoff: \u6CA1\u6709\u6D3B\u52A8\u4EA4\u63A5\u6E05\u5355\u53EF\u5F52\u6863");
    return 1;
  }
  const generatedAt = active.frontmatter.generated_at || (/* @__PURE__ */ new Date()).toISOString();
  const safeStamp = generatedAt.replace(/[^A-Za-z0-9._-]/g, "-");
  const archivePath = path2.join(root, ...ARCHIVE_DIR.split("/"), `${safeStamp}.md`);
  fs2.mkdirSync(path2.dirname(archivePath), { recursive: true });
  fs2.writeFileSync(archivePath, active.content, "utf8");
  fs2.rmSync(path2.join(root, ...INDEX_PATH.split("/")), { force: true });
  if (fs2.existsSync(path2.join(root, ...INDEX_PATH.split("/")))) {
    console.error("handoff: \u6E05\u9664\u7D22\u5F15\u5931\u8D25");
    return 2;
  }
  const relative = path2.relative(root, archivePath).split(path2.sep).join("/");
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
var invokedDirectly = Boolean(process.argv[1]) && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && path2.basename(process.argv[1]) === "handoff.mjs";
if (invokedDirectly) {
  process.exitCode = main();
}

// craft-super-code/hooks/stop-gate.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import fs4 from "node:fs";
import path4 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

// craft-super-code/scripts/craft-loop.mjs
import { createHash } from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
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
  return path3.join(path3.resolve(root), ".super-code", "loop", "state.json");
}
function readLoopState(root) {
  const file = loopStatePath(root);
  if (!fs3.existsSync(file)) return null;
  try {
    return JSON.parse(fs3.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeLoopState(root, state) {
  const file = loopStatePath(root);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs3.writeFileSync(temp, `${JSON.stringify(state, null, 2)}
`, "utf8");
  fs3.renameSync(temp, file);
}
function startLoop(root, { prompt, max = DEFAULT_MAX_ITERATIONS, promise = null, features = [] }) {
  const cleanPrompt = String(prompt).trim();
  if (!cleanPrompt) throw new UsageError2("--prompt is required");
  const maxIterations = Number(max);
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > HARD_MAX_ITERATIONS) {
    throw new UsageError2(`--max must be an integer between 1 and ${HARD_MAX_ITERATIONS}`);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const runId = `sha256:${createHash("sha256").update(`${path3.resolve(root)}|${cleanPrompt}|${nowIso}`).digest("hex").slice(0, 16)}`;
  const normalizedFeatures = features.map((text) => String(text).trim()).filter(Boolean).map((title, idx) => ({ id: `F${idx + 1}`, title, done: false }));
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
  const target = state.features.find((f) => f.id === featureId);
  if (!target) return { ok: false, message: `feature not found: ${featureId}` };
  target.done = true;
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
function parseArgs2(argv) {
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
    args = parseArgs2(argv);
  } catch (err) {
    process.stderr.write(`craft-loop: ${err.message}
`);
    return 2;
  }
  if (args.command === "help") {
    process.stdout.write("Usage: craft-loop <start|status|tick|feature|done|stop> [--root DIR] [--prompt TEXT] [--max N] [--promise TEXT] [--features a,b] [--feature F1] [--force] [--json]\n");
    return 0;
  }
  const started = performance.now();
  const root = path3.resolve(args.root);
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
var invokedDirectly2 = Boolean(process.argv[1]) && fs3.existsSync(process.argv[1]) && fs3.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path3.basename(process.argv[1]) === "craft-loop.mjs";
if (invokedDirectly2) {
  process.exitCode = main2();
}

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
function computeWorkspaceDiffFingerprint(root) {
  const status = spawnSync2("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (status.status !== 0) return null;
  const changed = status.stdout.split(/\r?\n/u).filter((line) => line.length >= 4).filter((line) => !/^(?:\.craft|\.super-code|\.scratch)\//u.test(line.slice(3).trim()));
  if (changed.length === 0) return null;
  const diff = spawnSync2("git", ["diff", "HEAD", "--unified=0"], {
    cwd: root,
    encoding: "utf8",
    timeout: 5e3,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  return createHash2("sha256").update(changed.join("\n")).update("\0").update(diff.stdout || "").digest("hex").slice(0, 16);
}

// craft-super-code/hooks/stop-gate.mjs
var DEFAULT_THRESHOLD = 0.75;
var DEFAULT_CONTEXT_WINDOW = 2e5;
var DEFAULT_TRANSCRIPT_MAX_BYTES = 12e5;
var DEFAULT_MAX_REWORK_ROUNDS = 3;
var TAIL_BYTES = 256 * 1024;
function readJsonSafe(filePath) {
  if (!fs4.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs4.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function toRatio(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return null;
  if (num <= 1) return num;
  if (num <= 100) return num / 100;
  return null;
}
function estimateContextUsage(input, env = process.env) {
  if (input?.context_usage_pct !== void 0) {
    const ratio = toRatio(input.context_usage_pct);
    if (ratio !== null) return { ratio, source: "payload.context_usage_pct" };
  }
  const transcriptPath = input?.transcriptPath || input?.transcript_path;
  if (typeof transcriptPath === "string" && fs4.existsSync(transcriptPath)) {
    const stat = fs4.statSync(transcriptPath);
    const fd = fs4.openSync(transcriptPath, "r");
    try {
      const len = Math.min(stat.size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs4.readSync(fd, buf, 0, len, stat.size - len);
      const lines = buf.toString("utf8").split(/\r?\n/u);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          const usage2 = parsed?.message?.usage;
          const codexInfo = parsed?.payload?.type === "token_count" ? parsed?.payload?.info : null;
          let tokens = 0;
          let windowSize = Number(env.SC_CONTEXT_WINDOW || DEFAULT_CONTEXT_WINDOW);
          if (usage2 && typeof usage2 === "object") {
            tokens = Number(usage2.input_tokens || 0) + Number(usage2.cache_creation_input_tokens || 0) + Number(usage2.cache_read_input_tokens || 0) + Number(usage2.output_tokens || 0);
          } else if (codexInfo?.last_token_usage) {
            tokens = Number(codexInfo.last_token_usage.total_tokens || 0);
            if (codexInfo.model_context_window > 0) windowSize = Number(codexInfo.model_context_window);
          } else {
            tokens = Number(parsed?.input_tokens || 0) + Number(parsed?.cache_read_tokens || 0) + Number(parsed?.output_tokens || 0);
          }
          if (tokens > 0 && windowSize > 0) return { ratio: tokens / windowSize, source: "transcript.usage" };
        } catch {
        }
      }
    } finally {
      fs4.closeSync(fd);
    }
    const maxBytes = Number(env.SC_TRANSCRIPT_MAX_BYTES || DEFAULT_TRANSCRIPT_MAX_BYTES);
    if (stat.size > 0 && maxBytes > 0) {
      return { ratio: stat.size / maxBytes, source: "transcript.bytes" };
    }
  }
  return null;
}
function hasSourceEdits(root) {
  const res = spawnSync3("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8", timeout: 3e3, windowsHide: true });
  if (res.status !== 0) return false;
  return res.stdout.split(/\r?\n/u).map((l) => l.slice(3).trim()).filter(Boolean).some((rel) => !/^(?:\.craft|\.super-code|\.scratch)\//u.test(rel));
}
function bumpReworkCounter(root, key, maxRounds) {
  const counterPath = path4.join(root, ".craft", "tmp", "stop-rework.json");
  const prev = readJsonSafe(counterPath);
  const count = prev && prev.key === key ? prev.count + 1 : 1;
  fs4.mkdirSync(path4.dirname(counterPath), { recursive: true });
  fs4.writeFileSync(counterPath, `${JSON.stringify({ key, count, at: (/* @__PURE__ */ new Date()).toISOString() }, null, 2)}
`, "utf8");
  return count <= maxRounds;
}
function clearReworkCounter(root) {
  const counterPath = path4.join(root, ".craft", "tmp", "stop-rework.json");
  if (fs4.existsSync(counterPath)) fs4.rmSync(counterPath, { force: true });
}
function decideStopGate(input, options = {}) {
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  const isAntigravity = options.host === "antigravity" || input?.hookEventName === "Stop" || typeof input?.terminationReason === "string";
  const allow = () => isAntigravity ? {} : { continue: true };
  const block = (reason) => isAntigravity ? { decision: "continue", reason } : { decision: "block", stopReason: reason, reason };
  if (String(env.SC_STOP_GATE || "").trim().toLowerCase() === "off") return allow();
  if (isAntigravity && input?.terminationReason && input.terminationReason !== "NO_TOOL_CALL") return allow();
  const started = performance.now();
  const root = path4.resolve(input?.cwd || options.root || (Array.isArray(input?.workspacePaths) ? input.workspacePaths[0] : "") || process.cwd());
  const host = isAntigravity ? "antigravity" : options.host;
  const maxRework = Math.max(1, Number(env.SC_MAX_REWORK_ROUNDS || DEFAULT_MAX_REWORK_ROUNDS));
  const threshold = toRatio(env.SC_CONTEXT_THRESHOLD) ?? DEFAULT_THRESHOLD;
  const usage2 = estimateContextUsage(input, env);
  if (usage2 && usage2.ratio >= threshold && !hasFreshHandoff(root, nowMs)) {
    const pct = Math.round(usage2.ratio * 100);
    if (bumpReworkCounter(root, "context_threshold", 2)) {
      const reason = `Super Code stop-gate: \u4E0A\u4E0B\u6587\u6C34\u4F4D\u5DF2\u8FBE ${pct}%\uFF08\u9608\u503C ${Math.round(threshold * 100)}%\uFF0C\u6765\u6E90 ${usage2.source}\uFF09\u3002\u8BF7\u7ACB\u5373\u8FD0\u884C craft-handoff.mjs rollover --root . --reason context-threshold \u751F\u6210\u4EA4\u63A5\u6E05\u5355\u5E76\u5728\u540C\u5DE5\u4F5C\u533A\u5F00\u542F\u65B0\u4F1A\u8BDD\u7EE7\u7EED\uFF0C\u907F\u514D\u4E0A\u4E0B\u6587\u538B\u7F29\u7A00\u91CA\u3002`;
      recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "context_threshold", usage_pct: pct } }, { env });
      return block(reason);
    }
  }
  const loopTick = tickLoop(root);
  if (loopTick.action === "continue") {
    const reason = `Super Code stop-gate: \u6709\u754C\u5FAA\u73AF\u8FED\u4EE3 ${loopTick.state.iteration}/${loopTick.state.maxIterations} \u8FDB\u884C\u4E2D\uFF08goal: ${loopTick.state.prompt}\uFF09\u3002\u8BF7\u7EE7\u7EED\u63A8\u8FDB\u672A\u5B8C\u6210\u9879\uFF0C\u5B8C\u6210\u540E\u8FD0\u884C craft-loop.mjs done\u3002`;
    recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "loop_continue", iteration: loopTick.state.iteration } }, { env });
    return block(reason);
  }
  const gate = readJsonSafe(path4.join(root, ".craft", "tmp", "task-gate.json"));
  if (gate && gate.approved === true && hasSourceEdits(root)) {
    const verify = readJsonSafe(path4.join(root, ".craft", "tmp", "verify-last.json"));
    if (verify && verify.exitCode === 3) {
      clearReworkCounter(root);
      return allow();
    }
    if (!verify || verify.ok !== true) {
      if (bumpReworkCounter(root, "verify_rework", maxRework)) {
        const detail = !verify ? "\u5C1A\u672A\u6267\u884C craft-verify.mjs" : `\u6700\u8FD1\u4E00\u6B21\u9A8C\u8BC1\u5931\u8D25\uFF08exit ${verify.exitCode}\uFF09`;
        const reason = `Super Code stop-gate: \u9A8C\u6536\u91CF\u5177\u62E6\u622A\uFF08${detail}\uFF09\u3002\u8BF7\u4FEE\u590D\u95EE\u9898\u5E76\u91CD\u8DD1 craft-verify.mjs \u76F4\u81F3 PASS \u540E\u518D\u7ED3\u675F\u4EA4\u4ED8\u3002`;
        recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "verify_rework" } }, { env });
        return block(reason);
      }
    }
    const cov = readJsonSafe(path4.join(root, ".craft", "tmp", "coverage-last.json"));
    if (cov && cov.ok === false) {
      if (bumpReworkCounter(root, "coverage_rework", maxRework)) {
        const reason = `Super Code stop-gate: \u589E\u91CF\u8986\u76D6\u7387\u91CF\u5177\u672A\u8FBE\u6807\uFF08\u884C ${cov.lines?.rate}% / \u5206\u652F ${cov.branches?.rate}%\uFF0C\u8981\u6C42 100%\uFF09\u3002\u8BF7\u8865\u9F50\u6D4B\u8BD5\u5E76\u91CD\u8DD1 craft-coverage.mjs \u76F4\u81F3 PASS\u3002`;
        recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "coverage_rework" } }, { env });
        return block(reason);
      }
    }
    const autoReviewMode = String(env.SC_AUTO_REVIEW || "auto").trim().toLowerCase();
    const needsAutoReview = autoReviewMode === "always" || autoReviewMode !== "off" && gate.recommendedTier !== "L1";
    if (needsAutoReview) {
      const review = readJsonSafe(path4.join(root, ".craft", "tmp", "review-last.json"));
      const currentHash = computeWorkspaceDiffFingerprint(root);
      const stale = Boolean(review && currentHash && review.diffHash && review.diffHash !== currentHash);
      if (!review || review.verdict !== "LGTM" || stale) {
        if (bumpReworkCounter(root, "review_rework", maxRework)) {
          const detail = !review ? "\u5C1A\u672A\u5BF9\u5F53\u524D\u589E\u91CF\u6539\u52A8\u6267\u884C\u5B50\u4EE3\u7406 Code Review" : stale ? "\u4E0A\u6B21\u8BC4\u5BA1\u540E\u4EE3\u7801\u6709\u65B0\u6539\u52A8\uFF0C\u9700\u91CD\u5BA1" : `\u6700\u8FD1\u4E00\u6B21\u8BC4\u5BA1\u5B58\u5728\u672A\u4FEE\u590D\u9879\uFF08${review.verdict}\uFF09`;
          const reason = `Super Code stop-gate: \u81EA\u52A8\u589E\u91CF\u8BC4\u5BA1\u95E8\u7981\u62E6\u622A\uFF08${detail}\uFF09\u3002\u8BF7\u542F\u52A8\u9694\u79BB\u53EA\u8BFB\u5B50\u4EE3\u7406\u6267\u884C\u589E\u91CF Code Review\uFF08\u6216\u8FD0\u884C craft-review.mjs --backend auto\uFF09\uFF0C\u4FEE\u590D\u95EE\u9898\u91CD\u9A8C\u540E\u901A\u8FC7 craft-review.mjs --record-verdict LGTM \u843D\u76D8\u518D\u7ED3\u5355\u3002`;
          recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "denied", durationMs: performance.now() - started, repoRoot: root, metrics: { reason: "review_rework" } }, { env });
          return block(reason);
        }
      }
    }
  }
  clearReworkCounter(root);
  recordTrace({ plugin: "craft-super-code", cmd: "stop-gate", host, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { decision: "allow" } }, { env });
  return allow();
}
function processRawStopGate(raw, options = {}) {
  try {
    const payload = JSON.parse(raw.trim() || "{}");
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
var invokedDirectly3 = Boolean(process.argv[1]) && fs4.existsSync(process.argv[1]) && fs4.realpathSync(process.argv[1]) === fileURLToPath3(import.meta.url) && path4.basename(process.argv[1]) === "stop-gate.mjs";
if (invokedDirectly3) {
  const hostIdx = process.argv.indexOf("--host");
  const host = hostIdx >= 0 ? process.argv[hostIdx + 1] : void 0;
  await runStopGateCli({ host });
}

// craft-super-code/hooks/context-monitor.mjs
var DEFAULT_WARN = 0.7;
var DEFAULT_HARD = 0.8;
function resolveRoot(payload) {
  if (typeof payload?.cwd === "string" && payload.cwd.trim()) return path5.resolve(payload.cwd);
  if (Array.isArray(payload?.workspacePaths) && typeof payload.workspacePaths[0] === "string" && payload.workspacePaths[0].trim()) {
    return path5.resolve(payload.workspacePaths[0]);
  }
  return process.cwd();
}
function readWaterline(root) {
  const file = path5.join(root, ".craft", "tmp", "ctx-waterline.json");
  if (!fs5.existsSync(file)) return null;
  try {
    return JSON.parse(fs5.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeWaterline(root, state) {
  const file = path5.join(root, ".craft", "tmp", "ctx-waterline.json");
  fs5.mkdirSync(path5.dirname(file), { recursive: true });
  fs5.writeFileSync(file, `${JSON.stringify(state, null, 2)}
`, "utf8");
}
function handleContextMonitor(payload, options = {}) {
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  if (String(env.SC_CONTEXT_MONITOR || "").trim().toLowerCase() === "off") return {};
  const usage2 = estimateContextUsage(payload, env);
  if (!usage2) return {};
  const warnAt = Number(env.SC_CONTEXT_WARN_THRESHOLD || DEFAULT_WARN);
  const hardAt = Number(env.SC_CONTEXT_HARD_THRESHOLD || DEFAULT_HARD);
  if (usage2.ratio < warnAt) return {};
  const root = resolveRoot(payload);
  if (hasFreshHandoff(root, nowMs)) return {};
  const convId = String(payload?.conversationId || "local");
  const level = usage2.ratio >= hardAt ? "hard" : "warn";
  const prev = readWaterline(root);
  if (level === "warn" && prev && prev.conversationId === convId && prev.level === "warn") {
    return {};
  }
  const pct = Math.round(usage2.ratio * 100);
  writeWaterline(root, { conversationId: convId, level, pct, at: new Date(nowMs).toISOString() });
  const started = performance.now();
  const message = level === "hard" ? `[craft-super-code] \u4E0A\u4E0B\u6587\u6C34\u4F4D\u5DF2\u8FBE ${pct}%\uFF08\u6765\u6E90 ${usage2.source}\uFF09\uFF0C\u63A5\u8FD1\u538B\u7F29\u6781\u9650\u3002\u8BF7\u7ACB\u5373\u6536\u675F\u5F53\u524D\u6B65\u9AA4\u5E76\u8FD0\u884C craft-handoff.mjs rollover --root . --reason context-threshold\uFF0C\u751F\u6210\u4EA4\u63A5\u6E05\u5355\u5E76\u5728\u540C\u5DE5\u4F5C\u533A\u5F00\u542F\u65B0\u4F1A\u8BDD\u7EE7\u7EED\u3002` : `[craft-super-code] \u4E0A\u4E0B\u6587\u6C34\u4F4D\u5DF2\u8FBE ${pct}%\uFF08\u9884\u8B66\u7EBF ${Math.round(warnAt * 100)}%\uFF09\uFF0C\u5EFA\u8BAE\u5B8C\u6210\u5F53\u524D\u539F\u5B50\u4EFB\u52A1\u540E\u4F7F\u7528 craft-handoff.mjs rollover \u5207\u6362\u65B0\u4F1A\u8BDD\uFF0C\u907F\u514D\u4E0A\u4E0B\u6587\u538B\u7F29\u7A00\u91CA\u3002`;
  const isCodexPreModel = payload?.hook_event_name === "PreModelRequest";
  recordTrace({
    plugin: "craft-super-code",
    cmd: "context-monitor",
    host: isCodexPreModel ? "codex" : "antigravity",
    outcome: "ok",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: { level, usage_pct: pct, source: usage2.source }
  }, { env });
  if (isCodexPreModel) {
    return {
      hookSpecificOutput: {
        hookEventName: "PreModelRequest",
        additionalContext: message
      }
    };
  }
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: message
        }
      }
    ]
  };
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
var invokedDirectly4 = fs5.existsSync(process.argv[1]) && fs5.realpathSync(process.argv[1]) === fileURLToPath4(import.meta.url);
if (invokedDirectly4) {
  await runContextMonitorCli();
}
export {
  handleContextMonitor,
  processRawContextMonitor,
  runContextMonitorCli
};
