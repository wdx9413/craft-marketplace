import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncFromCapability } from '../scripts/sync-from-capability.mjs';

test('offline install replaces stale files and restores the previous tree on manual rollback', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plugins = path.join(root, 'plugins');
  const source = path.join(import.meta.dirname, '../plugins');
  const install = () => assert.equal(syncFromCapability(source, root, { apply: true }).synced.length, 6);
  install();
  const probe = () => {
    const bin = path.join(plugins, 'craft-super-code/bin/craft-diagnose.mjs');
    const child = spawnSync(process.execPath, [bin, 'runtime', 'observe', '--total', '9', '--json'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10000,
      env: { PATH: process.env.PATH, HOME: root },
      input: JSON.stringify({ id: 'sample', outcome: 'failure', cause: 'timeout' }),
    });
    assert.equal(child.status, 0);
    assert.equal(JSON.parse(child.stdout).missing, 8);
  };
  probe();
  const old = path.join(plugins, 'craft-context', 'obsolete.txt');
  fs.writeFileSync(old, 'previous');
  const snapshot = path.join(root, 'snapshot');
  fs.cpSync(plugins, snapshot, { recursive: true });
  install();
  assert.ok(!fs.existsSync(old));
  probe();
  fs.renameSync(plugins, path.join(root, 'candidate'));
  fs.renameSync(snapshot, plugins);
  assert.equal(fs.readFileSync(old, 'utf8'), 'previous');
  probe();
});

test('installed workflow offers two modes with identical quality requirements', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mode-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(import.meta.dirname, '../plugins');
  assert.equal(syncFromCapability(source, root, { apply: true }).synced.length, 6);
  const plugin = path.join(root, 'plugins/craft-super-code');
  const run = (...args) => {
    const child = spawnSync(process.execPath, [path.join(plugin, 'bin/craft-classify.mjs'), ...args], {
      cwd: root, timeout: 10000, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root },
    });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  };
  assert.match(run(), /手动确认/);
  assert.match(run('--mode', 'auto'), /自动完成/);
  const manual = JSON.parse(run('--json', '--state-or-concurrency'));
  const auto = JSON.parse(run('--mode', 'auto', '--json', '--state-or-concurrency'));
  assert.deepEqual(manual.checks, auto.checks);
  assert.ok(auto.checks.includes('状态与并发'));
  assert.throws(() => run('--mode', 'L5'), /invalid or duplicate/);
  const skill = fs.readFileSync(path.join(plugin, 'skills/craft-super-code/SKILL.md'), 'utf8');
  assert.match(skill, /手动确认.*自动完成/);
  assert.doesNotMatch(skill, /--min-tier|--mode L5/);
});

test('packaged handoff reports only the active task mode', async (t) => {
  const { renderHandoff } = await import('../plugins/craft-super-code/scripts/handoff.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const read = () => renderHandoff({ root, reason: 'manual', data: { mode: 'auto' } }).content;
  assert.match(read(), /^mode: "manual"$/mu);
  const dir = path.join(root, '.craft', 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'task-gate.json'), JSON.stringify({ mode: 'auto' }));
  assert.match(read(), /^mode: "auto"$/mu);
  assert.match(read(), /- Mode: auto/u);
});
