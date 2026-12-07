import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pluginRoot = join(root, "plugins", "craft-context");
const read = (path) => readFileSync(join(pluginRoot, path), "utf8");

const v2Tools = [
  "craft_self_evolution_record",
  "craft_self_evolution_promote_project",
  "craft_self_evolution_promote_global",
  "craft_self_evolution_lookup",
  "craft_self_evolution_status",
  "craft_self_evolution_feedback_bound",
  "craft_self_evolution_world_model",
  "craft_self_evolution_scenario",
  "craft_self_evolution_notes",
];

async function exchange(messages) {
  const data = mkdtempSync(join(tmpdir(), "craft-marketplace-mcp-"));
  const child = spawn(process.execPath, [join(pluginRoot, "dist/plugin/craft-mcp.cjs"), "--product", "context"], {
    cwd: pluginRoot,
    env: {
      ...process.env,
      CRAFT_DATA_DIR: data,
      CRAFT_CONTINUOUS_LEARNING: "0",
      CRAFT_EXPERIENCE_ASSET_MIGRATION: "0",
      CRAFT_CONTEXT_MEMBERS: "knowledge,memory,experience,codebase,notes,eval,runtime",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const parsed = stdout.trim().split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
    if (messages.every((message) => parsed.some((response) => response.id === message.id))) {
      child.kill();
      rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      return parsed;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  child.kill();
  rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  throw new Error(`MCP response timeout: ${stderr}`);
}

test("marketplace ships one bundled self-evolution MCP and Hook", () => {
  const bundle = read("dist/plugin/craft-mcp.cjs");
  const hook = read("dist/plugin/craft-codex-hook.cjs");
  for (const tool of v2Tools) {
    assert.ok(bundle.includes(tool), `bundle must contain ${tool}`);
    assert.ok(read("skills/craft-context/SKILL.md").includes(tool), `skill must document ${tool}`);
  }
  assert.match(hook, /self_evolution/u);
  assert.match(hook, /project_binding/u);
  assert.doesNotMatch(read("mcp.json"), /runtime\/craft-self-evolution/u);
  assert.doesNotMatch(read(".mcp.json"), /runtime\/craft-self-evolution/u);
  assert.doesNotMatch(read("hooks/codex-hooks.json"), /runtime\/craft-self-evolution/u);
});

test("bundled Context MCP exposes v2 tools and rejects missing project binding", async () => {
  const responses = await exchange([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "craft_self_evolution_status", arguments: {} } },
  ]);
  const names = responses.find((response) => response.id === 2).result.tools.map((tool) => tool.name);
  // The v2 self-evolution and markdown surfaces added tools; keep an explicit
  // ceiling so future growth stays a reviewed release decision.
  assert.ok(names.length <= 100);
  for (const tool of v2Tools) assert.ok(names.includes(tool), tool);
  const denied = responses.find((response) => response.id === 3);
  assert.equal(denied.result.isError, true);
  assert.match(denied.result.content[0].text, /project_binding|binding/u);
});

test("installer has no legacy runtime fallback", () => {
  const installer = read("install.ps1");
  assert.doesNotMatch(installer, /runtime\\craft-self-evolution/u);
  assert.match(installer, /craft-mcp\.cjs/u);
  assert.match(installer, /craft-codex-hook\.cjs/u);
});
