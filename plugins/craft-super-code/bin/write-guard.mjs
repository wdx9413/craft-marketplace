#!/usr/bin/env node
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
const isAg = host === "antigravity";
if (process.stdin.isTTY) { process.stdout.write(JSON.stringify(isAg ? {} : { continue: true }) + "\n"); process.exit(0); }
if (String(process.env.SC_WRITE_GUARD || "").trim().toLowerCase() === "off") { process.stdout.write(JSON.stringify(isAg ? {} : { continue: true }) + "\n"); process.exit(0); }
const { runWriteGuardCli } = await import("./write-guard-core.mjs");
await runWriteGuardCli({ host });
