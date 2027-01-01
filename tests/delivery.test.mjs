import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';

test('packaged CLIs preserve independent acceptance through retirement and handoff', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'delivery-package-'));
  const root = path.join(home, 'repo');
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home,
    XDG_STATE_HOME: path.join(home, 'state'), CRAFT_DATA_DIR: path.join(home, 'data'), SC_TASK_ID: 'switch' };
  const git = (...args) => execFileSync('git', args, { cwd: root, env });
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  git('init', '-q', '-b', 'feature');
  write('test-old.mjs', 'import assert from "node:assert";\nassert.ok(true);');
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=local', 'commit', '-qm', 'base');
  function run(name, args, code = 0, session = 'dev') {
    const script = path.resolve(import.meta.dirname, `../plugins/craft-super-code/bin/craft-${name}.mjs`);
    const result = spawnSync(process.execPath, [script, ...args, '--json'], {
      cwd: root,
      env: { ...env, SC_SESSION_ID: session },
      encoding: 'utf8',
    });
    assert.equal(result.status, code, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /unknown option/);
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  const item = 'switch';
  const replacement = 'tests/switch.mjs';
  const data = (row) => ['--data', JSON.stringify([{ item, ...row }])];
  const plan = ['--mode', 'auto', '--files', 'app.mjs,test-old.mjs,tests/switch.mjs',
    '--plan-summary', '在本地设置中启用开关', '--acceptance', item, '--constraint', '仅本地设置，无外部服务'];
  assert.equal(run('classify', [...plan, '--gate', 'plan']).action, 'IMPLEMENT');
  const advance = () => run('delivery', ['advance']);
  const complete = (name, evidence) => {
    const { stage } = advance();
    assert.equal(stage.stage, name);
    const receipt = { stage: name, binding: stage.binding, result: 'pass', evidence };
    run('delivery', ['stage', '--data', JSON.stringify(receipt)]);
  };
  complete('requirements', ['用户看到已启用的开关', '仅本地设置，无外部服务', '开关关闭时新断言应失败']);
  complete('design', ['读取设置模块的默认值', '用真实导入代替常量断言', '恢复旧值可以回退']);
  complete('outcomes', ['单一结果为开关启用', '先替换断言再验证设置读取']);
  assert.equal(advance().action, 'implement');
  fs.unlinkSync(path.join(root, 'test-old.mjs'));
  write('app.mjs', 'export default true;');
  fs.mkdirSync(path.join(root, 'tests'));
  write(replacement, 'import app from "../app.mjs"; import assert from "node:assert"; assert.equal(app,true);');
  run('delivery', ['map', ...data({ files: ['app.mjs'], tests: [replacement], entry: 'settings', expected: 'enabled' })]);
  const verify = ['--mode', 'test', '--anti-gaming', '--cmd', 'node --test tests/switch.mjs'];
  run('verify', verify, 1);
  const ids = run('delivery', ['status'], 3).findings.map((f) => f.id);
  assert.equal(ids.length, 1);
  const review = ['--record-verdict', 'LGTM', '--model', 'fixture', '--summary', 'checked switch replacement'];
  run('review', review, 2);
  run('review', review, 0, 'review');
  const decision = data({ ids, replacement, reason: 'replaced trivial assertion with app behavior' });
  run('delivery', ['retire', '--actor', 'review', ...decision], 0, 'review');
  run('verify', verify);
  assert.equal(fs.existsSync(path.join(root, '.craft')), false);
  const report = path.join(home, 'coverage.lcov');
  // node v26 excludes the test file itself from default coverage; craft-coverage
  // --include-untracked counts it as changed, so the lcov must contain its SF record.
  execFileSync(process.execPath, ['--test', '--experimental-test-coverage', '--test-reporter=lcov',
    '--test-coverage-exclude=node_modules/**', `--test-reporter-destination=${report}`, replacement], { cwd: root, env });
  run('coverage', ['--coverage', report, '--include-untracked']);
  complete('documentation', ['仅替换本地开关测试', '默认值不涉及外部文档']);
  const qa = data({ result: 'pass', observed: 'switch enabled in settings', evidence: 'settings module exported true' });
  run('delivery', ['qa', ...qa], 2);
  run('delivery', ['qa', '--actor', 'qa', ...qa], 2);
  run('delivery', ['qa', ...qa], 2, 'review');
  run('delivery', ['qa', '--actor', 'qa', ...qa], 0, 'qa');
  complete('retro', ['检测到旧断言被删除', '旧用例只检查常量无法发现关闭状态', '保留设置模块的真实断言']);
  assert.equal(advance().action, 'acceptance_gate');
  const acceptance = [...plan, '--gate', 'acceptance', '--verify-exit', '0', '--review-verdict', 'LGTM'];
  assert.equal(run('classify', acceptance).action, 'READY');
  assert.equal(run('delivery', ['status']).ready, true);
  assert.equal(run('delivery', ['metrics']).groups[0].retries, 1);
  for (const host of ['codex', 'claude', 'antigravity']) {
    const handoff = run('handoff', ['rollover', '--host', host]);
    assert.equal(handoff.targetHost, host);
  }
  write('app.mjs', 'export default false;');
  assert.equal(run('delivery', ['status'], 3).ready, false);
});
