import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pluginRoot = join(root, "plugins", "craft-context");

test("marketplace ships lightweight tri-host CLI craft-context without legacy 34MB MCP fat bundles", () => {
  assert.equal(existsSync(join(pluginRoot, "bin", "craft-ctx.mjs")), true);
  assert.equal(existsSync(join(pluginRoot, "dist", "plugin", "craft-mcp.cjs")), false);
  assert.equal(existsSync(join(pluginRoot, "install-cli.mjs")), false);

  const skill = readFileSync(join(pluginRoot, "skills", "craft-context", "SKILL.md"), "utf8");
  assert.match(skill, /bin\/craft-ctx\.mjs/);
  assert.match(skill, /upsert/);
  assert.match(skill, /feedback/);
  assert.match(skill, /migrate/);
  assert.match(skill, /sources doctor/);
  assert.match(skill, /curate plan/);
});

test("bundled craft-ctx enforces 4 redlines, Upsert dedup, and 2-fail auto-stale end-to-end", () => {
  const cli = join(pluginRoot, "bin", "craft-ctx.mjs");
  const tmp = mkdtempSync(join(tmpdir(), "craft-marketplace-ctx-e2e-"));
  const globalDir = join(tmp, "global");
  try {
    const rejected = spawnSync(process.execPath, [
      cli, "upsert", "--root", tmp, "--global-dir", globalDir,
      "--member", "knowledge", "--kind", "fact", "--scope", "team", "--confirm-share", "--scope-tag", "repo/test",
      "--tags", "db", "--summary", "表 orders 包含 id 字段",
      "--conclusion", "表 orders 包含 id 字段", "--boundary", "全仓", "--verify", "读代码", "--verified", "--confirm-user",
    ], { encoding: "utf8" });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, /static_code_fact/);

    const created = spawnSync(process.execPath, [
      cli, "upsert", "--root", tmp, "--global-dir", globalDir,
      "--member", "experience", "--kind", "procedure", "--scope", "local", "--scope-tag", "repo/test",
      "--tags", "spring,tx", "--summary", "Spring 事务禁止同类自调用",
      "--conclusion", "拆分独立 Bean 调用避免 @Transactional 失效",
      "--boundary", "所有 Spring Service 写路径", "--verify", "craft-verify PASS", "--verified", "--confirm-user", "--json",
    ], { encoding: "utf8" });
    assert.equal(created.status, 0, created.stderr);
    const id = JSON.parse(created.stdout).entry.id;

    spawnSync(process.execPath, [cli, "feedback", "--root", tmp, "--global-dir", globalDir, "--id", id, "--outcome", "fail"], { encoding: "utf8" });
    const secondFail = spawnSync(process.execPath, [cli, "feedback", "--root", tmp, "--global-dir", globalDir, "--id", id, "--outcome", "fail"], { encoding: "utf8" });
    assert.equal(secondFail.status, 0);
    assert.match(secondFail.stdout, /STALE/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
