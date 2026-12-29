#!/usr/bin/env node
const hostIdx = process.argv.indexOf("--host");
const host = hostIdx >= 0 && process.argv[hostIdx + 1] ? process.argv[hostIdx + 1] : undefined;
const allowOut = (isAg) => JSON.stringify(isAg ? {} : { continue: true }) + "\n";
if (process.stdin.isTTY) { process.stdout.write(allowOut(host === "antigravity")); process.exit(0); }
let raw = "";
for await (const chunk of process.stdin) raw += chunk;
let input;
try { input = JSON.parse(raw.trim() || "{}"); } catch { process.stdout.write(allowOut(host === "antigravity")); process.exit(0); }
const isAg = host === "antigravity" || input?.hookEventName === "PreToolUse" || Boolean(input?.toolCall);
const tool = String(input?.tool_name || input?.toolCall?.name || "").toLowerCase();
const WRITE = new Set(["write", "edit", "multiedit", "notebookedit", "write_file", "edit_file", "apply_patch"]);
const SHELL = new Set(["bash", "powershell", "run_command", "exec", "exec_command", "shell"]);
if (WRITE.has(tool)) {
  if (String(process.env.SC_WRITE_GUARD || "").trim().toLowerCase() === "off") { process.stdout.write(allowOut(isAg)); process.exit(0); }
  const { processRawWriteGuard } = await import("./write-guard-core.mjs");
  process.stdout.write(JSON.stringify(processRawWriteGuard(raw, host ? { host } : {})) + "\n");
  process.exit(0);
}
if (SHELL.has(tool)) {
  if (String(process.env.SC_BASH_GUARD || "").trim().toLowerCase() === "off") { process.stdout.write(allowOut(isAg)); process.exit(0); }
  const ti = input?.tool_input || input?.toolCall?.args || {};
  const cmd = [ti.command, ti.CommandLine, ti.cmd, ti.script].find((v) => typeof v === "string" && v.trim())?.trim() || "";
  // Zero-import fast path for clearly safe single read-only inspection commands (no redirects/pipes/chains/subshells/proc-subst/writers).
  const safeReadOnly = !cmd || (
    !/[|><;&`\n\r]|\$\(|=\(|\$\{IFS\}|\$IFS|--output(?:=|\s|$)|--pre(?:=|\s|$)|--ext-diff\b/u.test(cmd)
    && (
      /^(?:ls|pwd|which|whoami|date|uname|wc|head|tail|cat|rg|ag)(?:\s|$)/u.test(cmd)
      || /^git\s+(?:status|diff|log|show|rev-parse|describe)(?:\s|$)/u.test(cmd)
      || /^git\s+branch(?:\s+(?:--show-current|--list|-a|-r|--all|--remotes))*$/u.test(cmd)
    )
  );
  if (safeReadOnly) {
    process.stdout.write(allowOut(isAg));
    process.exit(0);
  }
  const { decide } = await import("./bash-guard-core.mjs");
  process.stdout.write(JSON.stringify(decide(input, host ? { host } : {})) + "\n");
  process.exit(0);
}
process.stdout.write(allowOut(isAg));
