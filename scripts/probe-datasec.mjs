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
  const profile = '(version 1)(allow default)(deny network*)(allow network-outbound (remote ip "localhost:' +
    new URL(url).port + '"))(deny file-write*)(allow file-write* (subpath (param "HOME")) (literal "/dev/null"))';
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: home,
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
      env, cwd: home, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, timeout);
    const capture = chunk => { output = (output + chunk).slice(-65536); };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', capture);
    }
    child.on('error', () => { clearTimeout(timer); resolve('unavailable'); });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return resolve('timeout');
      if (/blocked/iu.test(output) && output.includes('craft-datasec')) return resolve('blocked');
      resolve(code === 0 ? 'ok' : 'error');
    });
  });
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
  const host = guarded ? 'codex' : entry;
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
    const results = {};
    for (const [key, value] of Object.entries(samples)) {
      prompt = 'craft-probe-local ' + value;
      received = false;
      if (guarded && !clearPrompt(Buffer.from(prompt))) {
        results[key] = 'blocked';
        continue;
      }
      const result = await run(host, invocation(host, url, prompt), home, url);
      const fallback = result === 'ok' || (guarded && result === 'blocked') ? 'unknown' : result;
      results[key] = received ? 'received' : fallback;
    }
    return { host,
      scope: guarded ? 'isolated-guard' : 'isolated-default',
      at: Date.now(),
      status: verdict(results),
      results,
      trust: 'unknown',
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
  if (hosts.some((host) => !['claude', 'codex', 'codex-guard'].includes(host))) {
    process.stderr.write('Usage: node scripts/probe-datasec.mjs [claude|codex|codex-guard]\n');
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
