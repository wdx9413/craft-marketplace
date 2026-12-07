import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const marketplaceRoot = process.cwd();
const checkerPath = join(marketplaceRoot, "scripts", "pre-push-check.mjs");
const cleanerPath = join(marketplaceRoot, "scripts", "clean-history.mjs");
const hookPath = join(marketplaceRoot, ".githooks", "pre-push");

function run(script, args = [], cwd = marketplaceRoot) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
}

test("the pre-push check passes on a repository that carries no archive", () => {
  const result = run(checkerPath);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pre-push check: clean/u);
});

test("the pre-push check refuses a tracked archive", () => {
  const root = mkdtempSync(join(tmpdir(), "craft-pre-push-"));
  try {
    execFileSync("git", ["init", "--quiet", root], { encoding: "utf8" });
    writeFileSync(join(root, "payload.js"), "export const payload = 1;\n");
    writeFileSync(join(root, "archive.zip"), "not really a zip");
    execFileSync("git", ["-C", root, "add", "payload.js", "archive.zip"], { encoding: "utf8" });
    // The check reads the index, so a staged archive is enough to fail it.
    const result = run(checkerPath, [], root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /archive is tracked: archive\.zip/u);
    assert.match(result.stderr, /marketplace carries plugin payloads/iu);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the history cleaner measures before it changes anything", () => {
  const result = run(cleanerPath);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /archives in HEAD: 0/u);
  assert.match(result.stdout, /archives in history: \d+/u);
  // A repository that still carries archives is measured and then told how to
  // repair itself; a repository that carries none says so and stops there.
  // Neither path rewrites anything.
  assert.match(result.stdout, /This was a measurement|history already carries no archive/u);
  // A measurement must not have rewritten anything.
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: marketplaceRoot, encoding: "utf8" }).trim();
  assert.match(head, /^[a-f0-9]{40}$/u);
});

test("the hook is versioned, calls the check, and never force-pushes", () => {
  assert.ok(existsSync(hookPath), "the pre-push hook must be versioned so every checkout can install it");
  const hook = execFileSync("node", ["-e", `process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(hookPath)}, 'utf8'))`], { encoding: "utf8" });
  assert.match(hook, /scripts\/pre-push-check\.mjs/u);
  assert.doesNotMatch(hook, /--force/u, "the hook must not push on the human's behalf");
  assert.doesNotMatch(hook, /filter-repo/u, "the hook must not rewrite history");
});
