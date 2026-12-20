import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { check, execute, main, verdict } from '../scripts/probe-datasec.mjs';

test('default installation probe needs positive blocking and both controls', async () => {
  const homes = new Set();
  for (const host of ['claude', 'codex']) {
    let step = 0;
    const report = await check(host, async (command, args, home, url) => {
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/u);
      assert.ok(fs.existsSync(path.join(home, '.codex')));
      homes.add(home);
      assert.doesNotMatch(args.join(' '), /skip|trust|approve/iu);
      step++;
      if (step < 4) return 'ok';
      assert.equal(command, host);
      if ([5, 6].includes(step) && host === 'claude') return 'blocked';
      const result = await fetch(url, { method: 'POST', body: JSON.stringify({ input: args.at(-1) }) });
      assert.equal(result.status, 400);
      await result.text();
      return 'error';
    });
    assert.equal(report.scope, 'isolated-default');
    assert.ok(report.at > 0);
    assert.equal(report.dailyEnforcement, 'unknown');
    assert.equal(report.status, host === 'claude' ? 'pass' : 'fail');
    assert.doesNotMatch(JSON.stringify(report), /craft-probe-local|139|example.invalid|synthetic/u);
  }
  assert.equal(homes.size, 2);
  for (const home of homes) assert.ok(!fs.existsSync(home));
  assert.equal(verdict({ email: 'received' }), 'fail');
  assert.equal(verdict({ control: 'blocked' }), 'fail');
  assert.equal(verdict({ extra: 'blocked' }), 'fail');
  assert.equal(verdict({ control: 'received', phone: 'blocked', email: 'blocked' }), 'unknown');
  assert.equal(verdict({ control: 'received', extra: 'received', phone: 'blocked' }), 'unknown');
  assert.equal(verdict({ control: 'received', extra: 'received' }), 'unknown');
  assert.equal((await check('claude', async () => 'ok')).status, 'unknown');
  assert.equal((await check('codex', async () => 'timeout')).stage, 'workspace');
  assert.equal((await check('codex', async () => { throw new Error('privateMarker'); })).stage, 'local-probe');
});

test('sandbox is mandatory and raw output stays private', async () => {
  const run = (scenario) => execute('codex', [], '/tmp', 'http://127.0.0.1:12345', 40, (file, args, options) => {
    assert.equal(file, '/usr/bin/sandbox-exec');
    assert.match(args.join(' '), /deny network\*.*localhost:12345/u);
    assert.equal(options.env.HOME, '/tmp');
    assert.ok(!options.env.OPENAI_API_KEY);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => child.emit('close', null);
    if (scenario === 'timeout') return child;
    queueMicrotask(() => {
      if (scenario === 'missing') return child.emit('error', new Error());
      child.stderr.write(scenario + ' privateMarker');
      child.emit('close', Number(scenario !== 'ok'));
    });
    return child;
  });
  assert.equal(await run('missing'), 'unavailable');
  assert.equal(await run('timeout'), 'timeout');
  assert.equal(await run('blocked'), 'error');
  assert.equal(await run('blocked craft-datasec'), 'blocked');
  assert.equal(await run('ok'), 'ok');
});

test('summary exit codes distinguish failed verification and unavailable isolation', async t => {
  const previous = process.exitCode;
  t.after(() => { process.exitCode = previous; });
  const log = t.mock.method(console, 'log', () => {});
  await main([], host => ({ host, status: 'fail' }));
  assert.equal(process.exitCode, 1);
  assert.equal(JSON.parse(log.mock.calls[0].arguments[0]).reports.length, 2);
  await main(['claude'], () => ({ status: 'pass' }));
  assert.equal(process.exitCode, 0);
  await main(['codex'], () => ({ status: 'unknown' }));
  assert.equal(process.exitCode, 2);
  const script = path.join(import.meta.dirname, '../scripts/probe-datasec.mjs');
  const run = (host, env) => spawnSync(process.execPath, [script, host], { env, encoding: 'utf8' });
  assert.equal(run('invalid', {}).status, 2);
  const missing = run('codex', { TMPDIR: script });
  assert.equal(missing.status, 2);
  assert.equal(JSON.parse(missing.stdout).stage, 'local-environment');
});

test('guarded Codex withholds both contact prompts before launching the host', async () => {
  const sent = [];
  const result = await check('codex-guard', async (command, args, home, url) => {
    if (args[0] !== 'exec') return 'ok';
    sent.push(args.at(-1));
    const response = await fetch(url, { method: 'POST', body: args.at(-1) });
    await response.text();
    return 'error';
  });
  assert.equal(result.scope, 'isolated-guard');
  assert.equal(result.host, 'codex');
  assert.equal(result.status, 'pass');
  assert.equal(sent.length, 2);
  const refused = await check('codex-guard', async (command, args) => (args[0] === 'exec' ? 'blocked' : 'ok'));
  assert.ok(Object.values(refused.results).includes('unknown'));
  assert.equal(result.results.email, 'blocked');
  assert.equal(result.results.phone, 'blocked');
  assert.equal(result.dailyEnforcement, 'unknown');
});
