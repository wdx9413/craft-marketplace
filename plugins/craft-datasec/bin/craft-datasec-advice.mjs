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

// craft-datasec/advice.mjs
function advise({ host, doctor, probe, now, copies = [] }) {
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
