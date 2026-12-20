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

// craft-codebase/advice.mjs
function advise({ entities, links, changed, contractReview, revision }) {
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
