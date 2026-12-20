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

// craft-usage/advice.mjs
function advise({ attempts, budget, workload }) {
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
