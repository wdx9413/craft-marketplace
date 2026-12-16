#!/usr/bin/env node

// craft-super-code/hooks/pre-compact.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";
var HERE = dirname(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = resolve(HERE, "..");
function log(message) {
  try {
    writeSync(2, `[super-code pre-compact] ${message}
`);
  } catch {
  }
}
function emit(payload) {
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
      if (existsSync(arg)) return JSON.parse(readFileSync(arg, "utf8"));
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
function hasFreshHandoff(root) {
  try {
    const indexPath = resolve(root, ".super-code", "handoff-index.json");
    if (!existsSync(indexPath)) return false;
    const index = JSON.parse(readFileSync(indexPath, "utf8"));
    if (!index || index.status !== "active" || !index.path) return false;
    if (!existsSync(resolve(root, index.path))) return false;
    const generated = Date.parse(index.generated_at || "");
    return Number.isFinite(generated) && Date.now() - generated < 24 * 60 * 60 * 1e3;
  } catch {
    return false;
  }
}
async function main() {
  const input = await readInput(process.argv);
  const root = resolve(input.cwd || process.cwd());
  if (hasFreshHandoff(root)) {
    log(`${root}: \u5DF2\u6709\u65B0\u9C9C\u4EA4\u63A5\uFF0C\u8DF3\u8FC7`);
    emit({ continue: true });
    return;
  }
  const script = resolve(PLUGIN_ROOT, "scripts", "handoff.mjs");
  if (!existsSync(script)) {
    emit({ continue: true });
    return;
  }
  const result = spawnSync(process.execPath, [script, "generate", "--root", root, "--reason", "compact", "--json"], {
    encoding: "utf8",
    timeout: 1e4,
    windowsHide: true,
    cwd: root
  });
  if (result.status === 0) {
    log(`\u5DF2\u751F\u6210\u4EA4\u63A5\u6E05\u5355\uFF08\u538B\u7F29\u524D\uFF09`);
    emit({
      hookSpecificOutput: {
        hookEventName: "PreCompact",
        additionalContext: "Super Code: \u538B\u7F29\u524D\u5DF2\u751F\u6210\u4EA4\u63A5\u6E05\u5355 .scratch/super-code-handoff/handoff.md\u3002\u538B\u7F29\u540E\u5148\u8BFB\u5B83\u518D\u7EE7\u7EED\uFF0C\u4E0D\u8981\u4ECE\u96F6\u91CD\u505A\u3002"
      }
    });
  } else {
    log(`\u751F\u6210\u4EA4\u63A5\u5931\u8D25\uFF08fail-open\uFF09\uFF1A${(result.stderr || "").slice(0, 200)}`);
    emit({ continue: true });
  }
}
main().catch((error) => {
  log(`hook \u9519\u8BEF\uFF0Cfail-open\uFF1A${error && error.message ? error.message : error}`);
  emit({ continue: true });
});
