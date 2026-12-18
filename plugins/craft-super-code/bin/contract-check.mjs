#!/usr/bin/env node

// craft-super-code/scripts/contract-check.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
var SCHEMA = "super-code.contract.v1";
var DEFAULT_TIMEOUT_MS = 6e4;
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code contract-check] ${message}
`);
  } catch {
  }
}
function usage() {
  return `contract-check.mjs \u2014 \u58F0\u660E\u5F0F\u5B8C\u6210\u5951\u7EA6\u6821\u9A8C

\u7528\u6CD5\uFF1A
  node scripts/contract-check.mjs [--root DIR] [--json] [--help]

\u5951\u7EA6\u6587\u4EF6\uFF1A<root>/.super-code/contract.json\uFF08schema super-code.contract.v1\uFF09
  {"schema":"super-code.contract.v1","requires":[
    {"file":"dist/app.js","exists":true},
    {"command":"node --test","timeout_ms":60000},
    {"pattern":"src/**" + "/ *.ts","exists":true}
  ]}

requires \u9879\u7C7B\u578B\uFF08\u6309\u5B57\u6BB5\u5224\u5B9A\uFF09\uFF1A
  file      \u68C0\u67E5\u6587\u4EF6\u5B58\u5728\u6027\uFF08exists \u9ED8\u8BA4 true\uFF0Cfalse \u8868\u793A\u5FC5\u987B\u4E0D\u5B58\u5728\uFF09
  command   shell \u6267\u884C\uFF0C\u9000\u51FA\u7801 0 \u89C6\u4E3A\u901A\u8FC7\uFF08timeout_ms \u9ED8\u8BA4 60000\uFF09
  pattern   \u7B80\u5355 glob\uFF08* \u4E0E **\uFF09\uFF0C\u8981\u6C42\u81F3\u5C11\u5339\u914D\u4E00\u4E2A\u6587\u4EF6\uFF08exists:false \u8981\u6C42\u4E00\u4E2A\u90FD\u4E0D\u5339\u914D\uFF09

\u65E0\u5951\u7EA6\u6587\u4EF6\u65F6 exit 0 \u5E76\u8F93\u51FA {ok:true, skipped:true}\u3002

\u9000\u51FA\u7801\uFF1A0 \u901A\u8FC7\u6216\u8DF3\u8FC7\uFF0C1 \u5B58\u5728\u672A\u6EE1\u8DB3\u9879\uFF0C2 \u7528\u6CD5/IO/schema \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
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
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
function globToRegExp(glob) {
  const escaped = String(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, "[^/]").replace(/\*\*\//g, "\0").replace(/\*\*/g, "").replace(/\*/g, "[^/]*").replace(/\u0000/g, "(?:.*/)?").replace(/\u0001/g, ".*");
  return new RegExp(`^${escaped}$`);
}
function walkFiles(root, current = root, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(current, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) walkFiles(root, full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}
function toPosix(p) {
  return p.split(path.sep).join("/");
}
function checkRequire(entry, index, root) {
  if (typeof entry.file === "string") {
    const target = path.resolve(root, entry.file);
    const exists = fs.existsSync(target);
    const wantExists = entry.exists === void 0 ? true : Boolean(entry.exists);
    if (exists !== wantExists) {
      return {
        index,
        type: "file",
        reason: `\u6587\u4EF6 ${entry.file} ${wantExists ? "\u5E94\u5B58\u5728\u4F46\u7F3A\u5931" : "\u4E0D\u5E94\u5B58\u5728\u4F46\u5B58\u5728"}`
      };
    }
    return null;
  }
  if (typeof entry.pattern === "string") {
    const regex = globToRegExp(entry.pattern);
    const matches = walkFiles(root).map((file) => toPosix(path.relative(root, file))).filter((rel) => regex.test(rel));
    const wantExists = entry.exists === void 0 ? true : Boolean(entry.exists);
    if (wantExists && matches.length === 0) {
      return { index, type: "pattern", reason: `\u6A21\u5F0F ${entry.pattern} \u672A\u5339\u914D\u5230\u4EFB\u4F55\u6587\u4EF6` };
    }
    if (!wantExists && matches.length > 0) {
      return { index, type: "pattern", reason: `\u6A21\u5F0F ${entry.pattern} \u4ECD\u5339\u914D ${matches.length} \u4E2A\u6587\u4EF6\uFF08\u8981\u6C42\u4E0D\u5B58\u5728\uFF09\uFF1A${matches.slice(0, 3).join(", ")}` };
    }
    return null;
  }
  if (typeof entry.command === "string") {
    const timeout = typeof entry.timeout_ms === "number" && Number.isFinite(entry.timeout_ms) && entry.timeout_ms > 0 ? entry.timeout_ms : DEFAULT_TIMEOUT_MS;
    const result = spawnSync(entry.command, {
      shell: true,
      cwd: root,
      encoding: "utf8",
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true
    });
    const exitCode = result.error ? 1 : result.status === null ? 1 : result.status;
    if (exitCode !== 0) {
      const detail = String(result.stderr || result.stdout || "").trim().split(/\r?\n/).slice(0, 3).join(" | ").slice(0, 200);
      return {
        index,
        type: "command",
        reason: `\u547D\u4EE4\u5931\u8D25 (exit ${exitCode}): ${entry.command}${detail ? ` \u2014 ${detail}` : ""}`
      };
    }
    return null;
  }
  return null;
}
function validateRequireShape(entry, index) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return `requires[${index}] \u5FC5\u987B\u662F\u5BF9\u8C61`;
  }
  if (typeof entry.file !== "string" && typeof entry.pattern !== "string" && typeof entry.command !== "string") {
    return `requires[${index}] \u7F3A\u5C11 file/pattern/command \u5B57\u6BB5`;
  }
  if (entry.exists !== void 0 && typeof entry.exists !== "boolean") {
    return `requires[${index}].exists \u5FC5\u987B\u662F\u5E03\u5C14\u503C`;
  }
  if (entry.timeout_ms !== void 0 && (!Number.isFinite(entry.timeout_ms) || entry.timeout_ms <= 0)) {
    return `requires[${index}].timeout_ms \u5FC5\u987B\u662F\u6B63\u6570`;
  }
  return null;
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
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
  const root = path.resolve(args.root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const contractPath = path.join(root, ".super-code", "contract.json");
  if (!fs.existsSync(contractPath)) {
    if (args.json) process.stdout.write(`${JSON.stringify({ ok: true, skipped: true })}
`);
    else console.log(`contract-check: \u65E0\u5951\u7EA6\u6587\u4EF6 ${contractPath}\uFF0C\u8DF3\u8FC7 \u2014 PASS`);
    return 0;
  }
  let contract;
  try {
    contract = JSON.parse(fs.readFileSync(contractPath, "utf8"));
  } catch (err) {
    log(`\u5951\u7EA6\u6587\u4EF6\u4E0D\u662F\u5408\u6CD5 JSON: ${err.message}`);
    return 2;
  }
  if (!contract || typeof contract !== "object" || contract.schema !== SCHEMA) {
    log(`\u5951\u7EA6 schema \u5FC5\u987B\u4E3A "${SCHEMA}"`);
    return 2;
  }
  if (!Array.isArray(contract.requires)) {
    log("\u5951\u7EA6 requires \u5FC5\u987B\u662F\u6570\u7EC4");
    return 2;
  }
  const unmet = [];
  for (const [index, entry] of contract.requires.entries()) {
    const shapeError = validateRequireShape(entry, index);
    if (shapeError) {
      log(shapeError);
      return 2;
    }
    const result = checkRequire(entry, index, root);
    if (result) unmet.push(result);
  }
  const ok = unmet.length === 0;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, unmet, checked: contract.requires.length })}
`);
  } else {
    console.log(`contract-check: \u5171\u6821\u9A8C ${contract.requires.length} \u9879\uFF0C${unmet.length} \u9879\u672A\u6EE1\u8DB3`);
    for (const item of unmet) console.log(`  UNMET #${item.index} [${item.type}] ${item.reason}`);
    console.log(`\u7ED3\u8BBA: ${ok ? "PASS" : "FAIL"}`);
  }
  return ok ? 0 : 1;
}
var invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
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
