import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('shipped packages resolve team roles, route privately and distinguish probe contexts', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-roles-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
  const env = { HOME: cwd, XDG_STATE_HOME: cwd, PATH: process.env.PATH };
  const plugins = path.resolve(import.meta.dirname, '../plugins');
  const run = (plugin, name, data, ...args) => {
    const input = JSON.stringify(data);
    const raw = execFileSync(process.execPath, [path.join(plugins, plugin, 'bin', name), ...args],
      { cwd, env, input, encoding: 'utf8' });
    assert.doesNotMatch(raw, /privateMarker/u);
    return JSON.parse(raw);
  };
  execFileSync('git', ['init', '-q', '-b', 'stable'], { cwd, env });
  fs.writeFileSync(path.join(cwd, 'craft-branches.yaml'), `git:
  branchRoles:
    trunk:
      branch: stable
    staging:
      branch: deploy/candidate
`);
  const sc = 'craft-super-code';
  const topology = run(sc, 'craft-worktree.mjs', {}, 'topology', '--json');
  assert.equal(topology.mainBranch, 'stable');
  assert.ok(topology.protectedBranches.includes('deploy/candidate'));
  for (const doc of ['branch-roles', 'discovery', 'business-impact', 'feedback',
    'dispatch', 'experiment', 'knowledge', 'coordination', 'semantic']) {
    assert.ok(fs.statSync(path.join(plugins, sc, 'skills', sc, 'references', `${doc}.md`)).size > 0);
  }
  const event = { hook_event_name: 'UserPromptSubmit', prompt: '修复代码 privateMarker', session_id: 's' };
  assert.match(run(sc, 'context-monitor.mjs', event).hookSpecificOutput.additionalContext, /craft-cb/u);
  const results = { phone: 'blocked', email: 'blocked', control: 'received', extra: 'received' };
  const probe = { host: 'codex', scope: 'isolated-reviewed', trust: 'trusted', at: 1, results };
  const { result } = run('craft-datasec', 'craft-datasec-advice.mjs',
    { task: 't', revision: 'r', now: 1, host: 'codex', probe });
  assert.equal(result.reviewedPrompt, 'observed_block');
  assert.equal(result.dailyEnforcement, 'unknown');

  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=local',
    'commit', '--allow-empty', '-qm', 'start'], { cwd, env });
  env.CODEX_THREAD_ID = event.session_id;
  env.SC_TASK_ID = 'checkout';
  env.CRAFT_TRACE_DIR = path.join(cwd, '.craft/tmp/events');
  const delivery = (...args) => run(sc, 'craft-delivery.mjs', {}, ...args, '--json');
  assert.equal(delivery('session').status, 'unknown');
  run('craft-datasec', 'hook.mjs', { ...event, cwd }, 'codex', 'UserPromptSubmit');
  assert.equal(delivery('session').events.UserPromptSubmit, 'ok');
  run(sc, 'craft-classify.mjs', {}, '--gate', 'plan', '--approve-plan', '--task-id', env.SC_TASK_ID,
    '--mode', 'manual', '--files', 'craft-branches.yaml,calc.ts,calc.test.ts',
    '--acceptance', 'orders', '--plan-summary', '修复接口', '--json');
  fs.writeFileSync(path.join(cwd, 'calc.ts'), 'function calculate() {return 1;}');
  fs.writeFileSync(path.join(cwd, 'calc.test.ts'), 'calculate();');
  const context = run(sc, 'context-monitor.mjs', event).hookSpecificOutput.additionalContext;
  assert.match(context, /branches/u);
  assert.match(context, /call/u);
  const step = delivery('run');
  assert.equal(step.action, 'map');
  assert.ok(step.analysis.performed.includes('knowledge'));
  assert.ok(step.impact.business.focus.selected.length);
  assert.ok(step.impact.business.semantic.edges.some((edge) => edge.kind === 'call'));
  assert.equal(step.analysis.health.status, 'observed');
  assert.equal(step.analysis.experiment.status, 'absent');
});
