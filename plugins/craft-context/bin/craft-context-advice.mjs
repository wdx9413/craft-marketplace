#!/usr/bin/env node
// ../craft-common/craft-common-base/advice.mjs
function check(ok) {
  if (!ok) throw new Error("Invalid task evidence");
}
function token(value) {
  check(typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/u.test(value));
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
