#!/usr/bin/env node
if (process.stdin.isTTY || String(process.env.CRAFT_SLIM || "").trim().toLowerCase() === "off") {
  process.stdout.write("{}\n");
  process.exit(0);
}
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let payload;
try { payload = JSON.parse(raw.trim() || "{}"); } catch { process.stdout.write("{}\n"); process.exit(0); }
const ti = payload?.toolCall?.args || payload?.tool_input || {};
const cmd = String(ti.CommandLine ?? ti.command ?? ti.cmd ?? "").trim();
if (!cmd || cmd.length > 500 || /\bcraft-slim(?:\.mjs)?\b/u.test(cmd) || !/^(?:cd\s+|git\s|rg\b|grep\b|ag\b|ls\b|tree\b|find\b|pytest\b|eslint\b|tsc\b|node\s|python3?\s|npm\s|pnpm\s|yarn\s|go\s|cargo\s|mvn\s|gradle\s|npx\s|vitest\s|jest\s|kubectl\s|docker\s|gh\s|jq\s)/u.test(cmd)) {
  process.stdout.write("{}\n");
  process.exit(0);
}
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
const { processRawSlimHook } = await import("./craft-slim-hook-core.mjs");
process.stdout.write(JSON.stringify(processRawSlimHook(raw, host ? { host } : {})) + "\n");
