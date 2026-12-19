import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';

test('packaged CLIs preserve independent acceptance through retirement and handoff', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'delivery-package-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, HOME: path.join(root, '.craft', 'home'), SC_TASK_ID: 'switch', SC_SESSION_ID: 'dev' };
  const git = (...args) => execFileSync('git', args, { cwd: root, env });
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  git('init', '-q', '-b', 'feature');
  write('test-old.mjs', 'import assert from "node:assert";\nassert.ok(true);');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=local', 'commit', '-qm', 'base');
  fs.unlinkSync(path.join(root, 'test-old.mjs'));
  write('app.mjs', 'export default true;');
  write('test-switch.mjs', 'import app from "./app.mjs"; import assert from "node:assert"; assert.equal(app,true);');
  function run(name, args, code = 0) {
    const script = path.resolve(import.meta.dirname, `../plugins/craft-super-code/bin/craft-${name}.mjs`);
    const result = spawnSync(process.execPath, [script, ...args, '--json'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(result.status, code, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /unknown option/);
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  const item = 'switch';
  const replacement = 'test-switch.mjs';
  const data = (row) => ['--data', JSON.stringify([{ item, ...row }])];
  run('classify', ['--mode', 'auto', '--gate', 'plan', '--files', 'app.mjs,test-switch.mjs', '--acceptance', item]);
  run('delivery', ['map', ...data({ files: ['app.mjs'], tests: [replacement], entry: 'settings', expected: 'enabled' })]);
  const verify = ['--mode', 'test', '--anti-gaming', '--cmd', 'node --test test-switch.mjs'];
  run('verify', verify, 1);
  const ids = run('delivery', ['status'], 3).findings.map((f) => f.id);
  assert.equal(ids.length, 1);
  run('review', ['--record-verdict', 'LGTM', '--model', 'fixture', '--summary', 'checked switch replacement']);
  run('delivery', ['retire', '--actor', 'review', ...data({ ids, replacement, reason: 'replaced trivial assertion with app behavior' })]);
  run('verify', verify);
  const qa = data({ result: 'pass', observed: 'enabled', evidence: 'settings' });
  run('delivery', ['qa', ...qa], 2);
  run('delivery', ['qa', '--actor', 'qa', ...qa]);
  assert.equal(run('delivery', ['status']).ready, true);
  assert.equal(run('delivery', ['metrics']).groups[0].retries, 1);
  for (const host of ['codex', 'claude', 'antigravity']) {
    const handoff = run('handoff', ['rollover', '--host', host]);
    assert.equal(handoff.targetHost, host);
  }
  write('app.mjs', 'export default false;');
  assert.equal(run('delivery', ['status'], 3).ready, false);
});
