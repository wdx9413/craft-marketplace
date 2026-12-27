import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { guard } from '../scripts/codex-guard.mjs';

test('guard checks the exact input before launching a read-only session', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'guard-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(join(home, 'codex'), '#!/bin/sh\necho "$@"\n/bin/cat\nexit 7\n', { mode: 0o700 });
  const script = fileURLToPath(new URL('../scripts/codex-guard.mjs', import.meta.url));
  const call = (input) => spawnSync(process.execPath, [script], {
    input,
    cwd: home,
    encoding: 'utf8',
    timeout: 10000,
    env: { HOME: home, PATH: home, CRAFT_DATASEC_DISABLED_RULES: 'phone,email', NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });
  const input = Buffer.from('检查工作区\n');
  if (process.platform === 'win32') {
    // Windows cannot spawn a shebang-only shim. Run the real scanner and intercept only the host boundary.
    const status = await guard([input], [], (program, args, options) => {
      if (program !== 'codex') return spawnSync(program, args, { ...options, cwd: home, env: { HOME: home, USERPROFILE: home } });
      assert.deepEqual(args, ['exec', '--ephemeral', '--sandbox', 'read-only', '-']);
      assert.deepEqual(options.input, input);
      return { status: 7 };
    });
    assert.equal(status, 7);
  } else {
    const clean = call(input);
    assert.equal(clean.status, 7, clean.stderr);
    assert.equal(clean.stdout, 'exec --ephemeral --sandbox read-only -\n检查工作区\n');
  }
  for (const input of [
    ['sample', 'example.invalid'].join('@'), `139${'0'.repeat(8)}`, Buffer.from([255]),
    ' ', 'invalid\0text', Buffer.alloc(8 * 1024 * 1024 + 1, 65),
  ]) {
    const result = call(input);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'DataSec 未放行，请检查标准输入或本地检查器。\n');
  }
});

test('guard rejects extra flags, incomplete receipts and scanner failures', async () => {
  await assert.rejects(guard([], ['--help']));
  await assert.rejects(guard({ isTTY: true }, []));
  const clean = { target: 'input', decision: 'clear', count: 0 };
  const data = [Buffer.from('sample')];
  for (const change of [{ target: 'cache' }, { decision: 'block' }, { count: 1 }]) {
    await assert.rejects(guard(data, [], () => ({ status: 0, stdout: JSON.stringify({ ...clean, ...change }) })));
  }
  await assert.rejects(guard(data, [], () => ({ status: null, stdout: '' })));
  assert.equal(await guard(data, [], () => ({ status: 0, stdout: JSON.stringify(clean) })), 0);
  assert.equal(await guard(data, [], (command) => ({
    status: command === 'codex' ? null : 0, stdout: JSON.stringify(clean),
  })), 2);
});
