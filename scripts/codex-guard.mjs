import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('../plugins/craft-datasec/bin/hook.mjs', import.meta.url));

export async function guard(stdin, args, run = spawnSync) {
  const chunks = [];
  let size = 0;
  if (args.length || stdin.isTTY) throw new Error('Expected piped input');
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 8 * 1024 * 1024) throw new Error('Input too large');
    chunks.push(chunk);
  }
  const input = Buffer.concat(chunks);
  if (!new TextDecoder('utf8', { fatal: true }).decode(input).trim()) throw new Error('Empty input');
  if (!clearPrompt(input, run)) throw new Error('Uncleared input');
  const host = run('codex', ['exec', '--ephemeral', '--sandbox', 'read-only', '-'], {
    input, stdio: ['pipe', 'inherit', 'inherit'],
  });
  return host.status ?? 2;
}

export function clearPrompt(input, run = spawnSync) {
  const env = { ...process.env };
  // This explicit entry point always requires the two default contact rules.
  delete env.CRAFT_DATASEC_DISABLED_RULES;
  const scan = run(process.execPath, [hook, 'flow', 'input'], {
    input, env, timeout: 5000, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const report = JSON.parse(scan.stdout);
  if (scan.status === 1 && report.target === 'input' && report.count > 0 &&
    ['redact', 'block'].includes(report.decision)) return false;
  if (scan.status !== 0 || report.target !== 'input' || report.decision !== 'clear' || report.count !== 0) {
    throw new Error('Incomplete scan');
  }
  return true;
}

if (import.meta.main) {
  guard(process.stdin, process.argv.slice(2)).then((status) => {
    process.exitCode = status;
  }).catch(() => {
    process.stderr.write('DataSec 未放行，请检查标准输入或本地检查器。\n');
    process.exitCode = 2;
  });
}
