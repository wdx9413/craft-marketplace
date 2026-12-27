import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

test('packaged worktree and context CLIs preserve task evidence across checkout removal', (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'packaged-task-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(base, 'source');
  fs.mkdirSync(root);
  const env = { ...process.env, HOME: base, USERPROFILE: base, CRAFT_DATA_DIR: path.join(base, 'data'), XDG_STATE_HOME: base, CRAFT_TRACE_DIR: path.join(base, 'trace'), SC_SESSION_ID: 'fixture', CRAFT_CTX_GLOBAL_DIR: path.join(base, 'ctx') };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const tool = (cwd, name, args, input) => {
    const plugin = name === 'craft-ctx' ? 'craft-context' : 'craft-super-code';
    const bin = path.resolve(import.meta.dirname, '../plugins', plugin, 'bin', `${name}.mjs`);
    const result = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: 'utf8', input: JSON.stringify(input || {}), timeout: 15000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout);
  };
  const cli = (cwd, ...args) => tool(cwd, 'craft-worktree', [...args, '--json']);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture-local');
  git(root, 'commit', '-qm', 'initial', '--allow-empty');
  const task = cli(root, 'start', '--topic', 'retry audit');
  const wt = task.worktreePath;
  tool(base, 'session-start', [], { cwd: base, session_id: 'fixture' });
  const session = tool(wt, 'session-start', [], { cwd: wt, session_id: 'fixture' });
  assert.ok(JSON.stringify(session).includes(task.taskId));
  const file = path.join(wt, 'retry.ts');
  fs.writeFileSync(file, 'staged');
  git(wt, 'add', 'retry.ts');
  fs.writeFileSync(file, 'working');
  tool(wt, 'stop-gate', [], { cwd: wt, session_id: 'fixture' });
  const checkpoint = cli(root, 'history', '--task', task.taskId).snapshot;
  assert.equal(checkpoint.files, 1);
  const compact = { hook_event_name: 'PostCompact', session_id: 'fixture' };
  for (const cwd of [base, wt, root]) tool(cwd, 'context-monitor', [], { ...compact, cwd });
  const offer = tool(base, 'context-monitor', [], { cwd: base, hook_event_name: 'PostToolUse', session_id: 'fixture' });
  assert.match(offer.hookSpecificOutput.additionalContext, /换个会话继续/);
  const ready = tool(wt, 'craft-handoff', ['rollover', '--host', 'codex', '--json', '--data', JSON.stringify({
    goal: 'Retry audit', next: ['Check the staged change']
  })]);
  assert.equal(ready.workspaceRoot, base);
  assert.equal(ready.activeRoot, wt);
  // 0.43 payload returns handoffPath as an absolute path; path.join(base, absolute)
  // would produce an invalid mixed path on Windows.
  const handoffFile = path.isAbsolute(ready.handoffPath) ? ready.handoffPath : path.join(base, ready.handoffPath);
  assert.match(fs.readFileSync(handoffFile, 'utf8'), /Check the staged change/);
  assert.equal(ready.repositories.length, 1);
  assert.ok(ready.prompt.includes(ready.ticket));
  env.SC_SESSION_ID = 'receiver';
  tool(base, 'session-start', [], { cwd: base, session_id: 'receiver' });
  const accepted = tool(base, 'craft-handoff', ['rollover', '--host', 'codex', '--accept', ready.ticket, '--json']);
  assert.equal(accepted.mode, 'accepted');
  assert.equal(accepted.repositories[0].taskId, task.taskId);
  assert.equal(git(wt, 'show', ':retry.ts'), 'staged');
  assert.equal(fs.readFileSync(file, 'utf8'), 'working');
  git(wt, 'commit', '-qam', 'retry');
  cli(wt, 'release', '--decision', 'Retry only idempotent operations with a bounded interval');
  git(root, 'merge', '--ff-only', task.branch);
  cli(root, 'cleanup', '--branch', task.branch, '--apply');
  assert.ok(!fs.existsSync(wt));
  const result = tool(root, 'craft-ctx', ['distill', '--task', task.taskId, '--json']);
  assert.equal(result.candidates[0].trustState, 'draft');
  const dest = path.join(base, 'recover');
  cli(root, 'recover', '--task', task.taskId, '--snapshot', checkpoint.id, '--apply', '--path', dest);
  assert.equal(git(dest, 'show', ':retry.ts'), 'staged');
  assert.equal(fs.readFileSync(path.join(dest, 'retry.ts'), 'utf8'), 'working');
});
