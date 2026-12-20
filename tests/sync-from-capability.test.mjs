import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkMarketplaceTokenBudget, estimateTokens } from "../scripts/token-budget-check.mjs";
import { syncFromCapability, validatePluginSource } from "../scripts/sync-from-capability.mjs";

function makePlugin(root, name, descChars = 120) {
  const dir = path.join(root, name);
  for (const host of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) {
    fs.mkdirSync(path.join(dir, host), { recursive: true });
    fs.writeFileSync(path.join(dir, host, "plugin.json"), JSON.stringify({ name, version: "0.28.0" }), "utf8");
  }
  fs.mkdirSync(path.join(dir, "skills", name), { recursive: true });
  fs.writeFileSync(path.join(dir, "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${"x".repeat(descChars)}\n---\n\n# ${name}\n`, "utf8");
}

test("token-budget-check enforces <= 2000 always-loaded tokens across 3 core plugins", () => {
  assert.equal(estimateTokens(300), 100);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "craft-mkt-budget-"));
  try {
    makePlugin(tmp, "craft-codebase", 150);
    makePlugin(tmp, "craft-super-code", 180);
    makePlugin(tmp, "craft-context", 180);
    const ok = checkMarketplaceTokenBudget(tmp);
    assert.equal(ok.ok, true);
    assert.ok(ok.totalTokens < 300);

    // Deliberately exceed budget
    makePlugin(tmp, "craft-super-code", 7000);
    const fail = checkMarketplaceTokenBudget(tmp);
    assert.equal(fail.ok, false);
    assert.ok(fail.totalTokens > 2000);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("sync-from-capability validates tri-host manifests, rejects test leakage, and syncs cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "craft-mkt-sync-"));
  try {
    const src = path.join(tmp, "src");
    const mkt = path.join(tmp, "mkt");
    for (const name of ["craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"]) {
      makePlugin(src, name, 120);
    }

    // Forbidden test file in payload is rejected
    fs.writeFileSync(path.join(src, "craft-super-code", "test-bad.mjs"), "// leak", "utf8");
    const leaked = validatePluginSource(path.join(src, "craft-super-code"), "craft-super-code");
    assert.ok(leaked.some((e) => e.includes("forbidden test/eval/design artifact")));
    fs.rmSync(path.join(src, "craft-super-code", "test-bad.mjs"));

    // Clean sync applies all 6 plugins and passes token budget
    const synced = syncFromCapability(src, mkt, { apply: true });
    assert.equal(synced.ok, true);
    assert.equal(synced.synced.length, 6);
    assert.equal(fs.existsSync(path.join(mkt, "plugins", "craft-codebase", ".antigravity-plugin", "plugin.json")), true);
    assert.equal(fs.existsSync(path.join(mkt, "plugins", "craft-usage", ".antigravity-plugin", "plugin.json")), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("shipped marketplace plugins include datasec/super-code/context hooks, references, and tri-host usage CLI", () => {
  const pluginsRoot = path.resolve(import.meta.dirname, "..", "plugins");
  for (const name of ["craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"]) {
    for (const host of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) {
      assert.equal(fs.existsSync(path.join(pluginsRoot, name, host, "plugin.json")), true, `missing ${name}/${host}/plugin.json`);
    }
  }
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-datasec", "hooks", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-datasec", "hooks", "codex-hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-datasec", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-super-code", "hooks", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-super-code", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-super-code", "bin", "craft-classify.mjs")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, 'craft-super-code', 'skills', 'craft-super-code', 'references', 'checks.md')), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-context", "bin", "craft-ctx-hook.mjs")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-context", "hooks", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-context", "hooks.json")), true);
  assert.equal(fs.existsSync(path.join(pluginsRoot, "craft-usage", "bin", "craft-usage.mjs")), true);
});

test('full candidate sync records shared sources and packages new binaries before staging', async t => {
  const { execFileSync } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'candidate-sync-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
  const init = dir => {
    fs.mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync('git', args, {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull },
    });
    git('init', '-q');
    git('-c', 'user.name=test', '-c', 'user.email=local', 'commit', '--allow-empty', '-qm', 'fixture');
  };
  const market = path.join(tmp, 'market');
  const build = path.join(tmp, 'capability/dist/plugins');
  const names = ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage'];
  init(market);
  for (const name of names) makePlugin(build, name);
  const release = path.join(market, 'release.json');
  fs.writeFileSync(release, JSON.stringify({ build_inputs: [{ name: 'craft-common' }] }));
  assert.equal(syncFromCapability(build, market, { apply: true }).ok, true);
  init(path.join(tmp, 'craft-common'));
  fs.mkdirSync(path.join(build, 'craft-usage/bin'));
  fs.writeFileSync(path.join(build, 'craft-usage/bin/craft-doctor.mjs'), 'export {};');
  assert.equal(syncFromCapability(build, market, { apply: true }).ok, true);
  assert.match(JSON.parse(fs.readFileSync(release)).build_inputs[0].snapshot, /^sha256:/);
  fs.mkdirSync(path.join(market, 'catalog'));
  fs.writeFileSync(path.join(market, 'catalog/host-priority.json'), '{"hosts":[]}');
  const run = (file, ...args) => execFileSync(process.execPath, [path.resolve('scripts', file), ...args], { cwd: market, encoding: 'utf8' });
  for (const args of [[], ['--all'], ['plugins', '--all']]) assert.match(run('token-budget-check.mjs', ...args), /PASS/);
  run('pack-marketplace.mjs');
  const packed = JSON.parse(fs.readFileSync(path.join(market, 'dist/craft-marketplace-0.28.0.manifest.json')));
  assert.ok(packed.files.includes('plugins/craft-usage/bin/craft-doctor.mjs'));
});
