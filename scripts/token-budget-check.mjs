#!/usr/bin/env node
/**
 * Token Budget Gate for Craft Marketplace plugins.
 *
 * Measures BOTH always-loaded prompt footprint (SKILL.md frontmatter + commands/
 * agents frontmatter + hook injection ceilings) AND on-demand footprint
 * (SKILL.md bodies + references/*.md) across plugins, enforcing hard redlines:
 *   - Core frontmatter always-loaded <= 2000 tokens (MAX_ALWAYS_LOADED_TOKENS)
 *   - Core frontmatter + hook injections <= 2600 tokens (MAX_ALWAYS_LOADED_WITH_HOOKS)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_ALWAYS_LOADED_TOKENS = 2000;
export const MAX_ALWAYS_LOADED_WITH_HOOKS = 2600;
export const CORE_PLUGINS = ["craft-codebase", "craft-super-code", "craft-context"];

const HOOK_INJECTION_CEILING_CHARS = {
  "craft-context": 1200,
  "craft-super-code": 420,
};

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

function splitFrontmatter(markdown) {
  if (!markdown.startsWith("---")) return { frontmatter: "", body: markdown };
  const parts = markdown.split(/^---$/mu);
  if (parts.length < 3) return { frontmatter: "", body: markdown };
  return { frontmatter: parts[1].trim(), body: parts.slice(2).join("---").trim() };
}

/** Conservative bilingual token estimator (~3 chars per token). */
export function estimateTokens(chars) {
  return Math.ceil(chars / 3);
}

export function auditPluginBudget(pluginDir, pluginName = path.basename(pluginDir)) {
  let frontmatterChars = 0;
  let bodyChars = 0;
  let referenceChars = 0;
  let skillCount = 0;
  let referenceCount = 0;
  for (const file of walkMarkdownFiles(path.join(pluginDir, "skills"))) {
    const raw = fs.readFileSync(file, "utf8");
    if (path.basename(file) === "SKILL.md") {
      skillCount += 1;
      const { frontmatter, body } = splitFrontmatter(raw);
      frontmatterChars += frontmatter.length;
      bodyChars += body.length;
    } else if (file.includes(`${path.sep}references${path.sep}`)) {
      referenceCount += 1;
      referenceChars += raw.length;
    }
  }
  for (const sub of ["commands", "agents"]) {
    for (const file of walkMarkdownFiles(path.join(pluginDir, sub))) {
      const { frontmatter } = splitFrontmatter(fs.readFileSync(file, "utf8"));
      frontmatterChars += frontmatter.length;
    }
  }
  const hasMcp = fs.existsSync(path.join(pluginDir, ".mcp.json")) || fs.existsSync(path.join(pluginDir, "mcp.json"));
  const hookInjectChars = HOOK_INJECTION_CEILING_CHARS[pluginName] ?? 0;
  const tokens = estimateTokens(frontmatterChars);
  const hookInjectTokens = estimateTokens(hookInjectChars);
  const bodyTokens = estimateTokens(bodyChars);
  const referenceTokens = estimateTokens(referenceChars);
  return {
    skillCount,
    referenceCount,
    frontmatterChars,
    hookInjectChars,
    bodyChars,
    referenceChars,
    estimatedTokens: tokens,
    hookInjectTokens,
    alwaysOnWithHooksTokens: tokens + hookInjectTokens,
    bodyTokens,
    referenceTokens,
    onDemandTokens: bodyTokens + referenceTokens,
    hasMcp,
  };
}

export function checkMarketplaceTokenBudget(pluginsRoot, options = {}) {
  const plugins = options.plugins ?? CORE_PLUGINS;
  const maxTokens = options.maxTokens ?? MAX_ALWAYS_LOADED_TOKENS;
  const maxWithHooks = options.maxWithHooks ?? MAX_ALWAYS_LOADED_WITH_HOOKS;
  const breakdown = [];
  let totalTokens = 0;
  let totalHookInjectTokens = 0;
  let totalOnDemandTokens = 0;
  const missing = [];

  for (const name of plugins) {
    const dir = path.join(pluginsRoot, name);
    if (!fs.existsSync(dir)) {
      missing.push(name);
      continue;
    }
    const stat = auditPluginBudget(dir, name);
    totalTokens += stat.estimatedTokens;
    totalHookInjectTokens += stat.hookInjectTokens;
    totalOnDemandTokens += stat.onDemandTokens;
    breakdown.push({ name, ...stat });
  }

  const totalAlwaysOnWithHooks = totalTokens + totalHookInjectTokens;
  const ok = missing.length === 0 && totalTokens <= maxTokens && totalAlwaysOnWithHooks <= maxWithHooks;
  return {
    ok,
    totalTokens,
    maxTokens,
    totalHookInjectTokens,
    totalAlwaysOnWithHooks,
    maxWithHooks,
    remainingHeadroom: maxTokens - totalTokens,
    remainingWithHooksHeadroom: maxWithHooks - totalAlwaysOnWithHooks,
    totalOnDemandTokens,
    missing,
    breakdown,
  };
}

const invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const root = process.argv[2] && process.argv[2] !== '--all' ? path.resolve(process.argv[2]) : path.join(process.cwd(), 'plugins');
  const all = process.argv.includes("--all");
  const report = checkMarketplaceTokenBudget(
    root,
    all ? { plugins: [...CORE_PLUGINS, "craft-datasec", "craft-usage", "craft-slim"], maxTokens: 3200, maxWithHooks: 3800 } : {},
  );
  for (const item of report.breakdown) {
    console.log(`${item.name}: skills=${item.skillCount} refs=${item.referenceCount} fm=${item.estimatedTokens}t hook_max=${item.hookInjectTokens}t on_demand=${item.onDemandTokens}t mcp=${item.hasMcp}`);
  }
  console.log(`ALWAYS_ON_FM: ${report.totalTokens}/${report.maxTokens}t (headroom=${report.remainingHeadroom}t) | WITH_HOOKS: ${report.totalAlwaysOnWithHooks}/${report.maxWithHooks}t (headroom=${report.remainingWithHooksHeadroom}t) | ON_DEMAND: ${report.totalOnDemandTokens}t — ${report.ok ? "PASS" : "FAIL"}`);
  if (report.missing.length) console.error(`MISSING plugins: ${report.missing.join(", ")}`);
  process.exitCode = report.ok ? 0 : 1;
}
