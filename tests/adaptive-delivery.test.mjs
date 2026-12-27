import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

function prepareDelivery(delivery) {
  const phases = [
    ['requirements', ['订单接口返回可观察的结果', '保留当前项目结构', '检查状态条件和正常路径']],
    ['design', ['沿用现有接口调用路径', '只修改受影响的订单逻辑', '回退后重新验证调用链']],
    ['outcomes', ['订单查询的单个结果', '复验订单接口的关联测试']],
  ];
  for (const [name, evidence] of phases) {
    const { action, stage } = delivery('advance');
    assert.equal(action, name);
    const data = { stage: name, binding: stage.binding, result: 'pass', evidence };
    delivery('stage', '--data', JSON.stringify(data));
  }
}

test('shipped packages resolve team roles, route privately and distinguish probe contexts', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-roles-'));
  const cwd = path.join(home, 'repository');
  fs.mkdirSync(cwd);
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const env = { HOME: home, USERPROFILE: home, XDG_STATE_HOME: home, PATH: process.env.PATH, CRAFT_DATA_DIR: path.join(home, 'data') };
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
  env.SC_SESSION_ID = event.session_id;
  env.CRAFT_TRACE_DIR = path.join(home, 'events');
  const delivery = (...args) => run(sc, 'craft-delivery.mjs', {}, ...args, '--json');
  assert.equal(delivery('session').status, 'unknown');
  run('craft-datasec', 'hook.mjs', { ...event, cwd }, 'codex', 'UserPromptSubmit');
  assert.equal(delivery('session').events.UserPromptSubmit, 'ok');
  run(sc, 'craft-classify.mjs', {}, '--gate', 'plan', '--approve-plan', '--task-id', env.SC_TASK_ID,
    '--mode', 'manual', '--files', 'craft-branches.yaml,calc.ts,calc.test.ts',
    '--acceptance', 'orders', '--plan-summary', '修复接口', '--json');
  prepareDelivery(delivery);
  fs.writeFileSync(path.join(cwd, 'calc.ts'), 'function calculate() {return 1;}');
  fs.writeFileSync(path.join(cwd, 'calc.test.ts'), 'calculate();');
  const context = run(sc, 'context-monitor.mjs', event).hookSpecificOutput.additionalContext;
  assert.match(context, /branches/u);
  assert.match(context, /call/u);
  assert.ok(fs.readdirSync(path.join(home, 'craft/rollover')).some((file) => file.endsWith('.json')));
  const step = delivery('run');
  assert.equal(step.action, 'map');
  assert.ok(step.analysis.performed.includes('knowledge'));
  assert.ok(step.impact.business.focus.selected.length);
  assert.ok(step.impact.business.semantic.edges.some((edge) => edge.kind === 'call'));
  assert.equal(step.analysis.health.status, 'observed');
  assert.equal(step.analysis.experiment.status, 'absent');
});

const plugin = path.resolve(import.meta.dirname, '../plugins/craft-super-code');

test('marketplace includes the adaptive delivery guides', () => {
  for (const name of ['events', 'intelligence', 'assurance', 'efficiency']) {
    const guide = path.join(plugin, 'skills/craft-super-code/references', `${name}.md`);
    assert.ok(fs.statSync(guide).size > 0);
  }
});

test('approved delivery identifies affected tests and reuses unchanged evidence', (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'adaptive-delivery-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const env = {
    PATH: process.env.PATH,
    HOME: path.join(root, '.craft', 'home'),
    USERPROFILE: path.join(root, '.craft', 'home'),
    SC_TASK_ID: 'orders',
    SC_SESSION_ID: 'dev',
  };
  const exec = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, env, encoding: 'utf8' });
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const run = (name, ...args) => {
    const script = path.join(plugin, 'bin', `craft-${name}.mjs`);
    const raw = exec(process.execPath, script, ...args, '--json');
    assert.doesNotMatch(raw, /PRIVATE_MARKER/);
    return JSON.parse(raw);
  };
  exec('git', 'init', '-q', '-b', 'feature');
  write('orders.ts', 'export function order() {}\n');
  write('orders.test.ts', 'import { order } from "./orders";\norder();\n');
  write('package.json', JSON.stringify({ scripts: { test: 'PRIVATE_MARKER' } }));
  exec('git', 'add', '.');
  exec('git', '-c', 'user.name=Test', '-c', 'user.email=local', 'commit', '-qm', 'base');
  run('classify', '--mode', 'manual', '--gate', 'plan', '--approve-plan',
    '--files', 'orders.ts,orders.test.ts,package.json', '--acceptance', 'validate',
    '--plan-summary', '修复接口代码并验证测试');
  prepareDelivery((...args) => run('delivery', ...args));
  write('orders.ts', `export function order() {
  let status = "OPEN";
  if (status === "OPEN") {
    status = "PRIVATE_MARKER";
  }
  return status;
}
`);
  const pending = run('delivery', 'advance');
  assert.equal(pending.action, 'implement');
  assert.deepEqual(pending.missing, ['package.json']);
  write('package.json', JSON.stringify({ type: 'module', scripts: { test: 'PRIVATE_MARKER' } }));
  const first = run('delivery', 'run');
  assert.equal(first.action, 'map');
  const { selected } = first.analysis.event;
  assert.ok(Array.isArray(selected) && selected.length > 0);
  for (const id of selected) assert.equal(typeof id, 'string');
  const { projects, transitions, tests } = first.impact.business.intelligence;
  assert.ok(projects[0].stack.includes('typescript'));
  assert.ok(projects[0].build.includes('node'));
  assert.ok(transitions.some((edge) => edge.guarded));
  assert.ok(tests.some((item) => item.index === 1));
  assert.deepEqual(first.assurance.authority.grants, []);
  assert.equal(first.assurance.resume.action, 'start');
  assert.equal(first.learning.advisory, true);
  assert.equal(first.learning.refresh, true);
  assert.equal(first.efficiency.usage.causal, false);
  assert.ok(first.efficiency.cache.delta.length > 0);
  const second = run('delivery', 'run');
  assert.ok(second.efficiency.cache.reuse.length > 0);
  env.SC_TEST_IMPACT = 'off';
  const disabled = run('delivery', 'run');
  assert.equal(disabled.impact.status, 'disabled');
  assert.equal(disabled.efficiency.cache, undefined);
});
