#!/usr/bin/env node
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
const isAg = host === "antigravity";
if (process.argv.includes("--help") || process.argv.includes("-h") || process.argv.some((a) => a.startsWith("{"))) {
  await import("./bash-guard-core.mjs");
  process.exit(0);
}
if (process.stdin.isTTY) { process.stdout.write(JSON.stringify(isAg ? {} : { continue: true }) + "\n"); process.exit(0); }
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let input;
try { input = JSON.parse(raw.trim() || "{}"); } catch { process.stdout.write(JSON.stringify(isAg ? {} : { continue: true }) + "\n"); process.exit(0); }
const { decide } = await import("./bash-guard-core.mjs");
process.stdout.write(JSON.stringify(decide(input, host ? { host } : {})) + "\n");
