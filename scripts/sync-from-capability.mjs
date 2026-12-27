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

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;

const FORBIDDEN_PATTERNS = [
  /(?:^|\/)test-[^/]+\.mjs$/u,
  /(?:^|\/)evals(?:\/|$)/u,
  /(?:^|\/)craft-eval(?:\/|$)/u,
  /(?:^|\/)docs\/design(?:\/|$)/u,
  /(?:^|\/)tests?\//u,
  /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/iu,
  /(?:^|\/)test-[^/]+\.ts$/u,
  /(?:^|\/)\.super-code\/loop(?:\/|$)/u,
  /(?:^|\/)\.craft\/tmp(?:\/|$)/u,
];

function compareSemver(a, b) {
  const parts = b.split('.');
  for (const [i, value] of a.split('.').entries()) {
    if (value !== parts[i]) return value.length - parts[i].length || (value < parts[i] ? -1 : 1);
  }
  return 0;
}

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw Error(`Unsupported plugin entry: ${entry.name}`);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

export function payloadInfo(dir) {
  const files = walkFiles(dir).sort();
  const hash = createHash('sha256');
  for (const rel of files) hash.update(rel).update('\0').update(fs.readFileSync(path.join(dir, rel)));
  return { files: files.length, payload_digest: hash.digest('hex') };
}

export function validatePluginSource(pluginDir, name) {
  const errors = [];
  if (!fs.lstatSync(pluginDir).isDirectory()) return [`${name}: expected a plugin directory`];
  let files;
  try { files = walkFiles(pluginDir); } catch (error) { return [`${name}: ${error.message}`]; }
  const versions = {};
  for (const rel of REQUIRED_MANIFESTS) {
    const full = path.join(pluginDir, rel);
    if (!fs.existsSync(full)) {
      errors.push(`${name}: missing required manifest ${rel}`);
      continue;
    }
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { return [`${name}: invalid manifest ${rel}`]; }
    if (!parsed || typeof parsed !== 'object') return [`${name}: invalid manifest ${rel}`];
    if (parsed.name !== name) errors.push(`${name}: manifest ${rel} name mismatch (${parsed.name})`);
    if (typeof parsed.version !== 'string' || !SEMVER_RE.test(parsed.version)) {
      errors.push(`${name}: manifest ${rel} version is not a plain semver (${parsed.version})`);
    }
    versions[rel] = parsed.version;
  }
  const hostVersions = Object.values(versions);
  if (hostVersions.length === REQUIRED_MANIFESTS.length && new Set(hostVersions).size > 1) {
    errors.push(
      `${name}: tri-host manifest versions disagree (claude=${versions[".claude-plugin/plugin.json"]}, codex=${versions[".codex-plugin/plugin.json"]}, antigravity=${versions[".antigravity-plugin/plugin.json"]})`
    );
  }
  for (const rel of files) {
    // This production CLI checks test quality. Keep the exclusion exact to the plugin and path.
    if (name === 'craft-super-code' && rel === 'bin/test-quality-check.mjs') continue;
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
  const versions = new Set();
  if (!Array.isArray(components) || !components.length || components.some(name => !/^craft-[a-z][a-z-]*$/u.test(name))) {
    return { ok: false, errors: ['Invalid plugin selection'], synced, budget: null, warnings: [] };
  }

  for (const name of components) {
    const src = path.join(sourcePluginsRoot, name);
    if (!fs.existsSync(src)) {
      errors.push(`missing built plugin in source: ${name}`);
      continue;
    }
    const issues = validatePluginSource(src, name);
    errors.push(...issues);
    if (!issues.length) versions.add(JSON.parse(fs.readFileSync(path.join(src, REQUIRED_MANIFESTS[0]), 'utf8')).version);
  }
  if (versions.size > 1) errors.push('All plugins in a release must have the same version');
  if (errors.length > 0) {
    return { ok: false, errors, synced, budget: null, warnings: [] };
  }

  const budget = checkMarketplaceTokenBudget(sourcePluginsRoot, { plugins: components });
  if (!budget.ok) return {ok:false,errors:["token budget exceeded or missing core plugins"],synced,budget,warnings:[]};
  const warnings = [];
  const destPluginsRoot = path.join(marketplaceRoot, "plugins");
  const releasePath = path.join(marketplaceRoot, "release.json");
  const existing = fs.existsSync(releasePath) ? JSON.parse(fs.readFileSync(releasePath, "utf8")) : null;
  const [releaseVersion] = versions;
  const invalid = reason => ({ ok: false, errors: [reason], synced, budget, warnings });
  // Git releases refresh the tracked version marker without building an archive.
  const dist = path.join(marketplaceRoot, 'dist');
  const latest = path.join(dist, 'latest.txt');
  const dir = fs.lstatSync(dist, { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) return invalid('Invalid marketplace dist directory');
  const marker = fs.lstatSync(latest, { throwIfNoEntry: false });
  if (marker && (!marker.isFile() || marker.nlink !== 1)) return invalid('Invalid marketplace version marker');
  if (fs.lstatSync(destPluginsRoot, { throwIfNoEntry: false })?.isSymbolicLink()) return invalid('Invalid marketplace plugins directory');
  for (const name of components) {
    const dest = path.join(destPluginsRoot, name);
    if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) return invalid(`Invalid plugin destination: ${name}`);
    if (existing?.version === releaseVersion && !options.allowSameVersion) {
      const current = existing.cli_plugins?.[name]?.payload_digest;
      const next = payloadInfo(path.join(sourcePluginsRoot, name)).payload_digest;
      if ((current && current !== next) || (fs.existsSync(dest) && payloadInfo(dest).payload_digest !== next)) {
        return invalid(`${name}: changed bytes at the same version ${releaseVersion}; bump version or pass --allow-same-version explicitly`);
      }
    }
  }
  if (existing) {
    if (existing.version !== undefined && (typeof existing.version !== 'string' || !SEMVER_RE.test(existing.version))) return invalid('Invalid release version');
    if (existing.version !== undefined && compareSemver(releaseVersion, existing.version) < 0 && options.allowDowngrade !== true) {
      return {
        ok: false,
        errors: [`Component version must not decrease: existing ${existing.version} > new ${releaseVersion} (pass allowDowngrade for explicit rollback)`],
        synced,
        budget,
        warnings,
      };
    }
    const ledger = existing.component_releases;
    if (ledger && typeof ledger === "object" && releaseVersion) {
      for (const [component, entry] of Object.entries(ledger)) {
        if (entry && typeof entry === "object" && entry.version && entry.version !== releaseVersion) {
          warnings.push(`component_releases.${component} version ${entry.version} differs from release version ${releaseVersion} (component ledger is owned by sync-component.mjs)`);
        }
      }
    }
  }
  if (apply) {
    fs.mkdirSync(destPluginsRoot, { recursive: true });
    for (const name of components) {
      const src = path.join(sourcePluginsRoot, name);
      const dst = path.join(destPluginsRoot, name);
      fs.rmSync(dst, { recursive: true, force: true });
      fs.cpSync(src, dst, { recursive: true });
      synced.push(name);
    }
    if (existing) {
      const allComponents = fs.readdirSync(destPluginsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      const componentDigests = {};
      for (const name of allComponents) {
        componentDigests[name] = payloadInfo(path.join(destPluginsRoot, name));
      }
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
      if (marker) fs.writeFileSync(latest, `${releaseVersion}\n`, 'utf8');
    }
  }

  return { ok: errors.length === 0, errors, synced, budget, warnings };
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
    console.error("Usage: node scripts/sync-from-capability.mjs <craft-capability/dist/plugins> [--apply] [--allow-same-version|--allow-downgrade] [--capability-commit SHA] [--common-commit SHA]");
    process.exit(2);
  }
  const result = syncFromCapability(path.resolve(sourceArg), process.cwd(), { apply, capabilityCommit, commonCommit,
    allowSameVersion: argv.includes('--allow-same-version'), allowDowngrade: argv.includes('--allow-downgrade') });
  for (const warning of result.warnings) console.warn(`WARN: ${warning}`);
  if (!result.ok) {
    for (const e of result.errors) console.error(`ERROR: ${e}`);
    process.exit(1);
  }
  console.log(`SYNC ${apply ? "APPLIED" : "CHECKED"} | plugins=${result.synced.join(",") || "(dry-run)"} | tokens=${result.budget.totalTokens}/${result.budget.maxTokens}`);
}
