#!/usr/bin/env node

// craft-super-code/scripts/quality-gates.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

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
function truncate(text, max = 4e3) {
  const value = String(text || "");
  return value.length <= max ? value : `\u2026[truncated]
${value.slice(-max)}`;
}
function isPlaceholder(command) {
  return typeof command !== "string" || !command.trim() || command.trim().startsWith("#");
}
function runShell(command, options = {}) {
  const cwd = options.cwd || process.cwd();
  const timeout = options.timeout || 12e4;
  const env = options.env || process.env;
  const started = Date.now();
  const result = spawnSync(command, {
    shell: true,
    cwd,
    timeout,
    env,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  const duration = Date.now() - started;
  const exitCode = result.error ? 1 : result.status === null ? 1 : result.status;
  return {
    command,
    exit_code: exitCode,
    duration_ms: duration,
    stdout: truncate(result.stdout),
    stderr: truncate(result.stderr),
    error: result.error ? String(result.error.message) : null
  };
}
function nowIso() {
  return (/* @__PURE__ */ new Date()).toISOString();
}

// craft-super-code/scripts/quality-gates.mjs
var MODES = ["fast", "full", "docs"];
var USAGE = `quality-gates.mjs \u2014 run policy.checks.fast/full/docs
Usage: node scripts/quality-gates.mjs [--root DIR] [--policy FILE] [--mode fast|full|docs|all]
       [--timeout MS] [--report FILE] [--check] [--json] [--help]
--check explicitly runs the selected commands in manual/CI mode after review.
Exit codes: 0 pass, 1 failure, 2 usage/IO/policy error.`;
function selectChecks(checks, mode) {
  if (mode !== "all" && !MODES.includes(mode)) throw new Error("--mode must be fast|full|docs|all");
  const commands = [];
  const skipped = [];
  for (const key of mode === "all" ? MODES : [mode]) {
    const list = Array.isArray(checks[key]) ? checks[key] : [];
    for (const [index, command] of list.entries()) {
      if (isPlaceholder(command)) skipped.push({ mode: key, index, command: String(command ?? "") });
      else commands.push({ id: `${key}:${index}`, mode: key, command });
    }
  }
  return { commands, skipped };
}
function runQualityChecks({ root, mode, timeout, report, deadline = Infinity }, { commands, skipped }) {
  const results = commands.map((entry) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("quality gate timed out");
    return { ...entry, ...runShell(entry.command, { cwd: root, timeout: Math.min(timeout, remaining) }) };
  });
  const failed = results.filter((entry) => entry.exit_code !== 0).length;
  const result = {
    schema: "super-code.quality.v1",
    root,
    mode,
    generated_at: nowIso(),
    ok: failed === 0,
    summary: { total: results.length, passed: results.length - failed, failed, skipped: skipped.length },
    commands: results,
    skipped
  };
  if (report) writeJson(path2.resolve(report), result);
  return result;
}
function formatQualityReport(report) {
  const lines = [`quality-gates: root=${report.root} mode=${report.mode}`];
  for (const entry of report.commands) {
    const status = entry.exit_code === 0 ? "PASS" : "FAIL";
    lines.push(`${status} ${entry.id} (${entry.duration_ms}ms) ${entry.command}`);
    if (entry.exit_code !== 0) {
      const combined = [entry.stdout, entry.stderr, entry.error].filter(Boolean).join("\n").trim();
      if (combined) lines.push(...combined.split(/\r?\n/u).slice(-12));
    }
  }
  for (const entry of report.skipped) lines.push(`SKIP ${entry.mode}:${entry.index} ${entry.command || "(empty)"}`);
  const { passed, total, failed, skipped } = report.summary;
  lines.push(`Summary: ${passed}/${total} passed, ${failed} failed, ${skipped} skipped \u2014 ${report.ok ? "PASS" : "FAIL"}`);
  return lines.join("\n");
}
function main() {
  const string = Object.freeze({ type: "string" });
  const { values } = parseArgs({ options: {
    root: string,
    policy: string,
    mode: string,
    timeout: string,
    report: string,
    check: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log(USAGE);
  const root = path2.resolve(values.root ?? process.cwd());
  const mode = values.mode ?? "all";
  const timeout = Number(values.timeout ?? 12e4);
  if (!Number.isSafeInteger(timeout) || timeout < 1e3) throw new Error("--timeout must be an integer >= 1000");
  if (!fs2.existsSync(root) || !fs2.statSync(root).isDirectory()) throw new Error("project root not found");
  const policy = readJson(values.policy ?? path2.join(root, ".super-code", "policy.json"));
  if (!policy?.checks) throw new Error("no checks found in policy\nRun: node scripts/init-policy.mjs --dir . --detect");
  const selected = selectChecks(policy.checks, mode);
  if (!values.check && selected.commands.length) throw new Error("untrusted_configuration: review policy.checks and pass --check for a manual or CI run");
  const report = runQualityChecks({ root, mode, timeout, report: values.report }, selected);
  console.log(values.json ? JSON.stringify(report, null, 2) : formatQualityReport(report));
  process.exitCode = report.ok ? 0 : 1;
}
if (path2.basename(process.argv[1] || "") === "quality-gates.mjs" && path2.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`quality-gates: ${error.message}
${USAGE}`);
    process.exitCode = 2;
  }
}
export {
  formatQualityReport,
  runQualityChecks,
  selectChecks
};
