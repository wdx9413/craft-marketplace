import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("Marketplace ships self-contained tri-host Craft Context CLI plugin with zero OS installer", async () => {
  const root = resolve(import.meta.dirname, "..");
  const pluginRoot = join(root, "plugins", "craft-context");

  for (const rel of [
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
    ".antigravity-plugin/plugin.json",
    "skills/craft-context/SKILL.md",
    "bin/craft-ctx.mjs",
  ]) {
    assert.equal(existsSync(join(pluginRoot, rel)), true, `missing ${rel}`);
  }
  // Option B: pure plugin-internal execution, no ~/.local/bin installer or fat MCP bundle
  assert.equal(existsSync(join(pluginRoot, "install-cli.mjs")), false);
  assert.equal(existsSync(join(pluginRoot, "mcp.json")), false);

  const manifest = JSON.parse(await readFile(join(pluginRoot, ".antigravity-plugin/plugin.json"), "utf8"));
  assert.equal(manifest.name, "craft-context");
  assert.equal(manifest.skills, "./skills/");
  assert.equal(existsSync(join(pluginRoot, "hooks.json")), true);

  const temporary = await mkdtemp(join(tmpdir(), "craft-marketplace-ctx-cli-"));
  try {
    const cli = join(pluginRoot, "bin", "craft-ctx.mjs");
    const res = spawnSync(process.execPath, [cli, "search", "smoke", "--root", temporary, "--global-dir", join(temporary, "global")], {
      cwd: temporary,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.equal(res.error, undefined, res.error?.message);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /no relevant context notes/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
