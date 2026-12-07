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
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";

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

// 2. No file about to be pushed may be an archive or an oversized build output.
let remoteRef = "HEAD";
let localRef = "HEAD";
try {
  const [remote, local] = process.argv.slice(2);
  if (remote && local) { remoteRef = remote; localRef = local; }
} catch { /* fall back to HEAD */ }
const pending = (() => {
  try {
    const range = `${remoteRef}..${localRef}`;
    const names = git(["diff", "--name-only", "-z", range]).split("\0").filter(Boolean);
    const status = git(["diff", "--name-status", "-z", range]);
    return { names, status };
  } catch {
    return { names: [], status: "" };
  }
})();
for (const path of pending.names) {
  if (path.endsWith(".zip")) problems.push(`archive would be pushed: ${path}`);
  try {
    const size = statSync(join(root, path)).size;
    if (size > LARGE_FILE_BYTES) problems.push(`oversized file would be pushed: ${path} (${(size / 1048576).toFixed(1)} MB)`);
  } catch { /* deleted or unreadable: not a pushed payload */ }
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

if (problems.length) {
  console.error("pre-push check failed:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("\nA marketplace carries plugin payloads, not archives of itself. See scripts/clean-history.mjs.");
  process.exit(1);
}
for (const note of notes) console.error(`pre-push note: ${note}`);
console.log("pre-push check: clean");
