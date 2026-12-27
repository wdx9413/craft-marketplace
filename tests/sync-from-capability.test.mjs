import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkMarketplaceTokenBudget, estimateTokens } from "../scripts/token-budget-check.mjs";
import { spawnSync } from 'node:child_process';

test('sync CLI reports missing inputs, warns about separate ledgers and verifies unchanged payloads', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-mkt-cli-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const cli = (...args) => spawnSync(process.execPath, [path.resolve('scripts/sync-from-capability.mjs'), ...args], { cwd: tmp, encoding: 'utf8' });
  const noSource = cli();
  assert.equal(noSource.status, 2);
  assert.match(noSource.stderr, /Usage:/);
  const invalid = cli(path.join(tmp, 'missing'));
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /missing built plugin/);
  const src = path.join(tmp, 'source/dist/plugins');
  const names = ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage'];
  for (const name of names) makePlugin(src, name);
  const file = path.join(tmp, 'release.json');
  fs.writeFileSync(file, JSON.stringify({ version: '0.27.0', component_releases: { 'craft-usage': { version: '0.25.0' } } }));
  assert.match(validatePluginSource(file, 'craft-usage').join(), /expected a plugin directory/);
  const latest = path.join(tmp, 'dist/latest.txt');
  fs.mkdirSync(path.dirname(latest));
  fs.writeFileSync(latest, '0.27.0\n');
  const checked = cli(src);
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(fs.readFileSync(latest, 'utf8'), '0.27.0\n');
  assert.match(checked.stdout, /SYNC CHECKED/);
  assert.match(checked.stderr, /component_releases/);
  assert.equal(fs.existsSync(path.join(tmp, 'plugins')), false);
  const applied = cli(src, '--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /SYNC APPLIED/);
  assert.equal(fs.readFileSync(latest, 'utf8'), '0.28.0\n');
  assert.deepEqual(fs.readdirSync(path.dirname(latest)), ['latest.txt']);
  assert.equal(cli(src).status, 0);
});
import { payloadInfo, syncFromCapability, validatePluginSource } from "../scripts/sync-from-capability.mjs";

function makePlugin(root, name, descChars = 120, version = "0.28.0") {
  const dir = path.join(root, name);
  for (const host of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) {
    fs.mkdirSync(path.join(dir, host), { recursive: true });
    fs.writeFileSync(path.join(dir, host, "plugin.json"), JSON.stringify({ name, version }), "utf8");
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

test('only the Super Code quality CLI may use its production test- filename', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-mkt-quality-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const name of ['craft-super-code', 'craft-context']) {
    makePlugin(tmp, name);
    const root = path.join(tmp, name);
    fs.mkdirSync(path.join(root, 'bin'));
    fs.writeFileSync(path.join(root, 'bin/test-quality-check.mjs'), 'export {};');
    const issues = validatePluginSource(root, name);
    if (name === 'craft-super-code') assert.deepEqual(issues, []);
    else assert.match(issues.join(), /forbidden.*bin\/test-quality-check\.mjs/);
  }
  const sc = path.join(tmp, 'craft-super-code');
  for (const rel of ['test-quality-check.mjs', 'bin/test-quality-check.test.mjs', 'bin/test-other.mjs']) {
    fs.writeFileSync(path.join(sc, rel), '// test');
    assert.ok(validatePluginSource(sc, 'craft-super-code').some(error => error.endsWith(`: ${rel}`)));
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

    // Forbidden test directories / test file variants are rejected
    for (const rel of ["tests/foo.test.ts", "test-bad.ts", "test/nested.mjs", ".craft/tmp/x", ".super-code/loop/x"]) {
      const full = path.join(src, "craft-super-code", rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, "// leak", "utf8");
      const flagged = validatePluginSource(path.join(src, "craft-super-code"), "craft-super-code");
      assert.ok(flagged.some((e) => e.includes(rel)), `expected forbidden error mentioning ${rel}`);
      fs.rmSync(full);
    }

    // Tri-host manifest version disagreement is rejected
    fs.writeFileSync(
      path.join(src, "craft-super-code", ".codex-plugin", "plugin.json"),
      JSON.stringify({ name: "craft-super-code", version: "0.29.0" }),
      "utf8"
    );
    const disagree = validatePluginSource(path.join(src, "craft-super-code"), "craft-super-code");
    assert.ok(disagree.some((e) => e.includes("tri-host manifest versions disagree")));
    fs.writeFileSync(
      path.join(src, "craft-super-code", ".codex-plugin", "plugin.json"),
      JSON.stringify({ name: "craft-super-code", version: "0.28.0" }),
      "utf8"
    );

    // Non plain-semver versions are rejected
    fs.writeFileSync(
      path.join(src, "craft-super-code", ".antigravity-plugin", "plugin.json"),
      JSON.stringify({ name: "craft-super-code", version: "0.28.0-beta" }),
      "utf8"
    );
    const prerelease = validatePluginSource(path.join(src, "craft-super-code"), "craft-super-code");
    assert.ok(prerelease.some((e) => e.includes("version is not a plain semver")));
    fs.writeFileSync(
      path.join(src, "craft-super-code", ".antigravity-plugin", "plugin.json"),
      JSON.stringify({ name: "craft-super-code", version: "0.28.0" }),
      "utf8"
    );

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
  const release = JSON.parse(fs.readFileSync(path.join(pluginsRoot, '../release.json'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(pluginsRoot, '../dist/latest.txt'), 'utf8').trim(), release.version);
  for (const name of ["craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"]) {
    const root = path.join(pluginsRoot, name);
    assert.deepEqual(validatePluginSource(root, name), []);
    assert.deepEqual(payloadInfo(root), release.cli_plugins[name], name);
    for (const host of [".claude-plugin", ".codex-plugin", ".antigravity-plugin"]) {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, host, 'plugin.json'), 'utf8'));
      assert.equal(manifest.version, release.version, `${name}/${host}`);
    }
  }
  for (const entry of ['mutation-gate.mjs', 'test-quality-check.mjs']) {
    const result = spawnSync(process.execPath, [path.join(pluginsRoot, 'craft-super-code/bin', entry), '--help'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(entry.split('.')[0]), entry);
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
  const gitEmpty = path.join(tmp, 'gitconfig-empty');
  fs.writeFileSync(gitEmpty, '');
  const init = dir => {
    fs.mkdirSync(dir, { recursive: true });
    const git = (...args) => execFileSync('git', args, {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_GLOBAL: gitEmpty },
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
  const before = fs.readFileSync(release, 'utf8');
  const mismatch = syncFromCapability(build, market, { apply: true });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.errors.join(' '), /craft-usage.*same version/);
  assert.equal(fs.readFileSync(release, 'utf8'), before);
  assert.ok(!fs.existsSync(path.join(market, 'plugins/craft-usage/bin/craft-doctor.mjs')));
  assert.equal(syncFromCapability(build, market, { apply: true, allowSameVersion: true }).ok, true);
  assert.match(JSON.parse(fs.readFileSync(release)).build_inputs[0].snapshot, /^sha256:/);
  fs.mkdirSync(path.join(market, 'catalog'));
  fs.writeFileSync(path.join(market, 'catalog/host-priority.json'), '{"hosts":[]}');
  const run = (file, ...args) => execFileSync(process.execPath, [path.resolve('scripts', file), ...args], { cwd: market, encoding: 'utf8' });
  for (const args of [[], ['--all'], ['plugins', '--all']]) assert.match(run('token-budget-check.mjs', ...args), /PASS/);
  run('pack-marketplace.mjs');
  const packed = JSON.parse(fs.readFileSync(path.join(market, 'dist/craft-marketplace-0.28.0.manifest.json')));
  assert.ok(packed.files.includes('plugins/craft-usage/bin/craft-doctor.mjs'));
  const archive = path.join(market, 'dist/packages/craft-marketplace-0.28.0.zip');
  const good = fs.readFileSync(archive);
  const reject = () => {
    assert.throws(() => run('pack-marketplace.mjs'), /Invalid plugin payload/);
    assert.deepEqual(fs.readFileSync(archive), good);
  };
  fs.writeFileSync(path.join(market, 'plugins/craft-usage/bin/craft-doctor.mjs'), 'edited');
  reject();
  fs.rmSync(path.join(market, 'plugins/craft-usage'), { recursive: true });
  reject();
  const entries = JSON.parse(fs.readFileSync(release));
  delete entries.cli_plugins['craft-context'];
  fs.writeFileSync(release, JSON.stringify(entries));
  reject();
});

test('sync validates the complete input before replacing any destination', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-mkt-validate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const src = path.join(root, 'src');
  const market = path.join(root, 'market');
  const names = ['craft-codebase', 'craft-context', 'craft-super-code'];
  const check = (components = names) => syncFromCapability(src, market, { components, apply: true });
  assert.equal(check(['../outside']).ok, false);
  assert.match(check().errors.join(), /missing built plugin/);
  for (const name of names) makePlugin(src, name);
  makePlugin(src, names[1], 120, '0.30.0');
  assert.match(check().errors.join(), /same version/);
  makePlugin(src, names[1], 9000);
  assert.match(check().errors.join(), /budget/);
  makePlugin(src, names[1]);
  const link = path.join(src, names[0], 'external');
  fs.mkdirSync(market);
  const dist = path.join(market, 'dist');
  const marker = path.join(dist, 'latest.txt');
  fs.symlinkSync(src, dist, 'junction');
  assert.match(check().errors.join(), /Invalid marketplace dist/);
  fs.unlinkSync(dist);
  fs.mkdirSync(dist);
  fs.symlinkSync(src, marker, 'junction');
  assert.match(check().errors.join(), /Invalid marketplace version marker/);
  fs.unlinkSync(marker);
  const external = path.join(root, 'other.txt');
  fs.writeFileSync(external, 'keep');
  fs.linkSync(external, marker);
  assert.match(check().errors.join(), /Invalid marketplace version marker/);
  assert.equal(fs.readFileSync(external, 'utf8'), 'keep');
  assert.equal(fs.existsSync(path.join(market, 'plugins')), false);
  fs.unlinkSync(marker);
  fs.symlinkSync(market, link, 'junction');
  assert.match(check().errors.join(), /Unsupported plugin entry/);
  fs.unlinkSync(link);
  const dest = path.join(market, 'plugins');
  fs.symlinkSync(src, dest, 'junction');
  assert.match(check().errors.join(), /Invalid marketplace/);
  fs.unlinkSync(dest);
  fs.mkdirSync(dest);
  fs.symlinkSync(src, path.join(dest, names[1]), 'junction');
  assert.match(check().errors.join(), /Invalid plugin destination/);
  assert.equal(fs.existsSync(path.join(dest, names[0])), false);
  fs.unlinkSync(path.join(dest, names[1]));
  fs.writeFileSync(path.join(market, 'release.json'), '{"version":"bad"}');
  assert.match(check().errors.join(), /Invalid release version/);
  const manifest = path.join(src, names[1], '.claude-plugin/plugin.json');
  for (const json of ['null', '{']) {
    fs.writeFileSync(manifest, json);
    assert.match(check().errors.join(), /invalid manifest/);
  }
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('syncFromCapability refuses version downgrades unless allowDowngrade is set', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-mkt-downgrade-'));
  try {
    const src = path.join(tmp, 'src');
    const mkt = path.join(tmp, 'mkt');
    for (const name of ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage']) {
      makePlugin(src, name, 120, '0.28.0');
    }
    fs.mkdirSync(mkt, { recursive: true });
    fs.writeFileSync(path.join(mkt, 'release.json'), JSON.stringify({ version: '0.20.0', build_inputs: [] }), 'utf8');
    const first = syncFromCapability(src, mkt, { apply: true });
    assert.equal(first.ok, true);
    assert.deepEqual(first.warnings, []);

    // Version rollback is rejected and release.json stays untouched
    const release = path.join(mkt, 'release.json');
    const afterFirst = JSON.parse(fs.readFileSync(release, 'utf8'));
    assert.equal(afterFirst.version, '0.28.0');
    for (const name of ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage']) {
      for (const host of ['.claude-plugin', '.codex-plugin', '.antigravity-plugin']) {
        fs.writeFileSync(path.join(src, name, host, 'plugin.json'), JSON.stringify({ name, version: '0.27.0' }), 'utf8');
      }
    }
    const downgraded = syncFromCapability(src, mkt, { apply: true });
    assert.equal(downgraded.ok, false);
    assert.ok(downgraded.errors.some((e) => e.includes('must not decrease')));
    assert.deepEqual(JSON.parse(fs.readFileSync(release, 'utf8')), afterFirst);

    // Same version re-sync is allowed
    for (const name of ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage']) {
      for (const host of ['.claude-plugin', '.codex-plugin', '.antigravity-plugin']) {
        fs.writeFileSync(path.join(src, name, host, 'plugin.json'), JSON.stringify({ name, version: '0.28.0' }), 'utf8');
      }
    }
    const same = syncFromCapability(src, mkt, { apply: true });
    assert.equal(same.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(release, 'utf8')).version, '0.28.0');

    // Explicit rollback opt-in allows the downgrade
    for (const name of ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage']) {
      for (const host of ['.claude-plugin', '.codex-plugin', '.antigravity-plugin']) {
        fs.writeFileSync(path.join(src, name, host, 'plugin.json'), JSON.stringify({ name, version: '0.27.0' }), 'utf8');
      }
    }
    const rollback = syncFromCapability(src, mkt, { apply: true, allowDowngrade: true });
    assert.equal(rollback.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(release, 'utf8')).version, '0.27.0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('syncFromCapability warns when component_releases versions differ from release version', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-mkt-ledger-'));
  try {
    const src = path.join(tmp, 'src');
    const mkt = path.join(tmp, 'mkt');
    for (const name of ['craft-codebase', 'craft-super-code', 'craft-context', 'craft-datasec', 'craft-slim', 'craft-usage']) {
      makePlugin(src, name, 120, '0.30.0');
    }
    fs.mkdirSync(mkt, { recursive: true });
    fs.writeFileSync(path.join(mkt, 'release.json'), JSON.stringify({
      version: '0.29.0',
      component_releases: {
        'craft-context': { version: '0.30.0', payload_digest: 'sha256:' + '0'.repeat(64) },
        'craft-super-code': { version: '0.31.0', payload_digest: 'sha256:' + '0'.repeat(64) },
      },
    }), 'utf8');
    const result = syncFromCapability(src, mkt, { apply: true });
    assert.equal(result.ok, true);
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /component_releases\.craft-super-code version 0\.31\.0 differs from release version 0\.30\.0/);
    const after = JSON.parse(fs.readFileSync(path.join(mkt, 'release.json'), 'utf8'));
    assert.equal(after.version, '0.30.0');
    // Ledger entries are preserved untouched (sync-component owns them)
    assert.equal(after.component_releases['craft-super-code'].version, '0.31.0');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
