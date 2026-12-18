#!/usr/bin/env node

// craft-super-code/scripts/craft-handoff.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// ../../../craft-common/craft-common-base/dist/trace.js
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

// craft-super-code/scripts/craft-handoff.mjs
var PASSTHROUGH_COMMANDS = /* @__PURE__ */ new Set(["generate", "validate", "resume", "clear"]);
var VALID_HOSTS = /* @__PURE__ */ new Set(["auto", "antigravity", "claude", "codex"]);
function readJsonQuiet(file) {
  if (!fs3.existsSync(file)) return null;
  try {
    return JSON.parse(fs3.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function collectMultiRepoSummary(root, repoNames) {
  return repoNames.map((name) => {
    const dir = path3.isAbsolute(name) ? name : path3.resolve(root, name);
    if (!fs3.existsSync(dir)) return { repo: name, exists: false, branch: "", head: "", dirty: 0, verify: "missing", coverage: "missing", review: "missing" };
    const git = (args) => {
      const r = spawnSync2("git", args, { cwd: dir, encoding: "utf8", timeout: 3e3, windowsHide: true });
      return r.status === 0 ? r.stdout.trim() : "";
    };
    const branch = git(["branch", "--show-current"]);
    const head = git(["rev-parse", "--short", "HEAD"]);
    const porcelain = git(["status", "--porcelain"]);
    const dirty = porcelain ? porcelain.split(/\r?\n/u).filter((l) => l.length >= 4 && !/^(?:\.craft|\.super-code|\.scratch)\//u.test(l.slice(3).trim())).length : 0;
    const tmp = path3.join(dir, ".craft", "tmp");
    const v = readJsonQuiet(path3.join(tmp, "verify-last.json"));
    const c = readJsonQuiet(path3.join(tmp, "coverage-last.json"));
    const rv = readJsonQuiet(path3.join(tmp, "review-last.json"));
    return {
      repo: name,
      exists: true,
      branch,
      head,
      dirty,
      verify: v ? v.ok ? "PASS" : `FAIL(${v.exitCode})` : "none",
      coverage: c ? c.ok ? "PASS" : "FAIL" : "none",
      review: rv?.verdict || "none"
    };
  });
}
function parseRolloverArgs(argv) {
  const args = {
    root: process.cwd(),
    reason: "context-threshold",
    host: "auto",
    fromSession: "",
    repos: [],
    title: "",
    model: "",
    tags: [],
    archiveSource: false,
    data: null,
    dryRun: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") args.root = argv[++i];
    else if (arg === "--reason") args.reason = argv[++i];
    else if (arg === "--host") args.host = argv[++i] || "";
    else if (arg === "--from-session") args.fromSession = argv[++i] || "";
    else if (arg === "--repos") args.repos = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--title") args.title = argv[++i];
    else if (arg === "--model") args.model = argv[++i];
    else if (arg === "--tags") args.tags = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--archive-source") args.archiveSource = true;
    else if (arg === "--data") args.data = argv[++i];
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!VALID_HOSTS.has(args.host)) throw new Error(`invalid --host: ${args.host}`);
  return args;
}
function buildRolloverPrompt(relPath, sourceSession = "") {
  const lines = [
    `\u8BF7\u5148\u8BFB\u53D6 ${relPath} \u4EA4\u63A5\u6E05\u5355\uFF0C\u6838\u5BF9\u5F53\u524D\u5206\u652F\u3001\u5DE5\u4F5C\u533A\u72B6\u6001\u548C\u5DF2\u9A8C\u8BC1\u4EA7\u7269\uFF0C\u4E0D\u8981\u91CD\u590D\u5DF2\u5B8C\u6210\u5DE5\u4F5C\u3002`
  ];
  if (sourceSession) {
    lines.push(`\u6765\u6E90\u4F1A\u8BDD\u5F15\u7528\uFF1A${sourceSession}`);
  }
  lines.push("\u6838\u5BF9\u65E0\u8BEF\u540E\u6CBF\u4EA4\u63A5\u6E05\u5355\u7684 Next \u7B2C\u4E00\u9879\u7EE7\u7EED\u63A8\u8FDB\uFF1B\u5B8C\u6210\u540E\u8FD0\u884C craft-handoff.mjs clear \u5F52\u6863\u4EA4\u63A5\u6E05\u5355\u3002");
  return lines.join("\n");
}
function shellQuoteSingle(text) {
  return `'${String(text).replace(/'/gu, `'"'"'`)}'`;
}
function buildResumeCommands(promptText, model = "") {
  const oneLine = promptText.replace(/\n+/gu, " ");
  const quoted = shellQuoteSingle(oneLine);
  const agModel = model ? ` --model ${shellQuoteSingle(model)}` : "";
  const clModel = model ? ` --model ${shellQuoteSingle(model)}` : "";
  const cxModel = model ? ` -m ${shellQuoteSingle(model)}` : "";
  return {
    antigravity: `agy${agModel} -i ${quoted}`,
    claude: `claude${clModel} ${quoted}`,
    codex: `codex${cxModel} ${quoted}`
  };
}
async function runRollover(options, deps = {}) {
  const started = performance.now();
  const root = path3.resolve(options.root);
  const env = deps.env || process.env;
  const fetchFn = deps.fetch || fetch;
  const hostPref = options.host || "auto";
  const multiRepo = Array.isArray(options.repos) && options.repos.length > 0 ? collectMultiRepoSummary(root, options.repos) : [];
  let dataArg = options.data;
  if (multiRepo.length > 0) {
    const baseData = options.data ? JSON.parse(options.data) : {};
    const tableLines = multiRepo.map((r) => `${r.repo}: branch=${r.branch || "?"} head=${r.head || "?"} dirty=${r.dirty} verify=${r.verify} cov=${r.coverage} review=${r.review}`);
    baseData.verified = [...Array.isArray(baseData.verified) ? baseData.verified : [], ...tableLines];
    dataArg = JSON.stringify(baseData);
  }
  const genArgs = ["generate", "--root", root, "--reason", options.reason, "--json"];
  if (dataArg) genArgs.push("--data", dataArg);
  const genCode = main(genArgs);
  if (genCode !== 0) {
    return { exitCode: genCode, ok: false, mode: "error", message: "failed to generate handoff" };
  }
  const active = readActiveHandoff(root);
  const relPath = path3.relative(root, active.filePath).replace(/\\/gu, "/");
  const sourceSession = options.fromSession || env.ANTIGRAVITY_CONVERSATION_ID || env.CLAUDE_SESSION_ID || env.CODEX_THREAD_ID || "";
  const promptText = buildRolloverPrompt(relPath, sourceSession);
  const resumeCommands = buildResumeCommands(promptText, options.model);
  const title = options.title || `Handoff rollover (${path3.basename(root)})`;
  const lsAddress = env.ANTIGRAVITY_LS_ADDRESS || "";
  const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN || "";
  const projectId = env.ANTIGRAVITY_PROJECT_ID || "";
  const antigravityReady = Boolean(lsAddress && csrfToken);
  if (options.dryRun) {
    recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "dry_run", antigravity_ready: antigravityReady, repos: multiRepo.length } }, { env });
    return { exitCode: 0, ok: true, mode: "dry_run", handoffPath: relPath, sourceSession, title, prompt: promptText, antigravityReady, resumeCommands, ...multiRepo.length > 0 ? { multiRepo } : {} };
  }
  if ((hostPref === "auto" || hostPref === "antigravity") && antigravityReady) {
    const mergedTags = [.../* @__PURE__ */ new Set(["handoff-rollover", ...Array.isArray(options.tags) ? options.tags : []])];
    const body = {
      title,
      tags: mergedTags,
      prompt: [{ text: promptText }],
      ...projectId ? { projectId } : {},
      ...options.model ? { model: options.model } : {}
    };
    try {
      const res = await fetchFn(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrfToken
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const conversationId = data?.conversation?.id || data?.conversation?.conversationId || "";
      const conversationLink = conversationId ? `conversation://${conversationId}` : "";
      let sourceArchived = false;
      if (options.archiveSource && sourceSession) {
        try {
          const arch = await fetchFn(`http://${lsAddress}/product.v1.ConversationService/UpdateConversation`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Connect-Protocol-Version": "1",
              "x-antigravity-csrf-token": csrfToken
            },
            body: JSON.stringify({ conversationId: sourceSession, annotations: { archived: true, tags: ["rolled-over"] } })
          });
          sourceArchived = Boolean(arch?.ok);
        } catch {
          sourceArchived = false;
        }
      }
      recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: "antigravity", outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "antigravity_created", conversation_id: conversationId, source_archived: sourceArchived } }, { env });
      return { exitCode: 0, ok: true, mode: "antigravity_created", handoffPath: relPath, sourceSession, sourceArchived, conversationId, conversationLink, title, prompt: promptText, resumeCommands };
    } catch (err) {
      const fallbackReason = err instanceof Error ? err.message : String(err);
      recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: "antigravity", outcome: "skipped", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "manual_resume", fallback: fallbackReason } }, { env });
      return { exitCode: 0, ok: true, mode: "manual_resume", handoffPath: relPath, sourceSession, fallbackReason, prompt: promptText, resumeCommands };
    }
  }
  const targetHost = hostPref === "auto" ? env.CODEX_THREAD_ID ? "codex" : "claude" : hostPref;
  recordTrace({ plugin: "craft-super-code", cmd: "handoff-rollover", host: targetHost, outcome: "ok", durationMs: performance.now() - started, repoRoot: root, metrics: { mode: "manual_resume", target_host: targetHost } }, { env });
  return {
    exitCode: 0,
    ok: true,
    mode: "manual_resume",
    targetHost,
    command: resumeCommands[targetHost],
    handoffPath: relPath,
    sourceSession,
    prompt: promptText,
    resumeCommands
  };
}
async function main2(argv = process.argv.slice(2), deps = {}) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    process.stdout.write("Usage: craft-handoff <generate|validate|resume|clear|rollover> [--root DIR] [--reason REASON] [--host auto|antigravity|claude|codex] [--from-session ID] [--title TEXT] [--model MODEL] [--data JSON] [--dry-run] [--json]\n");
    return 0;
  }
  if (PASSTHROUGH_COMMANDS.has(cmd)) {
    return main(argv);
  }
  if (cmd !== "rollover") {
    process.stderr.write(`craft-handoff: unknown command: ${cmd}
`);
    return 2;
  }
  let options;
  try {
    options = parseRolloverArgs(rest);
  } catch (err) {
    process.stderr.write(`craft-handoff: ${err.message}
`);
    return 2;
  }
  if (options.help) {
    process.stdout.write("Usage: craft-handoff rollover [--root DIR] [--reason context-threshold] [--host auto|antigravity|claude|codex] [--from-session ID] [--title TEXT] [--model MODEL] [--data JSON] [--dry-run] [--json]\n");
    return 0;
  }
  const result = await runRollover(options, deps);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  } else if (result.mode === "antigravity_created") {
    process.stdout.write(`ROLLOVER_STARTED | conversation=${result.conversationId} | handoff=${result.handoffPath}
`);
  } else {
    const cmdLine = result.command ? `
Run: ${result.command}` : "";
    process.stdout.write(`ROLLOVER_READY | mode=${result.mode} | handoff=${result.handoffPath}${cmdLine}
${result.prompt}
`);
  }
  return result.exitCode;
}
var invokedDirectly2 = Boolean(process.argv[1]) && fs3.existsSync(process.argv[1]) && fs3.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url) && path3.basename(process.argv[1]) === "craft-handoff.mjs";
if (invokedDirectly2) {
  process.exitCode = await main2();
}
export {
  buildResumeCommands,
  buildRolloverPrompt,
  collectMultiRepoSummary,
  main2 as main,
  parseRolloverArgs,
  runRollover
};
