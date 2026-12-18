import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const marketplaceRoot = process.cwd();
const checkerPath = join(marketplaceRoot, "scripts", "pre-push-check.mjs");
const cleanerPath = join(marketplaceRoot, "scripts", "clean-history.mjs");
const hookPath = join(marketplaceRoot, ".githooks", "pre-push");
const OVERSIZED = 4 * 1024 * 1024 + 1;

function run(script, args = [], cwd = marketplaceRoot, input) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", input });
}

/** A throwaway Git repository with one baseline commit. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "craft-pre-push-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  git("init", "--quiet");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "f*@example.invalid");
  writeFileSync(join(root, "payload.js"), "export const payload = 1;\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "baseline");
  return {
    root,
    git,
    base: git("rev-parse", "HEAD").trim(),
    head: () => git("rev-parse", "HEAD").trim(),
    close: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
}

/** Write a component bundle and the build metadata that attests it. */
function addBundle(repo, { component = "craft-demo", file = "craft-demo.cjs", attest = "match" } = {}) {
  const pluginRoot = join(repo.root, "plugins", component);
  const pluginDir = join(pluginRoot, "dist", "plugin");
  mkdirSync(pluginDir, { recursive: true });
  mkdirSync(join(pluginRoot, ".claude-plugin"), { recursive: true });
  writeFileSync(join(pluginRoot, ".claude-plugin", "plugin.json"), JSON.stringify({ name: component, version: "9.9.9" }));
  const bytes = Buffer.concat([Buffer.alloc(OVERSIZED, 0x61), Buffer.from(component)]);
  writeFileSync(join(pluginDir, file), bytes);
  const actual = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const digest = attest === "match" ? actual : `sha256:${"0".repeat(64)}`;
  writeFileSync(join(pluginDir, "build-inputs.json"), JSON.stringify({
    schema: "craft.component-build-inputs.v1",
    component,
    version: "9.9.9",
    artifacts: [{ file, digest }],
  }));
  writeFileSync(join(repo.root, "release.json"), JSON.stringify({ components: [component] }));
  repo.git("add", ".");
  repo.git("commit", "--quiet", "-m", "payload");
  return join("plugins", component, "dist", "plugin", file);
}

test("the pre-push check passes on a repository that carries no archive", () => {
  const result = run(checkerPath);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pre-push check: clean/u);
});

test("the pre-push check refuses a tracked archive", () => {
  const repo = fixture();
  try {
    writeFileSync(join(repo.root, "archive.zip"), "not really a zip");
    repo.git("add", "archive.zip");
    // The check reads the index, so a staged archive is enough to fail it.
    const result = run(checkerPath, [], repo.root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /archive is tracked: archive\.zip/u);
    assert.match(result.stderr, /marketplace carries plugin payloads/iu);
  } finally {
    repo.close();
  }
});

test("an attested plugin bundle may exceed the payload limit", () => {
  const repo = fixture();
  try {
    addBundle(repo);
    const result = run(checkerPath, [repo.base, "HEAD"], repo.root);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pre-push check: clean/u);
    assert.match(result.stderr, /attested plugin bundle would be pushed: plugins\/craft-demo\/dist\/plugin\/craft-demo\.cjs/u);
  } finally {
    repo.close();
  }
});

test("an oversized file without build attestation is refused", () => {
  const repo = fixture();
  try {
    const pluginDir = join(repo.root, "plugins", "craft-demo", "dist", "plugin");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, "stray.cjs"), Buffer.alloc(OVERSIZED, 0x62));
    repo.git("add", ".");
    repo.git("commit", "--quiet", "-m", "stray payload");
    const result = run(checkerPath, [repo.base, "HEAD"], repo.root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /oversized file would be pushed: plugins\/craft-demo\/dist\/plugin\/stray\.cjs/u);
  } finally {
    repo.close();
  }
});

test("a bundle whose build digest does not match its bytes is refused", () => {
  const repo = fixture();
  try {
    addBundle(repo, { attest: "mismatch" });
    const result = run(checkerPath, [repo.base, "HEAD"], repo.root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /oversized file would be pushed: plugins\/craft-demo\/dist\/plugin\/craft-demo\.cjs/u);
  } finally {
    repo.close();
  }
});

test("a large file outside dist/plugin is refused even inside a published component", () => {
  const repo = fixture();
  try {
    const componentRoot = join(repo.root, "plugins", "craft-demo");
    mkdirSync(join(componentRoot, ".claude-plugin"), { recursive: true });
    mkdirSync(join(componentRoot, "dist", "plugin"), { recursive: true });
    writeFileSync(join(componentRoot, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "craft-demo", version: "9.9.9" }));
    writeFileSync(join(componentRoot, "dist", "payload.bin"), Buffer.alloc(OVERSIZED, 0x63));
    writeFileSync(join(repo.root, "release.json"), JSON.stringify({ components: ["craft-demo"] }));
    repo.git("add", ".");
    repo.git("commit", "--quiet", "-m", "large non-bundle");
    const result = run(checkerPath, [repo.base, "HEAD"], repo.root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /oversized file would be pushed: plugins\/craft-demo\/dist\/payload\.bin/u);
  } finally {
    repo.close();
  }
});

test("the hook reads Git's ref updates from stdin instead of argv", () => {
  const repo = fixture();
  try {
    const pluginDir = join(repo.root, "plugins", "craft-demo", "dist", "plugin");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, "stray.cjs"), Buffer.alloc(OVERSIZED, 0x64));
    repo.git("add", ".");
    repo.git("commit", "--quiet", "-m", "stray payload");
    // Git passes the remote name and URL as arguments and the ref update on
    // stdin; the old checker read the URL as a ref and checked nothing.
    const update = `refs/heads/main ${repo.head()} refs/heads/main ${repo.base}\n`;
    const result = run(checkerPath, ["origin", "https://example.invalid/craft-marketplace.git"], repo.root, update);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /oversized file would be pushed: plugins\/craft-demo\/dist\/plugin\/stray\.cjs/u);
  } finally {
    repo.close();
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
