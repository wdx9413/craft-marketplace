#!/usr/bin/env node
/**
 * Sync lightweight tri-host CLI plugins directly from `craft-capability/dist/plugins`
 * into `craft-marketplace/plugins/`, enforcing:
 *   1) Tri-host parallel manifests (.claude-plugin, .codex-plugin, .antigravity-plugin)
 *   2) Zero test / eval / design-doc payload leakage
 *   3) Hard always-loaded token budget <= 2000 tokens across all selected plugins
 */
import { createHash } from "node:crypto";
import { sourceProvenance } from "./source-provenance.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkMarketplaceTokenBudget } from "./token-budget-check.mjs";

const REQUIRED_MANIFESTS = [
  ".claude-plugin/plugin.json",
  ".codex-plugin/plugin.json",
  ".antigravity-plugin/plugin.json",
];

const FORBIDDEN_PATTERNS = [
  /(?:^|\/)test-[^/]+\.mjs$/u,
  /(?:^|\/)evals(?:\/|$)/u,
  /(?:^|\/)craft-eval(?:\/|$)/u,
  /(?:^|\/)docs\/design(?:\/|$)/u,
];

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

export function validatePluginSource(pluginDir, name) {
  const errors = [];
  for (const rel of REQUIRED_MANIFESTS) {
    const full = path.join(pluginDir, rel);
    if (!fs.existsSync(full)) {
      errors.push(`${name}: missing required manifest ${rel}`);
      continue;
    }
    const parsed = JSON.parse(fs.readFileSync(full, "utf8"));
    if (parsed.name !== name) errors.push(`${name}: manifest ${rel} name mismatch (${parsed.name})`);
  }
  for (const rel of walkFiles(pluginDir)) {
    if (FORBIDDEN_PATTERNS.some((re) => re.test(rel))) {
      errors.push(`${name}: forbidden test/eval/design artifact in payload: ${rel}`);
    }
  }
  return errors;
}

export function syncFromCapability(sourcePluginsRoot, marketplaceRoot, options = {}) {
  const apply = options.apply === true;
  const components = options.components ?? ["craft-codebase", "craft-super-code", "craft-context", "craft-datasec", "craft-slim", "craft-usage"];
  const errors = [];
  const synced = [];

  for (const name of components) {
    const src = path.join(sourcePluginsRoot, name);
    if (!fs.existsSync(src)) {
      errors.push(`missing built plugin in source: ${name}`);
      continue;
    }
    errors.push(...validatePluginSource(src, name));
  }
  if (errors.length > 0) {
    return { ok: false, errors, synced, budget: null };
  }

  const budget = checkMarketplaceTokenBudget(sourcePluginsRoot, { plugins: components });
  if (!budget.ok) return {ok:false,errors:["token budget exceeded or missing core plugins"],synced,budget};
  const destPluginsRoot = path.join(marketplaceRoot, "plugins");
  if (apply) {
    fs.mkdirSync(destPluginsRoot, { recursive: true });
    for (const name of components) {
      const src = path.join(sourcePluginsRoot, name);
      const dst = path.join(destPluginsRoot, name);
      fs.rmSync(dst, { recursive: true, force: true });
      fs.cpSync(src, dst, { recursive: true });
      synced.push(name);
    }
    const releasePath = path.join(marketplaceRoot, "release.json");
    if (fs.existsSync(releasePath)) {
      const existing = JSON.parse(fs.readFileSync(releasePath, "utf8"));
      const allComponents = fs.readdirSync(destPluginsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      const componentDigests = {};
      for (const name of allComponents) {
        const files = walkFiles(path.join(destPluginsRoot, name)).sort();
        const hash = createHash("sha256");
        for (const rel of files) {
          hash.update(rel);
          hash.update("\0");
          hash.update(fs.readFileSync(path.join(destPluginsRoot, name, rel)));
        }
        componentDigests[name] = { files: files.length, payload_digest: hash.digest("hex") };
      }
      const firstManifestPath = path.join(destPluginsRoot, allComponents[0], ".claude-plugin", "plugin.json");
      const releaseVersion = fs.existsSync(firstManifestPath)
        ? (JSON.parse(fs.readFileSync(firstManifestPath, "utf8")).version || existing.version)
        : existing.version;
      const cap = path.resolve(sourcePluginsRoot, "../..");
      const provenance = fs.existsSync(path.join(cap, ".git")) ? sourceProvenance(cap, releaseVersion) : null;
      for (const rel of [".agents/plugins/marketplace.json", ".claude-plugin/marketplace.json"]) {
        const file = path.join(marketplaceRoot,rel);
        if (!fs.existsSync(file)) continue;
        const manifest = JSON.parse(fs.readFileSync(file,"utf8"));
        manifest.version = releaseVersion;
        if (rel.startsWith(".claude")) {
          manifest.description = "Craft 六个本地 CLI 插件";
          for (const item of manifest.plugins) {
            const pluginFile = path.join(destPluginsRoot,item.name,".claude-plugin/plugin.json");
            if (fs.existsSync(pluginFile)) item.description = JSON.parse(fs.readFileSync(pluginFile,"utf8")).description;
          }
        }
        fs.writeFileSync(file,JSON.stringify(manifest,null,2)+"\n");
      }
      const common = path.resolve(cap, '../craft-common');
      const shared = fs.existsSync(path.join(common, '.git')) ? sourceProvenance(common, releaseVersion) : null;
      const buildInputs = Array.isArray(existing.build_inputs)
        ? existing.build_inputs.map((entry) => {
            if (entry?.name === "craft-capability" && provenance) return { ...entry, commit:provenance.source_commit, state:provenance.source_state, snapshot:provenance.source_tree_digest };
            if (entry?.name === "craft-capability" && options.capabilityCommit) {
              return { ...entry, commit: options.capabilityCommit };
            }
          if (entry?.name === 'craft-common' && shared) return { ...entry, commit: shared.source_commit, state: shared.source_state, snapshot: shared.source_tree_digest };
            if (entry?.name === "craft-common" && options.commonCommit) {
              return { ...entry, commit: options.commonCommit };
            }
            return entry;
          })
        : existing.build_inputs;
      const updated = {
        ...existing,
        version: releaseVersion,
        delivery_mode: "tri-host-cli-plugins",
        components: allComponents,
        claude_components: allComponents,
        ...(options.capabilityCommit
          ? {
              source_state: "committed",
              source_note: `v${releaseVersion} tri-host CLI plugins synchronized from committed craft-capability (${options.capabilityCommit})${options.commonCommit ? ` and craft-common (${options.commonCommit})` : ""}.`,
            }
          : {}),
        ...(provenance ? { ...provenance, source_repository:buildInputs?.find(e=>e.name==="craft-capability")?.repository ?? "craft-capability" } : {}),
        build_inputs: buildInputs,
        cli_plugins: componentDigests,
      };
      fs.writeFileSync(releasePath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    }
  }

  return { ok: errors.length === 0, errors, synced, budget };
}

const invokedDirectly = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  const readFlag = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const capabilityCommit = readFlag("--capability-commit");
  const commonCommit = readFlag("--common-commit");
  const skipValues = new Set([capabilityCommit, commonCommit].filter(Boolean));
  const sourceArg = argv.find((a) => !a.startsWith("--") && !skipValues.has(a));
  if (!sourceArg) {
    console.error("Usage: node scripts/sync-from-capability.mjs <craft-capability/dist/plugins> [--apply] [--capability-commit SHA] [--common-commit SHA]");
    process.exit(2);
  }
  const result = syncFromCapability(path.resolve(sourceArg), process.cwd(), { apply, capabilityCommit, commonCommit });
  if (!result.ok) {
    for (const e of result.errors) console.error(`ERROR: ${e}`);
    process.exit(1);
  }
  console.log(`SYNC ${apply ? "APPLIED" : "CHECKED"} | plugins=${result.synced.join(",") || "(dry-run)"} | tokens=${result.budget.totalTokens}/${result.budget.maxTokens}`);
}
