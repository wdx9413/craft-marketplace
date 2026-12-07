#!/usr/bin/env node
/**
 * Measure and remove release archives from this repository's Git history.
 *
 * The archives under `dist/packages/` are build outputs: `pack-marketplace.mjs`
 * recreates them on demand and already excludes them from the file list it
 * records. Every copy kept in history is therefore weight a clone downloads
 * and nothing a Host installs.
 *
 * The default is a measurement. Rewriting published history changes every
 * commit SHA and requires a force push, so that step is explicit twice: the
 * caller passes `--apply`, and the human still decides to push.
 */
import { execFileSync, spawnSync } from "node:child_process";

const root = process.cwd();
const apply = process.argv.includes("--apply");
const git = (args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function repoBytes() {
  const objects = git(["count-objects", "-v"]);
  const pack = objects.match(/^size-pack:\s*(\d+)/mu);
  const loose = objects.match(/^size:\s*(\d+)/mu);
  return (pack ? Number(pack[1]) : 0) * 1024 + (loose ? Number(loose[1]) : 0) * 1024;
}

function archiveBytes() {
  let total = 0;
  let count = 0;
  const objects = git(["rev-list", "--objects", "--all"]).split("\n").filter(Boolean);
  for (const line of objects) {
    const [sha, ...rest] = line.split(" ");
    const path = rest.join(" ");
    if (!path.endsWith(".zip")) continue;
    try {
      total += Number(execFileSync("git", ["-C", root, "cat-file", "-s", sha], { encoding: "utf8" }).trim());
      count += 1;
    } catch { /* the object is unreachable or unreadable */ }
  }
  return { total, count };
}

const before = repoBytes();
const archives = archiveBytes();
const archivesInHead = git(["ls-files", "-z", "*.zip"]).split("\0").filter(Boolean).length;

console.log(`archives in HEAD: ${archivesInHead}`);
console.log(`archives in history: ${archives.count} (${(archives.total / 1048576).toFixed(1)} MB uncompressed)`);
console.log(`Git history: ${(before / 1048576).toFixed(1)} MB`);

if (archivesInHead === 0 && archives.count === 0) {
  console.log("history already carries no archive");
  process.exit(0);
}

if (!apply) {
  console.log("\nThis was a measurement. To rewrite the history:");
  console.log("  node scripts/clean-history.mjs --apply");
  console.log("  git push --force-with-lease origin main");
  console.log("\nRewriting published history changes every commit SHA; the force push is yours to make.");
  process.exit(0);
}

const filterRepo = spawnSync("git", ["filter-repo", "--path", "dist/packages", "--invert-paths", "--force"], { cwd: root, stdio: "inherit" });
if (filterRepo.status !== 0) {
  // git-filter-repo is a separate install; the module form works when the
  // command is not on PATH.
  const viaModule = spawnSync(process.env.PYTHON ?? "py", ["-m", "git_filter_repo", "--path", "dist/packages", "--invert-paths", "--force"], { cwd: root, stdio: "inherit" });
  if (viaModule.status !== 0) {
    console.error("git filter-repo is required: pip install git-filter-repo");
    process.exit(1);
  }
}
const after = repoBytes();
console.log(`\nGit history: ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB`);
console.log("The remote still holds the old history until you force push:");
console.log("  git push --force-with-lease origin main");
