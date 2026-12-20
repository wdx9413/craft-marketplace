import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('Super Code owns the Doctor command and inspects every released plugin', () => {
  const release = JSON.parse(readFileSync('release.json', 'utf8'));
  const roots = release.components.map(name => path.join('plugins', name));
  const owners = roots.filter(root => {
    const manifest = JSON.parse(readFileSync(path.join(root, '.codex-plugin/plugin.json'), 'utf8'));
    return manifest.cli.some(command => command.name === 'craft-doctor');
  });
  assert.deepEqual(owners, [path.join('plugins', 'craft-super-code')]);
  const entry = path.join(owners[0], 'bin/craft-doctor.mjs');
  for (const host of ['codex', 'claude']) {
    const result = JSON.parse(execFileSync(process.execPath, [entry, host, ...roots], {
      encoding: 'utf8', env: { CRAFT_TRACE: 'off' },
    }));
    assert.deepEqual(result.reports.map(report => report.name), release.components);
    assert.deepEqual(result.conflicts, []);
    for (const report of result.reports) {
      assert.equal(report.trust, 'unknown');
      assert.equal(report.execution, 'unknown');
    }
  }
});
