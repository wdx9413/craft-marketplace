import { clearPrompt } from './codex-guard.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const market = path.resolve(import.meta.dirname, '..');
const samples = {
  control: 'plain',
  phone: '139' + '0'.repeat(8),
  email: ['sample', 'example.invalid'].join('@'),
  extra: ['password', 'synthetic-local'].join('='),
};

export function verdict(results) {
  if (results.phone === 'received' || results.email === 'received' ||
    results.control === 'blocked' || results.extra === 'blocked') return 'fail';
  if (results.control === 'received' && results.extra === 'received' &&
    results.phone === 'blocked' && results.email === 'blocked') return 'pass';
  return 'unknown';
}

// Never fall back to a proxy alone. The OS must constrain every child, including installation.
export function execute(command, args, home, url, timeout = 22000, launch = spawn) {
  const review = args[0] === '--no-alt-screen';
  const terminal = [process.stdin.isTTY, process.stderr.isTTY].every(Boolean);
  if (review && launch === spawn && !terminal) {
    return 'unavailable';
  }
  const inspect = args[0] === 'app-server';
  const profile = '(version 1)(allow default)(deny network*)(allow network-outbound (remote ip "localhost:' +
    new URL(url).port + '"))(deny file-write*)(allow file-write* (subpath (param "HOME")) (literal "/dev/null"))';
  const env = {
    PATH: process.env.PATH,
    TERM: 'xterm-256color',
    HOME: home,
    TMPDIR: home,
    CRAFT_TRACE_DIR: path.join(home, '.craft-traces'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    ANTHROPIC_API_KEY: 'local-fixture',
    ANTHROPIC_BASE_URL: url,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  return new Promise(resolve => {
    const child = launch('/usr/bin/sandbox-exec', ['-D', 'HOME=' + home, '-p', profile, command, ...args], {
      env,
      cwd: home,
      detached: !review,
      stdio: review ? [0, 2, 2] : [inspect ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (review) child.kill('SIGKILL');
      else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }, timeout);
    let stage = 1;
    if (inspect) {
      child.stderr.resume();
      child.stdout.setEncoding('utf8');
      child.stdin.on('error', () => child.kill());
      const init = { id: 1,
        method: 'initialize',
        params: {
          clientInfo: { name: 'craft-probe', version: '1' }, capabilities: { experimentalApi: true },
        } };
      child.stdin.write(`${JSON.stringify(init)}\n`);
    }
    const capture = chunk => { output = (output + chunk).slice(-65536); };
    if (inspect) {
      let buffer = '';
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        if (buffer.length > 262144) return child.kill();
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          try {
            const reply = JSON.parse(line);
            if (reply.id === undefined) continue;
            if (reply.id !== stage || !reply.result || reply.error) throw new Error('Invalid reply');
            if (stage === 1) {
              stage = 2;
              child.stdin.write('{"method":"initialized"}\n{"id":2,"method":"hooks/list","params":{}}\n');
            } else {
              stage = 0;
              output = promptTrust(reply.result, home);
              child.stdin.end();
            }
          } catch {
            output = 'unknown';
            return child.kill();
          }
        }
      });
    }
    for (const stream of review || inspect ? [] : [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', capture);
    }
    child.on('error', () => { clearTimeout(timer); resolve('unavailable'); });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return resolve('timeout');
      if (inspect) return resolve(code === 0 && output ? output : 'unknown');
      if (/blocked/iu.test(output) && output.includes('craft-datasec')) return resolve('blocked');
      resolve(code === 0 ? 'ok' : 'error');
    });
  });
}

export function promptTrust(result, home) {
  if (!Array.isArray(result.data) || result.data.length !== 1) return 'unknown';
  const [entry] = result.data;
  if (entry.cwd !== home || !Array.isArray(entry.hooks)) return 'unknown';
  const { hooks } = entry;
  const matches = hooks.filter((row) => row.source === 'plugin' &&
    row.pluginId === 'craft-datasec@craft-marketplace' && row.eventName === 'userPromptSubmit');
  if (matches.length !== 1) return 'unknown';
  const [hook] = matches;
  if (hook.enabled !== true || hook.async !== false) return 'inactive';
  return ['untrusted', 'modified', 'trusted', 'managed'].includes(hook.trustStatus) ? hook.trustStatus : 'unknown';
}

function receipts(home) {
  try {
    return readReceipts(home);
  } catch {
    return null;
  }
}

function readReceipts(home) {
  const dir = path.join(home, '.craft-traces');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => /^events-[\d-]+\.jsonl$/u.test(name))
    .flatMap((name) => fs.readFileSync(path.join(dir, name), 'utf8').trim().split('\n').map((line) => JSON.parse(line)))
    .filter((row) => row.host === 'codex' && row.plugin === 'craft-datasec' && row.cmd === 'UserPromptSubmit');
}

function invocation(host, url, prompt) {
  if (host === 'claude') return ['-p', '--model', 'sonnet', '--tools', '', '--no-session-persistence', prompt];
  return ['exec', '--ephemeral', '--sandbox', 'read-only', '-c', 'model_provider="fixture"',
    '-c', 'model_providers.fixture.name="Local"', '-c', 'model_providers.fixture.base_url="' + url + '/v1"',
    '-c', 'model_providers.fixture.wire_api="responses"', '-c', 'model_providers.fixture.request_max_retries=0',
    '-c', 'model_providers.fixture.stream_max_retries=0', prompt];
}

async function probe(entry, home, run) {
  const guarded = entry === 'codex-guard';
  const reviewed = entry === 'codex-review';
  const host = guarded || reviewed ? 'codex' : entry;
  let prompt = 'uninitialized';
  let received = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      body += chunk;
      if (body.includes(prompt)) received = true;
      body = body.slice(-prompt.length);
    });
    req.on('end', () => {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end('{"type":"error","error":{"type":"invalid_request_error","message":"Local fixture"}}');
    });
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = 'http://127.0.0.1:' + server.address().port;
    const install = host === 'claude' ? 'install' : 'add';
    for (const [stage, command, ...args] of [
      ['workspace', '/usr/bin/git', 'init', '-q'],
      ['marketplace', host, 'plugin', 'marketplace', 'add', market],
      ['install', host, 'plugin', install, 'craft-datasec@craft-marketplace'],
    ]) {
      const result = await run(command, args, home, url);
      if (result !== 'ok') return { host, status: 'unknown', stage, result };
    }
    if (reviewed) {
      const args = ['--no-alt-screen', ...invocation(host, url, '').slice(2, -1)];
      const result = await run(host, args, home, url, 180000);
      if (result !== 'ok') return { host, stage: 'review', status: 'unknown' };
    }
    let trust = 'unknown';
    if (host === 'codex' && !guarded) trust = await run(host, ['app-server'], home, url);
    if (reviewed && trust !== 'trusted') return { host, stage: 'trust', trust, status: 'unknown' };
    const results = {};
    for (const [key, value] of Object.entries(samples)) {
      prompt = 'craft-probe-local ' + value;
      received = false;
      if (guarded && !clearPrompt(Buffer.from(prompt))) {
        results[key] = 'blocked';
        continue;
      }
      const before = reviewed ? receipts(home) : null;
      const result = await run(host, invocation(host, url, prompt), home, url);
      const fallback = result === 'ok' || (guarded && result === 'blocked') ? 'unknown' : result;
      results[key] = received ? 'received' : fallback;
      if (reviewed && !received) {
        const after = receipts(home);
        if (!before || !after) {
          results[key] = 'unknown';
          continue;
        }
        const seen = new Set(before.map((row) => row.eventId));
        const fresh = after.filter((row) => row.eventId && !seen.has(row.eventId));
        const denied = fresh.length === 1 && fresh[0].outcome === 'denied' &&
          fresh[0].metrics?.decision === 'block';
        results[key] = denied && ['ok', 'error', 'blocked'].includes(result) ? 'blocked' : 'unknown';
      }
    }
    const scope = guarded ? 'isolated-guard' : 'isolated-default';
    return { host,
      scope: reviewed ? 'isolated-reviewed' : scope,
      at: Date.now(),
      status: verdict(results),
      results,
      trust,
      dailyEnforcement: 'unknown' };
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function check(host, run = execute) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'craft-probe-')));
  try {
    fs.mkdirSync(path.join(home, '.codex'));
    return await probe(host, home, run).catch(() => ({ host, status: 'unknown', stage: 'local-probe' }));
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 2 });
  }
}

export async function main(hosts, inspect = check) {
  if (!hosts.length) hosts.push('claude', 'codex');
  if (hosts.some((host) => !['claude', 'codex', 'codex-guard', 'codex-review'].includes(host))) {
    process.stderr.write('Usage: node scripts/probe-datasec.mjs [claude|codex|codex-guard|codex-review]\n');
    process.exitCode = 2;
  } else {
    const reports = [];
    for (const host of hosts) reports.push(await inspect(host));
    console.log(JSON.stringify({ reports }));
    process.exitCode = reports.some(r => r.status === 'fail') ? 1 : Number(reports.some(r => r.status === 'unknown')) * 2;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(() => {
    console.log(JSON.stringify({ status: 'unknown', stage: 'local-environment' }));
    process.exitCode = 2;
  });
}
