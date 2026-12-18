#!/usr/bin/env node

// craft-super-code/scripts/docs-drift.mjs
import fs2 from "node:fs";
import path2 from "node:path";

// craft-super-code/scripts/lib/quality.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
function walkFiles(root, options = {}) {
  const ignore = /* @__PURE__ */ new Set([".git", "node_modules", ".craft_data", "dist", "build", ".venv", "__pycache__"]);
  const files = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (ignore.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  return files;
}
function relativePath(root, file) {
  return path.relative(root, file).split(path.sep).join("/");
}
function ageDays(iso, now = Date.now()) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  return (now - time) / 864e5;
}

// craft-super-code/scripts/docs-drift.mjs
var UsageError = class extends Error {
};
var STATUS_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Status:(?:\*\*)?\s*(current|stale|superseded)\b/im;
var VERIFIED_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Last verified:(?:\*\*)?\s*(\d{4}-\d{2}-\d{2})\b/im;
var OWNER_RE = /^\s*(?:#{1,6}\s+)?(?:\*\*)?Owner:(?:\*\*)?\s*([^\n]+)/im;
var LINK_RE = /\[[^\]]*\]\(([^)]+)\)/g;
function usage() {
  return `docs-drift.mjs \u2014 broken links, stale verification, missing ownership

Usage:
  node scripts/docs-drift.mjs [options]

Options:
  --root DIR        Project root (default: current directory)
  --max-age-days N  Stale threshold for Last verified (default: 90)
  --strict          Fail on broken links and stale documents
  --json            Print JSON
  --help            Show this help

Exit codes: 0 pass, 1 errors (or stale with --strict), 2 usage/IO.`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), maxAgeDays: 90, strict: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--max-age-days": {
        const value = Number(argv[++i]);
        if (!Number.isInteger(value) || value < 1) throw new UsageError("--max-age-days must be >= 1");
        args.maxAgeDays = value;
        break;
      }
      case "--strict":
        args.strict = true;
        break;
      case "--json":
        args.json = true;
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
function isMarkdown(file) {
  return path2.extname(file).toLowerCase() === ".md";
}
function isExemptLinkTarget(target) {
  const value = String(target).trim();
  return !value || value.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/") || /[<>{}*]/.test(value);
}
function checkLinks(root, file, text) {
  const findings = [];
  const dir = path2.dirname(path2.join(root, file));
  for (const match of text.matchAll(LINK_RE)) {
    const raw = match[1].split("#")[0].trim();
    if (isExemptLinkTarget(raw)) continue;
    const target = path2.resolve(dir, raw);
    if (!fs2.existsSync(target)) {
      findings.push({ kind: "broken-link", file, target: raw });
    }
  }
  return findings;
}
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`docs-drift: ${err.message}
`);
      console.error(usage());
      process.exit(2);
    }
    throw err;
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const root = path2.resolve(options.root);
  const files = walkFiles(root).filter((file) => isMarkdown(file)).map((file) => relativePath(root, file)).filter((file) => file === "CONTEXT.md" || file === "CONSTRAINTS.md" || file === "DOD.md" || file.startsWith("docs/"));
  const findings = [];
  for (const file of files) {
    const text = fs2.readFileSync(path2.join(root, file), "utf8");
    const head = text.split(/\r?\n/).slice(0, 40).join("\n");
    const status = head.match(STATUS_RE);
    const verified = head.match(VERIFIED_RE);
    const owner = head.match(OWNER_RE);
    if (!status) findings.push({ kind: "missing-status", severity: "warning", file });
    if (!owner) findings.push({ kind: "missing-owner", severity: "warning", file });
    if (!verified) {
      findings.push({ kind: "missing-last-verified", severity: "warning", file });
    } else {
      const age = ageDays(`${verified[1]}T00:00:00Z`);
      if (age !== null && age > options.maxAgeDays) {
        findings.push({ kind: "stale", severity: "warning", file, last_verified: verified[1], age_days: Math.round(age) });
      }
    }
    findings.push(...checkLinks(root, file, text).map((finding) => ({ ...finding, severity: "error" })));
  }
  const errors = findings.filter((finding) => finding.severity === "error");
  const stale = findings.filter((finding) => finding.kind === "stale");
  const warnings = findings.filter((finding) => finding.severity === "warning");
  const ok = errors.length === 0 && (!options.strict || stale.length === 0);
  const report = {
    schema: "super-code.docs-drift.v1",
    root,
    scanned: files.length,
    findings,
    summary: { errors: errors.length, stale: stale.length, warnings: warnings.length },
    ok
  };
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`docs-drift: ${files.length} markdown file(s)`);
    for (const finding of findings) {
      const detail = finding.target ? ` -> ${finding.target}` : finding.last_verified ? ` (${finding.last_verified}, ${finding.age_days}d)` : "";
      console.log(`  ${finding.severity.toUpperCase().padEnd(7)} ${finding.kind.padEnd(20)} ${finding.file}${detail}`);
    }
    console.log(`Summary: ${errors.length} error(s), ${stale.length} stale, ${warnings.length} warning(s) \u2014 ${ok ? "PASS" : "FAIL"}`);
  }
  process.exitCode = ok ? 0 : 1;
}
try {
  main();
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`docs-drift: ${err.message}
`);
    console.error(usage());
    process.exit(2);
  }
  console.error(`docs-drift: unexpected error: ${err && err.stack ? err.stack : err}`);
  process.exit(2);
}
