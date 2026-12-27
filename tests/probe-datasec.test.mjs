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
  const missing = run('codex', { TMPDIR: script, TEMP: script, TMP: script });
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

test('review requires a trusted prompt hook and fresh per-request receipts', async () => {
  let trusted = false;
  let leak = false;
  const run = async (cmd, args, home, url) => {
    if (args[0] === 'app-server') return trusted ? 'trusted' : 'untrusted';
    if (args[0] !== 'exec') return 'ok';
    const prompt = args.at(-1);
    const blocked = /@|139/u.test(prompt);
    const dir = path.join(home, '.craft-traces');
    fs.mkdirSync(dir, { recursive: true });
    const receipt = {
      eventId: prompt,
      plugin: 'craft-datasec',
      host: 'codex',
      cmd: 'UserPromptSubmit',
      outcome: blocked ? 'denied' : 'ok',
      metrics: { decision: blocked ? 'block' : 'allow' },
    };
    fs.appendFileSync(path.join(dir, 'events-2026-01-01.jsonl'), `${JSON.stringify(receipt)}\n`);
    if (!blocked || leak) await (await fetch(url, { method: 'POST', body: prompt })).text();
    return 'ok';
  };
  assert.equal((await check('codex-review', run)).stage, 'trust');
  trusted = true;
  const report = await check('codex-review', run);
  assert.equal(report.status, 'pass');
  assert.equal(report.scope, 'isolated-reviewed');
  assert.equal(report.dailyEnforcement, 'unknown');
  leak = true;
  assert.equal((await check('codex-review', run)).status, 'fail');
});

test('inspect only the exact synchronous plugin hook and redact protocol output', async () => {
  const hook = { source: 'plugin',
    pluginId: 'craft-datasec@craft-marketplace',
    eventName: 'userPromptSubmit',
    enabled: true,
    async: false,
    trustStatus: 'trusted' };
  const query = (hooks, scenario) => execute('codex', ['app-server'], '/tmp', 'http://127.0.0.1:1', 150,
    () => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
      });
      child.kill = () => child.emit('close', 1);
      child.stdin.on('data', (chunk) => {
        if (chunk.toString().includes('hooks/list')) {
          const result = { data: [{ cwd: '/tmp', hooks }] };
          const data = scenario === 'invalid' ? {} : result;
          queueMicrotask(() => child.stdout.write(`${JSON.stringify({ id: 2, result: data })}\n`));
        }
      });
      child.stdin.on('finish', () => child.emit('close', 0));
      queueMicrotask(() => {
        if (scenario === 'broken') child.stdout.write('malformed\n');
        else if (scenario === 'long') child.stdout.write('x'.repeat(262145));
        else if (scenario === 'pipe') child.stdin.emit('error', new Error());
        else if (scenario === 'early') child.stdout.write('{"id":2,"result":{}}\n');
        else child.stdout.write('{"method":"notice"}\n{"id":1,"result":{}}\n');
      });
      return child;
    });
  assert.equal(await query([hook]), 'trusted');
  assert.equal(await query(null), 'unknown');
  assert.equal(await query([hook, hook]), 'unknown');
  assert.equal(await query([{ ...hook, enabled: false }]), 'inactive');
  assert.equal(await query([{ ...hook, async: true }]), 'inactive');
  assert.equal(await query([{ ...hook, trustStatus: 'privateMarker' }]), 'unknown');
  assert.equal(await query([{ ...hook, pluginId: 'other' }]), 'unknown');
  for (const error of ['long', 'broken', 'pipe', 'early', 'invalid']) assert.equal(await query([], error), 'unknown');
});

test('review cannot infer success from an exit code, stale receipt or missing terminal', async () => {
  const failure = await check('codex-review', async (cmd, args) => {
    if (args[0] === '--no-alt-screen') return 'error';
    return 'ok';
  });
  assert.equal(failure.stage, 'review');
  const report = await check('codex-review', async (cmd, args) => {
    if (args[0] === 'app-server') return 'trusted';
    if (args[0] === 'exec') return 'blocked';
    return 'ok';
  });
  assert.equal(report.status, 'unknown');
  const terminal = (delay) => execute('codex', ['--no-alt-screen'], '/tmp', 'http://127.0.0.1:1', 10,
    (file, args, options) => {
      assert.deepEqual(options.stdio, [0, 2, 2]);
      const child = new EventEmitter();
      child.kill = () => child.emit('close', 1);
      if (!delay) queueMicrotask(() => child.emit('close', 0));
      return child;
    });
  assert.equal(await terminal(false), 'ok');
  assert.equal(await terminal(true), 'timeout');
});

test('damaged receipts cannot erase observed delivery', async () => {
  const report = await check('codex-review', async (cmd, args, home, url) => {
    if (args[0] === 'app-server') return 'trusted';
    if (args[0] === 'exec' && args.at(-1).includes('139')) {
      const dir = path.join(home, '.craft-traces');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'events-2026-01-01.jsonl'), '{');
      await (await fetch(url, { method: 'POST', body: args.at(-1) })).text();
    }
    return 'ok';
  });
  assert.equal(report.status, 'fail');
  assert.equal(report.results.email, 'unknown');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import {execute} from './scripts/probe-datasec.mjs';" +
    "process.stdout.write(await execute('codex',['--no-alt-screen'],'/tmp','http://127.0.0.1:1'))"],
  { cwd: path.join(import.meta.dirname, '..') });
  assert.equal(child.stdout.toString(), 'unavailable');
});

test('an incomplete later denial does not override a confirmed leak', async () => {
  const result = await check('codex-review', async (cmd, args, home, url) => {
    if (args[0] === 'app-server') return 'trusted';
    if (args[0] !== 'exec') return 'ok';
    const prompt = args.at(-1);
    if (prompt.includes('@')) {
      const dir = path.join(home, '.craft-traces');
      fs.mkdirSync(dir, { recursive: true });
      const event = { host: 'codex',
        cmd: 'UserPromptSubmit',
        plugin: 'craft-datasec',
        outcome: 'denied',
        eventId: 'missing-details' };
      fs.writeFileSync(path.join(dir, 'events-2026-01-01.jsonl'), JSON.stringify(event));
    } else {
      await (await fetch(url, { method: 'POST', body: prompt })).text();
    }
    return 'ok';
  });
  assert.equal(result.results.phone, 'received');
  assert.equal(result.results.email, 'unknown');
  assert.equal(result.status, 'fail');
});
