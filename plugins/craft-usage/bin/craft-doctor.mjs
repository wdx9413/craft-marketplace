#!/usr/bin/env node
// ../craft-common/craft-common-base/src/task-signals.ts
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
var fields = {
  recall: ["displayed", "adoptions"],
  impact: ["callers", "truncated"],
  compression: ["rawChars", "savedChars", "expansions", "expandedChars"],
  protection: ["denials", "stopRequests"],
  verification: ["passes", "failures"],
  usage: ["matched", "inputTokens", "outputTokens", "reworkInputTokens"]
};
var day = 864e5;
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
function read(file, limit) {
  if (!path.isAbsolute(file)) throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
}
function replacement(file, role, task2, now) {
  if (file === false) return { source: "disabled" };
  try {
    if (typeof file !== "string") throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now - Date.parse(data.at);
    if (data.schema !== "craft.observation.v1" || data.role !== role || data.task_hash !== task2 || !(age >= 0 && age <= day) || !data.counts || typeof data.counts !== "object") throw new Error("Invalid snapshot");
    const entries = Object.entries(data.counts);
    if (!entries.length || entries.some(([key, n]) => !fields[role].includes(key) || !valid(n))) throw new Error("Invalid counts");
    return { source: "external", counts: Object.fromEntries(entries) };
  } catch {
    return { source: "unavailable" };
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path.resolve(root), taskId];
  return createHash("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage, group, recentExpansionsOnly = false) {
  const task2 = taskHash(root, taskId, group);
  const seen = /* @__PURE__ */ new Map();
  const signals = {};
  const summary = { task_hash: task2, advisory: true, windowDays: recentExpansionsOnly ? 1 : 7, incomplete: false, signals };
  let config;
  try {
    config = JSON.parse(providers);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid selection");
  } catch {
    config = Object.fromEntries(Object.keys(fields).map((key) => [key, null]));
    summary.incomplete = true;
  }
  for (const role of Object.keys(fields)) {
    if (recentExpansionsOnly && Object.hasOwn(config, role)) {
      signals[role] = { source: "disabled" };
      continue;
    }
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task2, now) : { source: "unknown" };
  }
  if (signals.usage.source === "unknown" && usage && valid(usage.matched) && usage.matched > 0) {
    const values = {
      matched: usage.matched,
      inputTokens: usage.tokens?.input_tokens,
      outputTokens: usage.tokens?.output_tokens,
      reworkInputTokens: usage.reworkTokens?.input_tokens
    };
    const counts = Object.fromEntries(Object.entries(values).filter(([, n]) => typeof n === "number" && valid(n)));
    signals.usage = { source: "local", counts };
  }
  let unknownExpansionCost = false;
  function add(role, metric, n) {
    if (Object.hasOwn(config, role) || !valid(n)) return;
    const counts = signals[role].counts ?? {};
    const next = (counts[metric] ?? 0) + n;
    if (!valid(next)) throw new Error("Overflow");
    counts[metric] = next;
    signals[role] = { source: "trace", counts };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= summary.windowDays; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs.existsSync(file)) continue;
      try {
        for (const line of read(file, 1048576).split("\n")) {
          if (!line) continue;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task2 || !(age >= 0 && age <= summary.windowDays * day)) continue;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line) summary.incomplete = true;
                continue;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0) continue;
            }
            switch (event.plugin) {
              case "craft-context":
                if (event.cmd === "hook-recall") add("recall", "displayed", m.displayed_count);
                if (event.cmd === "use") add("recall", "adoptions", Number(m.adopted === true));
                break;
              case "craft-codebase":
                if (event.cmd === "impact") {
                  add("impact", "callers", m.callers);
                  add("impact", "truncated", Number(m.truncated === true));
                }
                break;
              case "craft-slim":
                if (event.cmd === "expand") {
                  add("compression", "expansions", 1);
                  if (!Object.hasOwn(config, "compression") && !unknownExpansionCost) {
                    const counts = signals.compression.counts;
                    const amount = m.expanded_chars;
                    if (valid(amount) && valid((counts.expandedChars ?? 0) + amount)) {
                      add("compression", "expandedChars", amount);
                    } else {
                      unknownExpansionCost = true;
                      summary.incomplete = true;
                      delete counts.expandedChars;
                    }
                  }
                }
                add("compression", "rawChars", m.raw_chars);
                add("compression", "savedChars", m.saved_chars);
                break;
              case "craft-datasec":
                add("protection", "denials", Number(event.outcome === "denied"));
                add("protection", "stopRequests", Number(m.decision === "stop_requested"));
                break;
              case "craft-super-code":
                if (event.cmd === "verify") add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
                break;
            }
          } catch {
            summary.incomplete = true;
          }
        }
      } catch {
        summary.incomplete = true;
      }
    }
  }
  if (Object.values(signals).some((signal) => signal.source === "unavailable")) summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/src/trace.ts
import { randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path2.join(os.homedir(), ".craft-traces");
  const primaryDir = path2.resolve(rawPrimary.startsWith("~/") ? path2.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path2.join(path2.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// ../craft-common/craft-common-base/doctor.mjs
import fs3 from "node:fs";
import path3 from "node:path";
var adapters = {
  claude: [".claude-plugin", "hooks/hooks.json"],
  codex: [".codex-plugin", "hooks/codex-hooks.json"],
  antigravity: [".antigravity-plugin", "hooks.json"]
};
function inspect(root, host2) {
  const adapter = Object.hasOwn(adapters, host2) && adapters[host2];
  if (!adapter) return { host: host2, status: "unsupported" };
  const read2 = (file) => JSON.parse(fs3.readFileSync(path3.join(root, file), "utf8"));
  try {
    const { name, version } = read2(`${adapter[0]}/plugin.json`);
    const hooks = fs3.existsSync(path3.join(root, adapter[1])) ? read2(adapter[1]) : {};
    const events = [...new Set(Object.values(hooks).flatMap((group) => Object.keys(group)))];
    const missing = [...JSON.stringify(hooks).matchAll(/bin\/[\w-]+\.mjs/g)].map((match) => match[0]).filter((file) => !fs3.existsSync(path3.join(root, file)));
    const prompt = host2 === "antigravity" ? "PreInvocation" : "UserPromptSubmit";
    const required = {
      "craft-datasec": ["PreToolUse", "PostToolUse", prompt, "PostToolUseFailure"],
      "craft-slim": ["PreToolUse"],
      "craft-super-code": ["PreToolUse", "SessionStart"],
      "craft-context": [prompt]
    }[name] ?? [];
    const binaries = fs3.readdirSync(path3.join(root, "bin")).filter((file) => file.endsWith(".mjs"));
    const inaccessible = binaries.filter((file) => {
      try {
        fs3.accessSync(path3.join(root, "bin", file), fs3.constants.R_OK | fs3.constants.X_OK);
        return false;
      } catch {
        return true;
      }
    });
    const gaps = required.filter((event) => !events.includes(event));
    if (name === "craft-datasec" && events.includes("PostToolUseFailure")) gaps.push("failure-output-replacement");
    let status = gaps.length || inaccessible.length ? "degraded" : "configured";
    if (missing.length || !version || !name || binaries.length < 2) status = "failed";
    return { host: host2, name, version, events, missing, gaps, inaccessible, status, execution: "unknown", trust: "unknown" };
  } catch (error) {
    return { host: host2, status: "failed", error: error.code ?? "invalid manifest" };
  }
}
var [requested, ...roots] = process.argv.slice(2);
var fallback = process.env.CLAUDE_PLUGIN_ROOT ? "claude" : "unknown";
var host = requested || (process.env.CODEX_HOME ? "codex" : fallback);
var reports = (roots.length ? roots : [path3.resolve(import.meta.dirname, "..")]).flatMap((root) => (host === "all" ? Object.keys(adapters) : [host]).map((id) => inspect(root, id)));
var conflicts = [];
var sharedEvents = [];
for (const id of Object.keys(adapters)) {
  const group = reports.filter((item) => item.host === id && item.status !== "failed");
  const versions = new Set(group.map((item) => item.version));
  const names = /* @__PURE__ */ new Set();
  const handlers = /* @__PURE__ */ new Map();
  for (const item of group) {
    if (names.has(item.name)) conflicts.push({ host: id, issue: "duplicate-plugin", name: item.name });
    names.add(item.name);
    for (const event of item.events) {
      if (!handlers.has(event)) handlers.set(event, /* @__PURE__ */ new Set());
      handlers.get(event).add(item.name);
    }
  }
  if (versions.size > 1) conflicts.push({ host: id, issue: "mixed-versions", versions: [...versions] });
  for (const [event, plugins] of handlers) {
    if (plugins.size > 1) sharedEvents.push({ host: id, event, plugins: [...plugins], order: "unknown" });
  }
  for (const item of group) {
    if (conflicts.some((c) => c.host === id && (!c.name || c.name === item.name))) {
      item.status = "degraded";
      item.gaps.push("plugin-conflict");
    }
  }
}
var task = process.env.SC_TASK_ID;
var collaboration = task ? taskSignals(process.cwd(), task) : void 0;
var slimRewriteDisabled = process.env.CRAFT_DATASEC_BLOCK_SHELL === "1" || process.env.CRAFT_SHELL_REWRITER !== void 0 && process.env.CRAFT_SHELL_REWRITER !== "craft-slim" || String(process.env.CRAFT_SLIM).trim().toLowerCase() === "off";
console.log(JSON.stringify({ node: process.version, reports, conflicts, sharedEvents, collaboration, slimRewriteDisabled }, null, 2));
if (reports.some((item) => item.status === "failed")) process.exitCode = 1;
export {
  inspect
};
