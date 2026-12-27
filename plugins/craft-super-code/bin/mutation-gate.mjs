#!/usr/bin/env node

// craft-super-code/scripts/mutation-gate.mjs
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
import { createHash } from "node:crypto";
import { execFileSync as execFileSync2, spawnSync as spawnSync2 } from "node:child_process";
import { parseArgs as parseArgs2 } from "node:util";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// craft-super-code/scripts/lib/quality.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n");
}
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}

// craft-super-code/scripts/test-quality-check.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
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
    full = path2.join(full, part);
    if (fs2.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text) => text.replace(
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
  for (const match of body.matchAll(call)) {
    const first = argumentsAt(body, match.index + match[0].length - 1);
    if (!first) continue;
    let method = match[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match.index, call: match[1], method, operands, rule: weakness(method, operands, literal, mocks) });
    if (rows.length > 2048) break;
  }
  return rows;
}
function linkedAssertions(test, raw, files) {
  const body = maskCode(raw);
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b|\b(?:mock|spyOn)\s*\(|\bassert\.\w+\s*=(?!=)|\b(?:function|let|var)\s+(?:assert|require)\b/u.test(body)) return [];
  const bindings = /* @__PURE__ */ new Map(), builtins = /* @__PURE__ */ new Set(), links = [];
  const imports = /\b(?:import\s+([\w$*{}, \t\n\r]+?)\s+from\s*|const\s+([\w${},: \t]+)\s*=\s*require\s*\(\s*)['"]([^'"\r\n]+)['"]/gu;
  for (const match of raw.matchAll(imports)) {
    if (!body.startsWith(match[1] ? "import" : "const", match.index)) continue;
    const spec = match[3];
    const names = (match[1] ?? match[2]).replace(/[{}*]/gu, "").split(",").map((n) => n.trim().split(/\s+|\s*:\s*/u).at(-1));
    if (/^(?:node:)?assert(?:\/strict)?$/u.test(spec)) {
      for (const name of names) builtins.add(name);
    } else if (spec.startsWith(".")) {
      const rel = path2.posix.join(path2.posix.dirname(test), spec);
      const file = files.find((f) => f === rel || f.replace(/(?:\/index)?\.[cm]?js$/u, "") === rel);
      if (file) for (const name of names) bindings.set(name, file);
    }
  }
  const shadowed = /* @__PURE__ */ new Set();
  for (const m of body.matchAll(/(?:function\s*\w*\s*\(([^()]*)\)|\(([^()]*)\)\s*=>|\b(\w+)\s*=>)/gu)) {
    for (const name of (m[1] ?? m[2] ?? m[3]).match(/[\w$]+/gu) ?? []) shadowed.add(name);
  }
  const origin = (expr) => {
    const input = expr.trim().replace(/^(?:await\s+|\(\s*\)\s*=>\s*)/u, "");
    const read = /^([\w$]+)(?:\.[\w$]+|\[\w+\])*/u.exec(input);
    if (!read || shadowed.has(read[1])) return;
    let rest = input.slice(read[0].length).trim();
    if (rest.startsWith("(")) {
      const args = argumentsAt(rest, 0);
      if (!args) return;
      rest = rest.slice(args.end).trim();
    }
    if (/^(?:\.[\w$]+|\[\w+\])*(?:\s*(?:[!=]==?|[<>]=?)\s*(?:true|false|null|\d+))?$/u.test(rest)) return bindings.get(read[1]);
  };
  for (const [, kind, name, value] of body.matchAll(/\b(const|let|var)\s+([\w$]+)\s*=\s*([^;\n]+)/gu)) {
    if (/^require\s*\(/u.test(value)) continue;
    if (bindings.has(name) || builtins.has(name)) shadowed.add(name);
    const file = origin(value);
    if (kind === "const" && file && !value.includes("=>")) bindings.set(name, file);
  }
  for (const row of inspectAssertions(raw, body)) {
    const name = row.call.split(".")[0];
    if (row.rule || !builtins.has(name) || shadowed.has(name)) continue;
    const actual = row.operands.find((op) => origin(op.code));
    if (!actual || /\|\||&&|\?|\b(?:typeof|instanceof)\b/u.test(actual.code) || row.operands.some((op) => op !== actual && origin(op.code))) continue;
    const prefix = raw.slice(0, row.offset);
    links.push({ test, file: origin(actual.code), line: prefix.split("\n").length, column: row.offset - prefix.lastIndexOf("\n"), method: row.method });
  }
  return links;
}
function duplicateTests(raw, body, seen, emit) {
  for (const m of body.matchAll(/\b(?:it|test)\s*\(/gu)) {
    const callback = argumentsAt(body, m.index + m[0].length - 1)?.args.at(-1);
    if (!callback) continue;
    const key = normalize(raw.slice(...callback));
    if (!/=>|function/u.test(key)) continue;
    if (seen.has(key)) emit(m.index, "duplicate-test");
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
    const stat = fs2.statSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat.size;
    if (!stat.isFile() || stat.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs2.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id, re] of rules) if (re.test(line)) emit(i + 1, id);
      } else if (strategy.protectProductionCode !== false && /\b(?:if|when|unless|case)\b|\?|&&|\|\|/u.test(line) && (testBranch.test(line) || /\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b/u.test(line) && testBranch.test(original[i]))) emit(i + 1, "production-test-branch");
    }
    if (test && /\.[cm]?[jt]sx?$/u.test(file)) {
      const at = (offset, rule) => emit(body.slice(0, offset).split("\n").length, rule);
      for (const row of inspectAssertions(raw, body)) if (row.rule) at(row.offset, row.rule);
      if (strategy.detectRedundantTests !== false) duplicateTests(raw, body, seen, at);
    }
  }
  return { scanned, sources, findings, incomplete, ok: !findings.length && !incomplete.length };
}
function main() {
  const { values } = parseArgs({ options: {
    root: { type: "string" },
    base: { type: "string" },
    diff: { type: "string" },
    files: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log("test-quality-check.mjs [--root DIR] [--base REF | --diff FILE | --files a,b] [--strict] [--json]");
  const root = path2.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs2.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path2.basename(process.argv[1]) === "test-quality-check.mjs" && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/mutation-gate.mjs
var digest = (value) => createHash("sha256").update(value).digest("hex");
function check(condition, message) {
  if (!condition) throw Error(message);
}
function scoreOf(source, mutants) {
  check(mutants.length > 0, "empty mutation report");
  const detected = mutants.filter((m) => m.status === "killed").length;
  const unverified = mutants.filter((m) => m.status === "unverified").length;
  return { source, total: mutants.length, detected, unverified, score: detected * 100 / mutants.length, mutants };
}
function parseStryker(text) {
  const value = JSON.parse(text);
  if (value.files !== void 0) {
    const mutants = [];
    for (const [file, entry] of Object.entries(value.files)) {
      for (const m of entry.mutants) {
        const status = m.status === "Killed" ? "killed" : ["Survived", "NoCoverage"].includes(m.status) ? "survived" : "unverified";
        mutants.push({ file, line: m.location?.start?.line, status });
      }
    }
    return scoreOf("stryker", mutants);
  }
  const score = value.mutationScore ?? value.metrics?.mutationScore;
  check(Number.isFinite(score) && score >= 0 && score <= 100, "invalid Stryker mutationScore");
  return { source: "stryker", score, summaryOnly: true };
}
function parsePit(xml) {
  check(!/<!DOCTYPE|<!ENTITY/iu.test(xml), "unsupported XML declaration");
  const text = xml.replace(/<!--[\s\S]*?-->/gu, "");
  const mutants = [];
  for (const [, attributes, content = ""] of text.matchAll(/<mutation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/mutation>)/gu)) {
    const detected = /\bdetected\s*=\s*['"]true['"]/iu.test(attributes);
    const result = /\bstatus\s*=\s*['"]([^'"]+)['"]/iu.exec(attributes)?.[1];
    const status = detected && (!result || result === "KILLED") ? "killed" : !detected && (!result || ["SURVIVED", "NO_COVERAGE"].includes(result)) ? "survived" : "unverified";
    const file = /<sourceFile>([^<]+)<\/sourceFile>/u.exec(content)?.[1];
    const line = Number(/<lineNumber>(\d+)<\/lineNumber>/u.exec(content)?.[1]);
    mutants.push({ file, line, status });
  }
  check(mutants.length === (text.match(/<mutation\b/gu) ?? []).length, "malformed PIT XML");
  return scoreOf("pit", mutants);
}
function readFile(full, limit) {
  const stat = fs3.lstatSync(full);
  check(stat.isFile() && stat.size <= limit, "expected a bounded regular file");
  return fs3.readFileSync(full, "utf8");
}
function mutationReport(root, report, { threshold = 80, baseline, update = false, targets, tests = [], lines } = {}) {
  check(Number.isFinite(threshold) && threshold >= 0 && threshold <= 100, "--threshold must be 0..100");
  const file = path3.resolve(report);
  if (targets) projectFile(root, path3.relative(root, file).split(path3.sep).join("/"));
  const text = readFile(file, 8 * 1024 * 1024).trim();
  const parsed = text.startsWith("{") ? parseStryker(text) : parsePit(text);
  const { mutants, score, ...counts } = parsed;
  const baselineFile = baseline ? path3.resolve(baseline) : projectFile(root, ".super-code/mutation-baseline.json");
  const previous = fs3.existsSync(baselineFile) ? readJson(baselineFile)?.score : null;
  check(previous === null || Number.isFinite(previous) && previous >= 0 && previous <= 100, "invalid mutation baseline");
  let below_threshold = score < threshold;
  const below_baseline = previous !== null && score < previous;
  let reason;
  if (parsed.unverified) reason = "invalid_mutant_results";
  if (targets) {
    const fresh = fs3.statSync(file).mtimeMs;
    if (!targets.length) reason = "missing_mutation_targets";
    for (const target of targets) {
      const name = path3.basename(target);
      const pitMatch = parsed.source === "pit" && targets.filter((t) => path3.basename(t) === name).length === 1;
      const matched = mutants?.filter((m) => (m.file === target || pitMatch && m.file === name) && Number.isSafeInteger(m.line) && m.line > 0 && (!lines?.has(target) || lines.get(target).has(m.line)));
      if (!matched?.length) reason = "missing_mutation_targets";
      else if (scoreOf(parsed.source, matched).score < threshold) below_threshold = true;
    }
    if ([.../* @__PURE__ */ new Set([...targets, ...tests])].some((name) => fs3.statSync(projectFile(root, name)).mtimeMs > fresh)) reason = "stale_mutation_report";
  }
  const status = reason ? "unverified" : below_threshold || below_baseline ? "fail" : "pass";
  const updated = update && !reason;
  if (updated) writeJson(baselineFile, { schema: "super-code.mutation-baseline.v1", score, updated_at: nowIso() });
  return {
    schema: "super-code.mutation.v1",
    root,
    report: path3.relative(root, file).split(path3.sep).join("/"),
    ...counts,
    score: Math.round(score * 100) / 100,
    threshold,
    baseline: previous,
    updated,
    ok: status === "pass",
    status,
    reason,
    below_threshold,
    below_baseline,
    evidence: digest(text),
    external: true
  };
}
async function observeAssertions(test, assert, run, syncExports) {
  const { pathToFileURL } = process.getBuiltinModule("node:url");
  const { resolve } = process.getBuiltinModule("node:path");
  const absolute = resolve(test);
  const paths = [absolute, pathToFileURL(absolute).href];
  const calls = [], failures = /* @__PURE__ */ new Map();
  for (const binding of [assert, assert.strict]) {
    for (const method of ["ok", "equal", "strictEqual", "notEqual", "notStrictEqual", "deepEqual", "deepStrictEqual", "match", "throws"]) {
      const original = binding[method];
      binding[method] = function record(...args) {
        const stack = {};
        Error.captureStackTrace(stack, record);
        const frame = stack.stack.split("\n")[1];
        const location = paths.some((file) => frame.includes(file + ":")) && /:(\d+):(\d+)\)?$/u.exec(frame);
        const site = location && { method, line: Number(location[1]), column: Number(location[2]) };
        try {
          const result = original(...args);
          if (site) calls.push(site);
          return result;
        } catch (error) {
          if (site && error instanceof assert.AssertionError) failures.set(error, site);
          throw error;
        }
      };
    }
  }
  syncExports();
  const cases = [], failed = [];
  let summary;
  for await (const { type, data } of run({ files: [test], isolation: "none" })) {
    if (type === "test:summary" && !data.file) summary = data;
    if (type !== "test:pass" && type !== "test:fail") continue;
    cases.push(data.name);
    if (type === "test:fail") {
      const error = data.details.error;
      failed.push(failures.get(error) ?? failures.get(error?.cause));
    }
  }
  return { cases, failed, calls, summary };
}
var runner = `(${observeAssertions.toString()})(process.argv[2], require('node:assert'), require('node:test').run,
  require('node:module').syncBuiltinESMExports).then(result => process.stdout.write(JSON.stringify(result)));`;
var replacements = {
  ">=": ">",
  "<=": "<",
  ">": ">=",
  "<": "<=",
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
  true: "false",
  false: "true",
  "&&": "||",
  "||": "&&",
  "+": "-",
  "-": "+"
};
function selectMutants(source, max, lines) {
  const selected = [];
  const operators = /\b(?:true|false)\b|(?<![=<>!])(?:!==?|===?|[<>]=?)(?![=<>])|&&|\|\||(?<=[\w)\]]\s)[+-](?=\s[\w(])/gu;
  for (const match of maskCode(source).matchAll(operators)) {
    const line = source.slice(0, match.index).split("\n").length;
    if (lines && !lines.has(line)) continue;
    const from = match[0], to = replacements[from];
    selected.push({ line, from, to, index: match.index });
    if (selected.length === max) break;
  }
  return selected;
}
function approvedFile(root, name) {
  check(typeof name === "string" && /^[\w][\w./-]*\.[cm]?js$/u.test(name), "expected a repository-relative JS file");
  const full = projectFile(root, name);
  check(fs3.realpathSync.native(full) === full && fs3.lstatSync(full).nlink === 1, "unsafe path alias");
  return readFile(full, 512 * 1024);
}
function runSelective({ root, command, mutate, regression, base = "HEAD", maxMutants = 2, timeoutMs, lines }) {
  check(Boolean(mutate) !== Boolean(regression), "choose one of --mutate or --regression");
  check(Number.isSafeInteger(maxMutants) && maxMutants >= 1 && maxMutants <= 5, "--max-mutants expects 1..5");
  const budget = timeoutMs ?? 15e3;
  check(Number.isSafeInteger(budget) && budget > 0 && budget <= 3e4, "--timeout-ms expects 1..30000");
  const start = Date.now();
  const test = /^node --test ([\w./-]+)$/u.exec(command)?.[1];
  const file = mutate || regression;
  check(test && isTestFile(test) && !isTestFile(file), 'explicit --cmd "node --test test-file.mjs" and a production source required');
  root = fs3.realpathSync.native(root);
  const raw = approvedFile(root, test), current = approvedFile(root, file);
  const links = linkedAssertions(test, raw, [file]);
  check(links.length, "no associated assertion in the selected test");
  const info = { source: "isolated-node", file, test, testDigest: digest(raw), sourceDigest: digest(current) };
  const run = (source) => {
    const temp = fs3.realpathSync.native(os.tmpdir());
    check(!temp.startsWith(root + path3.sep) && temp !== root, "temporary copy must be outside project");
    const dir = fs3.mkdtempSync(path3.join(temp, "craft-selective-"));
    let report;
    try {
      for (const [name, data] of [[test, raw], [file, source]]) {
        const target = path3.join(dir, name);
        fs3.mkdirSync(path3.dirname(target), { recursive: true });
        fs3.writeFileSync(target, data, { flag: "wx", mode: 384 });
      }
      const timeout = start + budget - Date.now();
      if (timeout <= 0) return { status: "timeout" };
      const child = spawnSync2(process.execPath, ["--permission", `--allow-fs-read=${dir}`, "-", test], {
        cwd: dir,
        input: runner,
        encoding: "utf8",
        windowsHide: true,
        timeout,
        maxBuffer: 256 * 1024,
        killSignal: "SIGKILL",
        env: { SystemRoot: process.env.SystemRoot }
      });
      if (child.error?.code === "ETIMEDOUT") return { status: "timeout" };
      if (child.status !== 0 || child.error) return { status: "runner_error" };
      report = JSON.parse(child.stdout);
    } catch {
      return { status: "runner_error" };
    } finally {
      fs3.rmSync(dir, { force: true, recursive: true, maxRetries: 4 });
    }
    const { cases, failed, calls, summary } = report;
    const counts2 = summary.counts;
    if (!counts2.tests || counts2.tests !== cases.length || counts2.skipped || counts2.todo || counts2.cancelled || counts2.failed !== failed.length) return { status: "incomplete" };
    const key = digest(JSON.stringify(cases));
    const linked = (site) => site && links.find((link) => link.line === site.line && link.method === site.method && (site.column === link.column || site.column === link.column + "assert.".length));
    const reached = calls.map(linked).filter(Boolean);
    if (summary.success && counts2.passed === counts2.tests && reached.length) return { status: "passed", key, reached, count: counts2.passed };
    if (!summary.success && failed.length === 1 && linked(failed[0])) return { status: "assertion_failed", key, site: linked(failed[0]) };
    return { status: "unverified" };
  };
  const sameFailure = (bad, good) => bad.status === "assertion_failed" && good.status === "passed" && bad.key === good.key && good.reached.includes(bad.site);
  const finish = (status2, green, detail) => ({
    ...info,
    ...detail,
    status: status2,
    ok: status2 === "pass",
    durationMs: Date.now() - start,
    current: green.status,
    assertions: green.reached ?? [],
    passed: green.count ?? 0
  });
  if (regression) {
    const git = (...args) => execFileSync2("git", args, { cwd: root, encoding: "utf8", stdio: "pipe", timeout: 3e3, maxBuffer: 512 * 1024 });
    const baseSha = git("rev-parse", "--verify", "--end-of-options", `${base}^{commit}`).trim();
    const old = git("cat-file", "blob", `${baseSha}:${file}`);
    check(old !== current, "regression needs different source versions");
    const before = run(old);
    const after = run(current);
    const status2 = sameFailure(before, after) ? "pass" : before.status === "passed" || after.status === "assertion_failed" ? "fail" : "unverified";
    return finish(status2, after, { baseSha, previousDigest: digest(old), previous: before.status, assertion: before.site });
  }
  const mutations = selectMutants(current, maxMutants, lines);
  check(mutations.length, "no supported mutation points in selected source");
  const control = run(current);
  if (control.status !== "passed") return finish("unverified", control, { reason: "control_not_green" });
  const mutants = [];
  for (const { line, from, to, index } of mutations) {
    const result = run(current.slice(0, index) + to + current.slice(index + from.length));
    const status2 = sameFailure(result, control) ? "killed" : result.key === control.key && result.status === "passed" ? "survived" : "unverified";
    mutants.push({ line, from, to, status: status2, outcome: result.status, assertion: result.site });
    if (status2 === "unverified") break;
  }
  const final = run(current);
  const counts = scoreOf(info.source, mutants);
  const status = counts.unverified || final.status !== "passed" || final.key !== control.key ? "unverified" : counts.detected === counts.total ? "pass" : "fail";
  return finish(status, final, { ...counts, limit: maxMutants });
}
function main2() {
  const strings = ["root", "report", "baseline", "threshold", "cmd", "mutate", "regression", "max-mutants", "timeout-ms", "base"];
  const { values } = parseArgs2({ options: {
    ...Object.fromEntries(strings.map((name) => [name, { type: "string" }])),
    help: { type: "boolean", short: "h" },
    json: { type: "boolean" },
    update: { type: "boolean" }
  } });
  if (values.help) return console.log(`mutation-gate.mjs [--root DIR] [--json]
  --report FILE [--threshold 80] [--baseline FILE] [--update]  (Stryker JSON / PIT XML)
  --mutate FILE [--max-mutants 1..5] | --regression FILE [--base REF]
    --cmd "node --test test-file.mjs" [--timeout-ms 1..30000] (isolated, two JS files only)`);
  const root = path3.resolve(values.root ?? ".");
  check([values.report, values.mutate, values.regression].filter(Boolean).length === 1, "choose --report, --mutate or --regression");
  check(values.report || !(values.update || values.baseline || values.threshold), "ratchet options require --report");
  const report = values.report ? mutationReport(root, values.report, { threshold: Number(values.threshold ?? 80), baseline: values.baseline, update: values.update }) : runSelective({
    root,
    command: values.cmd,
    mutate: values.mutate,
    regression: values.regression,
    base: values.base,
    maxMutants: Number(values["max-mutants"] ?? 2),
    timeoutMs: Number(values["timeout-ms"] ?? 15e3)
  });
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else console.log(`mutation-gate: ${report.source} ${report.status.toUpperCase()} score=${report.score ?? "n/a"} threshold=${report.threshold ?? "n/a"} baseline=${report.baseline ?? "none"}`);
  process.exitCode = report.ok ? 0 : report.status === "unverified" ? 2 : 1;
}
if (process.argv[1] && path3.basename(process.argv[1]) === "mutation-gate.mjs" && path3.resolve(process.argv[1]) === fileURLToPath2(import.meta.url)) {
  try {
    main2();
  } catch (err) {
    console.error("mutation-gate: " + err.message);
    process.exitCode = 2;
  }
}
export {
  mutationReport,
  observeAssertions,
  parsePit,
  parseStryker,
  runSelective
};
