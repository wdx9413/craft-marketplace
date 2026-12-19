#!/usr/bin/env node
/**
 * Token Budget Gate for Craft Marketplace core plugins.
 *
 * Measures always-loaded prompt footprint (SKILL.md frontmatter + commands/
 * agents descriptions + MCP server flag) across `craft-codebase`,
 * `craft-super-code`, and `craft-context` and enforces the hard redline
 * (`MAX_ALWAYS_LOADED_TOKENS = 2000`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_ALWAYS_LOADED_TOKENS = 2000;
export const CORE_PLUGINS = ["craft-codebase", "craft-super-code", "craft-context"];

function walkMarkdownFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name.endsWith(".md")) results.push(full);
    }
  }
  return results.sort();
}

function extractFrontmatter(markdown) {
  if (!markdown.startsWith("---")) return "";
  const parts = markdown.split(/^---$/mu);
  return parts.length >= 3 ? parts[1].trim() : "";
}

/** Conservative bilingual token estimator (~3 chars per token). */
export function estimateTokens(chars) {
  return Math.ceil(chars / 3);
}

export function auditPluginBudget(pluginDir) {
  let frontmatterChars = 0;
  let skillCount = 0;
  for (const file of walkMarkdownFiles(path.join(pluginDir, "skills"))) {
    if (path.basename(file) !== "SKILL.md") continue;
    skillCount += 1;
    frontmatterChars += extractFrontmatter(fs.readFileSync(file, "utf8")).length;
  }
  for (const sub of ["commands", "agents"]) {
    for (const file of walkMarkdownFiles(path.join(pluginDir, sub))) {
      frontmatterChars += extractFrontmatter(fs.readFileSync(file, "utf8")).length;
    }
  }
  const hasMcp = fs.existsSync(path.join(pluginDir, ".mcp.json")) || fs.existsSync(path.join(pluginDir, "mcp.json"));
  const tokens = estimateTokens(frontmatterChars);
  return { skillCount, frontmatterChars, estimatedTokens: tokens, hasMcp };
}

export function checkMarketplaceTokenBudget(pluginsRoot, options = {}) {
  const plugins = options.plugins ?? CORE_PLUGINS;
  const maxTokens = options.maxTokens ?? MAX_ALWAYS_LOADED_TOKENS;
  const breakdown = [];
  let totalTokens = 0;
  const missing = [];

  for (const name of plugins) {
    const dir = path.join(pluginsRoot, name);
    if (!fs.existsSync(dir)) {
      missing.push(name);
      continue;
    }
    const stat = auditPluginBudget(dir);
    totalTokens += stat.estimatedTokens;
    breakdown.push({ name, ...stat });
  }

  const ok = missing.length === 0 && totalTokens <= maxTokens;
  return { ok, totalTokens, maxTokens, missing, breakdown };
}

const invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const root = process.argv[2] && process.argv[2] !== '--all' ? path.resolve(process.argv[2]) : path.join(process.cwd(), 'plugins');
  const report = checkMarketplaceTokenBudget(root, process.argv.includes("--all") ? {plugins:[...CORE_PLUGINS,"craft-datasec","craft-usage","craft-slim"]} : {});
  for (const item of report.breakdown) {
    console.log(`${item.name}: skills=${item.skillCount} chars=${item.frontmatterChars} est_tokens=${item.estimatedTokens} mcp=${item.hasMcp}`);
  }
  console.log(`TOTAL: ${report.totalTokens}/${report.maxTokens} tokens — ${report.ok ? "PASS" : "FAIL"}`);
  if (report.missing.length) console.error(`MISSING plugins: ${report.missing.join(", ")}`);
  process.exitCode = report.ok ? 0 : 1;
}
