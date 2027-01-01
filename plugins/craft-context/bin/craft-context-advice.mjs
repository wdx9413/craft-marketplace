#!/usr/bin/env node
// ../craft-common/craft-common-base/advice.mjs
function check(ok) {
  if (!ok) throw new Error("Invalid task evidence");
}
function token(value) {
  check(typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/u.test(value));
  return value;
}
function count(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function rows(value) {
  check(Array.isArray(value) && value.length <= 256);
  return value;
}
function decode(raw) {
  check(Buffer.byteLength(raw) <= 1048576);
  const data = JSON.parse(raw);
  token(data.task);
  token(data.revision);
  return data;
}
function resolveClaims({ revision, claims = [] }) {
  const byId = new Map(rows(claims).map((row) => [token(row.id), row]));
  check(byId.size === claims.length);
  const rejected = /* @__PURE__ */ new Set();
  const states = /* @__PURE__ */ new Map();
  for (const row of claims) {
    check(["fact", "hypothesis", "decision", "counterexample"].includes(row.kind));
    if (row.kind === "decision") continue;
    if (row.kind === "hypothesis") {
      states.set(row.id, "open");
      continue;
    }
    const current = row.revision === revision && row.source !== void 0;
    if (current) token(row.source);
    states.set(row.id, current ? "observed" : "stale");
    if (row.kind === "counterexample") {
      check(byId.has(row.ref) && byId.get(row.ref).kind !== "counterexample");
      if (current) rejected.add(row.ref);
    }
  }
  for (const id of rejected) states.set(id, "refuted");
  const visiting = /* @__PURE__ */ new Set();
  function resolve(id) {
    if (states.has(id)) return states.get(id);
    check(byId.has(id) && !visiting.has(id));
    visiting.add(id);
    const needs = rows(byId.get(id).needs).map(resolve);
    visiting.delete(id);
    const valid = needs.length && needs.every((state) => ["observed", "supported"].includes(state));
    states.set(id, valid ? "supported" : "reconsider");
    return states.get(id);
  }
  return claims.map(({ id, kind }) => ({ id, kind, state: resolve(id) }));
}

// craft-context/knowledge.mjs
import { createHash } from "node:crypto";
var sources = [
  "personal",
  "team",
  "project",
  "repository",
  "task",
  "branches",
  "config",
  "localConfig"
];
var kinds = ["workflow", "branch", "contract", "domain", "preference", "lesson", "constraint"];
var readable = /* @__PURE__ */ new Set([
  "trunk",
  "test",
  "staging",
  "release",
  "checks",
  "style",
  "unit",
  "integration",
  "contract",
  "manual",
  "review",
  "required",
  "optional",
  "node",
  "python",
  "go",
  "java",
  "typescript",
  "lint",
  "build",
  "format"
]);
var ageLimit = 30 * 864e5;
var hash = (text) => createHash("sha256").update(text).digest("hex");
function validText(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}
function relevant(row, source, task) {
  if (source === "task" || row.taskId !== void 0) {
    check(validText(row.taskId));
    if (row.taskId !== task.taskId) return false;
  }
  if (row.path !== void 0) {
    check(validText(row.path));
    if (!task.scopeFiles.some((file) => file === row.path || file.startsWith(`${row.path}/`))) return false;
  }
  if (row.keyword !== void 0) {
    check(validText(row.keyword));
    const text = [task.planSummary, ...task.acceptanceItems, ...task.scopeFiles].join("\n");
    if (!text.toLowerCase().includes(row.keyword.toLowerCase())) return false;
  }
  return true;
}
function normalize(row, source, index, now) {
  check(kinds.includes(row.kind) && validText(row.key) && validText(row.value));
  check(row.revoked === void 0 || typeof row.revoked === "boolean");
  const verified = count(row.verifiedAt ?? 0);
  const evidenceHash = row.evidence === void 0 ? null : hash(row.evidence);
  const expired = row.expiresAt !== void 0 && count(row.expiresAt) <= now || verified > 0 && now - verified >= ageLimit;
  const current = verified > 0 && verified <= now && validText(row.evidence);
  const entry = {
    source,
    index,
    kind: row.kind,
    keyHash: hash(row.key),
    valueHash: hash(row.value),
    evidenceHash,
    key: readable.has(row.key) ? row.key : null,
    value: readable.has(row.value) ? row.value : null,
    state: "current"
  };
  if (row.revoked) entry.state = "revoked";
  else if (expired) entry.state = "expired";
  else if (!current) entry.state = "unverified";
  return entry;
}
function govern(layers, task, now, unavailable = []) {
  count(now);
  check(layers && typeof layers === "object" && !Array.isArray(layers));
  const facts = [];
  const groups = /* @__PURE__ */ new Map();
  for (const [source, rows2] of Object.entries(layers)) {
    check(sources.includes(source));
    const batch = [];
    try {
      check(Array.isArray(rows2) && rows2.length <= 32);
      for (const [index, row] of rows2.entries()) {
        if (relevant(row, source, task)) batch.push(normalize(row, source, index, now));
      }
    } catch {
      unavailable.push(source);
      continue;
    }
    for (const fact of batch) {
      const key = fact.kind + fact.keyHash;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(fact);
      facts.push(fact);
    }
  }
  let conflicts = 0;
  for (const group of groups.values()) {
    const withdrawn = group.some((item) => item.state === "revoked");
    const live = group.filter((item) => item.state !== "expired");
    const conflict = !withdrawn && new Set(live.map((item) => item.valueHash)).size > 1;
    if (conflict) conflicts++;
    for (const item of group) {
      item.action = "revalidate";
      if (withdrawn) item.action = "withdraw";
      else if (conflict) item.action = "resolve_conflict";
      else if (!unavailable.length && item.state === "current") item.action = "consult";
      item.confidence = item.action === "consult" ? "reported" : "low";
    }
  }
  const status = facts.length ? "available" : "unknown";
  return {
    advisory: true,
    status: unavailable.length ? "partial" : status,
    facts,
    conflicts,
    unavailable,
    expired: facts.filter((item) => item.state === "expired").length,
    revoked: facts.filter((item) => item.state === "revoked").length,
    revalidate: facts.filter((item) => item.action === "revalidate").length
  };
}

// shared/goal.mjs
var actions = /* @__PURE__ */ new Map([
  ["reversible", "continue"],
  ["decision", "ask"],
  ["waiting", "wait"],
  ["uncertain", "reconcile"],
  ["blocked", "handoff"],
  ["stop", "stop"]
]);
function nextAction({ mode = "review", next, rounds, limit, stalled }, status) {
  if (mode === "review") return "report";
  if (mode !== "work" || !actions.has(next) || ![limit, rounds, stalled].every(Number.isSafeInteger) || limit < 1 || stalled < 0 || stalled > rounds) throw Error("Invalid task evidence");
  if (next === "stop") return "stop";
  if (status === "pass") return "report";
  if (rounds >= limit || stalled >= 3) return "handoff";
  return actions.get(next);
}
function assessGoal(input, { check: check2, rows: rows2, token: token2 }) {
  const { task, revision, criteria, observations = [] } = input;
  token2(task);
  token2(revision);
  const items = /* @__PURE__ */ new Map();
  for (const { id, entry, expected } of rows2(criteria)) {
    check2(!items.has(token2(id)));
    items.set(id, { entry: token2(entry), expected: token2(expected) });
  }
  check2(items.size);
  for (const row of rows2(observations)) {
    const item = items.get(row.id);
    if (!item || row.task !== task || row.revision !== revision || row.entry !== item.entry) continue;
    if (!row.source || !row.observed) continue;
    token2(row.source);
    item.matches = token2(row.observed) === item.expected && item.matches !== false;
  }
  const failed = [];
  const missing = [];
  for (const [id, item] of items) {
    if (item.matches === false) failed.push(id);
    if (item.matches === void 0) missing.push(id);
  }
  const status = failed.length ? "fail" : missing.length ? "unverified" : "pass";
  return { status, failed, missing, action: nextAction(input, status) };
}

// craft-context/advice.mjs
function advise(input) {
  if (input.kind === "goal") return assessGoal(input, { check, rows, token });
  const claims = resolveClaims(input);
  const valid = new Set(claims.filter((c) => ["supported", "observed"].includes(c.state)).map((c) => c.id));
  const candidates = /* @__PURE__ */ new Map();
  const project = token(input.project);
  for (const row of rows(input.lessons)) {
    const id = token(row.rule);
    if (row.scope === "once" || row.task === input.task) continue;
    const local = token(row.project) === project;
    if (!local && row.portable !== true) continue;
    const candidate = candidates.get(id) ?? {
      projects: /* @__PURE__ */ new Set(),
      tasks: /* @__PURE__ */ new Set(),
      failures: /* @__PURE__ */ new Set(),
      values: /* @__PURE__ */ new Set(),
      explicit: /* @__PURE__ */ new Set(),
      stale: false
    };
    candidates.set(id, candidate);
    const supported = rows(row.needs).length && row.needs.every((key) => valid.has(key));
    if (!supported) {
      candidate.stale = true;
      continue;
    }
    const value = token(row.value);
    if (row.scope === "preference") {
      if (local && row.confirmed === true) candidate.explicit.add(value);
      continue;
    }
    if (row.verified !== true) continue;
    check(typeof row.ok === "boolean");
    const task = token(row.task);
    if (!row.ok) candidate.failures.add(task);
    else {
      candidate.tasks.add(task);
      candidate.projects.add(row.project);
      candidate.values.add(value);
    }
  }
  const suggestions = [];
  for (const [rule, group] of candidates) {
    const { explicit, values, tasks, projects, failures, stale } = group;
    let action = "observe";
    if (failures.size) action = "suspend";
    else if (stale) action = "refresh";
    else if (explicit.size > 1) action = "resolve_conflict";
    else if (explicit.size) action = "preference";
    else if (values.size > 1) action = "resolve_conflict";
    else if (tasks.size >= 2 && projects.size >= 2) action = "review_transfer";
    else if (tasks.size >= 2 && projects.has(project)) action = "trial";
    const value = explicit.size ? [...explicit][0] : [...values][0];
    suggestions.push({
      rule,
      action,
      independent: tasks.size,
      value: ["preference", "trial", "review_transfer"].includes(action) ? value : void 0
    });
  }
  const result = { claims, suggestions };
  if (input.knowledge) {
    const { layers, now, scopeFiles = [], acceptanceItems = [], planSummary } = input.knowledge;
    const task = { taskId: input.task, scopeFiles, acceptanceItems, planSummary };
    result.knowledge = govern(layers, task, now);
  }
  return result;
}

// scripts/advice-cli.mjs
var timer = setTimeout(() => process.stdin.destroy(new Error("timeout")), 5e3);
try {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= 1048576);
    chunks.push(chunk);
  }
  const input = decode(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  const { task, revision } = input;
  const output = { task, revision, advisory: true, result: advise(input) };
  process.stdout.write(JSON.stringify(output));
} catch {
  process.stderr.write("Expected bounded task evidence on stdin. See references/advice.md\n");
  process.exitCode = 2;
} finally {
  clearTimeout(timer);
}
