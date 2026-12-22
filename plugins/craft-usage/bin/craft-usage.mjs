#!/usr/bin/env node

// craft-usage/outcomes.ts
import fs from "node:fs";
import path from "node:path";
function forecast(tokens, progress, limit) {
  const pct = Number(progress);
  if (progress !== void 0 && !(pct > 0 && pct <= 100)) throw Error("Expected progress in (0,100]");
  const projectedTokens = tokens === null || !pct ? null : Math.ceil(tokens * 100 / pct);
  return { projectedTokens, warning: limit !== void 0 && projectedTokens !== null && projectedTokens >= limit };
}
function empty() {
  return {
    tasks: 0,
    passed: 0,
    firstPass: 0,
    rework: 0,
    unknownRework: 0,
    observedTokens: 0,
    measured: 0,
    billedTasks: 0,
    billedMicros: 0,
    duplicateRequests: 0,
    requests: /* @__PURE__ */ new Map(),
    legacy: 0,
    disputed: false,
    firstPassTotal: 0,
    reworkedTotal: 0,
    firstPasses: 0,
    reworkedPasses: 0
  };
}
function checkedCharges(raw, count, micros) {
  if (!Array.isArray(raw) || !raw.length || raw.length !== count) return null;
  const seen = /* @__PURE__ */ new Set();
  let sum = 0;
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [key, amount] = pair;
    if (typeof key !== "string" || !/^[a-f0-9]{64}$/u.test(key) || seen.has(key) || !Number.isSafeInteger(amount) || amount < 0) return null;
    seen.add(key);
    sum += amount;
  }
  return sum === micros ? raw : null;
}
function summarize(bucket, incomplete) {
  const { tasks, passed, measured, observedTokens } = bucket;
  const complete = !incomplete && measured === tasks;
  const { requests, disputed, legacy, ...counts } = bucket;
  const reliable = !disputed && !(legacy && bucket.billedTasks > 1) && Number.isSafeInteger(bucket.billedMicros);
  return {
    ...counts,
    uniqueRequests: legacy || disputed ? null : requests.size,
    billedMicros: reliable ? bucket.billedMicros : null,
    actualUsdPerPass: reliable && !incomplete && passed && bucket.billedTasks === tasks ? bucket.billedMicros / 1e6 / passed : null,
    firstPassTokens: complete && bucket.firstPasses ? bucket.firstPassTotal / bucket.firstPasses : null,
    reworkedPassTokens: complete && bucket.reworkedPasses ? bucket.reworkedTotal / bucket.reworkedPasses : null,
    firstPassRate: tasks ? bucket.firstPass / tasks : null,
    reworkRate: tasks && !bucket.unknownRework ? bucket.rework / tasks : null,
    tokensPerPass: complete && passed ? observedTokens / passed : null
  };
}
function outcomes(directories) {
  const roots = new Set(directories.map((dir) => fs.realpathSync(dir)));
  const total = empty();
  let copiedTasks = 0;
  const copies = /* @__PURE__ */ new Set();
  const months = /* @__PURE__ */ new Map();
  let undated = 0;
  const groups = /* @__PURE__ */ new Map();
  let remainingBytes = 16 * 1024 * 1024;
  let remainingFiles = 4096;
  let incomplete = false;
  for (const root of roots) {
    const dir = path.join(root, ".craft/tmp/tasks");
    if (!fs.existsSync(dir)) continue;
    if (fs.realpathSync(dir) !== dir) throw Error("Unexpected link");
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        incomplete = true;
        continue;
      }
      const file = path.join(dir, entry.name, "outcomes.json");
      if (!fs.existsSync(file)) continue;
      const stat3 = fs.lstatSync(file);
      remainingBytes -= stat3.size;
      if (!stat3.isFile() || --remainingFiles < 0 || remainingBytes < 0) throw Error("Unsafe or oversized history");
      const plans = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const [plan, row] of Object.entries(plans)) {
        if (!Number.isSafeInteger(row?.attempts) || row.attempts < 1 || !Array.isArray(row.uses) || typeof row.passed !== "boolean" || typeof row.firstPass !== "boolean") {
          incomplete = true;
          continue;
        }
        const usd = row.usage?.billing?.actualUsd;
        const micros = Math.round(usd * 1e6);
        const billed = row.usage?.coverage === "complete" && Number.isFinite(usd) && usd >= 0 && Number.isSafeInteger(micros);
        const items = billed ? checkedCharges(row.usage.charges, row.usage.matched, micros) : null;
        if (items) {
          const copy = JSON.stringify([entry.name, plan, row]);
          if (copies.has(copy)) {
            copiedTasks++;
            continue;
          }
          copies.add(copy);
        }
        const mode = ["manual", "auto"].includes(row.mode) ? row.mode : "unknown";
        const key = mode + (row.uses.length ? "/used" : "/unrecorded");
        const group = groups.get(key) ?? empty();
        groups.set(key, group);
        const usage = row.usage?.tokens;
        const parts = [usage?.input_tokens, usage?.output_tokens];
        const tokens = row.tokens ?? (parts.every((n) => Number.isSafeInteger(n) && n >= 0) ? parts[0] + parts[1] : null);
        const buckets = [total, group];
        const at = row.verifiedAt;
        if (typeof at === "string" && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at) {
          const month = at.slice(0, 7);
          const period = months.get(month) ?? empty();
          months.set(month, period);
          buckets.push(period);
        } else {
          undated++;
        }
        for (const bucket of buckets) {
          if (billed) {
            bucket.billedTasks++;
            if (items) {
              for (const [id, amount] of items) {
                const known = bucket.requests.get(id);
                if (known === void 0) {
                  bucket.requests.set(id, amount);
                  bucket.billedMicros += amount;
                } else if (known !== amount) bucket.disputed = true;
                else bucket.duplicateRequests++;
              }
            } else if (row.usage.charges === void 0) {
              bucket.legacy++;
              bucket.billedMicros += micros;
            } else bucket.disputed = true;
          }
          bucket.tasks++;
          bucket.passed += Number(row.passed);
          bucket.firstPass += Number(row.firstPass);
          const terminal = Number(!row.passed);
          if (Number.isSafeInteger(row.failures) && row.failures >= terminal && row.failures <= row.attempts - Number(row.passed)) {
            bucket.rework += Number(row.failures > terminal);
          } else {
            bucket.unknownRework++;
          }
          if (Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(bucket.observedTokens + tokens)) {
            bucket.observedTokens += tokens;
            bucket.measured++;
            if (row.passed && row.failures === 0 && row.firstPass) {
              bucket.firstPasses++;
              bucket.firstPassTotal += tokens;
            } else if (row.passed && Number.isSafeInteger(row.failures) && row.failures > 0 && row.failures < row.attempts) {
              bucket.reworkedPasses++;
              bucket.reworkedTotal += tokens;
            }
          }
        }
        if (row.usage && row.usage.coverage !== "complete") incomplete = true;
      }
    }
  }
  return {
    advisory: true,
    incomplete,
    copiedTasks,
    disputed: total.disputed,
    ...summarize(total, incomplete),
    undated,
    trend: [...months.keys()].sort().map((month) => ({ month, ...summarize(months.get(month), incomplete) })),
    groups: [...groups].map(([cohort, values]) => ({ cohort, ...summarize(values, incomplete) }))
  };
}
function billing(report) {
  const { tasks, billedTasks, uniqueRequests, duplicateRequests } = report;
  const { billedMicros, copiedTasks, disputed } = report;
  const complete = !report.incomplete && tasks > 0 && billedTasks === tasks && uniqueRequests !== null && billedMicros !== null;
  return {
    complete,
    copiedTasks,
    disputed,
    uniqueRequests: complete ? uniqueRequests : null,
    duplicateRequests: complete ? duplicateRequests : null,
    actualUsd: complete ? billedMicros / 1e6 : null
  };
}

// craft-usage/task.ts
import { createHash } from "node:crypto";

// craft-usage/pricing.ts
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
var DEFAULT_PRICING_TABLE = {
  "claude-opus-4-6": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
  "claude-opus-4-5": { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
  "claude-opus-4": { input: 15, output: 75, cache_read: 1.5, cache_write: 18.75 },
  "claude-sonnet-4-6": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-sonnet-4-5": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-sonnet-4": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-7-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-3-5-sonnet": { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
  "claude-haiku-4-5": { input: 1, output: 5, cache_read: 0.1, cache_write: 1.25 },
  "claude-haiku-4": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  "claude-3-5-haiku": { input: 0.8, output: 4, cache_read: 0.08, cache_write: 1 },
  "gpt-5-mini": { input: 0.25, output: 2, cache_read: 0.025 },
  "gpt-5-nano": { input: 0.05, output: 0.4, cache_read: 5e-3 },
  "gpt-5-codex": { input: 1.25, output: 10, cache_read: 0.125 },
  "gpt-5": { input: 1.25, output: 10, cache_read: 0.125 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6, cache_read: 0.1 },
  "gpt-4.1": { input: 2, output: 8, cache_read: 0.5 },
  "o3-mini": { input: 1.1, output: 4.4, cache_read: 0.55 },
  "o3": { input: 2, output: 8, cache_read: 0.5 },
  "o4-mini": { input: 1.1, output: 4.4, cache_read: 0.275 },
  "gemini-2.5-pro": { input: 1.25, output: 10, cache_read: 0.3125 },
  "gemini-2.5-flash": { input: 0.15, output: 0.6, cache_read: 0.0375 },
  "gemini-4-carbon": { input: 2.5, output: 15, cache_read: 0.625 },
  "gemini-4-neon": { input: 0.5, output: 3, cache_read: 0.125 },
  "deepseek-reasoner": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-r1": { input: 0.55, output: 2.19, cache_read: 0.14 },
  "deepseek-chat": { input: 0.27, output: 1.1, cache_read: 0.07 },
  "deepseek-v3": { input: 0.27, output: 1.1, cache_read: 0.07 }
};
function loadPricingTable(env = process.env) {
  const customPath = env.CRAFT_PRICING_FILE || path2.join(os.homedir(), ".craft", "pricing.json");
  try {
    if (!fs2.existsSync(customPath)) return DEFAULT_PRICING_TABLE;
    const raw = JSON.parse(fs2.readFileSync(customPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_PRICING_TABLE;
    const merged = { ...DEFAULT_PRICING_TABLE };
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const rec = v;
      if (typeof rec.input === "number" && typeof rec.output === "number") {
        merged[k.toLowerCase()] = {
          input: rec.input,
          output: rec.output,
          ...typeof rec.cache_read === "number" ? { cache_read: rec.cache_read } : {},
          ...typeof rec.cache_write === "number" ? { cache_write: rec.cache_write } : {},
          ...typeof rec.reasoning === "number" ? { reasoning: rec.reasoning } : {}
        };
      }
    }
    return merged;
  } catch {
    return DEFAULT_PRICING_TABLE;
  }
}
function matchModelPrice(model, table) {
  const normalized = model.trim().toLowerCase().replace(/^[^/]+\//u, "");
  if (!normalized || normalized === "(unknown)") return null;
  if (Object.hasOwn(table, normalized)) return { key: normalized, price: table[normalized] };
  let bestKey = null;
  for (const key of Object.keys(table)) {
    const k = key.toLowerCase();
    if (normalized === k || normalized.startsWith(`${k}-`) || normalized.startsWith(`${k}.`) || normalized.startsWith(`${k}_`)) {
      const suffix = normalized.slice(k.length + 1);
      if (suffix && /^(?:mini|nano|flash|lite|haiku)(?:$|[-._])/u.test(suffix) && !/(?:mini|nano|flash|lite|haiku)/u.test(k)) {
        continue;
      }
      if (!bestKey || k.length > bestKey.length) bestKey = key;
    }
  }
  return bestKey ? { key: bestKey, price: table[bestKey] } : null;
}
function estimateCostUsd(model, totals, table = DEFAULT_PRICING_TABLE) {
  const hit = matchModelPrice(model, table);
  if (!hit) return { usd: null, matched: null };
  const p = hit.price;
  const rawInput = Math.max(0, totals.input_tokens ?? 0);
  const rawOutput = Math.max(0, totals.output_tokens ?? 0);
  const cacheRead = Math.max(0, totals.cache_read_tokens ?? 0);
  const cacheWrite = Math.max(0, totals.cache_write_tokens ?? 0);
  const reasoning = Math.max(0, totals.reasoning_tokens ?? 0);
  const isOpenAiFamily = /^(?:gpt-|o[134](?:$|[-._]))/u.test(hit.key);
  const billableInput = isOpenAiFamily && cacheRead <= rawInput ? rawInput - cacheRead : rawInput;
  const billableOutput = isOpenAiFamily && reasoning <= rawOutput ? rawOutput - reasoning : rawOutput;
  const usd = (billableInput * p.input + billableOutput * p.output + cacheRead * (p.cache_read ?? p.input * 0.25) + cacheWrite * (p.cache_write ?? p.input * 1.25) + reasoning * (p.reasoning ?? p.output)) / 1e6;
  return { usd: Number(usd.toFixed(6)), matched: hit.key };
}

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";
function loadPriceHistory(file) {
  if (!file) return [];
  const stat3 = lstatSync(file);
  if (!stat3.isFile() || stat3.size > 1048576) throw new Error("Invalid pricing archive");
  const history = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(history) || !history.length || history.length > 512) throw new Error("Expected 1..512 snapshots");
  let previous = "";
  const allowed = /* @__PURE__ */ new Set(["input", "output", "cache_read", "cache_write", "reasoning"]);
  return history.map(({ effective, rates }) => {
    if (new Date(effective).toISOString() !== effective || effective <= previous) throw new Error("Expected increasing UTC instants");
    previous = effective;
    if (!rates || typeof rates !== "object" || Array.isArray(rates)) throw new Error("Invalid rates");
    for (const [key, value] of Object.entries(rates)) {
      if (!/^[a-z0-9][a-z0-9._-]*$/u.test(key) || !Object.hasOwn(value, "input") || !Object.hasOwn(value, "output")) {
        throw new Error("Invalid model price");
      }
      for (const [metric, price] of Object.entries(value)) {
        if (!allowed.has(metric) || !Number.isFinite(price) || price < 0) throw new Error("Invalid rate");
      }
    }
    return { effective, rates };
  });
}

// craft-usage/aggregate.ts
var CRAFT_CONTEXT = "craft-context";
var CRAFT_CODEBASE = "craft-codebase";
var CRAFT_SUPER_CODE = "craft-super-code";
function attributedTo(record, identity) {
  if (record.plugins) return record.plugins.includes(identity);
  return record.plugin === identity;
}
var METRIC_KEYS = [
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "reasoning_tokens"
];
function emptyTotals() {
  return {
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    reasoning_tokens: null
  };
}
function addUsage(totals, usage) {
  for (const key of METRIC_KEYS) {
    const value = usage[key];
    if (value === void 0) continue;
    totals[key] = (totals[key] ?? 0) + value;
  }
  return totals;
}
function dedupeClaude(blocks) {
  const groups = /* @__PURE__ */ new Map();
  for (const block of blocks) {
    const group = groups.get(block.id);
    if (group) group.push(block);
    else groups.set(block.id, [block]);
  }
  const records = [];
  for (const [id, group] of groups) {
    let first = group[0];
    for (const block of group) if (block.at < first.at) first = block;
    const plugin = group.find((block) => block.plugin)?.plugin;
    const buckets = /* @__PURE__ */ new Set();
    for (const block of group) for (const bucket of block.craftBuckets ?? []) buckets.add(bucket);
    if (plugin === CRAFT_CONTEXT || plugin === CRAFT_CODEBASE || plugin === CRAFT_SUPER_CODE) buckets.add(plugin);
    if (buckets.size === 0 && plugin) buckets.add(plugin);
    const record = {
      host: "claude",
      id,
      at: first.at,
      model: first.model,
      usage: first.usage,
      ...attributionFor(group)
    };
    if (plugin) record.plugin = plugin;
    if (buckets.size > 0) record.plugins = [...buckets];
    records.push(record);
  }
  return records;
}
function attributionFor(group) {
  const identities = new Set(group.map((block) => JSON.stringify(block.attribution)).filter(Boolean));
  if (identities.size !== 1) return {};
  return { attribution: group.find((block) => block.attribution).attribution };
}
function dedupeCodex(blocks) {
  const seen = /* @__PURE__ */ new Map();
  for (const block of blocks) {
    const group = seen.get(block.id) ?? [];
    group.push(block);
    seen.set(block.id, group);
  }
  const records = [];
  for (const [id, group] of seen) {
    const block = group[0];
    const record = {
      host: "codex",
      id,
      at: block.at,
      model: block.model,
      usage: block.usage,
      ...attributionFor(group)
    };
    const typedBuckets = block.craftBuckets ?? [];
    const buckets = new Set(typedBuckets);
    if (buckets.size === 0) {
      if (block.craftCodebaseTurn) buckets.add(CRAFT_CODEBASE);
      if (block.craftTurn) buckets.add(CRAFT_CONTEXT);
    }
    if (buckets.size > 0) record.plugins = [...buckets];
    if (buckets.has(CRAFT_CONTEXT)) record.plugin = CRAFT_CONTEXT;
    else if (buckets.has(CRAFT_CODEBASE)) record.plugin = CRAFT_CODEBASE;
    records.push(record);
  }
  return records;
}
function bucketKey(iso, tzOffsetMinutes, granularity) {
  const local = new Date(Date.parse(iso) - tzOffsetMinutes * 6e4).toISOString();
  return granularity === "day" ? local.slice(0, 10) : `${local.slice(0, 10)}T${local.slice(11, 13)}`;
}
function addToTokenRow(rows, bucket, model, usage) {
  const existing = rows.find((row) => row.bucket === bucket && row.model === model);
  if (existing) {
    addUsage(existing.tokens, usage);
    existing.requests += 1;
    return;
  }
  rows.push({ bucket, model, requests: 1, tokens: addUsage(emptyTotals(), usage) });
}
function aggregateOverview(records, options) {
  const rows = [];
  for (const record of records) {
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftContext(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_CONTEXT)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftCodebase(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_CODEBASE)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateCraftSuperCode(records, options) {
  const rows = [];
  for (const record of records) {
    if (!attributedTo(record, CRAFT_SUPER_CODE)) continue;
    addToTokenRow(rows, bucketKey(record.at, options.tzOffsetMinutes, options.granularity), record.model, record.usage);
  }
  return rows;
}
function aggregateContextCost(events, options) {
  const rows = [];
  for (const event of events) {
    if (event.plugin === CRAFT_CODEBASE) continue;
    const bucket = bucketKey(event.at, options.tzOffsetMinutes, options.granularity);
    const tokens = Math.ceil(event.chars / options.charsPerToken);
    const existing = rows.find(
      (row) => row.bucket === bucket && row.kind === event.kind && row.host === event.host
    );
    if (existing) {
      existing.count += 1;
      existing.chars += event.chars;
      existing.tokens += tokens;
    } else {
      rows.push({ bucket, kind: event.kind, host: event.host, count: 1, chars: event.chars, tokens });
    }
  }
  return rows;
}
function aggregateCodebaseCost(events, options) {
  const rows = [];
  for (const event of events) {
    if (event.plugin !== CRAFT_CODEBASE) continue;
    const bucket = bucketKey(event.at, options.tzOffsetMinutes, options.granularity);
    const tokens = Math.ceil(event.chars / options.charsPerToken);
    const existing = rows.find(
      (row) => row.bucket === bucket && row.kind === event.kind && row.host === event.host
    );
    if (existing) {
      existing.count += 1;
      existing.chars += event.chars;
      existing.tokens += tokens;
    } else {
      rows.push({ bucket, kind: event.kind, host: event.host, count: 1, chars: event.chars, tokens });
    }
  }
  return rows;
}
function aggregateInstructions(instructions, options) {
  const rows = [];
  for (const instruction of instructions) {
    const bucket = bucketKey(instruction.at, options.tzOffsetMinutes, options.granularity);
    const tokens = Math.ceil(instruction.chars / options.charsPerToken);
    const existing = rows.find(
      (row) => row.bucket === bucket && row.path === instruction.path && row.kind === instruction.kind
    );
    if (existing) {
      const mutable = existing;
      mutable.count += 1;
      mutable.chars += instruction.chars;
      mutable.tokens += tokens;
    } else {
      rows.push({ bucket, path: instruction.path, kind: instruction.kind, count: 1, chars: instruction.chars, tokens });
    }
  }
  return rows;
}

// craft-usage/task.ts
function reconcileTask(task, records, links, pricing = DEFAULT_PRICING_TABLE, historyFile, tokenLimit) {
  if (tokenLimit !== void 0 && (!Number.isSafeInteger(tokenLimit) || tokenLimit <= 0)) throw Error("Invalid token limit");
  const history = loadPriceHistory(historyFile);
  const ledger = !Array.isArray(links) && links ? links : void 0;
  if (ledger) {
    if (ledger.schema !== "craft.requests.v1" || ledger.task !== task || ledger.closed !== true || !Array.isArray(ledger.requests) || !ledger.requests.length) throw Error("Expected closed request list");
    links = ledger.requests;
  }
  if (!task || !Array.isArray(links)) throw new Error("Expected task ID and request links");
  const key = (host, id) => JSON.stringify([host, id]);
  const index = /* @__PURE__ */ new Map();
  for (const row of records) {
    const id = key(row.host, row.id);
    const prior = index.get(id);
    if (prior && (prior.model !== row.model || history.length && prior.at !== row.at || JSON.stringify(prior.usage) !== JSON.stringify(row.usage))) {
      throw new Error("Conflicting request usage");
    }
    index.set(id, row);
  }
  const declared = /* @__PURE__ */ new Set();
  let billed = 0;
  if (ledger) {
    for (const item of links) {
      const id = key(item.host, item.id);
      if (item.task !== task || declared.has(id) || !Number.isSafeInteger(item.usdMicros) || item.usdMicros < 0 || !Number.isSafeInteger(billed + item.usdMicros)) throw Error("Invalid request bill");
      billed += item.usdMicros;
      declared.add(id);
    }
  }
  const hosts = /* @__PURE__ */ new Map();
  let priced = 0;
  let estimate = 0;
  const versions = /* @__PURE__ */ new Map();
  const unassignedTokens = emptyTotals();
  const reworkTokens = emptyTotals();
  const assignments = /* @__PURE__ */ new Map();
  const automatic = records.filter((row) => row.attribution).map((row) => ({ id: row.id, host: row.host, ...row.attribution }));
  for (const link of [...automatic, ...links]) {
    if (!link || !["codex", "claude", "antigravity"].includes(link.host) || ![link.task, link.id, link.stage, link.agent].every((s) => typeof s === "string" && s.trim())) {
      throw new Error("Invalid request link");
    }
    const id = key(link.host, link.id);
    const value = { task: link.task, stage: link.stage, agent: link.agent };
    if (assignments.has(id) && JSON.stringify(assignments.get(id)) !== JSON.stringify(value)) {
      throw new Error("Conflicting request attribution");
    }
    assignments.set(id, value);
  }
  for (const [id, row] of index) if (!assignments.has(id)) addUsage(unassignedTokens, row.usage);
  const tokens = emptyTotals();
  const models = /* @__PURE__ */ new Map();
  const stages = /* @__PURE__ */ new Map();
  const agents = /* @__PURE__ */ new Map();
  let complete = Boolean(ledger);
  let matched = 0;
  let missing = 0;
  for (const [id, link] of assignments) {
    if (link.task !== task) continue;
    const row = index.get(id);
    if (!row) {
      missing++;
      continue;
    }
    if (!declared.has(id) || ![row.usage.input_tokens, row.usage.output_tokens].every((n) => Number.isSafeInteger(n) && n >= 0)) complete = false;
    matched++;
    const snapshot = history.findLast((item) => Date.parse(item.effective) <= Date.parse(row.at));
    const version = snapshot?.effective ?? (history.length ? "unknown" : "current");
    const rates = snapshot?.rates ?? (history.length ? {} : pricing);
    const group = versions.get(version) ?? { requests: 0, priced: 0, rates: /* @__PURE__ */ new Map() };
    versions.set(version, group);
    group.requests++;
    const cost = estimateCostUsd(row.model, row.usage, rates);
    if (cost.matched !== null) group.rates.set(cost.matched, rates[cost.matched]);
    if (link.stage === "rework") addUsage(reworkTokens, row.usage);
    if (cost.usd !== null) {
      group.priced++;
      estimate += cost.usd;
      priced++;
    }
    models.set(row.model, addUsage(models.get(row.model) ?? emptyTotals(), row.usage));
    hosts.set(row.host, addUsage(hosts.get(row.host) ?? emptyTotals(), row.usage));
    addUsage(tokens, row.usage);
    stages.set(link.stage, addUsage(stages.get(link.stage) ?? emptyTotals(), row.usage));
    agents.set(link.agent, addUsage(agents.get(link.agent) ?? emptyTotals(), row.usage));
  }
  const observedCoverage = matched ? "partial" : "unknown";
  const observed = (tokens.input_tokens ?? 0) + (tokens.output_tokens ?? 0);
  let state = "unknown";
  if (tokenLimit === void 0) state = "disabled";
  else if (observed >= tokenLimit) state = "reached";
  else if (complete && !missing) state = "within";
  return {
    task,
    models: Object.fromEntries(models),
    budget: { state, tokenLimit, observedInputOutput: matched && complete && !missing ? observed : null },
    matched,
    missing,
    tokens,
    hosts: Object.fromEntries(hosts),
    billing: {
      source: "local-api-pricing",
      rates: Object.fromEntries(versions.get("current")?.rates ?? []),
      versions: [...versions].map(([effective, group]) => ({
        effective,
        requests: group.requests,
        priced: group.priced,
        rates: Object.fromEntries(group.rates)
      })),
      tableDigest: createHash("sha256").update(JSON.stringify(history.length ? history : pricing)).digest("hex"),
      estimatedUsd: priced ? Number(estimate.toFixed(6)) : null,
      actualUsd: complete && !missing ? billed / 1e6 : null,
      billSource: ledger ? "user-supplied-request-list" : null,
      billDigest: ledger ? createHash("sha256").update(JSON.stringify(ledger)).digest("hex") : null,
      unpriced: matched - priced
    },
    stages: Object.fromEntries(stages),
    agents: Object.fromEntries(agents),
    unassignedTokens,
    reworkTokens,
    unattributed: [...index.keys()].filter((id) => !assignments.has(id)).length,
    coverageScope: ledger ? "declared-requests" : "observed-logs",
    coverage: complete && !missing ? "complete" : observedCoverage
  };
}

// craft-usage/latest.ts
import fs3 from "node:fs";
import path3 from "node:path";

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
var CRAFT_CONTEXT2 = "craft-context";
var CRAFT_CODEBASE2 = "craft-codebase";
var CRAFT_SUPER_CODE2 = "craft-super-code";
function taskMetadata(row) {
  const task = asString(row.craft_task_id) ?? asString(row.task_id);
  if (!task) return {};
  return { attribution: {
    task,
    stage: asString(row.stage) ?? "unknown",
    agent: asString(row.agent_id) ?? "unknown"
  } };
}
function resolveHostLogRoots(env = process.env) {
  const claudeBase = env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const codexBase = env.CODEX_HOME || join(homedir(), ".codex");
  return {
    claude: [join(claudeBase, "projects")],
    codex: [join(codexBase, "sessions")]
  };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value) {
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function asNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function normalizeModel(model) {
  const bracket = model.indexOf("[");
  return bracket === -1 ? model : model.slice(0, bracket);
}
function claudeUsage(raw) {
  if (!isRecord(raw)) return void 0;
  const details = isRecord(raw.output_tokens_details) ? raw.output_tokens_details : {};
  return {
    input_tokens: asNumber(raw.input_tokens),
    output_tokens: asNumber(raw.output_tokens),
    cache_read_tokens: asNumber(raw.cache_read_input_tokens),
    cache_write_tokens: asNumber(raw.cache_creation_input_tokens),
    reasoning_tokens: asNumber(details.thinking_tokens)
  };
}
function codexUsage(raw) {
  if (!isRecord(raw)) return void 0;
  return {
    input_tokens: asNumber(raw.input_tokens),
    output_tokens: asNumber(raw.output_tokens),
    cache_read_tokens: asNumber(raw.cached_input_tokens),
    cache_write_tokens: asNumber(raw.cache_write_input_tokens),
    reasoning_tokens: asNumber(raw.reasoning_output_tokens)
  };
}
function parseJsonLine(line) {
  if (line.trim().length === 0) return void 0;
  try {
    const value = JSON.parse(line);
    return isRecord(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function isCraftContextServer(server) {
  return server === CRAFT_CONTEXT2 || server.startsWith(`plugin:${CRAFT_CONTEXT2}:`) || server.includes(CRAFT_CONTEXT2);
}
function isCraftCodebaseServer(server) {
  return server === CRAFT_CODEBASE2 || server.startsWith(`plugin:${CRAFT_CODEBASE2}:`);
}
function detectCraftCliBuckets(commandText) {
  const buckets = [];
  if (/\bcraft-cb(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_CODEBASE2);
  if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff|ddl-check|loop|git|contract|diagnose|tools)(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_SUPER_CODE2);
  if (/\bcraft-ctx(?:\.mjs)?\b/iu.test(commandText)) buckets.push(CRAFT_CONTEXT2);
  return buckets;
}
function contentChars(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (const item of content) {
    if (typeof item === "string") chars += item.length;
    else if (isRecord(item)) {
      if (typeof item.text === "string") chars += item.text.length;
      else if (typeof item.content === "string") chars += item.content.length;
    }
  }
  return chars;
}
function injectionFromCraftContext(attachment) {
  if (!Array.isArray(attachment.content)) return false;
  for (const item of attachment.content) {
    if (typeof item !== "string") continue;
    const source = /"source"\s*:\s*"([^"]+)"/.exec(item);
    if (source) return source[1] === CRAFT_CONTEXT2;
    if (item.includes(CRAFT_CONTEXT2)) return true;
  }
  return false;
}
function parseClaudeLine(line) {
  const obj = parseJsonLine(line);
  if (!obj) return void 0;
  if (obj.type === "assistant") {
    const message = isRecord(obj.message) ? obj.message : {};
    const model = asString(message.model);
    if (!model || model === "<synthetic>") return void 0;
    const usage = claudeUsage(message.usage);
    if (!usage) return void 0;
    const id = asString(obj.requestRef) ?? asString(message.id) ?? asString(obj.uuid);
    const at2 = asString(obj.timestamp);
    if (!id || !at2) return void 0;
    const plugin = asString(obj.attributionPlugin);
    const attributionSkill = asString(obj.attributionSkill);
    const craftToolCallIds = [];
    const craftCodebaseToolCallIds = [];
    const cliBuckets = /* @__PURE__ */ new Set();
    if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isRecord(block) || block.type !== "tool_use") continue;
        const name = asString(block.name) ?? "";
        const callId = asString(block.id);
        if (!callId) continue;
        if (name.includes(CRAFT_CONTEXT2)) craftToolCallIds.push(callId);
        if (name.startsWith(`mcp__plugin_${CRAFT_CODEBASE2}_${CRAFT_CODEBASE2}__`)) craftCodebaseToolCallIds.push(callId);
        if (/^(?:Bash|PowerShell|shell|run_command)$/iu.test(name) && block.input !== void 0) {
          for (const b of detectCraftCliBuckets(JSON.stringify(block.input))) {
            cliBuckets.add(b);
            if (b === CRAFT_CONTEXT2) craftToolCallIds.push(callId);
            if (b === CRAFT_CODEBASE2) craftCodebaseToolCallIds.push(callId);
          }
        }
      }
    }
    const craftBuckets = [];
    if (craftToolCallIds.length > 0 || cliBuckets.has(CRAFT_CONTEXT2)) craftBuckets.push(CRAFT_CONTEXT2);
    if (craftCodebaseToolCallIds.length > 0 || cliBuckets.has(CRAFT_CODEBASE2)) craftBuckets.push(CRAFT_CODEBASE2);
    if (plugin === CRAFT_SUPER_CODE2 || attributionSkill && attributionSkill.startsWith("craft-super-code") || cliBuckets.has(CRAFT_SUPER_CODE2)) {
      craftBuckets.push(CRAFT_SUPER_CODE2);
    }
    const result = {
      id,
      at: at2,
      model: normalizeModel(model),
      usage,
      ...taskMetadata(obj),
      craftToolCallIds,
      craftCodebaseToolCallIds,
      craftBuckets
    };
    if (plugin) result.plugin = plugin;
    return { kind: "usage", block: result };
  }
  if (obj.type === "user") {
    const message = isRecord(obj.message) ? obj.message : {};
    const at2 = asString(obj.timestamp);
    if (!at2 || !Array.isArray(message.content)) return void 0;
    const results = [];
    for (const block of message.content) {
      if (!isRecord(block) || block.type !== "tool_result") continue;
      const toolUseId = asString(block.tool_use_id);
      if (!toolUseId) continue;
      results.push({ toolUseId, at: at2, chars: contentChars(block.content) });
    }
    return results.length > 0 ? { kind: "tool_results", results } : void 0;
  }
  if (obj.type !== "attachment" || !isRecord(obj.attachment)) return void 0;
  const attachment = obj.attachment;
  const at = asString(obj.timestamp);
  if (!at) return void 0;
  if (attachment.type === "hook_additional_context") {
    if (!injectionFromCraftContext(attachment)) return void 0;
    return { kind: "context", event: { host: "claude", at, kind: "injection", chars: contentChars(attachment.content) } };
  }
  if (attachment.type === "instructions" && Array.isArray(attachment.files)) {
    const parsed = [];
    for (const raw of attachment.files) {
      if (!isRecord(raw)) continue;
      const path10 = asString(raw.path);
      if (!path10) continue;
      parsed.push({
        host: "claude",
        at,
        path: path10,
        kind: asString(raw.type) ?? "Unknown",
        chars: typeof raw.content === "string" ? raw.content.length : 0
      });
    }
    if (parsed.length === 0) return void 0;
    const rest = parsed.slice(1);
    return rest.length > 0 ? { kind: "instructions", instructions: parsed[0], extra: rest } : { kind: "instructions", instructions: parsed[0] };
  }
  return void 0;
}
function parseClaudeLines(lines) {
  const usage = [];
  const contextCosts = [];
  const toolResults = [];
  const instructions = [];
  for (const line of lines) {
    const event = parseClaudeLine(line);
    if (!event) continue;
    if (event.kind === "usage") usage.push(event.block);
    else if (event.kind === "context") contextCosts.push(event.event);
    else if (event.kind === "tool_results") toolResults.push(...event.results);
    else {
      instructions.push(event.instructions);
      for (const extra of event.extra ?? []) instructions.push(extra);
    }
  }
  return { usage, contextCosts, toolResults, instructions };
}
function messageText(payload) {
  if (!Array.isArray(payload.content)) return "";
  const parts = [];
  for (const item of payload.content) {
    if (isRecord(item) && typeof item.text === "string") parts.push(item.text);
  }
  return parts.join("\n");
}
function turnIdOf(payload) {
  const meta = isRecord(payload.internal_chat_message_metadata_passthrough) ? payload.internal_chat_message_metadata_passthrough : {};
  return asString(meta.turn_id);
}
function parseCodexLines(lines) {
  const records = [];
  const turnModels = /* @__PURE__ */ new Map();
  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    records.push(obj);
    if (obj.type === "turn_context" && isRecord(obj.payload)) {
      const turnId = asString(obj.payload.turn_id);
      const model = asString(obj.payload.model);
      if (turnId && model) turnModels.set(turnId, model);
    }
  }
  const usage = [];
  const instructions = [];
  const craftTurns = /* @__PURE__ */ new Set();
  const craftContextTurns = /* @__PURE__ */ new Set();
  const craftCodebaseTurns = /* @__PURE__ */ new Set();
  const craftSuperCodeTurns = /* @__PURE__ */ new Set();
  const hasTokenUsageRecord = records.some(
    (obj) => obj.type === "token_usage_record" && isRecord(obj.payload) && codexUsage(obj.payload.usage) !== void 0
  );
  const seenTokenCountSnapshots = /* @__PURE__ */ new Set();
  let currentTurn = "";
  for (const obj of records) {
    if (obj.type === "turn_context" && isRecord(obj.payload)) {
      currentTurn = asString(obj.payload.turn_id) ?? currentTurn;
      continue;
    }
    if (obj.type === "session_meta" && isRecord(obj.payload)) {
      const base = isRecord(obj.payload.base_instructions) ? obj.payload.base_instructions : {};
      const text = typeof base.text === "string" ? base.text : "";
      if (text.length > 0) {
        instructions.push({
          host: "codex",
          at: asString(obj.timestamp) ?? "",
          path: "(base_instructions)",
          kind: "System",
          chars: text.length
        });
      }
      continue;
    }
    if (obj.type === "token_usage_record" && isRecord(obj.payload)) {
      const payload2 = obj.payload;
      const usageRaw = codexUsage(payload2.usage);
      const id = asString(payload2.response_id);
      const at = asString(obj.timestamp);
      if (!usageRaw || !id || !at) continue;
      const turnId = asString(payload2.turn_id) ?? currentTurn;
      const rawModel = asString(payload2.model) ?? turnModels.get(turnId);
      usage.push({
        id,
        at,
        turnId,
        model: rawModel === void 0 ? "(unknown)" : normalizeModel(rawModel),
        usage: usageRaw,
        ...taskMetadata(payload2),
        craftTurn: false,
        craftCodebaseTurn: false,
        craftBuckets: []
      });
      continue;
    }
    if (!hasTokenUsageRecord && obj.type === "event_msg" && isRecord(obj.payload) && obj.payload.type === "token_count" && isRecord(obj.payload.info)) {
      const lastUsage = codexUsage(obj.payload.info.last_token_usage);
      const at = asString(obj.timestamp);
      if (!lastUsage || !at) continue;
      const turnId = asString(obj.payload.turn_id) ?? currentTurn;
      const snapshotSig = obj.payload.info.total_token_usage ? JSON.stringify(obj.payload.info.total_token_usage) : `${turnId}:${JSON.stringify(lastUsage)}`;
      if (seenTokenCountSnapshots.has(snapshotSig)) continue;
      seenTokenCountSnapshots.add(snapshotSig);
      const rawModel = asString(obj.payload.model) ?? turnModels.get(turnId);
      const id = asString(obj.payload.response_id) ?? `codex-tc-${turnId || "turn"}-${seenTokenCountSnapshots.size}`;
      usage.push({
        id,
        at,
        turnId,
        model: rawModel === void 0 ? "(unknown)" : normalizeModel(rawModel),
        usage: lastUsage,
        ...taskMetadata(obj.payload),
        craftTurn: false,
        craftCodebaseTurn: false,
        craftBuckets: []
      });
      continue;
    }
    if (obj.type === "event_msg" && isRecord(obj.payload) && obj.payload.type === "item_completed") {
      const item = isRecord(obj.payload.item) ? obj.payload.item : {};
      const server = asString(item.server) ?? "";
      const contextCall = isCraftContextServer(server);
      const codebaseCall = isCraftCodebaseServer(server);
      if (item.type !== "McpToolCall" || !contextCall && !codebaseCall) continue;
      const turnId = asString(obj.payload.turn_id) ?? currentTurn;
      if (turnId.length > 0) {
        craftTurns.add(turnId);
        if (contextCall) craftContextTurns.add(turnId);
        if (codebaseCall) craftCodebaseTurns.add(turnId);
      }
      const result = isRecord(item.result) ? item.result : {};
      const text = Array.isArray(result.content) ? result.content.map((part) => isRecord(part) && typeof part.text === "string" ? part.text : "").join("\n") : "";
      const at = asString(obj.timestamp);
      if (text.length > 0 && at) {
        instructions.push({
          host: "codex",
          at,
          path: codebaseCall ? "(craft-codebase tool_result)" : "(craft-context tool_result)",
          kind: "ToolResult",
          chars: text.length
        });
      }
      continue;
    }
    if (obj.type !== "response_item" || !isRecord(obj.payload)) continue;
    const payload = obj.payload;
    if (payload.type === "function_call" || payload.type === "custom_tool_call") {
      const name = asString(payload.name) ?? "";
      const turnId = turnIdOf(payload) ?? currentTurn;
      if (name.startsWith("craft_")) {
        if (turnId.length > 0) {
          craftTurns.add(turnId);
          if (name.startsWith("craft_codebase_")) craftCodebaseTurns.add(turnId);
          else craftContextTurns.add(turnId);
        }
      } else if (turnId.length > 0) {
        const rawArgs = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input : JSON.stringify(payload.arguments ?? payload.input ?? "");
        const detected = detectCraftCliBuckets(rawArgs);
        if (detected.length > 0) {
          craftTurns.add(turnId);
          for (const b of detected) {
            if (b === CRAFT_CONTEXT2) craftContextTurns.add(turnId);
            if (b === CRAFT_CODEBASE2) craftCodebaseTurns.add(turnId);
            if (b === CRAFT_SUPER_CODE2) craftSuperCodeTurns.add(turnId);
          }
        }
      }
      continue;
    }
    if (payload.type === "message") {
      const text = messageText(payload);
      const at = asString(obj.timestamp) ?? "";
      if (payload.role === "developer") {
        if (text.includes("context_resolution_")) {
          instructions.push({
            host: "codex",
            at,
            path: "(craft-context receipt)",
            kind: "Injection",
            chars: text.length
          });
        }
        if (text.includes("<skills_instructions>")) {
          instructions.push({
            host: "codex",
            at,
            path: "(skills_instructions)",
            kind: "Skills",
            chars: text.length
          });
        }
      } else if (payload.role === "user" && text.startsWith("# AGENTS.md instructions")) {
        const header = text.slice(0, text.indexOf("\n") === -1 ? text.length : text.indexOf("\n"));
        const match = /^# AGENTS\.md instructions(?: for (.+))?$/.exec(header);
        instructions.push({
          host: "codex",
          at,
          path: match?.[1] ?? "(AGENTS.md)",
          kind: "Project",
          chars: text.length
        });
      }
    }
  }
  return {
    usage: usage.map((block) => {
      const hasContext = craftContextTurns.has(block.turnId);
      const hasCodebase = craftCodebaseTurns.has(block.turnId);
      const hasSuperCode = craftSuperCodeTurns.has(block.turnId);
      const craftBuckets = [];
      if (hasContext) craftBuckets.push(CRAFT_CONTEXT2);
      if (hasCodebase) craftBuckets.push(CRAFT_CODEBASE2);
      if (hasSuperCode) craftBuckets.push(CRAFT_SUPER_CODE2);
      return {
        ...block,
        craftTurn: craftTurns.has(block.turnId),
        craftCodebaseTurn: hasCodebase,
        craftBuckets
      };
    }),
    instructions
  };
}
async function collectJsonlFiles(root, unavailable, host) {
  const found = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    unavailable.push({ host, path: root, reason: `unreadable: ${error.message}` });
    return found;
  }
  for (const entry of entries) {
    const path10 = join(root, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.endsWith(".jsonl")) {
        found.push(path10);
        continue;
      }
      found.push(...await collectJsonlFiles(path10, unavailable, host));
    } else if (entry.name.endsWith(".jsonl")) {
      found.push(path10);
    } else if (entry.name.endsWith(".jsonl.zst")) {
      unavailable.push({ host, path: path10, reason: "compressed rollout (.jsonl.zst) is not read" });
    }
  }
  return found;
}
async function readLines(path10, unavailable, host, fromMs) {
  try {
    if (fromMs !== void 0) {
      const st = await stat(path10);
      if (st.isFile() && st.mtimeMs < fromMs - 864e5) return [];
    }
    return (await readFile(path10, "utf8")).split("\n");
  } catch (error) {
    unavailable.push({ host, path: path10, reason: `unreadable: ${error.message}` });
    return void 0;
  }
}
function rangeBound(value, field) {
  if (value === void 0) return void 0;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new RangeError(`usage range ${field} must be an ISO timestamp`);
  return ms;
}
function inRange(at, fromMs, toMs) {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return false;
  if (fromMs !== void 0 && ms < fromMs) return false;
  if (toMs !== void 0 && ms > toMs) return false;
  return true;
}
async function readHostLogs(roots, range) {
  const fromMs = rangeBound(range?.from, "from");
  const toMs = rangeBound(range?.to, "to");
  const unavailable = [];
  const claudeUsage2 = [];
  const claudeContext = [];
  const claudeInstructions = [];
  const claudeToolResults = [];
  const craftToolIds = /* @__PURE__ */ new Set();
  const craftCodebaseToolIds = /* @__PURE__ */ new Set();
  for (const root of roots.claude) {
    for (const path10 of await collectJsonlFiles(root, unavailable, "claude")) {
      const lines = await readLines(path10, unavailable, "claude", fromMs);
      if (!lines) continue;
      const parsed = parseClaudeLines(lines);
      for (const block of parsed.usage) {
        for (const callId of block.craftToolCallIds) craftToolIds.add(callId);
        for (const callId of block.craftCodebaseToolCallIds) craftCodebaseToolIds.add(callId);
        if (inRange(block.at, fromMs, toMs)) claudeUsage2.push(block);
      }
      for (const event of parsed.contextCosts) if (inRange(event.at, fromMs, toMs)) claudeContext.push(event);
      for (const result of parsed.toolResults) claudeToolResults.push(result);
      for (const instruction of parsed.instructions) {
        if (inRange(instruction.at, fromMs, toMs)) claudeInstructions.push(instruction);
      }
    }
  }
  for (const result of claudeToolResults) {
    if (craftCodebaseToolIds.has(result.toolUseId) && inRange(result.at, fromMs, toMs)) {
      claudeContext.push({
        host: "claude",
        at: result.at,
        kind: "tool_result",
        chars: result.chars,
        plugin: CRAFT_CODEBASE2
      });
    } else if (craftToolIds.has(result.toolUseId) && inRange(result.at, fromMs, toMs)) {
      claudeContext.push({ host: "claude", at: result.at, kind: "tool_result", chars: result.chars });
    }
  }
  const codexUsage2 = [];
  const codexInstructions = [];
  for (const root of roots.codex) {
    for (const path10 of await collectJsonlFiles(root, unavailable, "codex")) {
      const lines = await readLines(path10, unavailable, "codex", fromMs);
      if (!lines) continue;
      const parsed = parseCodexLines(lines);
      for (const block of parsed.usage) if (inRange(block.at, fromMs, toMs)) codexUsage2.push(block);
      for (const instruction of parsed.instructions) {
        if (inRange(instruction.at, fromMs, toMs)) codexInstructions.push(instruction);
      }
    }
  }
  return {
    claude: { usage: claudeUsage2, contextCosts: claudeContext, toolResults: claudeToolResults, instructions: claudeInstructions },
    codex: { usage: codexUsage2, instructions: codexInstructions },
    unavailable
  };
}

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
function resolveAntigravityLogRoots(env = process.env) {
  if (env.ANTIGRAVITY_DATA_DIR) {
    return [join2(env.ANTIGRAVITY_DATA_DIR, "brain")];
  }
  const gemini = join2(homedir2(), ".gemini");
  return [
    join2(gemini, "antigravity-cli", "brain"),
    join2(gemini, "antigravity", "brain"),
    join2(gemini, "antigravity-ide", "brain")
  ];
}
function detectPluginBucket(obj) {
  const structuredParts = [];
  for (const key of ["tool_name", "toolName", "name", "plugin", "skill", "server", "command", "cmd", "path"]) {
    const val = obj[key];
    if (typeof val === "string" && val) structuredParts.push(val);
  }
  for (const nestedKey of ["tool_call", "toolCall", "tool_input", "args", "metadata"]) {
    const nested = obj[nestedKey];
    if (nested && typeof nested === "object") structuredParts.push(JSON.stringify(nested));
  }
  const structured = structuredParts.join(" ");
  if (/\bcraft-cb(?:\.mjs)?\b|craft_codebase|craft-codebase/iu.test(structured)) return "craft-codebase";
  if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff|clarify)(?:\.mjs)?\b|craft-super-code/iu.test(structured)) return "craft-super-code";
  if (/\bcraft-ctx(?:\.mjs)?\b|craft_context|craft-context/iu.test(structured)) return "craft-context";
  const content = typeof obj.content === "string" ? obj.content : "";
  if (content) {
    if (/\bcraft-cb(?:\.mjs)?\b/iu.test(content)) return "craft-codebase";
    if (/\bcraft-(?:verify|review|classify|delivery|worktree|security|coverage|handoff)(?:\.mjs)?\b/iu.test(content)) return "craft-super-code";
    if (/\bcraft-ctx(?:\.mjs)?\b/iu.test(content)) return "craft-context";
  }
  return null;
}
function asNum(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
}
function extractUsage(raw) {
  const nested = raw.usage && typeof raw.usage === "object" ? raw.usage : raw.usageMetadata;
  const src = nested && typeof nested === "object" ? nested : raw;
  const inputTokens = asNum(src.input_tokens ?? src.promptTokenCount);
  const outputTokens = asNum(src.output_tokens ?? src.candidatesTokenCount);
  const cacheReadTokens = asNum(src.cache_read_tokens ?? src.cachedContentTokenCount ?? src.cache_read_input_tokens);
  const cacheWriteTokens = asNum(src.cache_write_tokens ?? src.cache_creation_input_tokens);
  const reasoningTokens = asNum(src.reasoning_tokens ?? src.thoughtsTokenCount);
  const usage = {
    ...inputTokens !== void 0 ? { input_tokens: inputTokens } : {},
    ...outputTokens !== void 0 ? { output_tokens: outputTokens } : {},
    ...cacheReadTokens !== void 0 ? { cache_read_tokens: cacheReadTokens } : {},
    ...cacheWriteTokens !== void 0 ? { cache_write_tokens: cacheWriteTokens } : {},
    ...reasoningTokens !== void 0 ? { reasoning_tokens: reasoningTokens } : {}
  };
  return Object.keys(usage).length > 0 ? usage : null;
}
function parseAntigravityLines(lines, conversationId = "", fallbackAt = (/* @__PURE__ */ new Date(0)).toISOString()) {
  const usageById = /* @__PURE__ */ new Map();
  const contextCosts = [];
  const instructions = [];
  const idPrefix = conversationId ? `agy-${conversationId}` : "agy";
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]?.trim();
    if (!rawLine) continue;
    let obj;
    try {
      const parsed = JSON.parse(rawLine);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      obj = parsed;
    } catch {
      continue;
    }
    const at = typeof obj.created_at === "string" ? obj.created_at : typeof obj.timestamp === "string" ? obj.timestamp : typeof obj.at === "string" ? obj.at : fallbackAt;
    const bucket = detectPluginBucket(obj);
    if (obj.type === "instruction" && typeof obj.path === "string") {
      const chars = asNum(obj.chars) ?? (typeof obj.content === "string" ? obj.content.length : 0);
      instructions.push({
        host: "antigravity",
        at,
        path: obj.path,
        kind: typeof obj.kind === "string" ? obj.kind : "Skills",
        chars
      });
      continue;
    }
    if ((obj.type === "tool_result" || obj.type === "command_result" || obj.type === "GENERIC") && bucket && !extractUsage(obj)) {
      const output = typeof obj.output === "string" ? obj.output : typeof obj.content === "string" ? obj.content : "";
      const chars = asNum(obj.chars) ?? output.length;
      if (chars > 0) {
        contextCosts.push({ host: "antigravity", at, kind: "tool_result", chars, plugin: bucket });
      }
      continue;
    }
    const usage = extractUsage(obj);
    if (usage) {
      const stepIdx = typeof obj.step_index === "number" ? obj.step_index : i;
      const id = typeof obj.id === "string" ? obj.id : typeof obj.response_id === "string" ? obj.response_id : `${idPrefix}-${stepIdx}`;
      const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : "(unknown)";
      if (!usageById.has(id)) {
        usageById.set(id, {
          host: "antigravity",
          id,
          at,
          model,
          usage,
          ...taskMetadata(obj),
          ...bucket ? { plugin: bucket, plugins: [bucket] } : {}
        });
      }
    }
  }
  return {
    usage: [...usageById.values()],
    contextCosts,
    instructions
  };
}
async function readAntigravityLogs(roots, range) {
  const fromMs = range?.from ? Date.parse(range.from) : void 0;
  const allUsage = [];
  const allCosts = [];
  const allInstructions = [];
  const unavailable = [];
  for (const root of roots) {
    let entries;
    try {
      entries = await readdir2(root);
    } catch (error) {
      unavailable.push({ host: "antigravity", path: root, reason: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const convId of entries) {
      const logPath = join2(root, convId, ".system_generated", "logs", "transcript.jsonl");
      try {
        const st = await stat2(logPath);
        if (fromMs !== void 0 && Number.isFinite(fromMs)) {
          if (st.isFile() && st.mtimeMs < fromMs - 864e5) continue;
        }
        const content = await readFile2(logPath, "utf8");
        const parsed = parseAntigravityLines(content.split(/\r?\n/u), convId, new Date(st.mtimeMs).toISOString());
        allUsage.push(...parsed.usage);
        allCosts.push(...parsed.contextCosts);
        allInstructions.push(...parsed.instructions);
      } catch {
      }
    }
  }
  return {
    parsed: { usage: allUsage, contextCosts: allCosts, instructions: allInstructions },
    unavailable
  };
}

// craft-usage/latest.ts
function inspect(file, project) {
  const fd = fs3.openSync(file, "r");
  try {
    const { size, mtimeMs } = fs3.fstatSync(fd);
    const chunk = 65536;
    const offsets = size > chunk ? [0, Math.max(chunk, size - chunk)] : [0];
    let valid2 = false, matched = !project, time = 0;
    for (const pos of offsets) {
      const buf = Buffer.alloc(chunk);
      const lines = buf.toString("utf8", 0, fs3.readSync(fd, buf, 0, chunk, pos)).split("\n");
      for (const line of lines) {
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (!obj || !(obj.type || obj.message || obj.stepType)) continue;
        valid2 = true;
        const cwd = obj.cwd ?? obj.payload?.cwd;
        if (project && typeof cwd === "string" && path3.resolve(project) === path3.resolve(cwd)) matched = true;
        const timestamp = obj.timestamp ?? obj.createdAt;
        const t = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
        if (Number.isFinite(t)) time = Math.max(time, t);
      }
    }
    if (valid2 && matched) return { file, time: time || mtimeMs, source: time ? "event" : "mtime" };
  } finally {
    fs3.closeSync(fd);
  }
}
function findLatestSessionFile(host, env = process.env, project) {
  const roots = { ...resolveHostLogRoots(env), antigravity: resolveAntigravityLogRoots(env) };
  let latest;
  for (const [name, dirs] of Object.entries(roots)) {
    if (host !== "all" && host !== name) continue;
    const stack = [...dirs];
    while (stack.length) {
      const dir = stack.pop();
      if (!fs3.existsSync(dir)) continue;
      for (const item of fs3.readdirSync(dir, { withFileTypes: true })) {
        const file = path3.join(dir, item.name);
        if (item.isDirectory()) stack.push(file);
        if (!item.isFile() || !item.name.endsWith(".jsonl") || name === "antigravity" && item.name !== "transcript.jsonl") continue;
        const candidate = inspect(file, project);
        if (candidate && (!latest || candidate.time > latest.time)) latest = candidate;
      }
    }
  }
  return latest;
}

// craft-usage/cli.ts
import fs9 from "node:fs";
import path9 from "node:path";
import { fileURLToPath } from "node:url";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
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
  if (!path4.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat3 = fs4.lstatSync(file);
  if (!stat3.isFile() || stat3.size > limit)
    throw new Error("Unsupported file");
  return fs4.readFileSync(file, "utf8");
}
function replacement(file, role, task, now) {
  if (file === false)
    return { source: "disabled" };
  try {
    if (typeof file !== "string")
      throw new Error("Invalid provider");
    const data = JSON.parse(read(file, 16384));
    const age = now - Date.parse(data.at);
    if (data.schema !== "craft.observation.v1" || data.role !== role || data.task_hash !== task || !(age >= 0 && age <= day) || !data.counts || typeof data.counts !== "object")
      throw new Error("Invalid snapshot");
    const entries = Object.entries(data.counts);
    if (!entries.length || entries.some(([key, n]) => !fields[role].includes(key) || !valid(n)))
      throw new Error("Invalid counts");
    return { source: "external", counts: Object.fromEntries(entries) };
  } catch {
    return { source: "unavailable" };
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path4.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}
function collectSignals(root, taskId, dirs, providers, now, usage, group, recentExpansionsOnly = false) {
  const task = taskHash(root, taskId, group);
  const seen = /* @__PURE__ */ new Map();
  const signals = {};
  const summary = { task_hash: task, advisory: true, windowDays: recentExpansionsOnly ? 1 : 7, incomplete: false, signals };
  let config;
  try {
    config = JSON.parse(providers);
    if (!config || typeof config !== "object" || Array.isArray(config))
      throw new Error("Invalid selection");
  } catch {
    config = Object.fromEntries(Object.keys(fields).map((key) => [key, null]));
    summary.incomplete = true;
  }
  for (const role of Object.keys(fields)) {
    if (recentExpansionsOnly && Object.hasOwn(config, role)) {
      signals[role] = { source: "disabled" };
      continue;
    }
    signals[role] = Object.hasOwn(config, role) ? replacement(config[role], role, task, now) : { source: "unknown" };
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
    if (Object.hasOwn(config, role) || !valid(n))
      return;
    const counts = signals[role].counts ?? {};
    const next = (counts[metric] ?? 0) + n;
    if (!valid(next))
      throw new Error("Overflow");
    counts[metric] = next;
    signals[role] = { source: "trace", counts };
  }
  for (const [index, dir] of dirs.entries()) {
    for (let i = 0; i <= summary.windowDays; i++) {
      const date = new Date(now - i * day).toISOString().slice(0, 10);
      const file = path4.join(dir, (index ? "trace-" : "events-") + date + ".jsonl");
      if (!fs4.existsSync(file))
        continue;
      try {
        for (const line of read(file, 1048576).split("\n")) {
          if (!line)
            continue;
          try {
            const event = JSON.parse(line);
            const m = event.metrics;
            const age = now - Date.parse(event.at);
            if (event.schema !== "craft.trace.v1" || m?.task_hash !== task || !(age >= 0 && age <= summary.windowDays * day))
              continue;
            if (typeof event.eventId === "string") {
              const key = JSON.stringify([event.plugin, event.eventId]);
              const previous = seen.get(key);
              if (previous !== void 0) {
                if (previous !== line)
                  summary.incomplete = true;
                continue;
              }
              seen.set(key, line);
            }
            if (recentExpansionsOnly) {
              if (event.plugin === "craft-context" && event.cmd === "hook-recall" && m.expansion_advice === true) {
                add("compression", "advised", 1);
              }
              if (event.plugin !== "craft-slim" || event.cmd !== "expand" || event.outcome !== "ok" || typeof event.eventId !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(event.eventId) || !valid(m.expanded_chars) || m.expanded_chars === 0)
                continue;
            }
            switch (event.plugin) {
              case "craft-context":
                if (event.cmd === "hook-recall")
                  add("recall", "displayed", m.displayed_count);
                if (event.cmd === "use")
                  add("recall", "adoptions", Number(m.adopted === true));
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
                if (event.cmd === "verify")
                  add("verification", event.outcome === "ok" ? "passes" : "failures", 1);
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
  if (Object.values(signals).some((signal) => signal.source === "unavailable"))
    summary.incomplete = true;
  return summary;
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs5 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
var CRAFT_TRACE_SCHEMA = "craft.trace.v1";
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path5.join(os2.homedir(), ".craft-traces");
  const primaryDir = path5.resolve(rawPrimary.startsWith("~/") ? path5.join(os2.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path5.join(path5.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function readTraces(options = {}) {
  const days = Math.max(1, options.days ?? 7);
  const nowMs = options.nowMs ?? Date.now();
  const sinceIso = new Date(nowMs - days * 864e5).toISOString();
  const { primaryDir, fallbackDir } = resolveTraceDirs(options);
  const dirs = fallbackDir && fallbackDir !== primaryDir ? [primaryDir, fallbackDir] : [primaryDir];
  const events = [];
  const seen = /* @__PURE__ */ new Set();
  for (const dir of dirs) {
    let files;
    try {
      files = fs5.readdirSync(dir).filter((name) => /^(?:events|trace)-\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name)).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      let raw;
      try {
        raw = fs5.readFileSync(path5.join(dir, file), "utf8");
      } catch {
        continue;
      }
      for (const line of raw.split(/\r?\n/u)) {
        const trimmed = line.trim();
        if (!trimmed)
          continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed.schema !== CRAFT_TRACE_SCHEMA)
            continue;
          if (parsed.at < sinceIso)
            continue;
          if (options.plugin && options.plugin !== "all" && parsed.plugin !== options.plugin)
            continue;
          if (typeof parsed.eventId === "string") {
            const key = JSON.stringify([parsed.plugin, parsed.eventId]);
            if (seen.has(key))
              continue;
            seen.add(key);
          }
          events.push(parsed);
        } catch {
        }
      }
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return events;
}
function taskSignals(root, taskId, options = {}, usage) {
  const env = options.env ?? process.env;
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot: root });
  const dirs = String(env.CRAFT_TRACE).trim().toLowerCase() === "off" ? [] : [primaryDir, fallbackDir];
  return collectSignals(root, taskId, dirs, env.CRAFT_TASK_PROVIDERS ?? "{}", Date.now(), usage, env.CRAFT_TASK_GROUP, options.recentExpansionsOnly);
}

// craft-usage/session-audit.ts
import { createHash as createHash3 } from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";
var SUBAGENT_TOOL_RE = /\b(?:spawn_agent|invoke_subagent|agent|task)\b/iu;
var TRUNCATED_RE = /Warning: truncated output|output was truncated|\[diff truncated/iu;
var HOOK_SIGNAL_RE = /\[craft-context\]|Super Code (?:stop-gate|write-guard|bash-guard)|\[craft-slim\]|PreInvocation hook|Stop hook blocked/u;
function toNum(val) {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}
function toStr(val) {
  return typeof val === "string" ? val : "";
}
function auditSessionContent(raw, fileLabel = "(memory)") {
  const lines = raw.split(/\r?\n/u).filter((l) => l.trim().length > 0);
  let host = "unknown";
  let toolCalls = 0;
  let repeatedInjections = 0;
  let repeatedCalls = 0;
  let repeatedDelegations = 0;
  let expansionRequests = 0;
  let repeatedReads = 0;
  let readRequests = 0;
  const readCalls = /* @__PURE__ */ new Map();
  let repeatedSearches = 0;
  let repeatedOutputs = 0;
  let repeatedChars = 0;
  let failedOutputs = 0;
  const fingerprints = /* @__PURE__ */ new Set();
  const repeated = (category, item) => {
    const key = createHash3("sha256").update(JSON.stringify([category, item])).digest("hex");
    if (fingerprints.has(key)) return true;
    fingerprints.add(key);
    return false;
  };
  const calls = /* @__PURE__ */ new Map();
  let repeatedFailures = 0;
  let unattributedFailures = 0;
  const track = (name, input, id, agent) => {
    const reading = /^(read|read_file|readfile)$/iu.test(name);
    if (reading) readRequests++;
    if (id) {
      const fingerprint = name && input ? createHash3("sha256").update(JSON.stringify([name, input])).digest("hex") : "";
      if (calls.has(id)) readCalls.delete(id);
      else if (reading && fingerprint) readCalls.set(id, { key: fingerprint });
      unattributedFailures += calls.get(id)?.matchedFailures ?? 0;
      calls.set(id, calls.has(id) ? null : { fingerprint, agent, matchedFailures: 0 });
    }
    if (/^(?:exec_command|bash|shell|run_command)$/iu.test(name) && /\bcraft-slim(?:\.mjs)?\s+[^\n]{0,256}--expand\b/u.test(JSON.stringify(input))) expansionRequests++;
    if (name && input && repeated("call", [name, input])) {
      repeatedCalls++;
      if (agent) repeatedDelegations++;
      if (reading) repeatedReads++;
      if (/^(grep|search|glob|web_search|search_file)$/i.test(name)) repeatedSearches++;
    }
  };
  const output = (value, id, result) => {
    const call = calls.get(id);
    if (call?.agent && typeof result.adopted === "boolean") {
      if (call.decision === void 0) call.decision = result.adopted;
      else if (call.decision !== result.adopted) call.decision = null;
    }
    if (value.length > 2e3 && repeated("output", value)) {
      repeatedOutputs++;
      repeatedChars += value.length;
    }
    const failed = result.is_error === true || /^(?:error:|exit code [1-9]|fatal:)/im.test(value);
    const reading = readCalls.get(id);
    if (reading) {
      if (reading.digest || failed || !value || TRUNCATED_RE.test(value)) readCalls.delete(id);
      else {
        reading.bytes = Buffer.byteLength(value);
        reading.digest = createHash3("sha256").update(value).digest("hex");
      }
    }
    if (failed) {
      failedOutputs++;
      if (!call?.fingerprint || !value) unattributedFailures++;
      else {
        call.matchedFailures++;
        if (!call.failure) call.failure = createHash3("sha256").update(value).digest("hex");
      }
    }
  };
  let subagentCalls = 0;
  let compactions = 0;
  let truncatedOutputs = 0, unmarked = 0;
  let hookEvents = 0;
  let peakTokens = 0;
  let contextWindow = 2e5;
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalAllTokens = 0;
  let turnIndex = 0;
  let prevTurnHitRate = null;
  const cacheBreaks = [];
  const promptBuckets = [];
  const subagentTypes = {};
  let lastSubagentType = null;
  const recordTurnUsage = (uncachedInput, cachedInput, totalTurnTokens) => {
    turnIndex += 1;
    totalAllTokens += totalTurnTokens;
    const denom = uncachedInput + cachedInput;
    if (denom >= 2e3) {
      const hitPct = Number((cachedInput / denom * 100).toFixed(1));
      if (prevTurnHitRate !== null && prevTurnHitRate >= 70 && hitPct < prevTurnHitRate - 25) {
        cacheBreaks.push({
          turnIndex,
          hitRatePct: hitPct,
          previousHitRatePct: prevTurnHitRate,
          uncachedInputTokens: uncachedInput
        });
      }
      prevTurnHitRate = hitPct;
    }
    if (promptBuckets.length === 0) {
      promptBuckets.push({ promptIndex: 1, preview: "(initial turn)", totalTokens: 0 });
    }
    promptBuckets[promptBuckets.length - 1].totalTokens += totalTurnTokens;
    if (lastSubagentType && subagentTypes[lastSubagentType]) {
      subagentTypes[lastSubagentType].tokens += totalTurnTokens;
      lastSubagentType = null;
    }
  };
  const trackSubagentType = (rawName, extra) => {
    const key = (extra || rawName || "subagent").slice(0, 60);
    if (!subagentTypes[key]) subagentTypes[key] = { calls: 0, tokens: 0 };
    subagentTypes[key].calls += 1;
    lastSubagentType = key;
  };
  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    const injection = toStr(obj.additionalContext) || toStr(obj.hookSpecificOutput?.additionalContext);
    if (injection && repeated("injection", injection)) repeatedInjections++;
    const type = toStr(obj.type);
    const payload = obj.payload && typeof obj.payload === "object" ? obj.payload : null;
    const payloadType = toStr(payload?.type);
    if (host === "unknown") {
      if (type === "session_meta" || type === "token_usage_record" || payloadType === "token_count") host = "codex";
      else if (type === "PLANNER_RESPONSE" || type === "USER_INPUT") host = "antigravity";
      else if (obj.message && typeof obj.message === "object") host = "claude";
    }
    if (type === "USER_INPUT" || type === "user" && typeof obj.content === "string" || obj.message && typeof obj.message === "object" && obj.message.role === "user") {
      const msgObj = obj.message && typeof obj.message === "object" ? obj.message : null;
      const userText = toStr(obj.text) || toStr(obj.content) || (typeof msgObj?.content === "string" ? msgObj.content : "");
      if (userText.trim()) {
        promptBuckets.push({
          promptIndex: promptBuckets.length + 1,
          preview: "[prompt " + userText.length + " chars]",
          totalTokens: 0
        });
      }
    }
    if (type === "compacted" || toStr(obj.content).includes("<CONTEXT_SUMMARY>")) {
      compactions += 1;
    }
    if (payloadType === "token_count" && payload?.info && typeof payload.info === "object") {
      const info = payload.info;
      const last = info.last_token_usage && typeof info.last_token_usage === "object" ? info.last_token_usage : {};
      const tot = toNum(last.total_tokens);
      const inp = toNum(last.input_tokens);
      const cached = toNum(last.cached_input_tokens);
      if (tot > peakTokens) peakTokens = tot;
      const win = toNum(info.model_context_window);
      if (win > 0) contextWindow = win;
      const uncached = Math.max(0, inp - cached);
      totalInput += uncached;
      totalCacheRead += cached;
      recordTurnUsage(uncached, cached, tot);
    } else if (typeof obj.input_tokens === "number" || typeof obj.cache_read_tokens === "number") {
      const inp = toNum(obj.input_tokens);
      const cached = toNum(obj.cache_read_tokens);
      const tot = inp + cached + toNum(obj.output_tokens);
      if (tot > peakTokens) peakTokens = tot;
      totalInput += inp;
      totalCacheRead += cached;
      recordTurnUsage(inp, cached, tot);
    } else if (obj.message && typeof obj.message === "object") {
      const msg = obj.message;
      const usage = msg.usage && typeof msg.usage === "object" ? msg.usage : null;
      if (usage) {
        const inp = toNum(usage.input_tokens) + toNum(usage.cache_creation_input_tokens);
        const cached = toNum(usage.cache_read_input_tokens);
        const tot = inp + cached + toNum(usage.output_tokens);
        if (tot > peakTokens) peakTokens = tot;
        totalInput += inp;
        totalCacheRead += cached;
        recordTurnUsage(inp, cached, tot);
      }
    }
    if (payloadType === "function_call" || payloadType === "custom_tool_call") {
      toolCalls += 1;
      const toolName = toStr(payload?.name);
      const bodyStr = toStr(payload?.input) || toStr(payload?.arguments);
      const agent = SUBAGENT_TOOL_RE.test(toolName) || /spawn_agent\(/u.test(bodyStr);
      track(toolName, bodyStr, toStr(payload.call_id), agent);
      if (agent) {
        subagentCalls += 1;
        trackSubagentType(toolName);
      }
    } else if (Array.isArray(obj.tool_calls)) {
      for (const tc of obj.tool_calls) {
        toolCalls += 1;
        const name = toStr(tc?.name);
        track(name, tc?.args, toStr(tc?.id), SUBAGENT_TOOL_RE.test(name));
        if (SUBAGENT_TOOL_RE.test(name)) {
          subagentCalls += 1;
          const args = tc?.args && typeof tc.args === "object" ? tc.args : null;
          trackSubagentType(name, toStr(args?.TypeName) || toStr(args?.subagent_type));
        }
      }
    } else if (obj.message && typeof obj.message === "object") {
      const content = obj.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === "tool_result") output(toStr(block.content), toStr(block.tool_use_id), block);
          if (block?.type === "tool_use") {
            toolCalls += 1;
            const name = toStr(block.name);
            track(name, block.input, toStr(block.id), SUBAGENT_TOOL_RE.test(name));
            if (SUBAGENT_TOOL_RE.test(name)) {
              subagentCalls += 1;
              const inp = block.input && typeof block.input === "object" ? block.input : null;
              trackSubagentType(name, toStr(inp?.subagent_type) || toStr(inp?.TypeName));
            }
          }
        }
      }
    }
    const rawText = toStr(obj.content) || (payloadType.endsWith("_output") ? toStr(payload?.output) : "");
    if (payloadType.endsWith("_output")) output(rawText, toStr(payload.call_id), payload);
    else if (type === "TOOL_RESULT") output(rawText, toStr(obj.tool_call_id), obj);
    if (rawText) {
      if (TRUNCATED_RE.test(rawText)) {
        truncatedOutputs++;
        if (!rawText.includes("[craft-slim]")) unmarked++;
      }
      if (HOOK_SIGNAL_RE.test(rawText)) hookEvents += 1;
    }
  }
  const peakUsagePct = Math.round(peakTokens / contextWindow * 100);
  const cacheDenom = totalInput + totalCacheRead;
  const cacheHitRatePct = cacheDenom > 0 ? Number((totalCacheRead / cacheDenom * 100).toFixed(1)) : 0;
  let subagentVerdict = "BALANCED";
  if (subagentCalls === 0 && (toolCalls >= 60 || compactions > 0 || peakUsagePct >= 75)) {
    subagentVerdict = "UNDERUSED";
  } else if (subagentCalls >= 4 && toolCalls <= 15) {
    subagentVerdict = "OVERUSED";
  }
  const topPrompts = promptBuckets.filter((b) => b.totalTokens > 0).map((b) => ({
    promptIndex: b.promptIndex,
    preview: b.preview,
    totalTokens: b.totalTokens,
    pctOfSession: totalAllTokens > 0 ? Number((b.totalTokens / totalAllTokens * 100).toFixed(1)) : 0
  })).sort((a, b) => b.totalTokens - a.totalTokens).slice(0, 10);
  const subagentResults = { adopted: 0, unused: 0, unknown: subagentCalls };
  for (const call of calls.values()) {
    if (call?.failure && repeated("failure", [call.fingerprint, call.failure])) repeatedFailures++;
    if (typeof call?.decision === "boolean") {
      subagentResults[call.decision ? "adopted" : "unused"]++;
      subagentResults.unknown--;
    }
  }
  const lastRead = /* @__PURE__ */ new Map();
  let measured = 0;
  let bytes = 0;
  let unchangedBytes = 0;
  for (const read2 of readCalls.values()) {
    if (!read2.digest) continue;
    measured++;
    bytes += read2.bytes;
    if (lastRead.get(read2.key) === read2.digest) unchangedBytes += read2.bytes;
    lastRead.set(read2.key, read2.digest);
  }
  const readEvidence = {
    requests: readRequests,
    measured,
    bytes,
    unchangedBytes,
    rate: measured === readRequests && bytes > 0 ? unchangedBytes / bytes : null
  };
  const recommendations = [];
  if (repeatedDelegations) recommendations.push(`${repeatedDelegations} repeated delegation requests. Compare the earlier agent evidence before dispatch.`);
  if (expansionRequests > 1) recommendations.push(`${expansionRequests} Slim expansion requests. Check omitted evidence and widen the initial selection.`);
  if (repeatedFailures) recommendations.push(repeatedFailures + " identical failed retries. Check prerequisites before retrying.");
  if (subagentResults.unused) recommendations.push(subagentResults.unused + " explicitly unused agent results. Review delegation scope.");
  if (repeatedInjections) recommendations.push(repeatedInjections + " repeated context injections. Check duplicate hooks.");
  if (repeatedCalls) recommendations.push(repeatedCalls + " identical requests including " + repeatedReads + " reads and " + repeatedSearches + " searches. Check changes before repeating.");
  if (repeatedOutputs) recommendations.push(repeatedChars + " repeated output characters. Reuse the earlier evidence or expand only changed lines.");
  if (failedOutputs > 1) recommendations.push(failedOutputs + " possible failures. Compare failure signatures before retrying.");
  if (unmarked) recommendations.push(`${unmarked} truncated outputs without [craft-slim] marker. Check hook activity.`);
  if (cacheDenom > 0 && cacheHitRatePct < 20) recommendations.push("Cache hit rate below 20%. Check prompt stability.");
  if (peakUsagePct >= 75 || compactions > 0) {
    recommendations.push(`Context peaked at ${peakUsagePct}% (${compactions} compactions): trigger craft-handoff.mjs rollover at 75% to avoid compaction dilution.`);
  }
  if (cacheDenom >= 5e3 && cacheHitRatePct < 85) {
    recommendations.push(`Low prompt cache hit rate (${cacheHitRatePct}%, ${cacheBreaks.length} cache breaks): avoid mutating historical turns or prefix prompts mid-session.`);
  }
  if (subagentVerdict === "UNDERUSED") {
    recommendations.push("Subagents UNDERUSED (0 calls on heavy session): delegate noisy multi-repo exploration and independent Verifier review to read-only subagents.");
  } else if (subagentVerdict === "OVERUSED") {
    recommendations.push("Subagents OVERUSED on a small task: keep simple single-repo work in the main loop to save 3-10x tokens.");
  }
  for (const [sType, stats] of Object.entries(subagentTypes)) {
    if (stats.calls > 0 && stats.tokens / stats.calls > 1e6) {
      recommendations.push(`Expensive subagent type "${sType}" averaged ${Math.round(stats.tokens / stats.calls)} tokens/call: narrow its prompt & file scope.`);
    }
  }
  if (truncatedOutputs >= 5) {
    recommendations.push(`${truncatedOutputs} truncated tool outputs detected: enable craft-slim and prefer craft-cb outline/read for large files.`);
  }
  if (host === "codex" && hookEvents === 0 && toolCalls >= 10) {
    recommendations.push("0 Craft hook signals detected in Codex: run /hooks inside Codex to trust installed plugin hooks.");
  }
  return {
    file: fileLabel,
    host,
    lines: lines.length,
    toolCalls,
    repeatedInjections,
    repeatedCalls,
    repeatedReads,
    readEvidence,
    repeatedDelegations,
    expansionRequests,
    repeatedSearches,
    repeatedOutputs,
    repeatedChars,
    failedOutputs,
    repeatedFailures,
    unattributedFailures,
    subagentResults,
    subagentCalls,
    compactions,
    truncatedOutputs,
    hookEvents,
    peakTokens,
    contextWindow,
    peakUsagePct,
    cacheHitRatePct,
    cacheBreaks: cacheBreaks.slice(0, 100),
    topPrompts,
    subagentTypes,
    subagentVerdict,
    recommendations
  };
}
function auditSessionFile(filePath) {
  const abs = path6.resolve(filePath);
  const raw = fs6.readFileSync(abs, "utf8");
  return auditSessionContent(raw, abs);
}
function formatSessionAudit(report) {
  const out = [
    `SESSION AUDIT | host=${report.host} | lines=${report.lines} | tools=${report.toolCalls} | subagents=${report.subagentCalls} (${report.subagentVerdict})`,
    `READS | measured=${report.readEvidence.measured}/${report.readEvidence.requests} unchanged_bytes=${report.readEvidence.unchangedBytes} bytes=${report.readEvidence.bytes} rate=${report.readEvidence.rate ?? "unknown"}`,
    `RESULTS | repeated_failures=${report.repeatedFailures} unattributed_failures=${report.unattributedFailures} agents_adopted=${report.subagentResults.adopted} agents_unused=${report.subagentResults.unused} agents_unknown=${report.subagentResults.unknown}`,
    `CONTEXT | peak=${report.peakTokens}/${report.contextWindow} (${report.peakUsagePct}%) | compactions=${report.compactions} | cache_hit=${report.cacheHitRatePct}% | cache_breaks=${report.cacheBreaks.length} | truncated=${report.truncatedOutputs} | hooks=${report.hookEvents}`
  ];
  if (report.topPrompts.length > 0) {
    const top = report.topPrompts[0];
    out.push(`TOP_PROMPT | #${top.promptIndex} ${top.pctOfSession}% (${top.totalTokens} tok): ${top.preview}`);
  }
  for (const rec of report.recommendations) out.push(`  REC | ${rec}`);
  if (report.recommendations.length === 0) out.push("  REC | healthy session; no action needed");
  return out.join("\n");
}

// craft-usage/report.ts
var USAGE_REPORT_SCHEMA = "craft.usage-host.v1";
function recordsFromLogs(logs) {
  return [...dedupeClaude(logs.claude.usage), ...dedupeCodex(logs.codex.usage)];
}
function coverageOf(records, tzOffsetMinutes) {
  if (records.length === 0) return { from: null, to: null, requests: 0, days: 0 };
  let from = records[0].at;
  let to = records[0].at;
  const days = /* @__PURE__ */ new Set();
  for (const record of records) {
    if (record.at < from) from = record.at;
    if (record.at > to) to = record.at;
    days.add(bucketKey(record.at, tzOffsetMinutes, "day"));
  }
  return { from, to, requests: records.length, days: days.size };
}
function missingMetrics(records) {
  const counts = /* @__PURE__ */ new Map();
  for (const record of records) {
    for (const metric of METRIC_KEYS) {
      if (record.usage[metric] === void 0) {
        const key = `${record.host}:${metric}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  const missing = [];
  for (const host of ["claude", "codex"]) {
    for (const metric of METRIC_KEYS) {
      const count = counts.get(`${host}:${metric}`);
      if (count !== void 0) missing.push({ host, metric, records: count });
    }
  }
  return missing;
}
function totalTokens(rows) {
  const totals = emptyTotals();
  for (const row of rows) {
    for (const metric of METRIC_KEYS) {
      const value = row.tokens[metric];
      if (value === null) continue;
      totals[metric] = (totals[metric] ?? 0) + value;
    }
  }
  return totals;
}
function buildUsageReport(input) {
  const tz = input.tzOffsetMinutes;
  const charsPerToken = input.charsPerToken ?? 3.5;
  const host = input.host ?? "both";
  const allRecords = recordsFromLogs(input.logs);
  const records = host === "both" ? allRecords : allRecords.filter((record) => record.host === host);
  const contextCosts = [
    ...input.logs.claude.contextCosts,
    // Codex injection/tool-result events ride the instructions channel with
    // kinds "Injection"/"ToolResult"; hoist them into craft_context here.
    ...input.logs.codex.instructions.filter((instruction) => instruction.kind === "ToolResult" || instruction.kind === "Injection").map((instruction) => ({
      host: "codex",
      at: instruction.at,
      kind: instruction.kind === "ToolResult" ? "tool_result" : "injection",
      chars: instruction.chars,
      // The parser marks craft-codebase MCP results with a synthetic path;
      // keep those costs out of the legacy craft-context bucket.
      ...instruction.path === "(craft-codebase tool_result)" ? { plugin: "craft-codebase" } : {}
    }))
  ].filter((event) => host === "both" || event.host === host);
  const instructions = [
    ...input.logs.claude.instructions,
    ...input.logs.codex.instructions.filter((instruction) => instruction.kind !== "ToolResult" && instruction.kind !== "Injection")
  ].filter((instruction) => host === "both" || instruction.host === host);
  const dayOptions = { tzOffsetMinutes: tz, granularity: "day", charsPerToken };
  const hourOptions = { tzOffsetMinutes: tz, granularity: "hour", charsPerToken };
  const unavailableSources = [...input.logs.unavailable];
  return {
    schema: USAGE_REPORT_SCHEMA,
    tz_offset_minutes: tz,
    chars_per_token: charsPerToken,
    coverage: {
      claude: coverageOf(allRecords.filter((record) => record.host === "claude"), tz),
      codex: coverageOf(allRecords.filter((record) => record.host === "codex"), tz)
    },
    overview: {
      daily: aggregateOverview(records, dayOptions),
      hourly: aggregateOverview(records, hourOptions)
    },
    craft_context: {
      daily: {
        by_model: aggregateCraftContext(records, dayOptions),
        by_cost: aggregateContextCost(contextCosts, dayOptions)
      },
      hourly: {
        by_model: aggregateCraftContext(records, hourOptions),
        by_cost: aggregateContextCost(contextCosts, hourOptions)
      }
    },
    craft_codebase: {
      daily: {
        by_model: aggregateCraftCodebase(records, dayOptions),
        by_cost: aggregateCodebaseCost(contextCosts, dayOptions)
      },
      hourly: {
        by_model: aggregateCraftCodebase(records, hourOptions),
        by_cost: aggregateCodebaseCost(contextCosts, hourOptions)
      }
    },
    craft_super_code: {
      daily: { by_model: aggregateCraftSuperCode(records, dayOptions), by_cost: [] },
      hourly: { by_model: aggregateCraftSuperCode(records, hourOptions), by_cost: [] }
    },
    instructions: {
      daily: aggregateInstructions(instructions, dayOptions),
      hourly: aggregateInstructions(instructions, hourOptions)
    },
    unavailable_metrics: missingMetrics(records),
    unavailable_sources: unavailableSources
  };
}

// craft-usage/trace-report.ts
function percentile(sorted, pct) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(pct / 100 * sorted.length) - 1));
  return sorted[idx];
}
function numMetric(e, key) {
  const v = e.metrics[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function boolMetric(e, key) {
  return e.metrics[key] === true;
}
function summarizeHighlights(plugin, events) {
  if (plugin === "craft-slim") {
    const raw = events.reduce((n, e) => n + numMetric(e, "raw_chars"), 0);
    const saved = raw - events.reduce((n, e) => n + numMetric(e, "slim_chars") + numMetric(e, "expanded_chars"), 0);
    return {
      total_raw_chars: raw,
      total_saved_chars: saved,
      expansions: events.filter((e) => e.cmd === "expand").length,
      expanded_chars: events.reduce((n, e) => n + numMetric(e, "expanded_chars"), 0),
      est_saved_tokens: Math.trunc(saved / 3),
      avg_saved_pct: raw ? Number((saved * 100 / raw).toFixed(2)) : 0
    };
  }
  if (plugin === "craft-codebase") {
    const truncated = events.filter((e) => boolMetric(e, "truncated")).length;
    const escalated = events.filter((e) => boolMetric(e, "escalated_gt5")).length;
    const lspUsed = events.filter((e) => boolMetric(e, "lsp_used")).length;
    const lspFallback = events.filter((e) => boolMetric(e, "lsp_fallback")).length;
    const totalLines = events.reduce((acc, e) => acc + numMetric(e, "output_lines"), 0);
    return {
      avg_output_lines: events.length ? Number((totalLines / events.length).toFixed(1)) : 0,
      truncated,
      escalated_gt5: escalated,
      lsp_used: lspUsed,
      lsp_fallback: lspFallback
    };
  }
  if (plugin === "craft-super-code") {
    const verifies = events.filter((e) => e.cmd === "verify");
    const verifyPass = verifies.filter((e) => e.outcome === "ok").length;
    const failVerifies = verifies.filter((e) => e.outcome === "fail" || e.outcome === "tripped");
    const avgComp = failVerifies.length ? Math.round(failVerifies.reduce((acc, e) => acc + numMetric(e, "compression_pct"), 0) / failVerifies.length) : 0;
    const breakerTrips = verifies.filter((e) => boolMetric(e, "breaker_tripped")).length;
    const guardDenies = events.filter((e) => e.cmd === "bash-guard" && (e.outcome === "denied" || e.outcome === "asked")).length;
    const reviewFindings = events.filter((e) => e.cmd === "review" && e.outcome === "fail").length;
    return {
      verify_calls: verifies.length,
      verify_pass_rate: verifies.length ? `${Math.round(verifyPass / verifies.length * 100)}%` : "n/a",
      avg_dehydrate_pct: `${avgComp}%`,
      breaker_trips: breakerTrips,
      bash_guard_blocks: guardDenies,
      review_findings: reviewFindings
    };
  }
  if (plugin === "craft-context") {
    const recalls = events.filter((e) => e.cmd === "search" || e.cmd === "hook-recall");
    const recallHits = recalls.filter((e) => numMetric(e, "hit_count") > 0).length;
    const feedbacks = events.filter((e) => e.cmd === "feedback" && e.outcome !== "skipped");
    const staleDemotions = feedbacks.reduce((acc, e) => acc + numMetric(e, "demoted_stale"), 0);
    const upserts = events.filter((e) => e.cmd === "upsert" || e.cmd === "note");
    const redlineRejects = upserts.filter((e) => e.outcome === "denied").length;
    const dupBlocks = upserts.filter((e) => e.outcome === "duplicate").length;
    const conflicts = upserts.reduce((acc, e) => acc + numMetric(e, "conflict_count"), 0);
    return {
      recalls: recalls.length,
      adoptions: events.filter((e) => e.cmd === "use" && e.outcome === "ok").length,
      effective: feedbacks.filter((e) => e.metrics.feedback_outcome === "hit" && e.outcome === "ok").length,
      misleading: feedbacks.filter((e) => e.metrics.feedback_outcome === "misleading").length,
      unknown: feedbacks.filter((e) => e.metrics.feedback_outcome === "unknown").length,
      recall_hit_rate: recalls.length ? `${Math.round(recallHits / recalls.length * 100)}%` : "n/a",
      feedbacks: feedbacks.length,
      feedback_closure_rate: recallHits ? `${Math.min(100, Math.round(feedbacks.length / recallHits * 100))}%` : "n/a",
      stale_demotions: staleDemotions,
      redline_rejects: redlineRejects,
      dup_blocks: dupBlocks,
      conflict_warnings: conflicts
    };
  }
  if (plugin === "craft-datasec") {
    const denied = events.filter((e) => e.outcome === "denied").length;
    const asked = events.filter((e) => e.outcome === "asked").length;
    const redacted = events.filter((e) => e.metrics.decision === "redacted").length;
    const allowed = events.filter((e) => e.metrics.decision === "allow").length;
    const errors = events.filter((e) => e.outcome === "error").length;
    return { denied, asked, redacted, allowed, errors };
  }
  return {};
}
function expansionAdvice(expansions, expandedChars) {
  if (expansions === void 0 || expansions < 2) return void 0;
  return { advisory: true, strategy: "retain_more_context", expansions, expandedChars: expandedChars ?? null };
}
function summarizeTasks(events) {
  const groups = /* @__PURE__ */ new Map();
  for (const event of events) {
    const key = event.metrics.task_hash;
    if (typeof key !== "string" || !/^[a-f0-9]{24}$/.test(key)) continue;
    const group = groups.get(key) ?? [];
    group.push(event);
    groups.set(key, group);
  }
  return Array.from(groups, ([task_hash, group]) => {
    const slim = group.filter((e) => String(e.plugin) === "craft-slim");
    const sum = (key, rows = group) => rows.length && rows.every((e) => Number.isFinite(e.metrics[key]) && numMetric(e, key) >= 0) ? rows.reduce((n, e) => n + numMetric(e, key), 0) : null;
    const sumPresent = (key, rows = group) => {
      const matched = rows.filter((e) => e.metrics[key] !== void 0);
      return matched.length && matched.every((e) => Number.isFinite(e.metrics[key]) && numMetric(e, key) >= 0) ? matched.reduce((n, e) => n + numMetric(e, key), 0) : null;
    };
    const compressed = slim.filter((e) => e.cmd !== "expand");
    const expanded = slim.filter((e) => e.cmd === "expand");
    const raw = sum("raw_chars", compressed);
    const output = sum("slim_chars", compressed);
    const reread = expanded.length ? sum("expanded_chars", expanded) : 0;
    const saved = raw === null || output === null || reread === null ? null : raw - output - reread;
    return {
      optimization: expansionAdvice(expanded.length, reread),
      task_hash,
      calls: group.length,
      duration_ms: group.reduce((n, e) => n + e.duration_ms, 0),
      net_saved_chars: saved,
      estimated_saved_tokens: saved === null ? null : Math.trunc(saved / 3),
      measured_tokens: sumPresent("measured_tokens"),
      retries: sumPresent("retries"),
      cost_usd: sumPresent("cost_usd")
    };
  });
}
function buildTraceHealthReport(options = {}) {
  const days = Math.max(1, options.days ?? 7);
  const rawEvents = readTraces({
    days,
    plugin: options.plugin === "craft-slim" ? "all" : options.plugin ?? "all",
    repoRoot: options.repoRoot,
    traceDir: options.traceDir,
    nowMs: options.nowMs
  });
  const events = options.plugin === "craft-slim" ? rawEvents.filter((e) => String(e.plugin) === "craft-slim") : rawEvents;
  const byPlugin = /* @__PURE__ */ new Map();
  for (const e of events) {
    const list = byPlugin.get(e.plugin) ?? [];
    list.push(e);
    byPlugin.set(e.plugin, list);
  }
  const plugins = [];
  for (const [plugin, list] of [...byPlugin.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const durations = list.map((e) => e.duration_ms).sort((a, b) => a - b);
    const outcomes2 = {};
    for (const e of list) outcomes2[e.outcome] = (outcomes2[e.outcome] ?? 0) + 1;
    plugins.push({
      plugin,
      calls: list.length,
      p50_ms: percentile(durations, 50),
      p95_ms: percentile(durations, 95),
      outcomes: outcomes2,
      highlights: summarizeHighlights(plugin, list)
    });
  }
  return { days, total_events: events.length, plugins, tasks: summarizeTasks(events) };
}
function formatTraceHealthReport(report) {
  const lines = [`craft-usage trace (${report.days}d, events=${report.total_events})`];
  if (report.plugins.length === 0) {
    lines.push("(no trace events recorded yet)");
    return lines.join("\n");
  }
  for (const p of report.plugins) {
    const hl = Object.entries(p.highlights).map(([k, v]) => `${k}=${v}`).join(" ");
    lines.push(`${p.plugin} | calls=${p.calls} p50=${p.p50_ms}ms p95=${p.p95_ms}ms | ${hl}`);
  }
  for (const task of report.tasks) {
    lines.push(Object.entries(task).map(([k, v]) => k + "=" + (v ?? "unknown")).join(" "));
  }
  return lines.join("\n");
}

// craft-usage/git-receipt.ts
import { spawnSync } from "node:child_process";
import fs7 from "node:fs";
import path7 from "node:path";
function runGit(repoRoot, args) {
  const res = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 5e3,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  });
  return {
    ok: !res.error && res.status === 0,
    stdout: res.stdout || "",
    stderr: res.stderr || res.error?.message || ""
  };
}
function sanitizeRepoLabel(rawPath) {
  const base = path7.basename(path7.resolve(rawPath)) || "workspace";
  return base.replace(/[\r\n\t<>`]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 80) || "workspace";
}
function collectGitReceipt(repoRoot, options) {
  const absRoot = path7.resolve(repoRoot);
  const repoLabel = sanitizeRepoLabel(absRoot);
  const footnotes = [
    "commitsWithOurWork \u6309\u63D0\u4EA4 SHA \u53BB\u91CD\uFF1B\u8DE8 worktree \u6216\u8DE8\u9879\u76EE\u7684 session/activeDays \u4E0D\u53EF\u76F4\u63A5\u9010\u884C\u76F8\u52A0\u3002",
    "\u4EC5\u7EDF\u8BA1\u672C\u5730 git \u5386\u53F2\uFF08\u96F6\u7F51\u7EDC\u8BF7\u6C42\uFF09\uFF1BgitUnavailable=true \u65F6\u4EE5 `?` \u8868\u793A\u672A\u77E5\u800C\u975E 0\u3002"
  ];
  if (!fs7.existsSync(absRoot)) {
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: false,
      gitUnavailable: true,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const probe = runGit(absRoot, ["rev-parse", "--is-inside-work-tree"]);
  if (!probe.ok) {
    const notRepo = /not a git repository/iu.test(probe.stderr);
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: false,
      gitUnavailable: !notRepo,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const author = options.author || runGit(absRoot, ["config", "user.email"]).stdout.trim() || runGit(absRoot, ["config", "user.name"]).stdout.trim();
  const sinceArg = `--since=${Math.max(1, options.days)} days ago`;
  const logArgs = ["log", sinceArg, "--name-only", "--format=@@COMMIT@@%H|%ad", "--date=short"];
  if (author) logArgs.push(`--author=${author}`);
  const logRes = runGit(absRoot, logArgs);
  if (!logRes.ok) {
    return {
      repoRoot: absRoot,
      repoLabel,
      isRepo: true,
      gitUnavailable: true,
      commitsWithOurWork: null,
      totalAuthorCommits: null,
      gitActiveDayOverlap: null,
      activeDaysInWindow: 0,
      matchedCommitShas: [],
      footnotes
    };
  }
  const touchedSet = options.touchedFiles && options.touchedFiles.length > 0 ? new Set(options.touchedFiles.map((f) => f.replace(/\\/gu, "/").replace(/^\.\//u, ""))) : null;
  const activeDateSet = options.activeDates && options.activeDates.length > 0 ? new Set(options.activeDates) : null;
  const seenAuthorShas = /* @__PURE__ */ new Set();
  const matchedShas = /* @__PURE__ */ new Set();
  const matchedDates = /* @__PURE__ */ new Set();
  let curSha = "";
  let curDate = "";
  let curFiles = [];
  const flush = () => {
    if (!curSha) return;
    seenAuthorShas.add(curSha);
    const hit = !touchedSet || curFiles.some((f) => touchedSet.has(f));
    if (hit) {
      matchedShas.add(curSha);
      if (curDate) matchedDates.add(curDate);
    }
    curSha = "";
    curDate = "";
    curFiles = [];
  };
  for (const rawLine of logRes.stdout.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("@@COMMIT@@")) {
      flush();
      const [sha, date] = line.slice("@@COMMIT@@".length).split("|");
      curSha = (sha || "").trim();
      curDate = (date || "").trim();
    } else {
      curFiles.push(line.replace(/\\/gu, "/"));
    }
  }
  flush();
  const overlap = activeDateSet ? [...matchedDates].filter((d) => activeDateSet.has(d)).length : matchedDates.size;
  return {
    repoRoot: absRoot,
    repoLabel,
    isRepo: true,
    gitUnavailable: false,
    commitsWithOurWork: matchedShas.size,
    totalAuthorCommits: seenAuthorShas.size,
    gitActiveDayOverlap: overlap,
    activeDaysInWindow: matchedDates.size,
    matchedCommitShas: [...matchedShas],
    footnotes
  };
}

// craft-usage/html-report.ts
import fs8 from "node:fs";
import path8 from "node:path";
function escapeHtml(text) {
  return String(text || "").replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
}
function safeJsonForScript(data) {
  return JSON.stringify(data).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e");
}
function renderUsageHtmlReport(options) {
  const findings = options.findings ?? [];
  const csvText = (options.csvRows ?? []).map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/gu, '""')}"`).join(",")).join("\n");
  const findingsHtml = findings.length === 0 ? '<div class="take info"><div class="fig">OK</div><div class="txt">No significant anomalies detected in this window.</div></div>' : findings.map(
    (f) => `<div class="take ${escapeHtml(f.kind)}"><div class="fig">${escapeHtml(f.figure)}</div><div class="txt">${escapeHtml(f.text)}</div></div>`
  ).join("\n");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(options.title)}</title>
<style>
  :root { --bg:#0f172a; --card:#1e293b; --fg:#e2e8f0; --muted:#94a3b8; --accent:#38bdf8; --bad:#ef4444; --good:#22c55e; --border:#334155; }
  body { margin:0; padding:24px; font:14px/1.5 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif; background:var(--bg); color:var(--fg); }
  .wrap { max-width:1080px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:22px; }
  .sub { color:var(--muted); margin-bottom:20px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-bottom:20px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:14px; }
  .take { display:flex; align-items:center; gap:12px; padding:10px 12px; border-radius:8px; margin-bottom:8px; border-left:4px solid var(--accent); background:var(--card); }
  .take.bad { border-left-color:var(--bad); }
  .take.good { border-left-color:var(--good); }
  .fig { font-weight:700; min-width:68px; font-size:15px; }
  table { width:100%; border-collapse:collapse; margin-top:12px; background:var(--card); border-radius:8px; overflow:hidden; }
  th, td { padding:8px 10px; border-bottom:1px solid var(--border); text-align:left; font-size:13px; }
  th { color:var(--muted); font-weight:600; }
  pre { background:#020617; padding:12px; border-radius:8px; overflow:auto; max-height:360px; font-size:12px; }
  button { background:var(--accent); color:#0f172a; border:none; border-radius:6px; padding:7px 12px; font-weight:600; cursor:pointer; }
  .toolbar { display:flex; justify-content:space-between; align-items:center; margin:16px 0 8px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${escapeHtml(options.title)}</h1>
  <div class="sub">${escapeHtml(options.subtitle)}</div>
  <section id="findings">
    ${findingsHtml}
  </section>
  <div class="toolbar">
    <strong>Structured Report Data</strong>
    ${csvText ? '<button id="export-csv" type="button">Export CSV</button>' : ""}
  </div>
  <div id="tables"></div>
  <details style="margin-top:16px"><summary>Raw JSON Payload</summary><pre id="raw-json"></pre></details>
</div>
<script id="report-data" type="application/json">${safeJsonForScript(options.data)}</script>
<script id="report-csv" type="text/plain">${escapeHtml(csvText)}</script>
<script>
(() => {
  const data = JSON.parse(document.getElementById("report-data").textContent || "{}");
  document.getElementById("raw-json").textContent = JSON.stringify(data, null, 2);
  const host = document.getElementById("tables");
  if (Array.isArray(data.by_model) && data.by_model.length > 0) {
    const tbl = document.createElement("table");
    const thead = document.createElement("thead");
    const hrow = document.createElement("tr");
    for (const label of ["Host", "Model", "Requests", "Input", "Output", "Cache Read", "Est USD"]) {
      const th = document.createElement("th");
      th.textContent = label;
      hrow.appendChild(th);
    }
    thead.appendChild(hrow);
    tbl.appendChild(thead);
    const tb = document.createElement("tbody");
    tbl.appendChild(tb);
    for (const r of data.by_model) {
      const tr = document.createElement("tr");
      const t = r.tokens || {};
      const cells = [r.host, r.model, r.requests, t.input_tokens ?? 0, t.output_tokens ?? 0, t.cache_read_tokens ?? 0, r.est_usd === null ? "unpriced" : "$" + Number(r.est_usd).toFixed(4)];
      for (const c of cells) { const td = document.createElement("td"); td.textContent = String(c); tr.appendChild(td); }
      tb.appendChild(tr);
    }
    host.appendChild(tbl);
  }
  const btn = document.getElementById("export-csv");
  if (btn) {
    btn.addEventListener("click", () => {
      const csv = document.getElementById("report-csv").textContent || "";
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "craft-usage-report.csv";
      a.click();
    });
  }
})();
</script>
</body>
</html>
`;
}
function writeUsageHtmlReport(outPath, html) {
  const abs = path8.resolve(outPath);
  fs8.mkdirSync(path8.dirname(abs), { recursive: true });
  fs8.writeFileSync(abs, html, "utf8");
  return abs;
}

// craft-usage/cli.ts
function summarizeByModel(groups, pricing) {
  const grouped = /* @__PURE__ */ new Map();
  for (const { host, rows } of groups) {
    for (const row of rows) {
      const key = `${host}|${row.model}`;
      let acc = grouped.get(key);
      if (!acc) {
        acc = { host, model: row.model, requests: 0, tokens: emptyTotals() };
        grouped.set(key, acc);
      }
      acc.requests += row.requests;
      for (const m of METRIC_KEYS) {
        const v = row.tokens[m];
        if (v !== null) acc.tokens[m] = (acc.tokens[m] ?? 0) + v;
      }
    }
  }
  return [...grouped.values()].map((g) => ({ ...g, est_usd: estimateCostUsd(g.model, g.tokens, pricing).usd })).sort((a, b) => (b.est_usd ?? -1) - (a.est_usd ?? -1) || (b.tokens.input_tokens ?? 0) - (a.tokens.input_tokens ?? 0));
}
function sumEstimatedUsd(rows) {
  let sum = 0;
  const unpriced = [];
  for (const r of rows) {
    if (r.est_usd === null) unpriced.push(r.model);
    else sum += r.est_usd;
  }
  return { total_est_usd: Number(sum.toFixed(4)), unpriced_models: [...new Set(unpriced)] };
}
function fmtTokens(t) {
  const parts = [
    `in=${t.input_tokens ?? 0}`,
    `out=${t.output_tokens ?? 0}`,
    `cache_r=${t.cache_read_tokens ?? 0}`
  ];
  if (t.cache_write_tokens) parts.push(`cache_w=${t.cache_write_tokens}`);
  if (t.reasoning_tokens) parts.push(`reason=${t.reasoning_tokens}`);
  return parts.join(" ");
}
async function runCraftUsage(argv, env = process.env) {
  if (argv[0] === "outcomes" || argv[0] === "billing") {
    try {
      const report = outcomes(argv.length > 1 ? argv.slice(1) : [process.cwd()]);
      return { exitCode: 0, output: JSON.stringify(argv[0] === "billing" ? billing(report) : report) };
    } catch {
      return { exitCode: 2, output: "Cannot inspect selected delivery histories" };
    }
  }
  const task = argv[0] === "task" ? argv[1] : void 0;
  if (argv[0] === "task") {
    if (!task || task.startsWith("-") || argv[2] === "--links" && !argv[3]) return { exitCode: 2, output: "Usage: task ID [--links FILE]" };
  }
  const links = task && argv[2] === "--links" ? argv[3] : void 0;
  if (task) argv = argv.slice(links ? 4 : 2);
  const periodReport = argv[0] === "report" || argv[0] === "efficiency";
  if (periodReport) argv = argv.slice(1);
  let period = "day";
  let start = "";
  let end = "";
  if (argv[0] === "diagnose") argv = ["audit", ...argv.slice(1)];
  let subcmd = "summary";
  let auditFile = "";
  let latest = false;
  let days = 7;
  let host = "all";
  let plugin = "all";
  let root;
  let traceDir;
  let htmlPath;
  let withGit = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return {
        exitCode: 0,
        output: "Usage: craft-usage [summary|trace|outcomes [DIR ...]|task ID [--links FILE]|efficiency|report [--period day|week|month --from DATE --to DATE]|diagnose|audit <session.jsonl|--latest>] [--days N] [--host all|claude|codex|antigravity] [--plugin all|craft-codebase|craft-super-code|craft-context|craft-datasec|craft-slim|craft-usage] [--root DIR] [--with-git] [--html FILE] [--json]"
      };
    } else if (arg === "summary" || arg === "trace" || arg === "audit") {
      subcmd = arg;
    } else if (arg === "--latest" && subcmd === "audit") {
      latest = true;
    } else if (periodReport && arg === "--period") {
      period = argv[++i] ?? "";
    } else if (periodReport && arg === "--from") {
      start = argv[++i] ?? "invalid";
    } else if (periodReport && arg === "--to") {
      end = argv[++i] ?? "invalid";
    } else if (arg === "--days") {
      days = Number(argv[++i]);
      if (!Number.isSafeInteger(days) || days < 1 || !Number.isFinite(new Date(Date.now() - days * 864e5).getTime())) {
        return { exitCode: 2, output: "craft-usage: --days requires a positive integer within the date range" };
      }
    } else if (arg === "--host") {
      const h = argv[++i] ?? "all";
      if (h !== "all" && h !== "claude" && h !== "codex" && h !== "antigravity") {
        return { exitCode: 2, output: `craft-usage: invalid host ${h}` };
      }
      host = h;
    } else if (arg === "--plugin") {
      const value = argv[++i];
      const supported = ["all", "craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"];
      if (!supported.includes(value)) return { exitCode: 2, output: "craft-usage: invalid --plugin" };
      plugin = value;
    } else if (arg === "--root") {
      root = argv[++i] ?? "";
    } else if (arg === "--trace-dir") {
      traceDir = argv[++i] ?? "";
    } else if (arg === "--with-git") {
      withGit = true;
    } else if (arg === "--html") {
      htmlPath = argv[++i] ?? "";
      if (!htmlPath) return { exitCode: 2, output: "craft-usage: --html requires an output path" };
    } else if (arg === "--json") {
      json = true;
    } else if (subcmd === "audit" && !arg.startsWith("-") && !auditFile) {
      auditFile = arg;
    } else {
      return { exitCode: 2, output: `craft-usage: unknown option ${arg}` };
    }
  }
  if (subcmd === "audit") {
    if (latest && auditFile) return { exitCode: 2, output: "choose --latest or a session file" };
    const selected = latest ? findLatestSessionFile(host, env, root) : void 0;
    if (selected) auditFile = selected.file;
    if (!auditFile || !fs9.existsSync(path9.resolve(auditFile))) {
      return { exitCode: 2, output: `craft-usage audit: session file not found: ${auditFile || "(missing)"}` };
    }
    const report = { ...auditSessionFile(auditFile), ...selected ? { selectedBy: selected.source } : {} };
    if (htmlPath) {
      const findings = report.recommendations.map((rec) => ({
        kind: rec.includes("healthy") ? "good" : "bad",
        figure: `${report.cacheHitRatePct}%`,
        text: rec
      }));
      writeUsageHtmlReport(
        htmlPath,
        renderUsageHtmlReport({
          title: `Craft Session Audit \u2014 ${path9.basename(report.file)}`,
          subtitle: `host=${report.host} | peak=${report.peakUsagePct}% | cache_hit=${report.cacheHitRatePct}% | cache_breaks=${report.cacheBreaks.length}`,
          data: report,
          findings
        })
      );
    }
    return { exitCode: 0, output: json ? JSON.stringify(report, null, 2) : formatSessionAudit(report) + (selected ? "\nSelected by " + selected.source : "") };
  }
  if (subcmd === "trace") {
    const report = buildTraceHealthReport({ days, plugin, repoRoot: root ?? process.cwd(), traceDir });
    return { exitCode: 0, output: json ? JSON.stringify(report, null, 2) : formatTraceHealthReport(report) };
  }
  const date = (s) => /^\d{4}-\d{2}-\d{2}$/u.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  if (!["day", "week", "month"].includes(period) || (start || end) && (!date(start) || !date(end) || start >= end)) {
    return { exitCode: 2, output: "Expected --period day|week|month and paired UTC --from YYYY-MM-DD --to YYYY-MM-DD (exclusive)" };
  }
  const from = new Date(start || Date.now() - days * 864e5).toISOString();
  const to = new Date(end || Date.now()).toISOString();
  const tzOffsetMinutes = -(/* @__PURE__ */ new Date()).getTimezoneOffset();
  const pricing = loadPricingTable(env);
  const roots = resolveHostLogRoots(env);
  const logs = host === "antigravity" ? { claude: { usage: [], contextCosts: [], toolResults: [], instructions: [] }, codex: { usage: [], instructions: [] }, unavailable: [] } : await readHostLogs(roots, { from, to });
  const agy = host === "claude" || host === "codex" ? { parsed: { usage: [], contextCosts: [], instructions: [] }, unavailable: [] } : await readAntigravityLogs(resolveAntigravityLogRoots(env), { from });
  const ccReport = buildUsageReport({
    logs,
    host: host === "claude" || host === "codex" ? host : "both",
    tzOffsetMinutes
  });
  const agyUsage = agy.parsed.usage.filter((r) => r.at >= from);
  const aggOpts = { tzOffsetMinutes, granularity: "day", charsPerToken: 3.5 };
  const allCcRecords = recordsFromLogs(logs);
  if (periodReport) {
    const records = [...allCcRecords, ...agyUsage].filter((row) => (host === "all" || row.host === host) && Date.parse(row.at) >= Date.parse(from) && Date.parse(row.at) < Date.parse(to));
    const groups = /* @__PURE__ */ new Map();
    for (const row of records) {
      const day2 = new Date(row.at);
      if (period === "week") day2.setUTCDate(day2.getUTCDate() - (day2.getUTCDay() + 6) % 7);
      const key = day2.toISOString().slice(0, period === "month" ? 7 : 10);
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    const buckets = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([bucket, rows]) => {
      const tasks = /* @__PURE__ */ new Set();
      const tokens = emptyTotals();
      const rework = emptyTotals();
      const byHost = /* @__PURE__ */ new Map();
      let unassigned = 0;
      for (const row of rows) {
        addUsage(tokens, row.usage);
        byHost.set(row.host, (byHost.get(row.host) ?? 0) + 1);
        if (!row.attribution) unassigned++;
        else {
          tasks.add(row.attribution.task);
          if (row.attribution.stage === "rework") addUsage(rework, row.usage);
        }
      }
      return {
        bucket,
        requests: rows.length,
        hosts: Object.fromEntries(byHost),
        tasks: tasks.size,
        unassigned,
        tokens,
        rework,
        attributedPct: 100 * (rows.length - unassigned) / rows.length
      };
    });
    const unavailable = logs.unavailable.length + agy.unavailable.length;
    return {
      exitCode: 0,
      output: JSON.stringify({
        from,
        to,
        period,
        host,
        unavailable,
        coverage: records.length ? "partial" : "unknown",
        buckets
      }, null, 2)
    };
  }
  if (task) {
    try {
      const records = [...allCcRecords, ...agyUsage].filter((row) => host === "all" || row.host === host);
      const result = reconcileTask(
        task,
        records,
        links ? JSON.parse(fs9.readFileSync(links, "utf8")) : [],
        pricing,
        env.CRAFT_PRICING_HISTORY,
        env.CRAFT_TASK_TOKEN_LIMIT === void 0 ? void 0 : Number(env.CRAFT_TASK_TOKEN_LIMIT)
      );
      const collaboration = taskSignals(root ?? process.cwd(), task, { env, traceDir }, result);
      return {
        exitCode: 0,
        output: JSON.stringify({
          ...result,
          collaboration,
          forecast: forecast(result.budget.observedInputOutput, env.CRAFT_TASK_PROGRESS_PCT, result.budget.tokenLimit)
        }, null, 2)
      };
    } catch {
      return { exitCode: 2, output: "Invalid, missing or conflicting request links or pricing history" };
    }
  }
  const claudeOverview = host === "codex" || host === "antigravity" ? [] : aggregateOverview(allCcRecords.filter((r) => r.host === "claude"), aggOpts);
  const codexOverview = host === "claude" || host === "antigravity" ? [] : aggregateOverview(allCcRecords.filter((r) => r.host === "codex"), aggOpts);
  const agyOverview = aggregateOverview(agyUsage, aggOpts);
  const agyContext = aggregateCraftContext(agyUsage, aggOpts);
  const agyCodebase = aggregateCraftCodebase(agyUsage, aggOpts);
  const agySuperCode = aggregateCraftSuperCode(agyUsage, aggOpts);
  const byModel = summarizeByModel(
    [
      { host: "claude", rows: claudeOverview },
      { host: "codex", rows: codexOverview },
      { host: "antigravity", rows: agyOverview }
    ],
    pricing
  );
  const costTotals = sumEstimatedUsd(byModel);
  const permissionDenied = [...logs.unavailable, ...agy.unavailable].filter((u) => /EPERM|EACCES|operation not permitted|permission denied/iu.test(u.reason));
  const gitReceipt = withGit ? collectGitReceipt(root ?? process.cwd(), { days }) : null;
  const summary = {
    days,
    host,
    estimated_usd_total: costTotals.total_est_usd,
    unpriced_models: costTotals.unpriced_models,
    by_model: byModel,
    claude_codex: {
      total: totalTokens(ccReport.overview.daily),
      craft_context: totalTokens(ccReport.craft_context.daily.by_model),
      craft_codebase: totalTokens(ccReport.craft_codebase.daily.by_model),
      craft_super_code: totalTokens(ccReport.craft_super_code.daily.by_model)
    },
    antigravity: {
      responses: agyUsage.length,
      total: totalTokens(agyOverview),
      craft_context: totalTokens(agyContext),
      craft_codebase: totalTokens(agyCodebase),
      craft_super_code: totalTokens(agySuperCode)
    },
    ...gitReceipt ? { git_receipt: gitReceipt } : {},
    ...permissionDenied.length > 0 ? { permission_denied_roots: permissionDenied.map((u) => u.path) } : {}
  };
  if (htmlPath) {
    const csvRows = [
      ["host", "model", "requests", "input_tokens", "output_tokens", "cache_read_tokens", "est_usd"],
      ...byModel.map((m) => [
        m.host,
        m.model,
        String(m.requests),
        String(m.tokens.input_tokens ?? 0),
        String(m.tokens.output_tokens ?? 0),
        String(m.tokens.cache_read_tokens ?? 0),
        m.est_usd === null ? "unpriced" : m.est_usd.toFixed(4)
      ])
    ];
    const htmlFindings = [];
    if (gitReceipt) {
      const commitLabel = gitReceipt.gitUnavailable ? "?" : gitReceipt.commitsWithOurWork === null ? "\u2013" : String(gitReceipt.commitsWithOurWork);
      htmlFindings.push({
        kind: gitReceipt.gitUnavailable ? "bad" : "good",
        figure: commitLabel,
        text: `Git receipt for ${gitReceipt.repoLabel}: ${commitLabel} commits in ${days}d window (${gitReceipt.gitActiveDayOverlap ?? "?"} active commit days).`
      });
    }
    writeUsageHtmlReport(
      htmlPath,
      renderUsageHtmlReport({
        title: `Craft Usage Report (${days}d, host=${host})`,
        subtitle: `Models=${byModel.length} | Est USD=$${summary.estimated_usd_total.toFixed(4)} | Self-contained local report (zero network calls)`,
        data: summary,
        findings: htmlFindings,
        csvRows
      })
    );
  }
  if (json) return { exitCode: 0, output: JSON.stringify(summary, null, 2) };
  const lines = [
    `craft-usage (${days}d, host=${host}, est_usd=$${summary.estimated_usd_total.toFixed(4)})`,
    `claude+codex | total: ${fmtTokens(summary.claude_codex.total)} | ctx: in=${summary.claude_codex.craft_context.input_tokens ?? 0} cb: in=${summary.claude_codex.craft_codebase.input_tokens ?? 0} sc: in=${summary.claude_codex.craft_super_code.input_tokens ?? 0}`,
    `antigravity  | responses=${summary.antigravity.responses} | total: ${fmtTokens(summary.antigravity.total)} | ctx: in=${summary.antigravity.craft_context.input_tokens ?? 0} cb: in=${summary.antigravity.craft_codebase.input_tokens ?? 0} sc: in=${summary.antigravity.craft_super_code.input_tokens ?? 0}`
  ];
  if (gitReceipt) {
    const commitDisplay = gitReceipt.gitUnavailable ? "?" : gitReceipt.commitsWithOurWork === null ? "\u2013" : String(gitReceipt.commitsWithOurWork);
    lines.push(`git_receipt  | repo=${gitReceipt.repoLabel} | commits=${commitDisplay} | active_commit_days=${gitReceipt.gitActiveDayOverlap ?? (gitReceipt.gitUnavailable ? "?" : "\u2013")}`);
  }
  if (htmlPath) {
    lines.push(`html_report  | ${path9.resolve(htmlPath)}`);
  }
  if (byModel.length > 0) {
    lines.push("by_model:");
    for (const m of byModel.slice(0, 12)) {
      const priceLabel = m.est_usd === null ? "unpriced" : `$${m.est_usd.toFixed(4)}`;
      lines.push(`  ${m.host} | ${m.model} (req=${m.requests}) | ${fmtTokens(m.tokens)} | est=${priceLabel}`);
    }
  }
  if (permissionDenied.length > 0) {
    lines.push(`note: log roots blocked by sandbox/permissions (${permissionDenied.map((u) => u.path).join(", ")})`);
  }
  return { exitCode: 0, output: lines.join("\n") };
}
var invokedDirectly = Boolean(process.argv[1]) && path9.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const res = await runCraftUsage(process.argv.slice(2));
  process.stdout.write(`${res.output}
`);
  process.exitCode = res.exitCode;
}
export {
  runCraftUsage
};
