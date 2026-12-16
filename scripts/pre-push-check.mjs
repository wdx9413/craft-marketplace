#!/usr/bin/env node
/**
 * Pre-push gate for this marketplace.
 *
 * A Host installs the plugin payloads under `plugins/`, not an archive of the
 * repository. A tracked archive is therefore a second, stale copy of the same
 * payload, and it is the single largest thing a clone can download. This gate
 * refuses to let one enter the index again, and reports how heavy the
 * repository has become so the fix is visible before it becomes expensive.
 *
 * It is a check, not a rewrite: history surgery and force pushes stay an
 * explicit human decision, made through `scripts/clean-history.mjs`.
 *
 * The size rule has one deliberate exception. A released plugin ships compiled
 * bundles that are legitimately several megabytes (the MCP server, the hook,
 * the TypeScript compiler, the learning worker). They are not stray build
 * output: `dist/plugin/build-inputs.json` attests each artifact with its
 * sha256, and the component is a published product. Those artifacts may cross
 * the limit; every other file, and every archive, may not. An unattested file
 * of the same name still fails, so the exception is the digest, not the path.
 *
 * Git invokes a pre-push hook with the remote name and URL as arguments and
 * the ref updates on stdin. Reading only argv made the pending range empty for
 * every real push, which is why the size rule never saw the payloads it was
 * written for. Both the hook protocol and direct `<base> <head>` invocation
 * (used by the tests and by operators) are supported here.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkMarketplaceTokenBudget, CORE_PLUGINS } from "./token-budget-check.mjs";

const root = process.cwd();
const git = (args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** A file above this size is a build artifact or a bundle, not a marketplace payload. */
const LARGE_FILE_BYTES = 4 * 1024 * 1024;
/** A repository whose Git directory exceeds this is carrying history nobody needs. */
const REPO_SIZE_BYTES = 32 * 1024 * 1024;

const problems = [];
const notes = [];

// 1. No archive may be tracked, in the index or in the commits about to be pushed.
const trackedArchives = git(["ls-files", "-z", "*.zip"]).split("\0").filter(Boolean);
for (const path of trackedArchives) problems.push(`archive is tracked: ${path}`);

/**
 * The components the release record publishes. A bundle outside this set is
 * not a marketplace payload, whatever its path or digest says.
 */
const publishedComponents = (() => {
  try {
    const release = JSON.parse(readFileSync(join(root, "release.json"), "utf8"));
    return new Set(Array.isArray(release.components) ? release.components.filter((name) => typeof name === "string") : []);
  } catch {
    return new Set();
  }
})();

/**
 * Whether a file is a build artifact of a published plugin, attested by the
 * sha256 that the build recorded in `dist/plugin/build-inputs.json`.
 *
 * Returns the basename when attested, or null. The host manifest must exist and
 * agree on the component name; `build-inputs.json` must be the component-level
 * schema and must name this exact file with this exact digest. `.cjs` and `.js`
 * are both bundles in this repository (the MCP server is `.cjs`; the learning
 * worker is `.js`).
 */
function attestedBundle(pendingPath) {
  const match = /^plugins\/([^/]+)\/dist\/plugin\/([A-Za-z0-9._-]+\.(?:cjs|js))$/u.exec(pendingPath.split("\\").join("/"));
  if (!match) return null;
  const [, component, basename] = match;
  if (!publishedComponents.has(component)) return null;
  const componentRoot = join(root, "plugins", component);
  let manifest;
  for (const host of [".claude-plugin", ".codex-plugin"]) {
    try {
      manifest = JSON.parse(readFileSync(join(componentRoot, host, "plugin.json"), "utf8"));
      break;
    } catch { /* the other Host manifest may be the one present */ }
  }
  if (!manifest || manifest.name !== component) return null;
  let build;
  try {
    build = JSON.parse(readFileSync(join(componentRoot, "dist", "plugin", "build-inputs.json"), "utf8"));
  } catch {
    return null;
  }
  if (build.schema !== "craft.component-build-inputs.v1" || build.component !== component || !Array.isArray(build.artifacts)) return null;
  const artifact = build.artifacts.find((item) => item && item.file === basename);
  if (!artifact || typeof artifact.digest !== "string" || !artifact.digest.startsWith("sha256:")) return null;
  const fullPath = join(componentRoot, "dist", "plugin", basename);
  let stat;
  try {
    stat = lstatSync(fullPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return null;
  const actual = `sha256:${createHash("sha256").update(readFileSync(fullPath)).digest("hex")}`;
  return actual === artifact.digest ? basename : null;
}

/** The ref updates Git writes to a pre-push hook's stdin. */
function hookUpdates() {
  // A terminal stdin means a human ran the checker directly; do not block on it.
  if (process.stdin.isTTY) return [];
  let input = "";
  try {
    input = readFileSync(0, "utf8");
  } catch {
    return [];
  }
  const updates = [];
  for (const line of input.split(/\r?\n/u)) {
    const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/u);
    if (!localRef || !localSha || !remoteRef || !remoteSha) continue;
    if (!/^[0-9a-f]{40,64}$/iu.test(localSha) || !/^[0-9a-f]{40,64}$/iu.test(remoteSha)) continue;
    updates.push({ localSha, remoteSha });
  }
  return updates;
}

/** Resolve an explicit `<base> <head>` pair, the invocation the tests use. */
function directRange() {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) return null;
  try {
    const from = git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).trim();
    const to = git(["rev-parse", "--verify", "--quiet", `${head}^{commit}`]).trim();
    return from && to ? { from, to } : null;
  } catch {
    return null;
  }
}

/** Names of files the push would add or update, or an empty list. */
function pendingNames() {
  const updates = hookUpdates();
  const names = new Set();
  if (updates.length) {
    for (const { localSha, remoteSha } of updates) {
      // Deleting a ref introduces no payload.
      if (/^0+$/u.test(localSha)) continue;
      if (/^0+$/u.test(remoteSha)) {
        // A new ref: every path in the tree it would create.
        for (const name of git(["ls-tree", "-r", "--name-only", "-z", localSha]).split("\0")) if (name) names.add(name);
        continue;
      }
      for (const name of git(["diff", "--name-only", "-z", `${remoteSha}..${localSha}`]).split("\0")) if (name) names.add(name);
    }
    return [...names];
  }
  const range = directRange();
  if (!range) return [];
  return git(["diff", "--name-only", "-z", `${range.from}..${range.to}`]).split("\0").filter(Boolean);
}

// 2. No file about to be pushed may be an archive or an unattested oversized output.
for (const path of pendingNames()) {
  if (path.endsWith(".zip")) problems.push(`archive would be pushed: ${path}`);
  let size;
  try {
    size = statSync(join(root, path)).size;
  } catch {
    continue; // deleted or unreadable: not a pushed payload
  }
  if (size <= LARGE_FILE_BYTES) continue;
  if (attestedBundle(path) !== null) {
    notes.push(`attested plugin bundle would be pushed: ${path} (${(size / 1048576).toFixed(1)} MB)`);
  } else {
    problems.push(`oversized file would be pushed: ${path} (${(size / 1048576).toFixed(1)} MB)`);
  }
}

// 3. Report the weight a clone would download.
let repoBytes = 0;
try {
  const objects = git(["count-objects", "-v"]);
  const size = objects.match(/^size-pack:\s*(\d+)/mu);
  const loose = objects.match(/^size:\s*(\d+)/mu);
  repoBytes = (size ? Number(size[1]) : 0) * 1024 + (loose ? Number(loose[1]) : 0) * 1024;
} catch { /* count-objects is unavailable; the size note is then omitted */ }
if (repoBytes > REPO_SIZE_BYTES) {
  notes.push(`repository carries ${(repoBytes / 1048576).toFixed(1)} MB of Git history; run scripts/clean-history.mjs to measure the repair`);
}

// 4. Enforce always-loaded token budget <= 2000 when the 3 core plugins are present.
const pluginsRoot = join(root, "plugins");
if (CORE_PLUGINS.every((name) => existsSync(join(pluginsRoot, name)))) {
  const budget = checkMarketplaceTokenBudget(pluginsRoot);
  if (!budget.ok) {
    problems.push(`always-loaded token budget exceeded: ${budget.totalTokens}/${budget.maxTokens} tokens`);
  }
}

if (problems.length) {
  console.error("pre-push check failed:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("\nA marketplace carries plugin payloads, not archives of itself. See scripts/clean-history.mjs.");
  process.exit(1);
}
for (const note of notes) console.error(`pre-push note: ${note}`);
console.log("pre-push check: clean");
