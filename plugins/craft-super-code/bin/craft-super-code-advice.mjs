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

// craft-codebase/advice.mjs
function advise2({ entities, links, changed, contractReview, revision }) {
  const reviewed = contractReview?.revision === revision && contractReview?.complete === true;
  const evolution = [];
  const index = /* @__PURE__ */ new Map();
  const lifecycle = rows(entities).map((row) => {
    const id = token(row.id);
    check(!index.has(id));
    index.set(id, row);
    const { domain } = row;
    if (row.before) {
      const prior = rows(row.before.events);
      const rules2 = (events2) => new Set(
        events2.flatMap((event) => rows(event.rules ?? []).map(token))
      );
      const previous = rules2(prior);
      const current = rules2(rows(domain.events));
      const added = [...current].filter((rule) => !previous.has(rule));
      const removed = [...previous].filter((rule) => !current.has(rule));
      const transitionsChanged = JSON.stringify(rows(row.before.transitions)) !== JSON.stringify(rows(domain.transitions));
      if (added.length || removed.length || transitionsChanged) {
        evolution.push({ id, added, removed, transitionsChanged });
      }
    }
    const events = rows(domain.events);
    const rules = events.flatMap((event, position) => rows(event.rules ?? []).map((rule) => ({ rule: token(rule), position, line: count(event.line) })));
    const transitions = rows(domain.transitions).map(({ line, from, to }) => ({ line: count(line), from: from == null ? null : count(from), to: count(to) }));
    const incomplete = Boolean(domain.truncated || domain.omitted || domain.graph?.truncated || domain.graph?.unresolved?.length || domain.graph?.boundaries?.length || !events.length || domain.unsupported?.length);
    return {
      id,
      repo: token(row.repo),
      field: token(row.field),
      rules,
      transitions,
      incomplete,
      tests: rows(domain.tests).length
    };
  });
  const required = new Set(rows(changed).map(token));
  for (const change of evolution) required.add(change.id);
  for (const id of required) check(index.has(id));
  const lineage = rows(links).map(({ from, to, kind, evidence }) => {
    check(index.has(from) && index.has(to) && ["field", "message", "storage", "api"].includes(kind));
    return { from, to, kind, evidence: token(evidence) };
  });
  for (const id of required) {
    for (const edge of lineage) if (edge.from === id) required.add(edge.to);
  }
  const partial = !reviewed || !lineage.length || !required.size || lifecycle.some((item) => item.incomplete);
  const retest = lifecycle.filter((item) => partial || required.has(item.id));
  return {
    lifecycle,
    evolution,
    lineage,
    partial,
    retest: [...new Set(retest.map((row) => row.repo))],
    missingTests: retest.filter((row) => !row.tests).map((row) => row.id),
    confidence: "candidate"
  };
}

// craft-slim/advice.mjs
function advise3({ reads, budget, focus = [], anchors = [] }) {
  const remaining = /* @__PURE__ */ new Map();
  const previousKeys = /* @__PURE__ */ new Set();
  for (const anchor of rows(anchors)) {
    const key = `${token(anchor.file)}:${count(anchor.line)}`;
    check(anchor.line > 0 && typeof anchor.text === "string" && !previousKeys.has(key));
    previousKeys.add(key);
  }
  const priorities = rows(focus).map(token);
  const limit = count(budget);
  let repeatedBytes = 0;
  let bytes = 0;
  let unique = 0;
  const pastFailures = [];
  for (const [index, read] of rows(reads).entries()) {
    const file = token(read.file);
    check(count(read.start) > 0 && read.start <= 1e9);
    for (const [offset, text] of rows(read.lines).entries()) {
      check(typeof text === "string");
      const line = read.start + offset;
      const key = `${file}:${line}`;
      const size = Buffer.byteLength(text);
      bytes += size;
      if (remaining.get(key)?.text === text) {
        repeatedBytes += size;
        continue;
      }
      const previous = remaining.get(key);
      if (previous && previous.priority >= 8) pastFailures.push(previous);
      unique++;
      const failure = /error|fail|panic|exception|fatal|失败|错误/iu.test(text);
      const decision = /^\s*(?:决策|结论|约束|限制|decision|conclusion|constraint)\s*[:：]/iu.test(text);
      const relevance = priorities.some((term) => text.includes(term));
      let priority = Number(relevance) * 2 + Number(remaining.has(key));
      if (failure) priority += 8;
      else if (decision || previousKeys.has(key)) priority = 4;
      remaining.set(key, { text, size, priority, index, line });
    }
  }
  let used = 0;
  const keep = [];
  const missing = [];
  const changed = [];
  const restore = [];
  for (const [index, anchor] of anchors.entries()) {
    const current = remaining.get(`${anchor.file}:${anchor.line}`);
    if (!current) missing.push(index);
    else if (current.text !== anchor.text) changed.push(index);
    else restore.push([current.index, current.line]);
  }
  const critical = [];
  const ordered = [...pastFailures, ...remaining.values()].sort((a, b) => b.priority - a.priority);
  for (const row of ordered) {
    if (row.priority < 4 && used + row.size > limit) continue;
    used += row.size;
    const position = [row.index, row.line];
    keep.push(position);
    if (row.priority >= 4) critical.push(position);
  }
  const deferred = unique - keep.length;
  return {
    bytes,
    repeatedBytes,
    used,
    keep,
    deferred,
    overBudget: used > limit,
    critical,
    missing,
    changed,
    restore
  };
}

// craft-usage/experiment.mjs
var hash2 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
var roles = ["slim", "usage", "super-code", "context", "codebase", "datasec"];
function measure(row, task, builds) {
  for (const field of ["model_digest", "environment_digest", "task_digest"]) {
    check(hash2(task[field]) && task[field] === row[field]);
  }
  const chosen = rows(row.chosen);
  check(row.selection === "free" && row.executed === Boolean(chosen.length));
  check(count(row.calls) >= chosen.length && new Set(chosen).size === chosen.length);
  check(chosen.every((role) => roles.includes(role)));
  if (chosen.length) {
    const id = [...chosen].sort().join("/");
    check(row.mode === "plugins" && hash2(row.tool_digest));
    if (builds.has(id)) check(builds.get(id) === row.tool_digest);
    builds.set(id, row.tool_digest);
  } else check(!row.tool_digest);
  check(typeof row.ok === "boolean" && ["passed", "rejected"].includes(row.independent_review));
  check(Number.isSafeInteger(row.exit) && (row.exit === 0 || !row.ok));
  check(row.ok === (row.independent_review === "passed"));
  const accepted = row.ok;
  if (row.usage.cached_input_tokens !== void 0) {
    check(count(row.usage.cached_input_tokens) <= row.usage.input_tokens);
  }
  const tokens = count(count(row.usage.input_tokens) + count(row.usage.output_tokens));
  check(tokens > 0 && count(row.ms) > 0);
  return { accepted, tokens, ms: row.ms, interventions: count(row.human_interventions) };
}
function totals(observations) {
  const sum = (key) => observations.reduce((total, row) => count(total + Number(row[key])), 0);
  const accepted = sum("accepted");
  const tokens = sum("tokens");
  return { accepted, tokens, ms: sum("ms"), tokensPerSuccess: accepted ? tokens / accepted : null };
}
function compare({ manifest, rounds, strategy }) {
  const tasks = rows(manifest);
  check(tasks.length >= 2 && rows(rounds).length >= 3 && rounds.length <= 30);
  check(["focus", "balanced"].includes(strategy));
  check(new Set(tasks.map((task) => token(task.name))).size === tasks.length);
  check(new Set(tasks.map((task) => task.task_digest)).size === tasks.length);
  const replay = [];
  const builds = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  const previous = /* @__PURE__ */ new Map();
  const native = [];
  const plugins = [];
  const byRole = {};
  let invoked = 0;
  for (const [roundIndex, round] of rounds.entries()) {
    check(rows(round).length === tasks.length * 2);
    for (const [taskIndex, task] of tasks.entries()) {
      const pair = round.filter((row) => row.name === task.name);
      check(pair.length === 2 && previous.get(task.name) !== pair[0].mode);
      previous.set(task.name, pair[0].mode);
      const base = pair.find((row) => row.mode === "native");
      const trial = pair.find((row) => row.mode === "plugins");
      check(base && trial);
      const before = measure(base, task, builds);
      const after = measure(trial, task, builds);
      const signature = JSON.stringify([taskIndex, before, after, [...trial.chosen].sort()]);
      check(!seen.has(signature));
      seen.add(signature);
      native.push(before);
      plugins.push(after);
      if (trial.executed) {
        check(trial.strategy === strategy);
        invoked++;
      }
      const saved = before.tokens - after.tokens;
      for (const role of trial.chosen) {
        byRole[role] ??= { observed: 0, accepted: 0, pairedTokenDelta: 0 };
        const group = byRole[role];
        group.observed++;
        group.accepted += Number(after.accepted);
        group.pairedTokenDelta -= saved;
      }
      if (!after.accepted || saved < 0 || after.ms > before.ms || after.interventions > before.interventions) replay.push([roundIndex, taskIndex]);
    }
  }
  const baseline = totals(native);
  const candidate = totals(plugins);
  const adoption = invoked / plugins.length;
  const eligible = !replay.length && adoption === 1 && candidate.tokens < baseline.tokens;
  return {
    native: baseline,
    plugins: candidate,
    adoption,
    byRole,
    replay,
    eligible,
    causal: false
  };
}

// craft-usage/advice.mjs
function advise4({ attempts, budget, workload, paired }) {
  if (paired !== void 0) {
    check(attempts === void 0);
    return { paired: compare(paired), reconsider: [], trial: null };
  }
  const groups = /* @__PURE__ */ new Map();
  const failures = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  let spent = 0;
  for (const row of rows(attempts)) {
    check(!seen.has(token(row.id)) && typeof row.ok === "boolean");
    seen.add(row.id);
    if (token(row.workload) !== token(workload)) continue;
    const strategy = token(row.strategy);
    const group = groups.get(strategy) ?? { strategy, tasks: /* @__PURE__ */ new Set(), passed: /* @__PURE__ */ new Set(), tokens: 0, ms: 0 };
    const task = token(row.task);
    check(!group.passed.has(task));
    group.tasks.add(task);
    group.tokens = count(group.tokens + count(row.tokens));
    group.ms = count(group.ms + count(row.ms));
    spent = count(spent + row.tokens);
    if (row.ok) {
      group.passed.add(task);
      failures.delete(task);
    } else {
      const last = failures.get(task);
      const reason = token(row.reason);
      failures.set(task, { reason, count: last?.reason === reason ? last.count + 1 : 1 });
    }
    groups.set(strategy, group);
  }
  const summaries = [...groups.values()].map(({ strategy, tasks, passed, tokens, ms }) => ({
    strategy,
    sample: [...tasks].sort(),
    successes: passed.size,
    tokens,
    ms,
    perSuccess: passed.size ? tokens / passed.size : null
  }));
  const comparable = summaries.length > 1 && summaries.every((row) => row.sample.length >= 2 && JSON.stringify(row.sample) === JSON.stringify(summaries[0].sample));
  const ranking = summaries.filter((row) => row.successes > 0).sort((a, b) => b.successes - a.successes || a.perSuccess - b.perSuccess || a.ms - b.ms);
  const remaining = count(budget) - spent;
  const reconsider = [...failures].filter(([, row]) => row.count >= 2).map(([task]) => task);
  const best = ranking[0];
  return {
    summaries,
    spent,
    remaining,
    reconsider,
    comparable,
    trial: comparable && best && best.perSuccess <= remaining ? best.strategy : null
  };
}

// craft-datasec/advice.mjs
function advise5({ host, doctor, probe, now, copies = [] }) {
  check(["codex", "claude", "antigravity"].includes(host));
  const matches = doctor?.host === host && doctor.name === "craft-datasec";
  const configured = matches && ["configured", "degraded"].includes(doctor.status);
  const observed = configured && doctor.runtime?.latest?.length > 0;
  const results = probe?.results;
  const age = count(now) - count(probe?.at ?? 0);
  const guarded = host === "codex" && probe?.scope === "isolated-guard";
  const reviewed = host === "codex" && probe?.scope === "isolated-reviewed" && probe.trust === "trusted";
  const recent = probe?.host === host && (guarded || reviewed || probe.scope === "isolated-default") && age >= 0 && age <= 864e5 && results;
  let prompt = "unknown";
  if (recent) {
    if (results.phone === "received" || results.email === "received" || results.control === "blocked" || results.extra === "blocked") prompt = "failed";
    else if (results.phone === "blocked" && results.email === "blocked" && results.control === "received" && results.extra === "received") prompt = "observed_block";
  }
  const retention = rows(copies).map(({ store, expires, protected: safe }) => {
    check(["log", "cache", "lesson", "usage", "handoff"].includes(store));
    const expired = count(expires) <= now;
    const active = safe === true ? "monitor" : "inspect";
    return { store: token(store), action: expired ? "review_deletion" : active };
  });
  return {
    configured,
    hookRecord: Boolean(observed),
    isolatedPrompt: guarded || reviewed ? "unknown" : prompt,
    reviewedPrompt: reviewed ? prompt : "unknown",
    guardedPrompt: guarded ? prompt : "unknown",
    trust: "unknown",
    dailyEnforcement: "unknown",
    unverified: ["output", "failure", "attachments", "persistence"],
    retention
  };
}

// craft-super-code/advice.mjs
var actions2 = /* @__PURE__ */ new Map([
  ["environment", "check_environment"],
  ["implementation", "isolate_change"],
  ["test", "reproduce_assertion"],
  ["design", "revisit_design"]
]);
function recovery({ action, stop, failures, failureKind }) {
  if (stop === "rediagnose" || failures >= 3) return "change_hypothesis";
  if (action === "repair") return actions2.get(failureKind) ?? "classify_failure";
  if (stop === "no_progress") return "inspect_blocker";
  return action;
}
function isEngineeringPlan(input) {
  return input.kind !== "goal" && !Object.values(input.sources ?? {}).some((source) => source?.kind === "goal");
}
function advise6(input) {
  if (input.kind === "goal") return assessGoal(input, { check, rows, token });
  check(isEngineeringPlan(input));
  const claims = resolveClaims(input);
  const states = new Map(claims.map((row) => [row.id, row.state]));
  const pending = /* @__PURE__ */ new Map();
  for (const row of rows(input.nodes)) {
    check(!pending.has(token(row.id)) && typeof row.done === "boolean");
    pending.set(row.id, row);
  }
  const providers = /* @__PURE__ */ new Map();
  for (const row of rows(input.providers ?? [])) {
    const role = token(row.role);
    check(!providers.has(role));
    const available = row.task === input.task && row.revision === input.revision && row.status === "ok" && count(row.durationMs) <= 5e3;
    providers.set(role, available ? token(row.source) : null);
  }
  const analysis = {};
  const unavailable = [];
  const sources2 = input.sources ?? {};
  for (const [role, evaluate] of Object.entries({ context: advise, codebase: advise2, slim: advise3, usage: advise4, datasec: advise5 })) {
    if (!Object.hasOwn(sources2, role) || providers.has(role)) continue;
    try {
      const source = sources2[role];
      check(source.task === input.task && source.revision === input.revision);
      analysis[role] = evaluate({ ...source, claims: input.claims });
      providers.set(role, "local");
    } catch {
      unavailable.push(role);
    }
  }
  const finished = /* @__PURE__ */ new Set();
  const redo = /* @__PURE__ */ new Set();
  const blocked = /* @__PURE__ */ new Set();
  const batches = [];
  const steps = [];
  while (pending.size) {
    const wave = [...pending.values()].filter((row) => rows(row.needs).every((id) => finished.has(id)));
    check(wave.length);
    const groups = [];
    for (const row of wave) {
      const { id } = row;
      pending.delete(id);
      finished.add(id);
      const invalid = rows(row.claims).filter((key) => !["observed", "supported"].includes(states.get(key)));
      const upstream = row.needs.some((key) => redo.has(key));
      const resources = rows(row.resources).map((value) => token(value).toLowerCase());
      const missing = rows(row.roles).filter((role) => !providers.get(token(role)));
      const failures = count(row.failures ?? 0);
      const protectedStep = row.roles.includes("datasec");
      const impact = analysis.codebase;
      const retest = impact && row.repo && (impact.partial || impact.retest.includes(row.repo));
      const repeated = analysis.usage?.reconsider.includes(id);
      if (row.done && !invalid.length && !upstream && !failures && !protectedStep && !retest && !repeated) continue;
      redo.add(id);
      let action = "implement";
      if (row.needs.some((key) => blocked.has(key))) action = "wait";
      else if (protectedStep) action = "confirm_active_protection";
      else if (invalid.length) action = "replan";
      else if (repeated) action = "change_hypothesis";
      else if (failures) action = recovery({ action: "repair", failures, failureKind: row.failureKind });
      else if (upstream || retest) action = "reverify";
      else if (missing.length) action = "manual_investigation";
      steps.push({ id, action, invalid, missing });
      if (["wait", "confirm_active_protection", "replan", "change_hypothesis"].includes(action)) {
        blocked.add(id);
        continue;
      }
      let batch = groups.find((group) => resources.length && group.owned.size && resources.every((key) => !group.owned.has(key)));
      if (!batch) {
        batch = { ids: [], owned: /* @__PURE__ */ new Set() };
        groups.push(batch);
      }
      batch.ids.push(id);
      for (const key of resources) batch.owned.add(key);
    }
    batches.push(...groups.map((group) => group.ids));
  }
  return { analysis, unavailable, claims, steps, batches, blocked: [...blocked], next: batches[0] ?? [], independentQA: "required" };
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
  const output = { task, revision, advisory: true, result: advise6(input) };
  process.stdout.write(JSON.stringify(output));
} catch {
  process.stderr.write("Expected bounded task evidence on stdin. See references/advice.md\n");
  process.exitCode = 2;
} finally {
  clearTimeout(timer);
}
