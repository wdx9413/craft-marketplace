import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pluginRoot = join(root, "plugins", "craft-context");
const required = [
  "dist/plugin/craft-mcp.cjs",
  "dist/plugin/craft-codex-hook.cjs",
  "skills/craft-context/SKILL.md",
  "install.ps1",
  "INSTALL.md",
  "mcp.json",
  ".mcp.json",
  "hooks/codex-hooks.json",
];

for (const relative of required) {
  const path = join(pluginRoot, relative);
  if (!existsSync(path)) throw new Error(`missing self-evolution runtime file: ${relative}`);
}

const skill = readFileSync(join(pluginRoot, "skills/craft-context/SKILL.md"), "utf8");
for (const tool of [
  "craft_self_evolution_record",
  "craft_self_evolution_promote_project",
  "craft_self_evolution_promote_global",
  "craft_self_evolution_lookup",
  "craft_self_evolution_status",
  "craft_self_evolution_feedback_bound",
  "craft_self_evolution_world_model",
  "craft_self_evolution_scenario",
  "craft_self_evolution_notes",
]) {
  if (!skill.includes(tool)) throw new Error(`skill does not document ${tool}`);
}

const bundle = readFileSync(join(pluginRoot, "dist/plugin/craft-mcp.cjs"), "utf8");
for (const tool of [
  "craft_self_evolution_record",
  "craft_self_evolution_promote_project",
  "craft_self_evolution_promote_global",
  "craft_self_evolution_lookup",
  "craft_self_evolution_status",
  "craft_self_evolution_feedback_bound",
  "craft_self_evolution_world_model",
  "craft_self_evolution_scenario",
  "craft_self_evolution_notes",
]) {
  if (!bundle.includes(tool)) throw new Error(`bundled MCP does not contain ${tool}`);
}

for (const manifest of ["mcp.json", ".mcp.json"]) {
  const config = JSON.parse(readFileSync(join(pluginRoot, manifest), "utf8"));
  const args = JSON.stringify(config.mcpServers?.["craft-context"]?.args ?? []);
  if (!args.includes("dist/plugin/craft-mcp.cjs") || !args.includes("--product")) throw new Error(`${manifest} does not launch the bundled Context MCP`);
}

const hooks = JSON.parse(readFileSync(join(pluginRoot, "hooks/codex-hooks.json"), "utf8"));
for (const event of ["UserPromptSubmit", "PostToolUse", "Stop"]) {
  const commands = JSON.stringify(hooks.hooks[event]);
  if (!commands.includes("dist/plugin/craft-codex-hook.cjs")) throw new Error(`${event} hook does not call the bundled Codex Hook`);
}

process.stdout.write("craft-context bundled self-evolution MCP and Hook are packaged for marketplace git distribution\n");
