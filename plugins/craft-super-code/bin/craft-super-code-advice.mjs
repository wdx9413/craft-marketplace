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

// craft-context/advice.mjs
function advise(input) {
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
  return { claims, suggestions };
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

// craft-usage/advice.mjs
function advise4({ attempts, budget, workload }) {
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
var actions = /* @__PURE__ */ new Map([
  ["environment", "check_environment"],
  ["implementation", "isolate_change"],
  ["test", "reproduce_assertion"],
  ["design", "revisit_design"]
]);
function recovery({ action, stop, failures, failureKind }) {
  if (stop === "rediagnose" || failures >= 3) return "change_hypothesis";
  if (action === "repair") return actions.get(failureKind) ?? "classify_failure";
  if (stop === "no_progress") return "inspect_blocker";
  return action;
}
function advise6(input) {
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
  const sources = input.sources ?? {};
  for (const [role, evaluate] of Object.entries({ context: advise, codebase: advise2, slim: advise3, usage: advise4, datasec: advise5 })) {
    if (!Object.hasOwn(sources, role) || providers.has(role)) continue;
    try {
      const source = sources[role];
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
