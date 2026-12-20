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

// craft-usage/experiment.mjs
var hash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
var roles = ["slim", "usage", "super-code", "context", "codebase", "datasec"];
function measure(row, task, builds) {
  for (const field of ["model_digest", "environment_digest", "task_digest"]) {
    check(hash(task[field]) && task[field] === row[field]);
  }
  const chosen = rows(row.chosen);
  check(row.selection === "free" && row.executed === Boolean(chosen.length));
  check(count(row.calls) >= chosen.length && new Set(chosen).size === chosen.length);
  check(chosen.every((role) => roles.includes(role)));
  if (chosen.length) {
    const id = [...chosen].sort().join("/");
    check(row.mode === "plugins" && hash(row.tool_digest));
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
function advise({ attempts, budget, workload, paired }) {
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
