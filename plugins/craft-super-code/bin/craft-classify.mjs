#!/usr/bin/env node

// craft-super-code/scripts/classify.mjs
import fs29 from "node:fs";

// ../craft-common/craft-common-base/dist/context-assets.js
import { realpathSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, dirname, join, sep } from "node:path";

// ../craft-common/craft-common-base/dist/digest.js
import { createHash } from "node:crypto";

// ../craft-common/craft-common-base/dist/scope-policy.js
var COGNITIVE_SCOPE_KINDS = ["user", "project", "workspace", "task", "session", "team", "organization", "global"];

// ../craft-common/craft-common-base/dist/validation.js
var SCOPE_KINDS = new Set(COGNITIVE_SCOPE_KINDS);

// ../craft-common/craft-common-base/dist/context-assets.js
function knowledgeEntries(root, targets2, locations = []) {
  const base = realpathSync(root);
  const dirs = /* @__PURE__ */ new Set(["."]);
  for (const target of targets2.slice(0, 100)) {
    const rel = relative(base, resolve(base, target));
    if (rel.startsWith("..") || isAbsolute(rel))
      continue;
    let dir = rel;
    while (dir && dir !== ".") {
      dirs.add(dir);
      dir = dirname(dir);
    }
  }
  const candidates = /* @__PURE__ */ new Set();
  for (const file of ["AGENTS.md", "README.md"])
    for (const dir of dirs)
      candidates.add(join(dir, file));
  for (const doc of locations.length ? locations : [
    "docs/domain",
    "docs/architecture",
    "docs/decisions",
    "docs/adr",
    "docs/contracts",
    "docs/requirements",
    "docs/testing",
    "docs/runbooks"
  ])
    candidates.add(doc);
  const found = [];
  for (const candidate of candidates) {
    const full = resolve(base, candidate);
    if (!full.startsWith(base + sep) || !existsSync(full) || realpathSync(full) !== full)
      continue;
    found.push(candidate);
  }
  return found;
}

// craft-super-code/scripts/detect-stack.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
var UsageError = class extends Error {
};
function usage() {
  return `detect-stack.mjs \u2014 read-only stack and command detection

Usage:
  node scripts/detect-stack.mjs [--root DIR] [--json] [--help]

Options:
  --root DIR   Project root (default: current working directory)
  --json       Machine-readable output
  --help       Show this help and exit 0

Supported target stacks: Java (Maven/Gradle), JavaScript/TypeScript
(React/Vue and other frameworks), Python (uv/poetry/pipenv, pytest, ruff).
Go and Rust are detected as a bonus.

Exit codes: 0 = detected (even if partial), 2 = usage/IO error.`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`);
        throw new UsageError(`unexpected argument: ${arg}`);
    }
  }
  return args;
}
function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}
function readText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}
function firstExisting(root, names) {
  for (const name of names) {
    const p = path.join(root, name);
    if (fs.existsSync(p)) return name;
  }
  return null;
}
var NODE_LOCKFILES = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb", "bun.lock"];
function commandSegments(command) {
  return String(command).split(/\s*(?:&&|;)\s*/).map((part) => part.trim()).filter(Boolean);
}
function matchingSegment(command, patterns) {
  for (const segment of commandSegments(command)) {
    if (patterns.some((re) => re.test(segment))) return segment;
  }
  return null;
}
function detectNode(root, result) {
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) {
    if (fs.existsSync(path.join(root, "tsconfig.json"))) {
      result.languages.push("typescript");
      result.typescript = true;
    }
    return;
  }
  result.languages.push("javascript/typescript");
  const pkg = readJson(pkgPath) || {};
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  const deps = {
    ...pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {},
    ...pkg.devDependencies && typeof pkg.devDependencies === "object" ? pkg.devDependencies : {},
    ...pkg.peerDependencies && typeof pkg.peerDependencies === "object" ? pkg.peerDependencies : {}
  };
  const hasDep = (name) => Object.prototype.hasOwnProperty.call(deps, name);
  if (hasDep("typescript") || fs.existsSync(path.join(root, "tsconfig.json"))) {
    result.typescript = true;
  }
  const frameworks = [];
  if (hasDep("react") || hasDep("react-dom")) frameworks.push("react");
  if (hasDep("next")) frameworks.push("nextjs");
  if (hasDep("vue")) frameworks.push("vue");
  if (hasDep("nuxt")) frameworks.push("nuxt");
  if (hasDep("@angular/core")) frameworks.push("angular");
  if (hasDep("svelte")) frameworks.push("svelte");
  if (hasDep("solid-js")) frameworks.push("solid");
  if (hasDep("react-native")) frameworks.push("react-native");
  if (hasDep("vite")) frameworks.push("vite");
  if (hasDep("webpack")) frameworks.push("webpack");
  if (hasDep("@vue/cli-service")) frameworks.push("vue-cli");
  result.frameworks.push(...frameworks.sort(compareStrings));
  const lock = firstExisting(root, NODE_LOCKFILES);
  if (lock === "pnpm-lock.yaml") result.packageManager = "pnpm";
  else if (lock === "yarn.lock") result.packageManager = "yarn";
  else if (lock === "bun.lockb" || lock === "bun.lock") result.packageManager = "bun";
  else if (lock === "package-lock.json") result.packageManager = "npm";
  if (lock) result.lockfiles.push(lock);
  const pick = (...names) => {
    for (const name of names) {
      if (typeof scripts[name] === "string") return { script: name, command: scripts[name] };
    }
    return null;
  };
  const findInScripts = (patterns) => {
    for (const [name, command] of Object.entries(scripts)) {
      if (typeof command !== "string") continue;
      const segment = matchingSegment(command, patterns);
      if (segment) return { script: name, command: segment };
    }
    return null;
  };
  const lint = pick("lint", "lint:check", "eslint", "biome") || findInScripts([/\beslint\b/, /\bbiome\b/, /\boxlint\b/]);
  const typecheck = pick("typecheck", "type-check", "tsc") || findInScripts([/\bvue-tsc\b/, /\bsvelte-check\b/, /\btsc\b(?!.*\bbuild\b)/]);
  if (!result.typescript && typecheck && /\b(?:vue-tsc|tsc|svelte-check)\b/.test(typecheck.command)) {
    result.typescript = true;
  }
  const test = pick("test", "test:unit", "vitest", "jest") || findInScripts([/\bvitest\b/, /\bjest\b/, /\bnode --test\b/, /\bplaywright test\b/, /\bcypress\b/]);
  const coverage = pick("coverage", "test:coverage", "test:cov") || findInScripts([/--coverage\b/, /\bc8\b/, /\bnyc\b/]);
  const build = pick("build", "compile") || findInScripts([/\bvite build\b/, /\bnext build\b/, /\bnuxt build\b/, /\btsc\b.*\s-b\b/, /\btsup\b/, /\brollup\b/, /\bwebpack\b/]);
  const docs2 = pick("docs:generate", "docs:gen", "docs") || null;
  for (const [key, entry] of Object.entries({ lint, typecheck, test, coverage, build, docs: docs2 })) {
    if (entry) {
      const prefix = result.packageManager === "pnpm" ? "pnpm run" : result.packageManager === "yarn" ? "yarn" : result.packageManager === "bun" ? "bun run" : result.packageManager === "npm" ? "npm run" : null;
      result.commands[key] = key === "docs" && prefix ? `${prefix} ${entry.script}` : entry.command;
      result.evidence.push(`package.json#scripts.${entry.script}`);
    }
  }
}
function pythonDeps(pyprojectText, requirementTexts, setupCfgText) {
  const names = /* @__PURE__ */ new Set();
  for (const text3 of requirementTexts) {
    for (const line of text3.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
      const match2 = trimmed.match(/^([A-Za-z0-9_.-]+)/);
      if (match2) names.add(match2[1].toLowerCase());
    }
  }
  for (const line of pyprojectText.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match2 = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=/);
    if (match2) names.add(match2[1].toLowerCase());
    for (const quoted of trimmed.matchAll(/["']([A-Za-z0-9_.-]+)[^"']*["']/g)) {
      names.add(quoted[1].toLowerCase());
    }
  }
  for (const line of setupCfgText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
    if (!trimmed.includes("=") && !trimmed.includes(":")) {
      const match2 = trimmed.match(/^([A-Za-z0-9_.-]+)/);
      if (match2) names.add(match2[1].toLowerCase());
    }
  }
  return names;
}
function detectPython(root, result) {
  const pyproject = path.join(root, "pyproject.toml");
  const requirements = firstExisting(root, [
    "requirements.txt",
    "requirements-dev.txt",
    "requirements/base.txt",
    "requirements/dev.txt"
  ]);
  const setupPy = path.join(root, "setup.py");
  const setupCfg = path.join(root, "setup.cfg");
  const toxIni = path.join(root, "tox.ini");
  const pytestIni = path.join(root, "pytest.ini");
  const pipfile = path.join(root, "Pipfile");
  const pipfileLock = path.join(root, "Pipfile.lock");
  const uvLock = path.join(root, "uv.lock");
  const poetryLock = path.join(root, "poetry.lock");
  const pyrightConfig = path.join(root, "pyrightconfig.json");
  const coverageConfig = path.join(root, ".coveragerc");
  const hasManifest = [
    pyproject,
    requirements ? path.join(root, requirements) : null,
    setupPy,
    setupCfg,
    toxIni,
    pytestIni,
    pipfile,
    uvLock,
    poetryLock
  ].some((p) => p && fs.existsSync(p));
  if (!hasManifest) return;
  result.languages.push("python");
  const pyprojectText = readText(pyproject);
  const setupCfgText = readText(setupCfg);
  const toxText = readText(toxIni);
  const requirementsText = requirements ? readText(path.join(root, requirements)) : "";
  const setupPyText = readText(setupPy);
  const deps = pythonDeps(pyprojectText, [requirementsText, setupPyText], setupCfgText);
  const lock = firstExisting(root, [
    "uv.lock",
    "poetry.lock",
    "Pipfile.lock",
    ...requirements ? [requirements] : []
  ]);
  if (lock) result.lockfiles.push(lock);
  if (fs.existsSync(uvLock)) result.packageManager = result.packageManager || "uv";
  else if (fs.existsSync(poetryLock) || /\[tool\.poetry\]/.test(pyprojectText)) {
    result.packageManager = result.packageManager || "poetry";
  } else if (fs.existsSync(pipfileLock) || fs.existsSync(pipfile)) {
    result.packageManager = result.packageManager || "pipenv";
  }
  const frameworks = [];
  if (deps.has("django")) frameworks.push("django");
  if (deps.has("flask")) frameworks.push("flask");
  if (deps.has("fastapi")) frameworks.push("fastapi");
  if (deps.has("starlette")) frameworks.push("starlette");
  if (deps.has("pytest")) frameworks.push("pytest");
  result.frameworks.push(...frameworks.sort(compareStrings));
  const hasRuff = /\[tool\.ruff/.test(pyprojectText) || deps.has("ruff");
  const hasFlake8 = /\[flake8\]/.test(setupCfgText) || /\[flake8\]/.test(toxText) || fs.existsSync(path.join(root, ".flake8")) || deps.has("flake8");
  const hasPylint = /\[tool\.pylint\]/.test(pyprojectText) || fs.existsSync(path.join(root, ".pylintrc")) || deps.has("pylint");
  const hasBlack = /\[tool\.black\]/.test(pyprojectText) || deps.has("black");
  if (hasRuff) {
    result.commands.lint = result.commands.lint || "ruff check .";
    result.evidence.push("pyproject.toml#[tool.ruff]");
  } else if (hasFlake8) {
    result.commands.lint = result.commands.lint || "flake8";
    result.evidence.push("setup.cfg#[flake8]");
  } else if (hasPylint) {
    result.commands.lint = result.commands.lint || "pylint .";
    result.evidence.push("pylintrc");
  } else if (hasBlack) {
    result.commands.lint = result.commands.lint || "black --check .";
    result.evidence.push("pyproject.toml#[tool.black]");
  }
  const hasMypy = /\[tool\.mypy\]/.test(pyprojectText) || /\[mypy\]/.test(setupCfgText) || deps.has("mypy");
  const hasPyright = /\[tool\.pyright\]/.test(pyprojectText) || fs.existsSync(pyrightConfig) || deps.has("pyright");
  if (hasMypy) {
    result.commands.typecheck = result.commands.typecheck || "mypy .";
    result.evidence.push("pyproject.toml#[tool.mypy]");
  } else if (hasPyright) {
    result.commands.typecheck = result.commands.typecheck || "pyright";
    result.evidence.push("pyrightconfig.json");
  }
  const hasPytest = /\[tool\.pytest/.test(pyprojectText) || /\[tool:pytest\]/.test(setupCfgText) || fs.existsSync(pytestIni) || /\[testenv\]/.test(toxText) || deps.has("pytest");
  if (hasPytest) {
    result.commands.test = result.commands.test || "pytest";
    result.evidence.push("pytest");
  }
  const hasCoverage = /\[tool\.coverage/.test(pyprojectText) || fs.existsSync(coverageConfig) || deps.has("coverage");
  const hasPytestCov = deps.has("pytest-cov");
  if (hasPytest && (hasCoverage || hasPytestCov)) {
    result.commands.coverage = result.commands.coverage || (hasPytestCov ? "pytest --cov" : "coverage run -m pytest && coverage report");
    result.evidence.push(hasPytestCov ? "pytest-cov" : ".coveragerc");
  }
  if (result.packageManager === "poetry") {
    result.commands.build = result.commands.build || "poetry build";
    result.evidence.push("poetry");
  } else if (result.packageManager === "uv") {
    result.commands.build = result.commands.build || "uv build";
    result.evidence.push("uv.lock");
  } else if (/hatchling/i.test(pyprojectText)) {
    result.commands.build = result.commands.build || "hatch build";
    result.evidence.push("pyproject.toml#hatchling");
  }
}
function detectJava(root, result) {
  const pom = path.join(root, "pom.xml");
  const gradle = firstExisting(root, ["build.gradle", "build.gradle.kts"]);
  const mvnWrapper = firstExisting(root, ["mvnw", "mvnw.cmd"]);
  const gradleWrapper = firstExisting(root, ["gradlew", "gradlew.bat"]);
  if (!fs.existsSync(pom) && !gradle) return;
  result.languages.push("java");
  const isWindows = process.platform === "win32";
  const mvnCommand = mvnWrapper ? isWindows && mvnWrapper.endsWith(".cmd") ? "mvnw.cmd" : "./mvnw" : "mvn";
  const gradleCommand = gradleWrapper ? isWindows && gradleWrapper.endsWith(".bat") ? "gradlew.bat" : "./gradlew" : "gradle";
  const texts = [];
  if (fs.existsSync(pom)) {
    result.packageManager = result.packageManager || "maven";
    const text3 = readText(pom);
    texts.push(text3);
    if (/pmd|p3c|spotbugs|checkstyle/i.test(text3)) {
      result.commands.lint = result.commands.lint || `${mvnCommand} -q verify`;
      result.evidence.push("pom.xml#plugins(lint)");
    }
    result.commands.typecheck = result.commands.typecheck || `${mvnCommand} -q -DskipTests compile`;
    result.commands.test = result.commands.test || `${mvnCommand} -q test`;
    result.commands.build = result.commands.build || `${mvnCommand} -q -DskipTests package`;
    if (/jacoco/i.test(text3)) {
      result.commands.coverage = result.commands.coverage || `${mvnCommand} -q test jacoco:report`;
      result.evidence.push("pom.xml#jacoco");
    }
    result.evidence.push(mvnWrapper ? `pom.xml (${mvnWrapper})` : "pom.xml");
  }
  if (gradle) {
    result.packageManager = result.packageManager || "gradle";
    const text3 = readText(path.join(root, gradle));
    texts.push(text3);
    if (/checkstyle|spotbugs|pmd/i.test(text3)) {
      result.commands.lint = result.commands.lint || `${gradleCommand} check`;
      result.evidence.push(`${gradle}#plugins(lint)`);
    }
    result.commands.typecheck = result.commands.typecheck || `${gradleCommand} classes`;
    result.commands.test = result.commands.test || `${gradleCommand} test`;
    result.commands.build = result.commands.build || `${gradleCommand} build`;
    if (/jacoco/i.test(text3)) {
      result.commands.coverage = result.commands.coverage || `${gradleCommand} jacocoTestReport`;
      result.evidence.push(`${gradle}#jacoco`);
    }
    result.evidence.push(gradleWrapper ? `${gradle} (${gradleWrapper})` : gradle);
  }
  const frameworks = [];
  if (texts.some((text3) => /spring-boot/i.test(text3))) frameworks.push("spring-boot");
  if (texts.some((text3) => /quarkus/i.test(text3))) frameworks.push("quarkus");
  result.frameworks.push(...frameworks.sort(compareStrings));
}
function detectGo(root, result) {
  const gomod = path.join(root, "go.mod");
  if (!fs.existsSync(gomod)) return;
  result.languages.push("go");
  result.packageManager = result.packageManager || "go";
  result.commands.test = result.commands.test || "go test ./...";
  result.evidence.push("go.mod");
  const hasGolangci = fs.existsSync(path.join(root, ".golangci.yml")) || fs.existsSync(path.join(root, ".golangci.yaml"));
  if (hasGolangci) {
    result.commands.lint = result.commands.lint || "golangci-lint run";
    result.evidence.push(".golangci.yml");
  }
}
function detectRust(root, result) {
  const cargo = path.join(root, "Cargo.toml");
  if (!fs.existsSync(cargo)) return;
  result.languages.push("rust");
  result.packageManager = result.packageManager || "cargo";
  result.commands.test = result.commands.test || "cargo test";
  result.commands.build = result.commands.build || "cargo build";
  result.commands.typecheck = result.commands.typecheck || "cargo check";
  result.evidence.push("Cargo.toml");
}
function detectWorkspaces(root, result) {
  const patterns = [];
  const pkg = readJson(path.join(root, "package.json"));
  if (pkg) {
    if (Array.isArray(pkg.workspaces)) patterns.push(...pkg.workspaces);
    else if (pkg.workspaces && Array.isArray(pkg.workspaces.packages)) patterns.push(...pkg.workspaces.packages);
  }
  const pnpmWorkspace = path.join(root, "pnpm-workspace.yaml");
  if (fs.existsSync(pnpmWorkspace)) {
    const text3 = readText(pnpmWorkspace);
    const section = text3.split(/^packages\s*:/m)[1];
    if (section) {
      for (const line of section.split(/\r?\n/)) {
        if (/^\S/.test(line) && !line.startsWith("-")) break;
        const match2 = line.match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/);
        if (match2) patterns.push(match2[1].trim());
      }
    }
  }
  const lerna = readJson(path.join(root, "lerna.json"));
  if (lerna && Array.isArray(lerna.packages)) patterns.push(...lerna.packages);
  if (fs.existsSync(path.join(root, "nx.json"))) result.workspaceTool = "nx";
  else if (fs.existsSync(path.join(root, "turbo.json"))) result.workspaceTool = "turbo";
  else if (fs.existsSync(path.join(root, "lerna.json"))) result.workspaceTool = "lerna";
  result.workspaces = [...new Set(patterns.filter((item) => typeof item === "string" && item.trim()))].map((item) => item.trim()).sort(compareStrings);
}
function detect(root) {
  const result = {
    root,
    languages: [],
    frameworks: [],
    typescript: false,
    packageManager: null,
    workspaces: [],
    workspaceTool: null,
    commands: { lint: null, typecheck: null, test: null, coverage: null, build: null, docs: null },
    lockfiles: [],
    evidence: [],
    notes: []
  };
  detectNode(root, result);
  detectPython(root, result);
  detectJava(root, result);
  detectGo(root, result);
  detectRust(root, result);
  detectWorkspaces(root, result);
  result.frameworks = [...new Set(result.frameworks)].sort(compareStrings);
  if (result.languages.length === 0) {
    result.notes.push("no recognized manifest found; commands are unknown, not empty");
  }
  if (!result.commands.test) {
    result.notes.push('no test command found; do not assume "no tests" \u2014 ask or inspect CI');
  }
  return result;
}
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`detect-stack: ${err.message}
`);
      console.error(usage());
      process.exit(2);
    }
    throw err;
  }
  if (options.help) {
    console.log(usage());
    return;
  }
  const root = path.resolve(options.root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    console.error(`detect-stack: project root not found: ${root}`);
    process.exit(2);
  }
  const result = detect(root);
  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`detect-stack: ${root}`);
    console.log(`  languages: ${result.languages.join(", ") || "(none detected)"}`);
    console.log(`  frameworks: ${result.frameworks.join(", ") || "(none detected)"}`);
    console.log(`  typescript: ${result.typescript ? "yes" : "no"}`);
    console.log(`  package manager: ${result.packageManager || "(unknown)"}`);
    console.log(`  lockfiles: ${result.lockfiles.join(", ") || "(none)"}`);
    console.log("  commands:");
    for (const [key, value] of Object.entries(result.commands)) {
      console.log(`    ${key.padEnd(10)} ${value || "(not declared)"}`);
    }
    if (result.evidence.length) console.log(`  evidence: ${result.evidence.join(", ")}`);
    for (const note of result.notes) console.log(`  note: ${note}`);
    console.log("\nUse these values in .super-code/policy.json. Nothing was executed.");
  }
}
var invokedDirectly = Boolean(process.argv[1]) && path.basename(process.argv[1]) === "detect-stack.mjs" && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (err) {
    console.error(`detect-stack: unexpected error: ${err && err.stack ? err.stack : err}`);
    process.exit(2);
  }
}

// craft-super-code/scripts/lib/project-policy.mjs
import fs2 from "node:fs";
import path2 from "node:path";
import { createHash as createHash2 } from "node:crypto";
var coverageRisks = {
  critical: { lineThreshold: 100, branchThreshold: 100 },
  high: { lineThreshold: 95, branchThreshold: 90 },
  normal: { lineThreshold: 90, branchThreshold: 85 },
  low: { lineThreshold: 85, branchThreshold: 75 }
};
var defaultTestStrategy = Object.freeze({
  maxRepairRounds: 2,
  maxRepairTokens: null,
  smallChangeLines: 20,
  smallChangeBranches: 5,
  requireBehaviorAssertions: true,
  mutationTesting: "high-risk",
  detectRedundantTests: true,
  protectProductionCode: true
});
function readStrategy(input) {
  const strategy = { ...defaultTestStrategy, ...input };
  for (const key of ["maxRepairRounds", "maxRepairTokens", "smallChangeLines", "smallChangeBranches"]) {
    const value = strategy[key];
    if (key === "maxRepairTokens" && value === null) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw Error(`Invalid testStrategy.${key}`);
  }
  for (const key of ["requireBehaviorAssertions", "detectRedundantTests", "protectProductionCode"]) {
    if (typeof strategy[key] !== "boolean") throw Error(`Invalid testStrategy.${key}`);
  }
  if (!["high-risk", "always", "off"].includes(strategy.mutationTesting)) throw Error("Invalid testStrategy.mutationTesting");
  return strategy;
}
var criticalPath = /\b(?:auth(?:n|z|entication|ori[sz](?:e|ation))?|oauth2?|permissions?|rbac|acl|access control|grants?|tenants?|isolation|rls|billing|payments?|pay|refunds?|wallets?|money|funds?|transfers?|ledger|payouts?|withdrawals?|balances?|delet(?:e|ion)s?|purge|erase|drop|truncate|outbound|egress|webhooks?|exports?|pii|exfiltration)\b|授权|鉴权|权限|租户|隔离|支付|退款|资金|转账|删除|外发|导出/iu;
var highPath = /\b(?:state machine|workflow|migrations?|schema|contracts?|security|secrets?|tokens?|guard|polic(?:y|ies))\b|状态机|迁移|核心契约/iu;
function stronger(left, right) {
  return (coverageRisks[left]?.lineThreshold ?? 0) >= (coverageRisks[right]?.lineThreshold ?? 0) ? left : right;
}
function resolveThresholds({ riskPolicy: policy, overrides }, risk) {
  const thresholds = {}, sources = {};
  for (const [key, standard] of Object.entries(coverageRisks.normal)) {
    const base = risk ? coverageRisks[risk][key] : overrides[key] ?? policy.project[key] ?? standard;
    const value = Math.max(base, overrides[key] ?? 0, policy.project[key] ?? 0, policy.floor[key] ?? 0);
    thresholds[key] = value;
    sources[key] = value === policy.floor[key] ? "ci.coverage" : value === policy.project[key] ? ".super-code/policy.json" : value === overrides[key] ? "task" : risk ? `risk.${risk}` : "default";
  }
  return { thresholds, sources };
}
function coverageForPath(config, file) {
  const normalized = file.replaceAll("\\", "/");
  const words = normalized.replace(/([A-Z])([A-Z][a-z])/gu, "$1 $2").replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[_-]/gu, " ");
  const policy = config.riskPolicy;
  if (!policy) return { thresholds: config.thresholds, sources: config.sources };
  let risk = policy.risk;
  for (const [pattern, tier] of Object.entries(policy.paths)) {
    if (path2.posix.matchesGlob(normalized, pattern)) risk = stronger(risk, tier);
  }
  if (criticalPath.test(words)) risk = "critical";
  else if (highPath.test(words)) risk = stronger(risk, "high");
  return { ...resolveThresholds(config, risk), risk: risk ?? "normal" };
}
function projectPolicy(root, options = {}, previous, probe = false) {
  const file = path2.join(root, ".super-code", "policy.json");
  const raw = fs2.existsSync(file) ? fs2.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash2("sha256").update(raw).digest("hex");
  const overrides = {};
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.verify, policy.ci?.coverage, policy.testStrategy]) {
    if (section !== void 0 && (!section || typeof section !== "object" || Array.isArray(section)))
      throw Error("Invalid project policy");
  }
  for (const key of ["lineThreshold", "branchThreshold"]) {
    const project2 = policy.coverage?.[key];
    const floor = policy.ci?.coverage?.[key];
    const task = options[key] ?? previous?.overrides?.[key];
    for (const value of [task, project2, floor]) {
      if (value !== void 0 && (!Number.isFinite(value) || value < 0 || value > 100))
        throw Error("Invalid coverage." + key);
    }
    if (task !== void 0) overrides[key] = task;
  }
  const docs2 = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs2.existsSync(path2.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs2)) if (Object.hasOwn(policy.docs ?? {}, key)) docs2[key] = policy.docs[key];
  for (const dir of Object.values(docs2)) {
    if (typeof dir !== "string" || !dir.trim() || path2.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
      throw Error("Expected repository-relative docs paths");
  }
  const rawLang = options.docsLanguage ?? process.env.SC_DOCS_LANGUAGE ?? policy.docs?.language ?? "zh-CN";
  if (typeof rawLang !== "string" || !rawLang.trim()) throw Error("Invalid docs.language");
  const docsLanguage = rawLang.trim();
  const rawReviewMode = String(policy.review?.mode ?? "smart").trim().toLowerCase();
  if (!["smart", "auto", "always", "off"].includes(rawReviewMode)) throw Error("Invalid review.mode");
  const maxSmallFiles = policy.review?.maxSmallFiles ?? 2;
  const maxSmallLines = policy.review?.maxSmallLines ?? 80;
  if (!Number.isInteger(maxSmallFiles) || maxSmallFiles < 0) throw Error("Invalid review.maxSmallFiles");
  if (!Number.isInteger(maxSmallLines) || maxSmallLines < 0) throw Error("Invalid review.maxSmallLines");
  const review = {
    mode: rawReviewMode === "auto" ? "smart" : rawReviewMode,
    maxSmallFiles,
    maxSmallLines
  };
  const rawIsolation = String(policy.git?.isolation ?? "auto").trim().toLowerCase();
  if (!["auto", "branch", "worktree"].includes(rawIsolation)) throw Error("Invalid git.isolation");
  const git2 = {
    isolation: rawIsolation,
    reuseActiveBranch: policy.git?.reuseActiveBranch !== false
  };
  const rawVerifyScope = String(policy.verify?.scope ?? "incremental").trim().toLowerCase();
  if (!["incremental", "full"].includes(rawVerifyScope)) throw Error("Invalid verify.scope");
  const verify = {
    scope: rawVerifyScope,
    mavenDisableJacocoCheck: policy.verify?.mavenDisableJacocoCheck !== false
  };
  const authoritative = Object.keys(docs2).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
  const testStrategy = readStrategy(policy.testStrategy);
  const { risk, paths = {}, ...project } = policy.coverage ?? {};
  const chosen = options.coverageRisk ?? previous?.overrides?.coverageRisk;
  if (!paths || typeof paths !== "object" || Array.isArray(paths) || Object.keys(paths).some((pattern) => !pattern.trim() || pattern.startsWith("/") || pattern.includes("\\") || pattern.split("/").includes(".."))) throw Error("Invalid coverage.paths");
  for (const value of [risk, chosen, ...Object.values(paths)]) {
    if (value !== void 0 && (typeof value !== "string" || !Object.hasOwn(coverageRisks, value))) throw Error("Invalid coverage.risk");
  }
  if (chosen) overrides.coverageRisk = chosen;
  const riskPolicy = { risk: stronger(chosen, risk), paths, project, floor: policy.ci?.coverage ?? {} };
  const base = resolveThresholds({ riskPolicy, overrides }, riskPolicy.risk);
  return {
    ...base,
    overrides,
    docs: docs2,
    docsLanguage,
    review,
    git: git2,
    verify,
    authoritative,
    digest: digest2,
    invalid,
    scope: "repository-diff",
    riskPolicy,
    testStrategy
  };
}

// craft-super-code/scripts/lib/document-impact.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { execFileSync } from "node:child_process";
var rules = [
  [/domain|business|rules?|workflow|pricing|payment|业务|行为/i, ["domain", "requirements", "testing"]],
  [/(?:^|[^a-z])api(?:[^a-z]|$)|contract|openapi|event|\.proto$|接口|事件/i, ["contracts"]],
  [/schema|migration|\.sql$|数据结构/i, ["contracts", "data", "runbooks"]],
  [/architecture|module|架构|决策/i, ["architecture", "adr"]],
  [/docker|deploy|cron|monitor|发布|监控/i, ["runbooks"]],
  [/package\.json|pom\.xml|pyproject|build|构建/i, ["README.md", "AGENTS.md"]],
  [/bugfix|修复|缺陷/i, ["testing", "runbooks"]],
  [/refactor|重构/i, ["architecture"]]
];
function documentImpact(files, goal = "") {
  const sources = files.filter((f) => !/\.(?:mdx?|txt|rst|adoc|css|scss)$|(?:^|\/)(?:tests?|__tests__)\/|[.-]test\./i.test(f));
  const targets2 = /* @__PURE__ */ new Set();
  for (const file of sources) {
    for (const [pattern, keys] of rules) if (pattern.test(file) || pattern.test(goal)) keys.forEach((k) => targets2.add(k));
  }
  return { sources, targets: [...targets2] };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path11 from "node:path";
import fs10 from "node:fs";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs8 from "node:fs";
import path9 from "node:path";
import { parseArgs as parseArgs2 } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash4 } from "node:crypto";
import path5 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash3, randomUUID } from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
import { StringDecoder } from "node:string_decoder";
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
function read(file, limit) {
  if (!path4.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs4.lstatSync(file);
  if (!stat.isFile() || stat.size > limit)
    throw new Error("Unsupported file");
  return fs4.readFileSync(file, "utf8");
}
function applyEventToBucket(bucket, event) {
  const m = event.metrics ?? {};
  const bump = (role, metric, n) => {
    if (typeof n !== "number" || !valid(n))
      return;
    const map = bucket[role] ?? {};
    const next = (map[metric] ?? 0) + n;
    if (!valid(next)) {
      bucket.incomplete = true;
      return;
    }
    map[metric] = next;
    bucket[role] = map;
  };
  switch (event.plugin) {
    case "craft-context":
      if (event.cmd === "hook-recall")
        bump("recall", "displayed", m.displayed_count);
      if (event.cmd === "use")
        bump("recall", "adoptions", Number(m.adopted === true));
      break;
    case "craft-codebase":
      if (event.cmd === "impact") {
        bump("impact", "callers", m.callers);
        bump("impact", "truncated", Number(m.truncated === true));
      }
      break;
    case "craft-slim":
      if (event.cmd === "expand") {
        bump("compression", "expansions", 1);
        if (!bucket.unknownExpansionCost) {
          const map = bucket.compression;
          const amount = m.expanded_chars;
          if (typeof amount === "number" && valid(amount) && valid((map.expandedChars ?? 0) + amount)) {
            bump("compression", "expandedChars", amount);
          } else {
            bucket.unknownExpansionCost = true;
            delete map.expandedChars;
          }
        }
      }
      bump("compression", "rawChars", m.raw_chars);
      bump("compression", "savedChars", m.saved_chars);
      break;
    case "craft-datasec":
      bump("protection", "denials", Number(event.outcome === "denied"));
      bump("protection", "stopRequests", Number(m.decision === "stop_requested"));
      bump("protection", "redactions", Number(m.decision === "redacted"));
      break;
    case "craft-super-code":
      if (event.cmd === "verify")
        bump("verification", event.outcome === "ok" ? "passes" : "failures", 1);
      break;
  }
}
function updateDailySummary(dir, dayStr, jsonlPath, event, appendedBytes) {
  const th = typeof event.metrics?.task_hash === "string" ? event.metrics.task_hash : "";
  const summaryPath = path4.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs4.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs4.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs4.existsSync(summaryPath)) {
    try {
      const parsed = JSON.parse(read(summaryPath, MAX_SUMMARY_BYTES));
      if (parsed.schema === DAILY_SUMMARY_SCHEMA && parsed.day === dayStr && parsed.tasks && typeof parsed.tasks === "object" && jsonlStat.size === parsed.jsonlBytes + appendedBytes) {
        data = parsed;
      } else {
        invalidate();
        return;
      }
    } catch {
      invalidate();
      return;
    }
  } else {
    if (jsonlStat.size !== appendedBytes)
      return;
    data = { schema: DAILY_SUMMARY_SCHEMA, day: dayStr, jsonlBytes: 0, tasks: {} };
  }
  const atMs = event.at ? Date.parse(event.at) : NaN;
  if (Number.isFinite(atMs)) {
    data.minAtMs = data.minAtMs === void 0 ? atMs : Math.min(data.minAtMs, atMs);
    data.maxAtMs = data.maxAtMs === void 0 ? atMs : Math.max(data.maxAtMs, atMs);
  }
  if (th) {
    const bucket = data.tasks[th] ?? {};
    applyEventToBucket(bucket, event);
    if (Object.keys(bucket).length > 0)
      data.tasks[th] = bucket;
  }
  data.jsonlBytes = jsonlStat.size;
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > MAX_SUMMARY_BYTES) {
    invalidate();
    return;
  }
  const tmp = `${summaryPath}.${randomUUID()}.tmp`;
  try {
    fs4.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs4.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs4.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path4.resolve(root), taskId];
  return createHash3("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash4("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path5.resolve(root)).slice(0, 24);
  const session = input.sessionId || env.SC_SESSION_ID || host === "codex" && env.CODEX_THREAD_ID;
  const sessionKey = session && scope ? opaque("session", scope, host, session).slice(0, 24) : void 0;
  const mismatch = host === "codex" && env.CODEX_THREAD_ID && session !== env.CODEX_THREAD_ID;
  const conflict = Boolean(mismatch || input.sessionId && env.SC_SESSION_ID && input.sessionId !== env.SC_SESSION_ID);
  const explicit = input.taskId === null ? void 0 : input.taskId || env.SC_TASK_ID;
  const local = root && explicit ? taskHash(root, explicit) : void 0;
  const existing = metrics.task_hash;
  if (input.taskId === null || conflict)
    delete metrics.task_hash;
  else if (local && (!id(existing, 24) || existing === local || input.taskId))
    metrics.task_hash = taskHash(root, explicit, env.CRAFT_TASK_GROUP);
  const task = id(metrics.task_hash, 24) ? metrics.task_hash : void 0;
  const run = task && env.CRAFT_RUN_ID ? opaque("run", task, env.CRAFT_RUN_ID).slice(0, 24) : void 0;
  const parent = env.CRAFT_TRACEPARENT?.match(/^00-((?!0{32})[a-f0-9]{32})-((?!0{16})[a-f0-9]{16})-[a-f0-9]{2}$/u);
  const linked = task && !conflict && (!env.SC_TASK_ID || !root || task === taskHash(root, env.SC_TASK_ID, env.CRAFT_TASK_GROUP));
  const link = {
    scope,
    session: sessionKey,
    run: linked ? run : void 0,
    traceId: linked && parent ? parent[1] : opaque("trace", task, linked && run || event).slice(0, 32),
    spanId: opaque("span", event).slice(0, 16),
    parentSpanId: linked && parent ? parent[2] : void 0,
    goal: linked && env.CRAFT_GOAL_ID ? opaque("goal", env.CRAFT_GOAL_ID).slice(0, 24) : void 0,
    environment: linked && id(env.CRAFT_ENV_DIGEST, 64) ? env.CRAFT_ENV_DIGEST : void 0,
    binding: conflict ? "conflict" : task ? "task" : sessionKey ? "session" : "unbound"
  };
  for (const key of Object.keys(link)) {
    if (link[key] === void 0)
      Reflect.deleteProperty(link, key);
  }
  return { metrics, link };
}

// ../craft-common/craft-common-base/dist/trace.js
import { createHash as createHash5, randomUUID as randomUUID2 } from "node:crypto";
import fs5 from "node:fs";
import os from "node:os";
import path6 from "node:path";
var CRAFT_TRACE_SCHEMA = "craft.trace.v1";
var DEFAULT_TRACE_RETENTION_DAYS = 30;
function detectTraceHost(env = process.env) {
  const explicit = String(env.CRAFT_TRACE_HOST ?? "").trim().toLowerCase();
  if (explicit === "claude" || explicit === "codex" || explicit === "antigravity" || explicit === "cli") {
    return explicit;
  }
  if (env.CLAUDE_PLUGIN_ROOT || env.CLAUDECODE)
    return "claude";
  if (env.CODEX_SANDBOX || env.CODEX_THREAD_ID)
    return "codex";
  if (env.ANTIGRAVITY_DATA_DIR || env.PLUGIN_DATA)
    return "antigravity";
  return "cli";
}
function resolveTraceDirs(options = {}) {
  const env = options.env ?? process.env;
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path6.join(env.CRAFT_DATA_DIR?.trim() || path6.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path6.resolve(/^~[\\/]/u.test(rawPrimary) ? path6.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path6.resolve(options.repoRoot);
  const scope = createHash5("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path6.resolve(os.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative3 = path6.relative(repo, fallbackDir);
  const outside = path6.isAbsolute(relative3) || relative3.split(path6.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs5.readdirSync(dir)) {
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs5.rmSync(path6.join(dir, name), { force: true });
        removed += 1;
      }
    }
  } catch {
    return removed;
  }
  return removed;
}
function appendJsonl(dir, filename, line, retentionDays, nowMs) {
  try {
    fs5.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path6.join(dir, filename);
    const isNewFile = !fs5.existsSync(target);
    fs5.appendFileSync(target, `${line}
`, { encoding: "utf8", mode: 384 });
    if (isNewFile)
      pruneOldTraces(dir, retentionDays, nowMs);
    return target;
  } catch {
    return null;
  }
}
function recordTrace(input, options = {}) {
  const env = options.env ?? process.env;
  if (String(env.CRAFT_TRACE ?? "").trim().toLowerCase() === "off") {
    return { written: false, path: null, event: null };
  }
  const now = input.now ?? /* @__PURE__ */ new Date();
  const repoRoot = input.repoRoot ?? options.repoRoot;
  const eventId = randomUUID2();
  const host = input.host ?? detectTraceHost(env);
  const event = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path6.basename(path6.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    ...linkEvent(input, env, repoRoot, host, eventId)
  };
  const day = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const appendedBytes = Buffer.byteLength(`${line}
`, "utf8");
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten) {
    try {
      updateDailySummary(primaryDir, day, primaryWritten, event, appendedBytes);
    } catch {
    }
    return { written: true, path: primaryWritten, event };
  }
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten) {
      try {
        updateDailySummary(fallbackDir, day, fallbackWritten, event, appendedBytes);
      } catch {
      }
      return { written: true, path: fallbackWritten, event };
    }
  }
  return { written: false, path: null, event };
}

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs7 from "node:fs";
import path8 from "node:path";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash6 } from "node:crypto";
import fs6 from "node:fs";
import os2 from "node:os";
import path7 from "node:path";
var BLACKLIST_SEGMENTS = /* @__PURE__ */ new Set([
  ".scratch",
  "backups",
  "node_modules",
  "target",
  "dist"
]);
var BLACKLIST_SEGMENT_RE = /(?:^worktree-backup|^backup-)/iu;
var CONTAINER_NAMES = /* @__PURE__ */ new Set([
  "project",
  "projects",
  "work",
  "works",
  "workspace",
  "workspaces",
  "code",
  "repos",
  "git",
  "src"
]);
var WORKSPACE_MARKERS = [
  "AGENTS.md",
  "CLAUDE.md",
  "pnpm-workspace.yaml",
  "settings.gradle",
  "settings.gradle.kts",
  ".worktrees",
  "craft-workspace.json"
];
var EPHEMERAL_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
function safeRealpath(p) {
  const abs = path7.resolve(p || process.cwd());
  try {
    return fs6.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text3, len = 8) {
  return createHash6("sha256").update(String(text3)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs6.mkdirSync(dir, { recursive: true });
    fs6.accessSync(dir, fs6.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path7.join(options.homeDir || os2.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs6.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path7.dirname(preferred);
        fs6.accessSync(parent, fs6.constants.W_OK | fs6.constants.X_OK);
        return path7.join(fs6.realpathSync(parent), path7.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs6.realpathSync(preferred);
  const fallback = path7.join(os2.tmpdir(), "craft-data");
  try {
    fs6.mkdirSync(fallback, { recursive: true });
  } catch {
  }
  return fallback;
}
function isBlacklistedPath(realPath, homeDir = os2.homedir()) {
  const norm = realPath.replace(/\\/gu, "/");
  const homeReal = safeRealpath(homeDir).replace(/\\/gu, "/");
  const tmpReal = safeRealpath(os2.tmpdir()).replace(/\\/gu, "/");
  if (norm === "/" || norm === homeReal) return true;
  if (norm === tmpReal || norm.startsWith(`${tmpReal}/`)) return true;
  if (norm === "/tmp" || norm.startsWith("/tmp/") || norm === "/private/tmp" || norm.startsWith("/private/tmp/")) return true;
  if (norm.startsWith("/var/folders/") || norm.startsWith("/private/var/folders/")) return true;
  if (norm === `${homeReal}/Downloads` || norm.startsWith(`${homeReal}/Downloads/`)) return true;
  if (norm === `${homeReal}/Desktop` || norm.startsWith(`${homeReal}/Desktop/`)) return true;
  const parts = norm.split("/").filter(Boolean);
  for (const part of parts) {
    if (BLACKLIST_SEGMENTS.has(part) || BLACKLIST_SEGMENT_RE.test(part)) return true;
  }
  return false;
}
function gitRevParse(cwd) {
  const res = spawnSync("git", ["-C", cwd, "rev-parse", "--git-common-dir", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  const lines = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const commonRaw = lines[0];
  const topRaw = lines[1];
  const commonDir = safeRealpath(path7.isAbsolute(commonRaw) ? commonRaw : path7.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path7.basename(commonDir) === ".git" ? path7.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path7.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs6.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs6.existsSync(path7.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs6.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs6.existsSync(path7.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path7.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path7.sep) || path7.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path7.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path7.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash4 = sha(realCwd, 12);
    const dir = path7.join(ephemeralRoot, hash4);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash4}`,
      name: path7.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash4,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path7.join(dataRoot, "global", "knowledge"),
      envFile: path7.join(dir, "env.json"),
      projectMetaFile: path7.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path7.join(dir, "tmp"),
      codeIndexDb: path7.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path7.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path7.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path7.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path7.join(dataRoot, "projects", slug);
    const worktreeDir = path7.join(projectDir, "worktrees", wtHash);
    return {
      kind: "repository",
      slug,
      name,
      anchorPath: gitInfo.commonDir,
      primaryRoot: gitInfo.primaryRoot,
      worktreeRoot: gitInfo.toplevel,
      wtHash,
      parentWorkspaceSlug,
      dataRoot,
      projectDir,
      knowledgeDir: path7.join(projectDir, "knowledge"),
      envFile: path7.join(projectDir, "env.json"),
      projectMetaFile: path7.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path7.join(worktreeDir, "tmp"),
      codeIndexDb: path7.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path7.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path7.join(dataRoot, "projects", slug);
    const worktreeDir = path7.join(projectDir, "worktrees", wtHash);
    return {
      kind: "workspace",
      slug,
      name,
      anchorPath: wsReal,
      primaryRoot: wsReal,
      worktreeRoot: wsReal,
      wtHash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir,
      knowledgeDir: path7.join(projectDir, "knowledge"),
      envFile: path7.join(projectDir, "env.json"),
      projectMetaFile: path7.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path7.join(worktreeDir, "tmp"),
      codeIndexDb: path7.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path8.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path8.relative(dataRoot, worktreeTmpDir).split(path8.sep)) {
    dir = path8.join(dir, part);
    if (fs7.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path8.join(resolveRuntimeTmpDir(root, { deferCreate: true }), ...parts);
  if (fs7.existsSync(primary)) return primary;
  const legacy = path8.join(path8.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs7.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
function safePath(root, file) {
  const full = path9.resolve(root, file);
  const rel = path9.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path9.isAbsolute(rel) && !rel.split(path9.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path9.sep)) {
    cursor = path9.join(cursor, part);
    requireInput(!fs8.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs9 from "node:fs";
import path10 from "node:path";
import { createHash as createHash7, randomUUID as randomUUID3 } from "node:crypto";
import { execFileSync as execFileSync3 } from "node:child_process";
var digest = (data) => createHash7("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync3("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path10.join(parent, name);
  if (create) fs9.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat = fs9.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
var sensitive = (text3) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text3);

// craft-super-code/scripts/lib/source-baseline.mjs
function repositoryPath(root, file) {
  const full = safePath(root, file);
  requireInput(path11.relative(root, full).split(path11.sep).join("/") === file, "\u4F7F\u7528\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84");
  return full;
}
function text2(value) {
  return typeof value === "string" && value.length && value.trim() === value;
}
function collect(values, target) {
  requireInput(Array.isArray(values) && values.length && values.every(text2) && new Set(values).size === values.length, "\u9700\u6C42\u6E05\u5355\u7684\u573A\u666F\u548C\u8303\u56F4\u987B\u4E3A\u975E\u7A7A\u3001\u65E0\u91CD\u590D\u7684\u5B57\u7B26\u4E32\u6570\u7EC4");
  for (const value of values) target.add(value);
}
function match(label2, source, planned) {
  const selected = new Set(planned);
  const missing = [...source].filter((name) => !selected.has(name)).length;
  const extra = [...selected].filter((name) => !source.has(name)).length;
  requireInput(!missing && !extra, `\u8BA1\u5212\u4E0E\u539F\u59CB\u9700\u6C42\u7684${label2}\u4E0D\u4E00\u81F4\uFF0C\u9057\u6F0F ${missing} \u9879\uFF0C\u989D\u5916 ${extra} \u9879`);
}
function loadSource(root, file) {
  let rows;
  let raw;
  try {
    const full = repositoryPath(root, file);
    const stat = fs10.statSync(full);
    requireInput(stat.isFile() && stat.size <= 262144, "\u6587\u4EF6\u8FC7\u5927\u6216\u7C7B\u578B\u9519\u8BEF");
    raw = fs10.readFileSync(full);
    rows = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u68C0\u67E5\u4ED3\u5185\u76F8\u5BF9\u8DEF\u5F84\u3001\u6587\u4EF6\u7C7B\u578B\u3001\u5927\u5C0F\u548C JSON \u683C\u5F0F");
  }
  return { rows, fingerprint: digest(raw) };
}
function readBaseline(root, file, acceptance, files) {
  const { rows, fingerprint } = loadSource(root, file);
  return { file, digest: fingerprint, count: compareBaseline(root, rows, acceptance, files) };
}
function compareBaseline(root, rows, acceptance, files) {
  requireInput(Array.isArray(rows) && rows.length, "\u539F\u59CB\u9700\u6C42\u6E05\u5355\u987B\u4E3A\u975E\u7A7A\u6570\u7EC4");
  const ids = /* @__PURE__ */ new Set();
  const cases = /* @__PURE__ */ new Set();
  const scope = /* @__PURE__ */ new Set();
  for (const row of rows) {
    requireInput(text2(row?.id) && !ids.has(row.id), "\u539F\u59CB\u9700\u6C42\u6807\u8BC6\u7F3A\u5931\u6216\u91CD\u590D");
    ids.add(row.id);
    collect(row.acceptance, cases);
    collect(row.scopeFiles, scope);
  }
  for (const name of scope) repositoryPath(root, name);
  match("\u573A\u666F", cases, acceptance);
  match("\u8303\u56F4", scope, files);
  return ids.size;
}
function matchesBaselineMap(rows, mapping) {
  return mapping.every(({ item, files, tests }) => {
    const matches = rows.filter((row) => row.acceptance.includes(item));
    const scope = new Set(matches.flatMap((row) => row.scopeFiles));
    return [...files, ...tests].every((file) => scope.has(file));
  });
}
function baselineProblem(root, task, mapping) {
  const baseline = task.requirementsBaseline;
  try {
    const { rows, fingerprint } = loadSource(root, baseline.file);
    if (fingerprint !== baseline.digest) throw new Error("\u539F\u59CB\u9700\u6C42\u6E05\u5355\u5DF2\u6539\u53D8\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u8BA1\u5212");
    compareBaseline(root, rows, task.acceptanceItems, task.scopeFiles);
    if (mapping && !matchesBaselineMap(rows, mapping)) {
      return { name: "map", reason: "\u5B9E\u73B0\u6216\u6D4B\u8BD5\u4E0E\u539F\u59CB\u9700\u6C42\u7684\u573A\u666F\u8303\u56F4\u4E0D\u7B26\uFF0C\u8BF7\u91CD\u65B0\u6620\u5C04" };
    }
  } catch (error) {
    return { name: "requirements_source", reason: error.message };
  }
}

// craft-context/verification-receipts.ts
import { createHash as createHash8 } from "node:crypto";
import { spawnSync as spawnSync2 } from "node:child_process";
import fs12 from "node:fs";
import path13 from "node:path";

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var EXTENDED_RULES = [
  { name: "phone", pattern: PHONE },
  { name: "identity", pattern: String.raw`(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)`, enabled: false },
  { name: "email", pattern: EMAIL, flags: "i" },
  { name: "ipv4", pattern: String.raw`(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)(?![\d.])`, enabled: false },
  { name: "bank", pattern: String.raw`(?<!\d)(?:62|4|5[1-5])\d{14,17}(?!\d)`, enabled: false },
  { name: "api_key", pattern: String.raw`\b(?:api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?([A-Z0-9_./+=~-]{8,})`, flags: "i", group: 1 },
  { name: "password", pattern: String.raw`\b(?:password|passwd|pwd)\b["']?\s*[:=]\s*["']?([^\s"'\x60,;}{]{4,})`, flags: "i", group: 1 },
  { name: "provider_key", pattern: String.raw`\b(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,}|AKIA[A-Z0-9]{16})\b` },
  { name: "jwt", pattern: String.raw`\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` },
  // A private key block cannot contain another BEGIN marker. The negative lookahead stops
  // each attempt at the next BEGIN and the body is capped, so repeated BEGIN markers without
  // an END stay linear instead of backtracking quadratically over the whole text.
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:(?!-----BEGIN )[\s\S]){0,131072}?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
var DEFAULT_RULES = EXTENDED_RULES.map((rule) => rule.name === "phone" || rule.name === "email" ? rule : { ...rule, enabled: false });
var TOKEN_PATTERN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");

// craft-context/fs-lock.ts
import fs11 from "node:fs";
import { randomUUID as randomUUID4 } from "node:crypto";
import path12 from "node:path";
var DEFAULT_LOCK_STALE_MS = 10 * 60 * 1e3;

// craft-context/verification-receipts.ts
var VERIFY_FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_BYTES = 256 * 1024;

// craft-super-code/scripts/lib/progress.mjs
import fs24 from "node:fs";

// craft-super-code/scripts/lib/evidence-integrity.mjs
var testPath = /(?:^|\/)(?:tests?\/|__tests__\/|test[-_.])|(?:[.-](?:spec|test)\.|Test\.java$|_test\.)/iu;
function linksImplementation(files, tests, verify) {
  const sources = files.filter((f) => /\.[cm]?[jt]sx?$/u.test(f) && !testPath.test(f));
  const measured = verify.testCommands.some((cmd) => cmd.startsWith("node --test ") && cmd.split(/[\s'"]+/u).some((token) => tests.includes(token.replace(/^\.\//u, ""))));
  if (!sources.length || !measured) return true;
  const reached = /* @__PURE__ */ new Set();
  for (const group of verify.nodeExecution ?? []) {
    if (group.truncated) continue;
    for (const worker of group.workers) {
      if (tests.includes(worker.test)) {
        for (const file of worker.files) reached.add(file);
      }
    }
    if (group.workers.length && group.workers.every((worker) => tests.includes(worker.test))) {
      for (const file of group.unassigned) reached.add(file);
    }
  }
  return sources.every((f) => reached.has(f));
}

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash9 } from "node:crypto";
import fs13 from "node:fs";
import path14 from "node:path";
var EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;
var VALID_SCOPES = ["workspace", "staged", "commit", "merge-preview"];
var INTERNAL_META_RE = /^(?:\.craft|\.super-code|\.tmp\/craft)\//u;
var DOC_EXT_RE = /\.(?:md|mdx|txt|rst|adoc)$/iu;
var DOC_BASENAME_RE = /^(?:LICENSE|NOTICE|AUTHORS|CONTRIBUTORS|CHANGELOG|HISTORY|README)(?:\.[A-Za-z0-9_-]+)?$/iu;
var EXECUTABLE_EXT_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|java|kt|kts|go|rs|c|cc|cpp|h|hpp|cs|rb|php|swift|scala|sh|bash|zsh|vue|svelte)$/iu;
var CONFIG_CI_PATH_RE = /(?:^|\/)(?:\.github\/workflows\/|\.gitlab-ci\.yml$|Jenkinsfile$|\.circleci\/|Dockerfile(?:\..+)?$|docker-compose[^/]*\.ya?ml$|Makefile$|nginx[^/]*$|routes?\.[^/]+$|pom\.xml$|build\.gradle(?:\.kts)?$|\.(?:env)(?:\..+)?$)|\.(?:ya?ml|json|toml|ini|conf|cfg|sql|graphql|proto|xml)$/iu;
function normalizeRelPath(filePath) {
  return String(filePath).replace(/\\/gu, "/").replace(/^\.\//u, "");
}
function isInternalMetaPath(filePath) {
  return INTERNAL_META_RE.test(normalizeRelPath(filePath));
}
function defaultRunGit(root, args, { maxBuffer = 8 * 1024 * 1024, timeout = 5e3 } = {}) {
  const res = spawnSync3("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout,
    maxBuffer,
    windowsHide: true
  });
  return {
    status: res.error ? 128 : res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || ""
  };
}
function gitTrim(runGit, root, args) {
  const res = runGit(root, args);
  if (res.status !== 0) return null;
  const trimmed = res.stdout.trim();
  return trimmed || null;
}
function parsePorcelainZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = normalizeRelPath(token.slice(3));
    let origPath = null;
    if (xy[0] === "R" || xy[0] === "C" || xy[1] === "R" || xy[1] === "C") {
      const next = tokens[i + 1];
      if (next !== void 0) {
        origPath = normalizeRelPath(next);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({ xy, path: filePath, origPath });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.xy.localeCompare(b.xy));
  return entries;
}
function parseRawDiffZ(stdout) {
  const entries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const header = tokens[i];
    if (!header.startsWith(":")) continue;
    const parts = header.slice(1).split(" ");
    const status = parts[4] || "";
    const firstPath = tokens[i + 1];
    if (firstPath === void 0) break;
    i += 1;
    let filePath = normalizeRelPath(firstPath);
    let origPath = null;
    if (status.startsWith("R") || status.startsWith("C")) {
      const destPath = tokens[i + 1];
      if (destPath !== void 0) {
        origPath = filePath;
        filePath = normalizeRelPath(destPath);
        i += 1;
      }
    }
    if (isInternalMetaPath(filePath)) continue;
    entries.push({
      oldMode: parts[0],
      newMode: parts[1],
      oldSha: parts[2],
      newSha: parts[3],
      status,
      path: filePath,
      origPath
    });
  }
  entries.sort((a, b) => a.path.localeCompare(b.path) || a.status.localeCompare(b.status));
  return entries;
}
function parseBinaryNumstatZ(stdout) {
  const binaries = [];
  const tokens = String(stdout || "").split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token.startsWith("-	-	")) continue;
    let filePath = token.slice(4);
    if (!filePath) {
      const dest = tokens[i + 2];
      if (dest) filePath = dest;
      i += 2;
    }
    const norm = normalizeRelPath(filePath);
    if (norm && !isInternalMetaPath(norm)) binaries.push(norm);
  }
  return [...new Set(binaries)].sort();
}
function parseIndexBlobsZ(stdout) {
  const map = /* @__PURE__ */ new Map();
  for (const record of String(stdout || "").split("\0")) {
    if (!record) continue;
    const tabIdx = record.indexOf("	");
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(" ");
    const filePath = normalizeRelPath(record.slice(tabIdx + 1));
    map.set(filePath, `${meta[0]}:${meta[1]}`);
  }
  return map;
}
function isBinaryBuffer(buf) {
  const limit = Math.min(buf.length, 8192);
  for (let i = 0; i < limit; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}
function hashWorktreeFile(absPath, maxBytes, fsOps) {
  let stat;
  try {
    stat = fsOps.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { ok: true, kind: "deleted", digest: "DELETED", binary: false };
    }
    return { ok: false, reason: "unreadable" };
  }
  if (stat.isSymbolicLink()) {
    try {
      const target = fsOps.readlinkSync(absPath, "utf8");
      const digest2 = createHash9("sha256").update(`SYMLINK\0${target}`).digest("hex");
      return { ok: true, kind: "symlink", digest: digest2, binary: false };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  }
  if (!stat.isFile()) {
    return { ok: false, reason: "unsupported_entry" };
  }
  if (stat.size > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  try {
    const buf = fsOps.readFileSync(absPath);
    const binary = isBinaryBuffer(buf);
    const digest2 = createHash9("sha256").update(buf).digest("hex");
    return { ok: true, kind: "file", digest: digest2, binary };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
function makeUnknownResult({ scope, baseSha = null, headSha = null, treeSha = null, branch = null, files = [], untrackedHashed = [], binaryFiles = [], unknownReasons }) {
  return {
    ok: false,
    status: "unknown",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: null,
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons
  };
}
function computeRawScopedFingerprint({ runGit, root, scope, baseSha, targetSha, headSha, treeSha, branch, rawArgs, numstatArgs }) {
  const rawRes = runGit(root, rawArgs);
  if (rawRes.status !== 0) {
    return makeUnknownResult({ scope, baseSha, headSha, treeSha, branch, unknownReasons: [`git_diff_failed:${scope}`] });
  }
  const entries = parseRawDiffZ(rawRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const numRes = runGit(root, numstatArgs);
  const binaryFiles = numRes.status === 0 ? parseBinaryNumstatZ(numRes.stdout) : [];
  const hasher = createHash9("sha256").update(`scope=${scope}\0base=${baseSha}\0target=${targetSha || ""}\0`);
  for (const e of entries) {
    hasher.update(`${e.status}	${e.oldMode}	${e.newMode}	${e.oldSha}	${e.newSha}	${e.path}	${e.origPath || ""}\0`);
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files: entries.map((e) => e.path),
    untrackedHashed: [],
    binaryFiles,
    unknownReasons: []
  };
}
function computeTargetFingerprint(root, options = {}) {
  const scope = options.scope || "workspace";
  const maxBytes = Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_FILE_BYTES;
  const runGit = options.runGit || defaultRunGit;
  const fsOps = options.fsOps || fs13;
  if (!VALID_SCOPES.includes(scope)) {
    return makeUnknownResult({ scope, unknownReasons: [`invalid_scope:${scope}`] });
  }
  const branch = gitTrim(runGit, root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD"]);
  const treeSha = headSha ? gitTrim(runGit, root, ["rev-parse", "--verify", "HEAD^{tree}"]) : null;
  if (scope === "staged") {
    const baseSha2 = headSha || EMPTY_TREE_SHA;
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: baseSha2,
      targetSha: "INDEX",
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--cached", "--raw", "-z", baseSha2],
      numstatArgs: ["diff", "--cached", "--numstat", "-z", baseSha2]
    });
  }
  if (scope === "commit") {
    const targetRef = options.targetRef || "HEAD";
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedTarget) {
      return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_target_ref:${targetRef}`] });
    }
    let resolvedBase;
    if (options.baseRef) {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", options.baseRef]);
      if (!resolvedBase) {
        return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: [`invalid_base_ref:${options.baseRef}`] });
      }
    } else {
      resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", `${resolvedTarget}~1`]) || EMPTY_TREE_SHA;
    }
    return computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: resolvedTarget,
      headSha,
      treeSha,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, resolvedTarget],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, resolvedTarget]
    });
  }
  if (scope === "merge-preview") {
    const baseRef = options.baseRef || "HEAD";
    const targetRef = options.targetRef || "HEAD";
    const resolvedBase = gitTrim(runGit, root, ["rev-parse", "--verify", baseRef]);
    const resolvedTarget = gitTrim(runGit, root, ["rev-parse", "--verify", targetRef]);
    if (!resolvedBase || !resolvedTarget) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["invalid_merge_refs"]
      });
    }
    const mt = runGit(root, ["merge-tree", "--write-tree", resolvedBase, resolvedTarget]);
    if (mt.status === 1) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_conflict"]
      });
    }
    if (mt.status !== 0) {
      return makeUnknownResult({
        scope,
        baseSha: resolvedBase,
        headSha,
        treeSha,
        branch,
        unknownReasons: ["merge_tree_failed"]
      });
    }
    const mergedTree = mt.stdout.trim().split(/\r?\n/u)[0].trim();
    const res = computeRawScopedFingerprint({
      runGit,
      root,
      scope,
      baseSha: resolvedBase,
      targetSha: mergedTree,
      headSha,
      treeSha: mergedTree,
      branch,
      rawArgs: ["diff", "--raw", "-z", resolvedBase, mergedTree],
      numstatArgs: ["diff", "--numstat", "-z", resolvedBase, mergedTree]
    });
    return res;
  }
  const statusRes = runGit(root, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (statusRes.status !== 0) {
    return makeUnknownResult({ scope, headSha, treeSha, branch, unknownReasons: ["git_status_failed"] });
  }
  const baseSha = headSha || EMPTY_TREE_SHA;
  const entries = parsePorcelainZ(statusRes.stdout);
  if (entries.length === 0) {
    return {
      ok: true,
      status: "ok",
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      digest: null,
      clean: true,
      files: [],
      untrackedHashed: [],
      binaryFiles: [],
      unknownReasons: []
    };
  }
  const trackedPaths = entries.filter((e) => e.xy !== "??").map((e) => e.path);
  let indexBlobs = /* @__PURE__ */ new Map();
  if (trackedPaths.length > 0) {
    const lsRes = runGit(root, ["ls-files", "-s", "-z", "--", ...trackedPaths]);
    if (lsRes.status === 0) indexBlobs = parseIndexBlobsZ(lsRes.stdout);
  }
  const untrackedHashed = [];
  const binaryFiles = [];
  const unknownReasons = [];
  const hasher = createHash9("sha256").update(`scope=workspace\0base=${baseSha}\0`);
  for (const entry of entries) {
    const absPath = path14.join(root, entry.path);
    const fileRes = hashWorktreeFile(absPath, maxBytes, fsOps);
    if (!fileRes.ok) {
      unknownReasons.push(`${entry.xy === "??" ? "untracked" : "file"}_${fileRes.reason}:${entry.path}`);
      continue;
    }
    if (entry.xy === "??") untrackedHashed.push(entry.path);
    if (fileRes.binary) binaryFiles.push(entry.path);
    const indexBlob = indexBlobs.get(entry.path) || "NOINDEX";
    hasher.update(`${entry.xy}	${entry.path}	${entry.origPath || ""}	${indexBlob}	${fileRes.kind}	${fileRes.digest}\0`);
  }
  const files = entries.map((e) => e.path);
  if (unknownReasons.length > 0) {
    return makeUnknownResult({
      scope,
      baseSha,
      headSha,
      treeSha,
      branch,
      files,
      untrackedHashed,
      binaryFiles,
      unknownReasons
    });
  }
  return {
    ok: true,
    status: "ok",
    scope,
    baseSha,
    headSha,
    treeSha,
    branch,
    digest: hasher.digest("hex").slice(0, 16),
    clean: false,
    files,
    untrackedHashed,
    binaryFiles,
    unknownReasons: []
  };
}
function classifyChangedFiles(root, options = {}) {
  let files;
  let status = "ok";
  let ok = true;
  if (Array.isArray(options.files)) {
    files = [...new Set(options.files.map(normalizeRelPath).filter((f) => f && !isInternalMetaPath(f)))].sort();
  } else {
    const fp = options.fingerprint || computeTargetFingerprint(root, options);
    ok = fp.ok;
    status = fp.status;
    files = fp.files;
  }
  const docFiles = [];
  const executableFiles = [];
  const configOrCiFiles = [];
  const otherFiles = [];
  for (const rel of files) {
    const base = path14.posix.basename(rel);
    if (DOC_EXT_RE.test(rel) || DOC_BASENAME_RE.test(base)) {
      docFiles.push(rel);
    } else if (EXECUTABLE_EXT_RE.test(rel)) {
      executableFiles.push(rel);
    } else if (CONFIG_CI_PATH_RE.test(rel)) {
      configOrCiFiles.push(rel);
    } else {
      otherFiles.push(rel);
    }
  }
  const hasAnyChanges = files.length > 0;
  const isPureDocs = hasAnyChanges && docFiles.length === files.length;
  const hasExecutableChanges = executableFiles.length > 0;
  const requiresVerification = hasAnyChanges && !isPureDocs;
  const requiresCoverage = hasExecutableChanges;
  return {
    ok,
    status,
    files,
    docFiles,
    executableFiles,
    configOrCiFiles,
    otherFiles,
    hasAnyChanges,
    isPureDocs,
    hasExecutableChanges,
    requiresVerification,
    requiresCoverage
  };
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs15 from "node:fs";
import os3 from "node:os";
import path16 from "node:path";
import { fileURLToPath as fileURLToPath3, pathToFileURL } from "node:url";

// craft-super-code/scripts/test-quality-check.mjs
import fs14 from "node:fs";
import path15 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";
import { parseArgs as parseArgs3 } from "node:util";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var rules2 = [
  ["disabled-test", /(?:\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(|@pytest\.mark\.skip|unittest\.skip)/u],
  ["vacuous-assertion", /\b(?:assert\s+(?:True|1)\b|(?:assertTrue|assertEqual[s]?)\s*\(\s*(?:true\s*\)|([\w.]+)\s*,\s*\1\s*\)))/u],
  ["sleep-in-test", /(?:\bThread\.sleep\s*\(|\btime\.sleep\s*\(|\bawait\s+sleep\s*\(|\bsetTimeout\s*\(\s*\d+\s*\)\s*\))/u],
  ["snapshot-only", /toMatchSnapshot\s*\(/u]
];
var codeFile = /\.(?:[cm]?[jt]sx?|java|kt|go|py)$/u;
function isTestFile(file) {
  return /(?:^|\/)(?:(?:__tests__|tests?|specs?)\/|test[-_.])|(?:\.(?:test|spec)\.|_test\.(?:py|go)$|(?:Tests?|IT)\.(?:java|kt)$)/u.test(file);
}
function projectFile(root, file) {
  let full = root;
  for (const part of file.split("/")) {
    if (!part || /[\\:\0-\x1f]|[. ]$|^(?:\.git|con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part)) throw Error("unsafe project path");
    full = path15.join(full, part);
    if (fs14.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text3) => text3.replace(
  /\s+|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gu,
  (token) => /["'`]/u.test(token[0]) ? token : ""
);
function argumentsAt(body, open) {
  const args = [];
  let from = open + 1, depth = 0;
  for (let i = from; i < Math.min(body.length, open + 8192); i++) {
    const c = body[i];
    if (!depth && (c === "," || c === ")")) {
      args.push([from, i]);
      if (c === ")") return { args, end: i + 1 };
      from = i + 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
  }
}
var identifier = /[\p{L}$_]/u;
function dynamic(code) {
  return identifier.test(code.replace(/\b(?:true|false|null|undefined|NaN|Infinity|0x[\da-f]+|\d+(?:e[+-]?\d+)?n?)\b|\b\w+(?=\s*:)/giu, ""));
}
var comparison = /^(?:not)?(?:deep)?(?:strict)?equal[s]?$|^(?:doesNotMatch|match|to(?:Be|Equal|StrictEqual|Match|Contain|HaveLength|BeGreaterThan|BeLessThan))$/iu;
function weakness(method, operands, literal, mocks) {
  const [a, b] = operands;
  const left = a.code.trim();
  if (/^(.+?)\s*(?:===?|!==?|>=|<=)\s*\1$/u.test(a.text)) return "vacuous-assertion";
  if (/^toHaveBeen|^toBeCalled|^toReturn/u.test(method) || /\.mock\b|\b(?:jest|vi|sinon)\./u.test(left) || mocks.has(/^[\w$]+/u.exec(left)?.[0])) return "mock-only";
  if (/^(?:doesNotThrow|doesNotReject|ifError|fail|toBeDefined|toBeTruthy|toBeFalsy|not\.toThrow|expect)$/u.test(method) || !comparison.test(method) && !/^(?:assert|ok|throws|rejects|toThrow)$/u.test(method)) return "ineffective-assertion";
  if (!left || comparison.test(method) && !b?.code.trim() || b && a.text === b.text || /\|\|\s*(?:true|1)\b|\b(?:true|1)\s*\|\|/u.test(left) || !operands.some(({ code }) => dynamic(code) && !literal.has(code.trim()))) return "vacuous-assertion";
}
function inspectAssertions(raw, body = maskCode(raw)) {
  const literal = /* @__PURE__ */ new Set(), mocks = /* @__PURE__ */ new Set(), rows = [];
  for (const [, name, value] of body.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*([^;\n]+)/gu)) {
    if (!dynamic(value)) literal.add(name);
    if (/\b(?:mock(?:ito)?|jest|vi|sinon|spyOn|createMock|mockReturnValue|mockResolvedValue)\b/iu.test(value)) mocks.add(name);
  }
  const call = /(?<![\w$.])((?:assert(?:\.\w+)?|strictEqual|deepStrictEqual|expect))\s*\(/gu;
  for (const match2 of body.matchAll(call)) {
    const first = argumentsAt(body, match2.index + match2[0].length - 1);
    if (!first) continue;
    let method = match2[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match2.index, call: match2[1], method, operands, rule: weakness(method, operands, literal, mocks) });
    if (rows.length > 2048) break;
  }
  return rows;
}
function duplicateTests(raw, body, seen, emit) {
  for (const m of body.matchAll(/\b(?:it|test)\s*\(/gu)) {
    const callback = argumentsAt(body, m.index + m[0].length - 1)?.args.at(-1);
    if (!callback) continue;
    const key = normalize(raw.slice(...callback));
    if (!/=>|function/u.test(key)) continue;
    if (seen.has(key)) emit(m.index, "duplicate-test");
    seen.add(key);
  }
}
var testBranch = /\b(?:isTest(?:ing|Mode|Env)?|testOnly|forTesting|skipAuth|bypassAuth|TESTING|TEST_MODE|JEST_WORKER_ID|NODE_TEST_CONTEXT|PYTEST_CURRENT_TEST|VITEST)\b|\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b\s*(?:===?|is)\s*['"]test['"]/iu;
function scanQuality(root, files, strategy = {}, changed) {
  const findings = [], seen = /* @__PURE__ */ new Set();
  const sources = [], scanned = [], incomplete = [];
  let bytes = 0;
  for (const file of new Set(files)) {
    if (!codeFile.test(file)) continue;
    const full = projectFile(root, file);
    const stat = fs14.statSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat.size;
    if (!stat.isFile() || stat.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs14.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id2, re] of rules2) if (re.test(line)) emit(i + 1, id2);
      } else if (strategy.protectProductionCode !== false && /\b(?:if|when|unless|case)\b|\?|&&|\|\|/u.test(line) && (testBranch.test(line) || /\b(?:NODE_ENV|ENVIRONMENT|APP_ENV|env|profile)\b/u.test(line) && testBranch.test(original[i]))) emit(i + 1, "production-test-branch");
    }
    if (test && /\.[cm]?[jt]sx?$/u.test(file)) {
      const at = (offset, rule) => emit(body.slice(0, offset).split("\n").length, rule);
      for (const row of inspectAssertions(raw, body)) if (row.rule) at(row.offset, row.rule);
      if (strategy.detectRedundantTests !== false) duplicateTests(raw, body, seen, at);
    }
  }
  return { scanned, sources, findings, incomplete, ok: !findings.length && !incomplete.length };
}
function main2() {
  const { values } = parseArgs3({ options: {
    root: { type: "string" },
    base: { type: "string" },
    diff: { type: "string" },
    files: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log("test-quality-check.mjs [--root DIR] [--base REF | --diff FILE | --files a,b] [--strict] [--json]");
  const root = path15.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs14.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync4("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path15.basename(process.argv[1]) === "test-quality-check.mjs" && path15.resolve(process.argv[1]) === fileURLToPath2(import.meta.url)) {
  try {
    main2();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
function assertionOffsets(file) {
  const stat = fs15.statSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) return [];
  const raw = fs15.readFileSync(file, "utf8");
  const body = maskCode(raw);
  if (/\b(?:it|test|describe)\s*\.\s*(?:skip|todo|only)\b/u.test(body)) return [];
  const rows = inspectAssertions(raw, body);
  return rows.length > 2048 || rows.some((row) => row.rule) ? [] : rows.map((row) => row.offset);
}
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/gate-edit-check.mjs
import fs16 from "node:fs";
import path17 from "node:path";
import { spawnSync as spawnSync4 } from "node:child_process";
import { fileURLToPath as fileURLToPath4 } from "node:url";
var UsageError2 = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage2() {
  return `gate-edit-check.mjs \u2014 \u68C0\u6D4B"\u653E\u5BBD\u8D28\u91CF\u95E8"\u5F0F\u6539\u52A8

\u7528\u6CD5\uFF1A
  node scripts/gate-edit-check.mjs [--root DIR] [--base REF] [--patch FILE]
                                   [--strict] [--fail-on high|medium] [--json] [--help]

\u8F93\u5165\u6765\u6E90\uFF08\u4E8C\u9009\u4E00\uFF09\uFF1A
  --base REF     \u4E0E REF\uFF08\u9ED8\u8BA4 HEAD\uFF09\u6BD4\u8F83\uFF0C\u8BFB\u53D6 git diff --unified=0
  --patch FILE   \u76F4\u63A5\u8BFB\u53D6\u7EDF\u4E00 diff \u6587\u672C

\u89C4\u5219\u6458\u8981\uFF1A
  high    \u65B0\u589E skip/only\u3001\u5220\u9664\u65AD\u8A00\u3001\u964D\u4F4E\u9608\u503C
  medium  \u65B0\u589E lint/type ignore\u3001\u541E\u9519\u914D\u7F6E\u3001\u5220\u6D4B\u8BD5\u3001skip \u914D\u7F6E

\u9000\u51FA\u7B56\u7565\uFF1A
  --strict            \u4EFB\u610F\u547D\u4E2D \u2192 exit 1
  --fail-on LEVEL     \u547D\u4E2D\u8FBE\u5230 high|medium \u7EA7\u522B \u2192 exit 1
  \u9ED8\u8BA4                \u53EA\u62A5\u544A\uFF0Cexit 0

\u9000\u51FA\u7801\uFF1A0 \u65E0\u547D\u4E2D\u6216\u672A\u8FBE\u9608\u503C\uFF0C1 \u547D\u4E2D\u5E76\u89E6\u53D1\u9000\u51FA\u7B56\u7565\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
function parseArgs4(argv) {
  const args = {
    root: process.cwd(),
    base: "HEAD",
    patch: null,
    strict: false,
    failOn: null,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError2("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError2("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError2("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError2("--fail-on \u5FC5\u987B\u662F high|medium");
        break;
      }
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError2(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError2(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
var SEVERITY_RANK = { medium: 1, high: 2 };
var ADDED_RULES = [
  [/\bit\.skip\s*\(/, "added_it_skip", "high"],
  [/\bdescribe\.skip\s*\(/, "added_describe_skip", "high"],
  [/\btest\.skip\s*\(/, "added_test_skip", "high"],
  [/\bxit\s*\(/, "added_xit", "high"],
  [/\.only\s*\(/, "added_test_only", "high"],
  [/eslint-disable/, "added_eslint_disable", "medium"],
  [/@ts-ignore/, "added_ts_ignore", "medium"],
  [/@ts-expect-error/, "added_ts_expect_error", "medium"],
  [/#\s*type:\s*ignore/, "added_py_type_ignore", "medium"],
  [/\/\/\s*nolint|\/\*\s*nolint/i, "added_nolint", "medium"],
  [/noinspection\b/, "added_noinspection", "medium"],
  [/pylint:\s*disable/, "added_pylint_disable", "medium"],
  [/\|\|\s*true\b/, "added_or_true", "medium"],
  [/continue-on-error:\s*true/, "added_continue_on_error", "medium"],
  [/if:\s*always\(\)/, "added_if_always", "medium"],
  [/set\s*\+\s*e\b/, "added_set_plus_e", "medium"],
  [/allow_failure:\s*true/, "added_allow_failure", "medium"],
  [/\bskip:\s*true\b/, "added_skip_true", "medium"],
  [/--passWithNoTests\b/, "added_pass_with_no_tests", "medium"],
  [/--no-verify\b/, "added_no_verify", "medium"]
];
var THRESHOLD_KEYS = [
  [/--threshold[=\s]/, "lowered_threshold"],
  [/coverageThreshold/, "lowered_coverage_threshold"],
  [/--min-[a-z-]+[=\s]/i, "lowered_min_flag"],
  [/fail_under[=\s:]/, "lowered_fail_under"]
];
function firstNumber(text3) {
  const match2 = String(text3).match(/-?\d+(?:\.\d+)?/);
  return match2 === null ? null : Number(match2[0]);
}
function parseUnifiedDiff(text3) {
  const lines = String(text3).split(/\r?\n/);
  const files = [];
  let current = null;
  let original;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  for (const line of lines) {
    if (line === "") continue;
    if (line.startsWith("--- a/")) original = line.slice(6);
    const fileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (fileMatch) {
      if (original && fileMatch[1] === "/dev/null") fileMatch[1] = original;
      original = null;
      current = { file: fileMatch[1].replace(/^"|"$/g, ""), hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    const hunkMatch = line.match(/^@@\s*-(\d+)(?:,\d+)?\s*\+(\d+)(?:,\d+)?\s*@@/);
    if (hunkMatch && current) {
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      hunk = { lines: [], newFileStart: Number(hunkMatch[2]) === 0 };
      current.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith("@@") || line.startsWith("diff --git")) {
      hunk = null;
      continue;
    }
    if (line.startsWith("+")) {
      hunk.lines.push({ type: "add", text: line.slice(1), oldNo: null, newNo });
      newNo += 1;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ type: "del", text: line.slice(1), oldNo, newNo: null });
      oldNo += 1;
    } else if (line.startsWith(" ")) {
      hunk.lines.push({ type: "ctx", text: line.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return files;
}
function analyzeDiff(parsedFiles) {
  const findings = [];
  for (const parsed of parsedFiles) {
    const file = parsed.file;
    const isTestFile2 = /(?:^|\/)test[-_]|(^|[/\\])(test|tests|spec|__tests__)([/\\.]|$)|\.(test|spec)\.[a-z]+$/i.test(file);
    const parsedLines = parsed.hunks.flatMap((hunk) => hunk.lines);
    const deleted = parsedLines.filter((entry) => entry.type === "del");
    const added = parsedLines.filter((entry) => entry.type === "add");
    const wholeFileDeleted = parsed.hunks.length > 0 && parsed.hunks.every((hunk) => hunk.newFileStart) && deleted.length > 0;
    if (isTestFile2 && wholeFileDeleted) {
      findings.push({
        file,
        line: deleted[0].oldNo ?? 1,
        rule: "deleted_test_file",
        severity: "medium",
        evidence: `\u6D4B\u8BD5\u6587\u4EF6\u88AB\u6574\u4F53\u5220\u9664\uFF08${deleted.length} \u884C\u5220\u9664\uFF0C0 \u884C\u65B0\u589E\uFF09`
      });
      continue;
    }
    for (const entry of added) {
      for (const [regex, rule, severity] of ADDED_RULES) {
        const definition = `[${regex}, "${rule}", "${severity}"]`;
        if (entry.text.trim().replace(/,$/u, "") === definition) continue;
        if (regex.test(entry.text)) {
          findings.push({
            file,
            line: entry.newNo ?? 0,
            rule,
            severity,
            evidence: `+ ${entry.text.trim().slice(0, 200)}`
          });
        }
      }
    }
    const removedLines = deleted.map((entry) => entry.text);
    const addedTexts = added.map((entry) => entry.text);
    for (const [keyRegex, rule] of THRESHOLD_KEYS) {
      const oldValues = [];
      for (const text3 of removedLines) {
        if (keyRegex.test(text3)) {
          const value = firstNumber(text3);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text3 of addedTexts) {
        if (!keyRegex.test(text3)) continue;
        const value = firstNumber(text3);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text3)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text3.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text3) => /\b(expect\(|assert\.)\b/.test(text3) && !/^\s*(\/\/|#|\/\*)/.test(text3)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text3) => /^\s*(\/\/|#|\/\*)/.test(text3) && text3.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
        );
        const reAdded = hunkAdded.includes(entry.text.trim());
        if (hunkAddedAssertions >= hunkDeletedAssertions && !commentedInAdd) continue;
        if (!reAdded) {
          findings.push({
            file,
            line: entry.oldNo ?? 0,
            rule: "removed_assertion",
            severity: "high",
            evidence: commentedInAdd ? `\u65AD\u8A00\u88AB\u6CE8\u91CA\uFF1A- ${entry.text.trim().slice(0, 160)}\uFF08\u65B0\u884C\u4E3A\u6CE8\u91CA\uFF09` : `\u65AD\u8A00\u88AB\u5220\u9664\uFF1A- ${entry.text.trim().slice(0, 160)}`
          });
        }
      }
    }
    for (const entry of deleted) {
      if (/\b(test|it)\s*\(\s*["'`]/.test(entry.text)) {
        findings.push({
          file,
          line: entry.oldNo ?? 0,
          rule: "removed_test_definition",
          severity: "medium",
          evidence: `- ${entry.text.trim().slice(0, 200)}`
        });
      }
    }
  }
  return findings;
}
function readPatchOrGitDiff(args, root) {
  if (args.patch) {
    const patchPath = path17.isAbsolute(args.patch) ? args.patch : path17.resolve(root, args.patch);
    try {
      return fs16.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe = spawnSync4("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe.status !== 0 || String(probe.stdout).trim() !== "true") {
    log("\u5F53\u524D\u76EE\u5F55\u4E0D\u662F git \u4ED3\u5E93\uFF0C\u89C6\u4E3A\u65E0\u6539\u52A8");
    return "";
  }
  const diff = spawnSync4("git", ["diff", "--unified=0", args.base, "--", "."], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true
  });
  if (diff.error || diff.status === null) {
    log(`git diff \u6267\u884C\u5931\u8D25: ${diff.error ? diff.error.message : "\u65E0\u72B6\u6001"}`);
    process.exit(2);
  }
  if (diff.status !== 0) {
    log(`git diff \u5931\u8D25 (exit ${diff.status}): ${String(diff.stderr || "").trim().slice(0, 200)}`);
    process.exit(2);
  }
  return String(diff.stdout || "");
}
function main3(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs4(argv);
  } catch (err) {
    if (err instanceof UsageError2) {
      log(`${err.message}
`);
      log(usage2());
      return 2;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(`${usage2()}
`);
    return 0;
  }
  const root = path17.resolve(args.root);
  if (!fs16.existsSync(root) || !fs16.statSync(root).isDirectory()) {
    log(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728: ${root}`);
    return 2;
  }
  const diffText = readPatchOrGitDiff(args, root);
  const parsedFiles = parseUnifiedDiff(diffText);
  const findings = analyzeDiff(parsedFiles);
  let failed = false;
  let reason = "";
  if (args.strict && findings.length > 0) {
    failed = true;
    reason = `--strict\uFF1A\u547D\u4E2D ${findings.length} \u6761`;
  } else if (args.failOn && findings.some((finding) => (SEVERITY_RANK[finding.severity] ?? 0) >= SEVERITY_RANK[args.failOn])) {
    failed = true;
    reason = `\u547D\u4E2D\u8FBE\u5230 --fail-on ${args.failOn} \u7EA7\u522B`;
  }
  const ok = !failed;
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ ok, findings })}
`);
  } else {
    console.log(`gate-edit-check: root=${root} \u68C0\u51FA ${parsedFiles.length} \u4E2A\u6587\u4EF6\uFF0C\u547D\u4E2D ${findings.length} \u6761`);
    for (const finding of findings) {
      console.log(`  ${finding.severity.toUpperCase().padEnd(6)} ${finding.file}:${finding.line} [${finding.rule}] ${finding.evidence}`);
    }
    if (failed) console.log(`\u7ED3\u8BBA: FAIL \u2014 ${reason}`);
    else console.log(`\u7ED3\u8BBA: PASS`);
  }
  return failed ? 1 : 0;
}
var invokedDirectly2 = Boolean(process.argv[1]) && path17.resolve(process.argv[1]) === fileURLToPath4(import.meta.url) && path17.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly2) {
  try {
    process.exitCode = main3();
  } catch (err) {
    if (err instanceof UsageError2) {
      log(`${err.message}
`);
      log(usage2());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/lib/steering.mjs
import fs18 from "node:fs";
import path18 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs17 from "node:fs";
function readEvidence(root, file, limit) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs17.constants;
  const fd = fs17.openSync(safePath(root, file), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs17.fstatSync(fd);
    requireInput(stat.isFile() && stat.size <= limit, "Expected bounded evidence");
    const bytes = Buffer.alloc(stat.size + 1);
    const size = fs17.readSync(fd, bytes);
    requireInput(size === stat.size, "Incomplete evidence");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
  } finally {
    fs17.closeSync(fd);
  }
}

// craft-usage/transcripts.ts
import { createReadStream, existsSync as existsSync2 } from "node:fs";
import { readdir, readFile, lstat } from "node:fs/promises";
import { homedir } from "node:os";

// craft-usage/metering.ts
function count(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function sum(...parts) {
  let total = 0;
  for (const part of parts) {
    if (part === null) return null;
    total += part;
    if (!Number.isSafeInteger(total)) throw new RangeError("Unsafe token total");
  }
  return total;
}
function rawTokens(usage4) {
  return {
    input_tokens: count(usage4.input_tokens),
    output_tokens: count(usage4.output_tokens),
    cache_read_tokens: count(usage4.cache_read_tokens),
    cache_write_tokens: count(usage4.cache_write_tokens),
    reasoning_tokens: count(usage4.reasoning_tokens)
  };
}
function normalizeTokens(record) {
  const {
    input_tokens: input,
    output_tokens: output,
    cache_read_tokens: read3,
    cache_write_tokens: write,
    reasoning_tokens: reasoning
  } = rawTokens(record.usage);
  const separateCache = record.host === "claude" || record.inputKind === "separate";
  const totalInput = separateCache ? sum(input, read3, write) : input;
  const cached = write === null ? read3 : sum(read3, write);
  const uncached = separateCache ? input : input === null || cached === null ? null : count(input - cached);
  const visibleOnly = record.outputKind === "visible";
  const totalOutput = visibleOnly ? sum(output, reasoning) : output;
  const visible = visibleOnly ? output : output === null || reasoning === null ? null : count(output - reasoning);
  return {
    total_input_tokens: totalInput,
    uncached_input_tokens: uncached,
    cache_read_tokens: read3,
    cache_write_tokens: write,
    total_output_tokens: totalOutput,
    reasoning_tokens: reasoning,
    visible_output_tokens: visible,
    total_tokens: sum(totalInput, totalOutput)
  };
}
var dimensions = Object.keys(normalizeTokens({ host: "codex", usage: {} }));

// craft-usage/request-metadata.ts
import { createHash as createHash10 } from "node:crypto";

// craft-usage/transcripts.ts
import { join as join2, relative as relative2, sep as sep2 } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, lstat as lstat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash12 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash11 } from "node:crypto";
import fs19 from "node:fs";
import os4 from "node:os";
import path19 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path22 from "node:path";
import fs22 from "node:fs";

// craft-super-code/scripts/lib/repair-budget.mjs
import { createHash as createHash13 } from "node:crypto";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync5 } from "node:child_process";
import { createHash as createHash14 } from "node:crypto";
import fs21 from "node:fs";
import path21 from "node:path";

// craft-super-code/scripts/lib/context-settlement.mjs
import fs20 from "node:fs";
import { createRequire } from "node:module";
import path20 from "node:path";
function settleTaskContext(root, taskId, owner, { env = process.env, input = {}, managed } = {}) {
  const session = input.session_id ?? input.sessionId ?? input.conversationId;
  if (!owner || !taskId || !/^[\w-][\w.-]{0,127}$/u.test(taskId) || session && session !== owner || env.SC_TASK_ID && env.SC_TASK_ID !== taskId || env.SC_SESSION_ID && env.SC_SESSION_ID !== owner || env.SC_AGENT_ID || env.CODEX_AGENT_ID || env.CLAUDE_CODE_AGENT_ID || !managed && [env.CODEX_THREAD_ID, env.CLAUDE_SESSION_ID, env.ANTIGRAVITY_CONVERSATION_ID].some((id2) => id2 && id2 !== owner) || env.SC_CONTINUITY === "off" || env.CRAFT_CTX_AUTO_LEARN === "off" || env.CRAFT_CTX_READ_ONLY === "1" || input.readOnly || input.agent_id || input.stop_hook_active || input.stopHookActive || !input.cwd && input.workspacePaths?.length > 1) return 0;
  try {
    const dir = resolveRuntimeTmpDir(root, { deferCreate: true });
    const queue = path20.join(dir, "tasks", taskId, "ctx-verifications.json");
    if (!fs20.lstatSync(queue, { throwIfNoEntry: false })?.isFile() || fs20.realpathSync(queue) !== queue) return 0;
    const module = path20.basename(import.meta.dirname) === "lib" ? "../settle-context.mjs" : "./settle-context.mjs";
    return createRequire(import.meta.url)(module).settle(root, taskId, owner, managed, env);
  } catch {
    process.stderr.write("[craft] Context settlement unavailable. Retry craft-ctx learn with the original task.\n");
    return 0;
  }
}

// craft-super-code/scripts/lib/task-state.mjs
function meetsThreshold(covered, total, threshold) {
  return total === 0 || covered * 100 / total >= threshold;
}
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var ACTIVE_TASK_SCHEMA = "super-code.active-task.v1";
var TASK_GATE_SCHEMA = "super-code.task-gate.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
var TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:^|\/)test-[^/]+$|\.(?:test|spec)\.[^.]+$|_test\.go$|Test\.java$/iu;
var HIGH_RISK_PATH_RE = /(?:^|\/)(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|migrations|schema|hook|hooks|guard|policy|prisma|dbproxy)[^/]*|(?:^|\/).*\.sql$/iu;
function countChangedLines(root, fp) {
  let args;
  if (fp.scope === "staged") {
    args = ["diff", "--cached", "--numstat", fp.baseSha || "HEAD"];
  } else if (fp.scope === "commit") {
    args = ["diff", "--numstat", fp.baseSha || "HEAD~1", fp.targetRef || "HEAD"];
  } else {
    args = ["diff", "--numstat", "HEAD"];
  }
  const res = spawnSync5("git", args, { cwd: root, encoding: "utf8", timeout: 3e3, windowsHide: true });
  if (res.error || res.status !== 0) return Number.POSITIVE_INFINITY;
  let total = 0;
  const seen = /* @__PURE__ */ new Set();
  for (const line of String(res.stdout || "").split(/\r?\n/u)) {
    if (!line.trim()) continue;
    const parts = line.split("	");
    if (parts.length < 3) continue;
    const add = Number(parts[0]);
    const del = Number(parts[1]);
    if (Number.isFinite(add)) total += add;
    if (Number.isFinite(del)) total += del;
    seen.add(parts.slice(2).join("	"));
  }
  for (const rel of fp.files || []) {
    if (seen.has(rel)) continue;
    try {
      const full = path21.join(root, rel);
      const stat = fs21.lstatSync(full, { throwIfNoEntry: false });
      if (stat && stat.isFile() && stat.size <= 512 * 1024) {
        total += fs21.readFileSync(full, "utf8").split(/\r?\n/u).length;
      }
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }
  return total;
}
function readJsonSafe(filePath) {
  if (!fs21.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs21.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function writeJsonAtomic(filePath, data) {
  fs21.mkdirSync(path21.dirname(filePath), { recursive: true, mode: 448 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs21.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}
`, { mode: 384, flag: "wx", flush: true });
  fs21.renameSync(tmpPath, filePath);
}
function sanitizeTaskId(taskId) {
  const id2 = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id2)) throw new Error("invalid task id");
  return id2;
}
function getCurrentBranch(root) {
  const res = spawnSync5("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getHeadSha(root) {
  const res = spawnSync5("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId, { deferCreate = false } = {}) {
  const base = resolveRuntimeTmpDir(root, { deferCreate });
  let cursor = base;
  for (const part of ["tasks", sanitizeTaskId(taskId)]) {
    cursor = path21.join(cursor, part);
    if (fs21.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
}
function reviewBinding({ taskId, branch, planHash, planVersion, planSummary, constraints, scopeFiles, acceptanceItems, requirementsBaseline }) {
  return createHash14("sha256").update(JSON.stringify([
    taskId,
    branch,
    planHash,
    planVersion,
    planSummary,
    constraints,
    scopeFiles,
    acceptanceItems,
    requirementsBaseline
  ])).digest("hex");
}
function computePlanHash({
  planSummary = "",
  files = [],
  keywords = [],
  checks = [],
  thresholds,
  configuration,
  requirementsBaseline,
  constraints = [],
  acceptanceItems = [],
  publicApiChange = false,
  stateOrConcurrency = false
} = {}) {
  const canonical = {
    ...configuration ? { configuration } : {},
    ...requirementsBaseline ? { requirementsBaseline } : {},
    ...constraints.length ? { constraints: [...new Set(constraints)].sort() } : {},
    planSummary: String(planSummary || "").trim(),
    files: [...new Set((Array.isArray(files) ? files : []).map((f) => String(f).replace(/\\/gu, "/").trim()).filter(Boolean))].sort(),
    keywords: [...new Set((Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim().toLowerCase()).filter(Boolean))].sort(),
    checks: [...new Set(checks)].sort(),
    ...thresholds && (thresholds.lineThreshold !== 100 || thresholds.branchThreshold !== 100) ? { thresholds } : {},
    acceptanceItems: [...new Set((Array.isArray(acceptanceItems) ? acceptanceItems : []).map((a) => String(a).trim()).filter(Boolean))].sort(),
    publicApiChange: publicApiChange === true,
    stateOrConcurrency: stateOrConcurrency === true
  };
  return createHash14("sha256").update(JSON.stringify(canonical)).digest("hex").slice(0, 16);
}
function generateTaskId(root, branch, seed = "") {
  const payload = `${path21.resolve(root)}\0${branch || "detached"}\0${seed || "task"}`;
  return `task-${createHash14("sha256").update(payload).digest("hex").slice(0, 10)}`;
}
function evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs }) {
  const staleReasons = [];
  if (task.branch && currentBranch && task.branch !== currentBranch) {
    staleReasons.push("branch_mismatch");
  }
  const tsStr = task.approvedAt || task.updatedAt || task.at || null;
  if (tsStr !== null) {
    const ts = Date.parse(String(tsStr));
    if (!Number.isFinite(ts) || nowMs - ts > ttlMs || nowMs - ts < -6e4) {
      staleReasons.push("expired_ttl");
    }
  }
  const planChanged = Boolean(
    task.planHash && (task.approvedPlanHash && task.planHash !== task.approvedPlanHash || task.approved === true && !task.approvedPlanHash && task.schema === TASK_STATE_SCHEMA)
  );
  const stale = staleReasons.length > 0;
  const effectiveApproved = Boolean(task.approved === true && !stale && !planChanged);
  return { stale, staleReasons, planChanged, effectiveApproved };
}
function readTaskState(root, options = {}) {
  const resolvedRoot = path21.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path21.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path21.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active2 = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active2 && typeof active2.taskId === "string" && active2.taskId.trim()) {
      taskId = sanitizeTaskId(active2.taskId);
      task = readJsonSafe(path21.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path21.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
      if (task) source = "task";
    }
    if (!task) {
      const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, "task-gate.json"));
      if (legacy) {
        task = legacy;
        source = "legacy";
        taskId = typeof legacy.taskId === "string" && legacy.taskId.trim() ? sanitizeTaskId(legacy.taskId) : null;
      }
    }
  }
  if (!task) {
    return {
      exists: false,
      source: "none",
      taskId: null,
      task: null,
      currentBranch,
      stale: false,
      staleReasons: [],
      planChanged: false,
      effectiveApproved: false
    };
  }
  const freshness = evaluateTaskFreshness(task, { currentBranch, nowMs, ttlMs });
  if (task.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    freshness.planChanged = true;
    freshness.effectiveApproved = false;
    freshness.staleReasons.push("configuration_changed");
  }
  return {
    exists: true,
    source,
    taskId,
    task,
    currentBranch,
    ...freshness
  };
}
function writeTaskState(root, input, options = {}) {
  const resolvedRoot = path21.resolve(root);
  const nowIso = options.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const branch = input.branch !== void 0 ? input.branch : getCurrentBranch(resolvedRoot);
  const currentHead = input.baseSha !== void 0 ? input.baseSha : getHeadSha(resolvedRoot);
  const tmpDir = resolveRuntimeTmpDir(resolvedRoot);
  const existingActive = !input.taskId ? readTaskState(resolvedRoot, { currentBranch: branch }) : null;
  let taskId;
  if (input.taskId) {
    taskId = sanitizeTaskId(input.taskId);
  } else if (existingActive && existingActive.exists && existingActive.taskId && !existingActive.stale) {
    taskId = existingActive.taskId;
  } else {
    taskId = generateTaskId(resolvedRoot, branch, input.planHash || input.planSummary || (input.scopeFiles || []).join(","));
  }
  const taskDir = getTaskDir(resolvedRoot, taskId);
  const prev = readJsonSafe(path21.join(taskDir, "state.json"));
  const nextPlanHash = input.planHash || computePlanHash({
    planSummary: input.planSummary,
    files: input.scopeFiles || input.files || [],
    keywords: input.keywords || [],
    thresholds: input.thresholds ?? prev?.thresholds,
    configuration: input.configuration ?? prev?.configuration,
    requirementsBaseline: input.requirementsBaseline ?? prev?.requirementsBaseline,
    checks: input.checks ?? prev?.checks ?? [],
    constraints: input.constraints ?? prev?.constraints ?? [],
    acceptanceItems: input.acceptanceItems || [],
    publicApiChange: input.publicApiChange,
    stateOrConcurrency: input.stateOrConcurrency
  });
  const planChanged = Boolean(prev && prev.planHash && prev.planHash !== nextPlanHash);
  const planVersion = prev ? planChanged ? (prev.planVersion || 1) + 1 : prev.planVersion || 1 : 1;
  let approved;
  let approvedPlanHash = prev?.approvedPlanHash || null;
  if (options.approvePlan === true || input.approved === true) {
    approved = true;
    approvedPlanHash = nextPlanHash;
  } else if (planChanged) {
    approved = false;
  } else if (input.approved === false) {
    approved = false;
  } else {
    approved = Boolean(prev?.approved && approvedPlanHash === nextPlanHash);
  }
  const state = {
    schema: TASK_STATE_SCHEMA,
    taskId,
    planVersion,
    planHash: nextPlanHash,
    thresholds: input.thresholds ?? prev?.thresholds,
    configuration: input.configuration ?? prev?.configuration,
    requirementsBaseline: input.requirementsBaseline ?? prev?.requirementsBaseline,
    lifecycle: input.lifecycle ?? prev?.lifecycle,
    strictLifecycle: input.strictLifecycle ?? prev?.strictLifecycle,
    retrospective: planChanged ? ["replan"] : prev?.retrospective,
    repair: planChanged ? void 0 : prev?.repair,
    approvedPlanHash,
    approvedAt: approved ? nowIso : null,
    gate: input.gate || prev?.gate || "plan",
    mode: input.mode || prev?.mode || "auto",
    action: input.action || prev?.action || (approved ? "IMPLEMENT" : "WAIT_PLAN"),
    checks: input.checks ?? prev?.checks ?? [],
    approved,
    scopeFiles: Array.isArray(input.scopeFiles) ? input.scopeFiles : Array.isArray(input.files) ? input.files : prev?.scopeFiles || [],
    acceptanceItems: Array.isArray(input.acceptanceItems) ? input.acceptanceItems : prev?.acceptanceItems || [],
    originalObjective: prev?.originalObjective || prev?.planSummary || input.planSummary || "",
    constraints: input.constraints ?? prev?.constraints ?? [],
    planSummary: input.planSummary !== void 0 ? String(input.planSummary) : prev?.planSummary || "",
    branch,
    baseSha: prev?.baseSha || currentHead || null,
    requireCoverage: input.requireCoverage !== void 0 ? Boolean(input.requireCoverage) : Boolean(prev?.requireCoverage),
    deliveryStatus: input.deliveryStatus || prev?.deliveryStatus || "pending",
    evidence: prev?.evidence || { verify: null, coverage: null, review: null },
    updatedAt: nowIso
  };
  if (approved) state.approvedSpecDigest = options.approvePlan === true || input.approved === true ? reviewBinding(state) : prev?.approvedSpecDigest;
  writeJsonAtomic(path21.join(taskDir, "state.json"), state);
  writeJsonAtomic(path21.join(tmpDir, "active-task.json"), {
    schema: ACTIVE_TASK_SCHEMA,
    taskId,
    branch,
    updatedAt: nowIso
  });
  writeJsonAtomic(path21.join(tmpDir, "task-gate.json"), {
    schema: TASK_GATE_SCHEMA,
    at: nowIso,
    updatedAt: nowIso,
    taskId,
    planVersion: state.planVersion,
    planHash: state.planHash,
    approvedPlanHash: state.approvedPlanHash,
    gate: state.gate,
    mode: state.mode,
    action: state.action,
    checks: state.checks,
    approved: state.approved,
    branch: state.branch,
    baseSha: state.baseSha,
    files: state.scopeFiles,
    acceptanceItems: state.acceptanceItems,
    requireCoverage: state.requireCoverage,
    deliveryStatus: state.deliveryStatus
  });
  return state;
}
function updateDeliveryStatus(root, deliveryStatus, options = {}) {
  const resolvedRoot = path21.resolve(root);
  const stateInfo = readTaskState(resolvedRoot, { taskId: options.taskId });
  if (!stateInfo.exists) return null;
  const nowIso = options.nowIso || (/* @__PURE__ */ new Date()).toISOString();
  const nextTask = { ...stateInfo.task, deliveryStatus, updatedAt: nowIso };
  const tmpDir = resolveRuntimeTmpDir(resolvedRoot);
  if (stateInfo.source === "task" && stateInfo.taskId) {
    writeJsonAtomic(path21.join(getTaskDir(resolvedRoot, stateInfo.taskId), "state.json"), nextTask);
  }
  const legacyPath = findRuntimeFile(resolvedRoot, "task-gate.json");
  const legacy = readJsonSafe(legacyPath);
  if (legacy && (!stateInfo.taskId || !legacy.taskId || legacy.taskId === stateInfo.taskId)) {
    writeJsonAtomic(path21.join(tmpDir, "task-gate.json"), { ...legacy, deliveryStatus, updatedAt: nowIso });
    if (deliveryStatus === "completed") settleTaskContext(resolvedRoot, stateInfo.taskId, process.env.SC_SESSION_ID);
  }
  return nextTask;
}
function readTaskFile(dir, name) {
  const info = fs21.lstatSync(path21.join(dir, name), { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1) throw new Error("Unsafe task file");
  const data = readEvidence(dir, name, 8 * 1024 * 1024);
  try {
    return JSON.parse(data);
  } catch {
    throw new Error("Invalid task JSON");
  }
}
function readTaskEvidence(root, kind, options = {}) {
  const resolvedRoot = path21.resolve(root);
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    const dir = getTaskDir(resolvedRoot, taskId, { deferCreate: true });
    const before = fs21.lstatSync(dir, { bigint: true, throwIfNoEntry: false });
    if (!before) return null;
    const perTask = readTaskFile(dir, `${kind}-last.json`);
    if (perTask?.taskId !== taskId) return null;
    const task = readTaskFile(dir, "state.json");
    if (!task) {
      if (kind !== "verify" || perTask.standalone !== true || perTask.planHash !== void 0 || perTask.planVersion !== void 0) return null;
    } else if (task.taskId !== taskId || !task.planHash || !Number.isSafeInteger(task.planVersion) || task.planVersion < 1 || task.planHash !== perTask.planHash || task.planVersion !== perTask.planVersion) return null;
    if (dir !== getTaskDir(resolvedRoot, taskId, { deferCreate: true })) return null;
    const after = fs21.lstatSync(dir, { bigint: true });
    return before.dev === after.dev && before.ino === after.ino ? perTask : null;
  }
  const legacy = readJsonSafe(findRuntimeFile(resolvedRoot, `${kind}-last.json`));
  if (!legacy) return null;
  return legacy;
}
function resolveCoverageBase(root, ref) {
  const result = spawnSync5(
    "git",
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
    { cwd: root, encoding: "utf8", windowsHide: true, timeout: 3e3 }
  );
  return result.status === 0 ? result.stdout.trim() : null;
}
function checkReceiptFreshness(receipt, { fp, currentBranch, taskId, root }) {
  const reasons = [];
  if (receipt.mutatedDuringRun === true || receipt.beforeDigest && receipt.afterDigest && receipt.beforeDigest !== receipt.afterDigest) {
    reasons.push("mutated_during_run");
  }
  if (receipt.taskId && taskId && sanitizeTaskId(receipt.taskId) !== sanitizeTaskId(taskId)) {
    reasons.push("task_mismatch");
  }
  if (receipt.branch && currentBranch && receipt.branch !== currentBranch) {
    reasons.push("branch_mismatch");
  }
  if (receipt.scope && receipt.scope !== fp.scope) {
    reasons.push("scope_mismatch");
  }
  const customBase = receipt.base && receipt.base !== "HEAD" && receipt.base !== fp.baseSha;
  if (receipt.baseSha !== void 0 && receipt.baseSha !== fp.baseSha || receipt.base === null || customBase && fp.scope !== "commit" && (!root || resolveCoverageBase(root, receipt.base) !== fp.baseSha)) {
    reasons.push("base_mismatch");
  }
  const recordedHash = receipt.diffHash ?? receipt.afterDigest ?? null;
  if (!recordedHash || !fp.digest || recordedHash !== fp.digest) {
    reasons.push("stale_diff_hash");
  }
  return { fresh: reasons.length === 0, reasons, recordedHash };
}
var coverageMetrics = ["lines", "branches"];
function validCounts(row) {
  return coverageMetrics.every((key) => {
    const item = row[key];
    return Number.isSafeInteger(item?.total) && Number.isSafeInteger(item.covered) && item.covered >= 0 && item.covered <= item.total && item.status !== "unverified";
  }) && row.lines.total > 0;
}
function meetsPair(row, thresholds) {
  return meetsThreshold(row.lines.covered, row.lines.total, thresholds.lineThreshold) && meetsThreshold(row.branches.covered, row.branches.total, thresholds.branchThreshold);
}
function hasBehavior(verify, taskState, fp) {
  return taskState.effectiveApproved && verify?.taskId === taskState.taskId && verify.ok === true && verify.diffHash === fp.digest && verify.status === "pass" && verify.exitCode === 0 && verify.checks?.tests === "pass" && verify.checks.behavior === "pass" && verify.scope === fp.scope && verify.branch === fp.branch && verify.baseSha === fp.baseSha && fp.baseSha === taskState.task.baseSha && checkReceiptFreshness(verify, { fp, currentBranch: fp.branch, taskId: taskState.taskId }).fresh;
}
function coverageDecision(report, config, { fp, taskState, verify }) {
  const incomplete = { status: "unverified", reason: "incomplete_coverage" };
  if (report.status === "unverified" || report.missingDiffFiles?.length || report.missingFiles?.length || report.staleReports?.length || report.missingLineData?.length || report.missingBranchData?.length) return incomplete;
  const files = classifyChangedFiles(null, { fingerprint: fp }).executableFiles;
  const excluded = new Set(Array.isArray(report.excluded) ? report.excluded : []);
  if (report.executedTests?.length && (!hasBehavior(verify, taskState, fp) || !Array.isArray(verify.behaviorLinks) || !report.executedTests.every((test) => verify.behaviorLinks.some((link) => link.test === test && !excluded.has(link.file))))) return incomplete;
  if (report.status === "not_applicable" && report.lines?.total === 0 && report.branches?.total === 0 && files.every((file) => excluded.has(file))) {
    return { status: "not_applicable", reason: "no_executable_changes" };
  }
  if (!validCounts(report)) return incomplete;
  const groups = report.groups;
  const failed = { status: "fail", reason: "coverage_below_threshold" };
  const passed = { status: "pass", reason: "ok" };
  if (groups === void 0) {
    if (report.thresholdMet !== void 0 || config.riskPolicy.risk || Object.keys(config.riskPolicy.paths).length) return incomplete;
    return files.every((file) => meetsPair(report, coverageForPath(config, file).thresholds)) ? passed : failed;
  }
  if (!Array.isArray(groups) || !groups.length || groups.some((g) => !g || !validCounts(g) || !Array.isArray(g.files) || !g.files.length)) return incomplete;
  const measured = new Set(groups.flatMap((group) => group.files));
  if (report.base !== null && files.some((file) => !measured.has(file) && !excluded.has(file))) return incomplete;
  if (coverageMetrics.some((key) => !Array.isArray(report[key].uncovered)) || [...measured].some((file) => typeof file !== "string")) return incomplete;
  if (coverageMetrics.some((key) => ["total", "covered"].some((field) => groups.reduce((n, group) => n + group[key][field], 0) !== report[key][field]))) return incomplete;
  let thresholdMet = true, low = true;
  for (const group of groups) {
    for (const file of group.files) {
      const policy = coverageForPath(config, file);
      if (policy.risk !== group.risk) return incomplete;
      thresholdMet &&= meetsPair(group, policy.thresholds);
      low &&= policy.risk === "low";
    }
  }
  const { smallChangeLines, smallChangeBranches } = config.testStrategy;
  const lines = report.lines.total < smallChangeLines;
  const branches = report.branches.total < smallChangeBranches;
  const { project, floor } = config.riskPolicy;
  const hard = (key) => Math.max(project[key] ?? 0, floor[key] ?? 0, config.overrides[key] ?? 0);
  const minimums = { lineThreshold: hard("lineThreshold"), branchThreshold: hard("branchThreshold") };
  const reason = thresholdMet ? "threshold_met" : !low ? "not_low_risk" : !lines || !branches ? "not_small" : !meetsPair(report, minimums) ? "explicit_floor" : !report.lines.covered || report.branches.total && !report.branches.covered ? "missing_hits" : report.base === null || !hasBehavior(verify, taskState, fp) ? "missing_behavior" : "verified_low_risk";
  const applied = reason === "verified_low_risk";
  const items = [...lines ? report.lines.uncovered : [], ...branches ? report.branches.uncovered : []].map((item) => ({ ...item, reason }));
  if (applied && items.length !== report.lines.total - report.lines.covered + report.branches.total - report.branches.covered) return incomplete;
  const smallChange = { lines, branches, smallChangeLines, smallChangeBranches, applied, reason, items };
  return { ...thresholdMet || applied ? passed : failed, thresholdMet, smallChange };
}
function evaluateDeliveryEvidence(root, options = {}) {
  const resolvedRoot = path21.resolve(root);
  const env = options.env || process.env;
  const nowMs = options.nowMs ?? Date.now();
  const requestedScope = options.scope || "workspace";
  const taskState = readTaskState(resolvedRoot, { taskId: options.taskId, nowMs });
  const task = taskState.task;
  const taskId = taskState.taskId;
  let fp = computeTargetFingerprint(resolvedRoot, {
    scope: requestedScope,
    baseRef: options.baseRef,
    targetRef: options.targetRef,
    maxBytes: options.maxBytes
  });
  if (requestedScope === "workspace" && fp.ok && fp.clean && options.checkCommittedOnClean !== false && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = computeTargetFingerprint(resolvedRoot, {
      scope: "commit",
      baseRef: task.baseSha,
      targetRef: "HEAD",
      maxBytes: options.maxBytes
    });
  }
  if (requestedScope === "workspace" && !fp.clean && fp.scope !== "commit" && task?.baseSha && fp.headSha && task.baseSha !== fp.headSha) {
    fp = { ...fp, ok: false, status: "unknown", digest: null, unknownReasons: ["mixed_committed_workspace"] };
  }
  const fileClasses = classifyChangedFiles(resolvedRoot, { fingerprint: fp });
  const currentBranch = fp.branch || taskState.currentBranch;
  const hasChanges = fp.status === "unknown" || !fp.clean && fileClasses.hasAnyChanges;
  const verifyRec = readTaskEvidence(resolvedRoot, "verify", { taskId });
  const covRec = readTaskEvidence(resolvedRoot, "coverage", { taskId });
  const reviewRec = readTaskEvidence(resolvedRoot, "review", { taskId });
  let verify;
  if (!hasChanges) {
    verify = { status: "not_applicable", reason: "no_changes", receipt: verifyRec };
  } else if (verifyRec && verifyRec.exitCode === 3) {
    verify = { status: "fail", reason: "circuit_breaker", breakerTripped: true, exitCode: 3, receipt: verifyRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    if (verifyRec && verifyRec.ok === false) {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else {
      verify = { status: "not_applicable", reason: "pure_docs", receipt: verifyRec };
    }
  } else if (fp.status === "unknown") {
    verify = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: verifyRec };
  } else if (!verifyRec) {
    verify = { status: "unverified", reason: "missing_verify", receipt: null };
  } else {
    const fresh = checkReceiptFreshness(verifyRec, { fp, currentBranch, taskId });
    if (verifyRec.checks?.behavior === "fail") {
      verify = { status: "fail", reason: "behavior_failed", receipt: verifyRec };
    } else if (verifyRec.status === "unverified" || fileClasses.requiresCoverage && verifyRec.ok && verifyRec.checks && verifyRec.checks.tests !== "pass") {
      verify = { status: "unverified", reason: verifyRec.reason || "missing_test_results", receipt: verifyRec };
    } else if (verifyRec.ok !== true || verifyRec.status === "fail") {
      verify = { status: "fail", reason: "verify_failed", exitCode: verifyRec.exitCode ?? 1, receipt: verifyRec };
    } else if (!fresh.fresh) {
      verify = { status: "unverified", reason: fresh.reasons[0] || "unverified", reasons: fresh.reasons, receipt: verifyRec };
    } else {
      verify = { status: "pass", reason: "ok", diffHash: fresh.recordedHash, receipt: verifyRec };
    }
  }
  const covRequired = hasChanges && fileClasses.requiresCoverage;
  const config = task?.configuration ?? projectPolicy(resolvedRoot, task?.thresholds, void 0, true);
  let coverage;
  if (!hasChanges) {
    coverage = { status: "not_applicable", reason: "no_changes", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs) {
    coverage = { status: "not_applicable", reason: "pure_docs", required: false, receipt: covRec };
  } else if (fp.status !== "unknown" && !fileClasses.requiresCoverage) {
    coverage = { status: "not_applicable", reason: "no_executable_source", required: false, receipt: covRec };
  } else if (fp.status === "unknown") {
    coverage = { status: "unverified", reason: "target_unknown", required: covRequired, reasons: fp.unknownReasons, receipt: covRec };
  } else if (task?.configuration && JSON.stringify(task.configuration) !== JSON.stringify(projectPolicy(resolvedRoot, {}, task.configuration, true))) {
    coverage = { status: "unverified", reason: "configuration_changed", required: true, receipt: covRec };
  } else if (!covRec) {
    coverage = { status: "unverified", reason: "missing_coverage", required: true, receipt: null };
  } else if (covRec.status !== "unverified" && (covRec.ok !== true || covRec.status === "fail")) {
    coverage = { status: "fail", reason: "coverage_below_threshold", required: covRequired, receipt: covRec };
  } else {
    const fresh = checkReceiptFreshness(covRec, { fp, currentBranch, taskId, root: resolvedRoot });
    if (!fresh.fresh) {
      coverage = { status: "unverified", reason: fresh.reasons[0] || "stale_diff_hash", reasons: fresh.reasons, required: covRequired, receipt: covRec };
    } else {
      const decision = coverageDecision(covRec, config, { fp, taskState, verify: verifyRec });
      coverage = { ...decision, required: covRequired, diffHash: fresh.recordedHash, receipt: covRec };
    }
  }
  let policyReview = { mode: "smart", maxSmallFiles: 2, maxSmallLines: 80 };
  try {
    policyReview = projectPolicy(resolvedRoot, {}, task?.configuration, true).review ?? policyReview;
  } catch {
  }
  const rawReviewMode = String(options.autoReviewMode ?? env.SC_AUTO_REVIEW ?? policyReview.mode ?? "smart").trim().toLowerCase();
  const autoReviewMode = rawReviewMode === "auto" ? "smart" : rawReviewMode;
  let review;
  if (autoReviewMode === "off") {
    review = { status: "not_applicable", reason: "review_disabled", receipt: reviewRec };
  } else if (!hasChanges) {
    review = { status: "not_applicable", reason: "no_changes", receipt: reviewRec };
  } else if (fp.status !== "unknown" && fileClasses.isPureDocs && autoReviewMode !== "always") {
    review = { status: "not_applicable", reason: "pure_docs", receipt: reviewRec };
  } else if (fp.status === "unknown") {
    review = { status: "unverified", reason: "target_unknown", reasons: fp.unknownReasons, receipt: reviewRec };
  } else {
    const nonDocFiles = fileClasses.files.filter((f) => !fileClasses.docFiles.includes(f));
    const isPureTests = nonDocFiles.length > 0 && nonDocFiles.every((f) => TEST_FILE_RE.test(f));
    const hasHighRiskPath = nonDocFiles.some((f) => HIGH_RISK_PATH_RE.test(f) || coverageForPath(config, f).risk === "critical") || task?.publicApiChange === true || task?.stateOrConcurrency === true;
    const isSmartExempt = autoReviewMode === "smart" && !task?.strictLifecycle && (isPureTests || !hasHighRiskPath && nonDocFiles.length <= policyReview.maxSmallFiles && countChangedLines(resolvedRoot, fp) <= policyReview.maxSmallLines);
    if (isSmartExempt) {
      const fresh = reviewRec ? checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId }) : null;
      if (fresh?.fresh && (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail")) {
        review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
      } else {
        review = { status: "not_applicable", reason: isPureTests ? "pure_tests" : "low_risk_small_diff", receipt: reviewRec };
      }
    } else if (!reviewRec) {
      review = { status: "unverified", reason: "missing_review", receipt: null };
    } else {
      const fresh = checkReceiptFreshness(reviewRec, { fp, currentBranch, taskId });
      if (!fresh.fresh || reviewRec.status === "unverified") {
        review = { status: "unverified", reason: fresh.reasons[0] || "stale_diff_hash", reasons: fresh.reasons, receipt: reviewRec };
      } else if (reviewRec.verdict === "FINDINGS" || reviewRec.status === "fail") {
        review = { status: "fail", reason: "review_findings", verdict: reviewRec.verdict || "FINDINGS", receipt: reviewRec };
      } else if (reviewRec.verdict !== "LGTM") {
        review = { status: "unverified", reason: "review_not_lgtm", verdict: reviewRec.verdict || "UNKNOWN", receipt: reviewRec };
      } else {
        review = { status: "pass", reason: "ok", verdict: "LGTM", diffHash: fresh.recordedHash, receipt: reviewRec };
      }
    }
  }
  const checks = { verify, coverage, review };
  const breakerTripped = verify.breakerTripped === true;
  const ordered = [
    ["verify", verify],
    ["coverage", coverage],
    ["review", review]
  ];
  let lifecycle;
  let mapping;
  if (task?.lifecycle && !task.acceptanceItems.length) {
    ordered.push(["acceptance", { status: "unverified", reason: "missing_acceptance_items" }]);
  }
  if (task?.lifecycle && taskState.effectiveApproved && fp.ok && task.acceptanceItems.length) {
    const product = hasChanges && !fileClasses.isPureDocs ? productStatus(resolvedRoot, taskId, fp) : { ready: true };
    if (product.author) mapping = product.rows;
    lifecycle = inspectStages(
      resolvedRoot,
      getTaskDir(resolvedRoot, taskId),
      task,
      fp,
      { verify: verifyRec, coverage: covRec, review: reviewRec },
      product,
      { strictLifecycle: options.strictLifecycle }
    );
    const next = lifecycle.next;
    const items = lifecycle.progress?.items;
    if (product.author && review.status === "pass" && (!reviewRec.actor || reviewRec.actor === product.author)) {
      ordered.unshift(["review", { status: "unverified", reason: "independent_review_required" }]);
    }
    if (product.author && items && product.rows.some((row) => items.some((item) => item.scenarios.includes(row.item) && !targets(resolvedRoot, item.files).some((f) => row.files.includes(f))))) {
      ordered.unshift(["map", { status: "unverified", reason: "scenario_files_mismatch" }]);
    }
    if (product.author && ordered[0][0] !== "map" && targets(resolvedRoot, fp.files).some((file) => !product.rows.some((row) => row.files.includes(file)))) {
      ordered.unshift(["map", { status: "unverified", reason: "unmapped_implementation" }]);
    }
    const missing = targets(resolvedRoot, task.scopeFiles).filter((file) => !fp.files.includes(file));
    if (hasChanges && missing.length) {
      ordered.unshift(["implement", { status: "unverified", reason: "missing_implementation", missing }]);
    }
    if (next?.before || next?.stage === "deliver") ordered.unshift([next.stage, { status: "unverified", reason: next.stage }]);
    else if (hasChanges) {
      if (next && ["audit", "documentation"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
      if (!product.ready) ordered.push(["qa", { status: "unverified", reason: "product_acceptance_pending" }]);
      else if (next && ["retro", "learn"].includes(next.stage)) ordered.push([next.stage, { status: "unverified", reason: next.stage }]);
    }
  }
  if (lifecycle && fp.files.some((file) => !task.scopeFiles.includes(file))) {
    ordered.unshift(["scope", { status: "unverified", reason: "revise_scope" }]);
  }
  if (task?.lifecycle && fp.clean && task.acceptanceItems.length) {
    ordered.push(["implement", { status: "unverified", reason: "no_changes" }]);
  }
  if (task?.requirementsBaseline) {
    const issue = baselineProblem(resolvedRoot, task, mapping);
    if (issue) ordered.unshift([issue.name, { status: "unverified", reason: issue.reason }]);
  }
  if (lifecycle && options.inspect) options.inspect(lifecycle);
  const blockingEntry = ordered.find(([, c]) => c.status === "fail" || c.status === "unverified") || null;
  const allSatisfied = ordered.every(([, c]) => c.status === "pass" || c.status === "not_applicable");
  const hasFailure = ordered.some(([, c]) => c.status === "fail");
  let deliveryStatus;
  if (breakerTripped) {
    deliveryStatus = "handed_off";
  } else if (hasFailure) {
    deliveryStatus = "failed";
  } else if (allSatisfied && (!taskState.exists || taskState.effectiveApproved)) {
    deliveryStatus = "passed";
  } else {
    deliveryStatus = "pending";
  }
  return {
    ok: deliveryStatus === "passed",
    deliveryStatus,
    breakerTripped,
    taskId,
    taskState,
    scope: fp.scope,
    fingerprint: fp,
    fileClasses,
    checks,
    maintenance: lifecycle?.completed?.includes("documentation") ? lifecycle.saved.documentation.maintenance : lifecycle?.next?.stage === "documentation" && lifecycle.next.status !== "blocked" ? "pending" : "unknown",
    stage: lifecycle?.next,
    progress: lifecycle?.progress,
    blockingCheck: blockingEntry ? { name: blockingEntry[0], ...blockingEntry[1] } : null
  };
}

// craft-super-code/scripts/lib/delivery.mjs
import fs23 from "node:fs";
import path23 from "node:path";
var hash = (data) => digest(JSON.stringify(data));
function load(root, taskId, fp) {
  const state = readTaskState(root, { taskId });
  requireInput(state.taskId && state.effectiveApproved && fp.ok && fp.digest, "Need an approved, current task and readable diff");
  const { task } = state;
  const items = task.acceptanceItems;
  requireInput(items.length && items.length === new Set(items).size, "Plan needs distinct --acceptance items");
  const file = safePath(getTaskDir(root, state.taskId), "delivery.json");
  const binding = hash([task.taskId, task.planHash, task.planVersion, fp.branch, fp.headSha, fp.scope, fp.digest]);
  const existing = fs23.existsSync(file) ? JSON.parse(fs23.readFileSync(file, "utf8")) : {};
  const data = existing.binding === binding ? existing : { binding };
  const read3 = (kind) => {
    const receipt = readTaskEvidence(root, kind, state);
    if (kind === "verify" && fp.scope === "commit" && receipt?.cleanHead !== fp.headSha) return null;
    return receipt?.diffHash === fp.digest && !receipt.mutatedDuringRun ? receipt : null;
  };
  const verify = read3("verify");
  const review = read3("review");
  const evidence = hash([verify, review, read3("coverage"), data.rows, data.author]);
  return { items, file, data, verify, review, evidence, managed: task.lifecycle };
}
function testMentioned(root, commands, test) {
  if (/\.[cm]?[jt]sx?$/u.test(test)) {
    if (!assertionOffsets(safePath(root, test)).length) return false;
  }
  return commands?.some((cmd) => cmd.split(/[\s'"]+/u).some((token) => token.replace(/^\.\//u, "") === test));
}
function verified(root, data, verify, managed) {
  return data.rows && verify?.ok && verify.status === "pass" && verify.antiGaming === true && data.rows.every((row) => row.tests.every((test) => testMentioned(root, verify.testCommands, test)) && (!managed || linksImplementation(
    row.files.filter((f) => fs23.existsSync(safePath(root, f))),
    row.tests,
    verify
  )));
}
var downstream = ["deployment", "runtime", "reproduction", "followUp"];
function followUp(observations) {
  const rows = downstream.map((stage) => observations[stage]).filter(Boolean);
  const missing = downstream.filter((stage) => observations[stage]?.result !== "pass");
  const mixed = new Set(rows.map((row) => row.target)).size > 1;
  const state = !rows.length ? "unobserved" : mixed ? "mixed-targets" : rows.some((row) => row.result === "fail") ? "failed" : rows.some((row) => row.result === "paused") ? "paused" : missing.length ? "pending" : "reported";
  return { state, missing, authorized: false };
}
function productStatus(root, taskId, fp) {
  const { data, items, verify, review, evidence, managed } = load(root, taskId, fp);
  const tested = Boolean(verified(root, data, verify, managed));
  const fresh = tested && data.verification === hash([evidence, data.qa, data.reviewer]);
  const retirement = verify?.retirement;
  const verification = tested ? { at: verify.at, diff: fp.digest, reviewedRemovals: retirement?.ids.length || 0 } : null;
  const rows = items.map((item) => {
    const link = data.rows?.find((r) => r.item === item);
    const qa = fresh && data.qa?.find((r) => r.item === item);
    return { item, ...link, tested: Boolean(link && tested), qa: qa || null };
  });
  const accepted = rows.every((r) => r.qa?.result === "pass") ? "pass" : "incomplete";
  const stages = {
    implementation: data.rows ? "mapped" : "unknown",
    localVerification: tested ? "pass" : "unverified",
    codeReview: review?.status ?? "unverified",
    productAcceptance: fresh && data.qa ? accepted : "unverified"
  };
  const observations = data.observations ?? {};
  for (const [stage, entry] of Object.entries(observations)) stages[stage] = "reported:" + entry.result;
  return { stages, observations, followUp: followUp(observations), verification, ready: rows.every((r) => r.qa?.result === "pass"), author: data.author, reviewer: data.reviewer, rows };
}

// craft-super-code/scripts/lib/progress.mjs
function implementationFiles(root, files) {
  const { docFiles } = classifyChangedFiles(root, { files });
  return files.filter((file) => !docFiles.includes(file) && !testPath.test(file));
}
function targets(root, files) {
  const behavior = implementationFiles(root, files);
  if (behavior.length) return behavior;
  const classified = classifyChangedFiles(root, { files });
  return classified.isPureDocs ? classified.docFiles : classified.executableFiles;
}
function localProof(root, task, fp, item, verify) {
  const expected = targets(root, item.files);
  const changed = expected.filter((f) => fp.files.includes(f));
  if (!changed.length || changed.length !== expected.length) return { reason: "missing_implementation", expected };
  if (classifyChangedFiles(root, { files: item.files }).isPureDocs) return { changed };
  const tests = new Set(item.files.filter((f) => testPath.test(f)));
  const fresh = verify?.ok && verify.status === "pass" && verify.antiGaming === true && checkReceiptFreshness(verify, { fp, taskId: task.taskId, currentBranch: task.branch }).fresh;
  if (fresh && verify.retirement) {
    for (const decision of verify.retirement.decisions) {
      for (const deleted of decision.deleted) {
        if (tests.delete(deleted)) tests.add(decision.replacement);
      }
    }
  }
  return {
    changed,
    tests: [...tests],
    reason: fresh ? "select_executed_tests" : "verify_current_diff",
    verification: fresh ? verify : null
  };
}

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs25 from "node:fs";
var hash2 = (value) => digest(JSON.stringify(value));
var unique = (list) => Array.isArray(list) && new Set(list).size === list.length;
var label = (s) => typeof s === "string" && s.trim().length > 0 && s.length <= 500 && !sensitive(s);
function suggest({ acceptanceItems, scopeFiles }) {
  const combined = () => [{
    id: "main",
    goal: acceptanceItems.length === 1 ? acceptanceItems[0] : `\u8054\u5408\u9A8C\u8BC1 ${acceptanceItems.length} \u4E2A\u9A8C\u6536\u573A\u666F`,
    scenarios: acceptanceItems,
    files: scopeFiles,
    needs: [],
    check: "\u9010\u9879\u9A8C\u8BC1\u5B9E\u9645\u5165\u53E3\u4E0E\u9884\u671F\u7ED3\u679C"
  }];
  if (acceptanceItems.length === 1 || acceptanceItems.length > 64) return combined();
  const mentions = acceptanceItems.map((s) => new Set(s.split(/[\s`，。、,]+/u)));
  const shared = scopeFiles.filter((f) => !mentions.some((words) => words.has(f)));
  const plan = acceptanceItems.map((goal, i) => {
    const files = scopeFiles.filter((f) => mentions[i].has(f) || shared.includes(f));
    return {
      id: `result-${i + 1}`,
      goal,
      scenarios: [goal],
      files: files.length ? files : scopeFiles,
      needs: [],
      check: `\u4ECE\u5B9E\u9645\u5165\u53E3\u6838\u9A8C\u300C${goal}\u300D\u53CA\u5F02\u5E38\u53CD\u4F8B`.slice(0, 500)
    };
  });
  return JSON.stringify(plan).length > 32e3 ? combined() : plan;
}
function assess(items) {
  const ancestors = /* @__PURE__ */ new Map();
  const writers = /* @__PURE__ */ new Map();
  const signatures = /* @__PURE__ */ new Map();
  const notices = /* @__PURE__ */ new Set();
  for (const { id: id2, goal, scenarios, files, needs, check } of items) {
    if (/(?:新增|新建|引入).{0,12}(?:页面|模块|入口|规则库|插件|平台)/u.test(goal)) {
      notices.add(`${id2} \u6838\u5B9E\u5DF2\u6709\u80FD\u529B\u3001\u914D\u7F6E\u548C\u6570\u636E\u80FD\u5426\u590D\u7528\uFF0C\u8BF4\u660E\u65B0\u589E\u6982\u5FF5\u7684\u5FC5\u8981\u6027\u3002`);
    }
    if (/跳转|绕开|绕过|改用其他/u.test(goal)) notices.add(`${id2} \u4ECE\u539F\u5165\u53E3\u9A8C\u6536\u7528\u6237\u76EE\u6807\uFF0C\u786E\u8BA4\u662F\u5426\u5141\u8BB8\u6539\u53D8\u64CD\u4F5C\u8DEF\u5F84\u3002`);
    if (scenarios.length > 1) notices.add(`${id2} \u542B\u591A\u4E2A\u573A\u666F\uFF0C\u786E\u8BA4\u80FD\u5426\u72EC\u7ACB\u9A8C\u6536\u5E76\u5206\u522B\u4EA4\u4ED8\u3002`);
    if ([goal, check].some((value) => /^(?:todo|待定|待补充|通过)$/iu.test(value.trim()))) {
      notices.add(`${id2} \u8BF7\u5199\u660E\u53EF\u89C2\u5BDF\u7ED3\u679C\u3001\u5B9E\u9645\u5165\u53E3\u548C\u5931\u8D25\u6761\u4EF6\u3002`);
    }
    const indirect = new Set(needs.flatMap((dep) => [...ancestors.get(dep)]));
    for (const dep of needs) {
      if (indirect.has(dep)) notices.add(`${id2} \u5DF2\u95F4\u63A5\u4F9D\u8D56 ${dep}\uFF0C\u68C0\u67E5\u662F\u5426\u9700\u8981\u76F4\u63A5\u4F9D\u8D56\u3002`);
    }
    const upstream = /* @__PURE__ */ new Set([...indirect, ...needs]);
    ancestors.set(id2, upstream);
    const signature = hash2([[...scenarios].sort(), [...files].sort()]);
    if (signatures.has(signature)) {
      notices.add(`${id2} \u548C ${signatures.get(signature)} \u573A\u666F\u4E0E\u5199\u5165\u8303\u56F4\u76F8\u540C\uFF0C\u8003\u8651\u5408\u5E76\u6216\u660E\u786E\u5404\u81EA\u7ED3\u679C\u3002`);
    }
    signatures.set(signature, id2);
    for (const file of files) {
      const others = writers.get(file) ?? [];
      const conflict = others.find((other) => !upstream.has(other));
      if (conflict) notices.add(`${id2} \u548C ${conflict} \u5171\u4EAB\u5199\u5165\u6587\u4EF6\uFF0C\u9700\u4E32\u884C\u6267\u884C\u6216\u5212\u5206\u6587\u4EF6\u8303\u56F4\u3002`);
      writers.set(file, [...others, id2]);
    }
  }
  return [...notices];
}
function organize(task, input) {
  requireInput(Array.isArray(input) && input.length > 0 && input.length <= 64, "\u5B9E\u65BD\u8BA1\u5212\u9700\u8981 1 \u81F3 64 \u4E2A\u4EA4\u4ED8\u9879");
  const ids = /* @__PURE__ */ new Set();
  const covered = /* @__PURE__ */ new Set();
  const writes = /* @__PURE__ */ new Set();
  const pending = input.map((item) => {
    requireInput(item && typeof item.id === "string" && /^[a-zA-Z][\w-]{0,39}$/u.test(item.id) && !ids.has(item.id), "\u4EA4\u4ED8\u9879\u6807\u8BC6\u65E0\u6548\u6216\u91CD\u590D");
    const { id: id2, goal, scenarios, files, needs, check } = item;
    ids.add(id2);
    requireInput(label(goal) && label(check) && unique(needs), "\u8BF7\u8865\u5145\u76EE\u6807\u3001\u9A8C\u8BC1\u65B9\u5F0F\u548C\u4E0D\u91CD\u590D\u7684\u4F9D\u8D56");
    requireInput(
      unique(scenarios) && scenarios.length && scenarios.every((s) => task.acceptanceItems.includes(s)),
      "\u9A8C\u6536\u573A\u666F\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    requireInput(
      unique(files) && files.length && files.every((file) => task.scopeFiles.includes(file)),
      "\u5199\u5165\u6587\u4EF6\u4E3A\u7A7A\u3001\u91CD\u590D\u6216\u8D85\u51FA\u8BA1\u5212"
    );
    for (const s of scenarios) covered.add(s);
    for (const f of files) writes.add(f);
    return { id: id2, goal, scenarios, files, needs, check };
  });
  requireInput(task.acceptanceItems.every((s) => covered.has(s)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u9A8C\u6536\u573A\u666F");
  requireInput(task.scopeFiles.every((f) => writes.has(f)), "\u5B9E\u65BD\u8BA1\u5212\u9057\u6F0F\u8303\u56F4\u5185\u6587\u4EF6");
  const ordered = [];
  const done = /* @__PURE__ */ new Set();
  while (pending.length) {
    const index = pending.findIndex((item2) => item2.needs.every((id2) => done.has(id2)));
    requireInput(index >= 0, "\u4EA4\u4ED8\u4F9D\u8D56\u672A\u77E5\u6216\u6210\u73AF");
    const [item] = pending.splice(index, 1);
    done.add(item.id);
    ordered.push(item);
  }
  requireInput(JSON.stringify(ordered).length <= 32e3, "\u5B9E\u65BD\u8BA1\u5212\u8FC7\u957F\uFF0C\u8BF7\u6309\u91CC\u7A0B\u7891\u7F29\u5C0F\u8303\u56F4");
  return ordered;
}
function snapshot(root, file) {
  const name = safePath(root, file);
  const stat = fs25.statSync(name, { throwIfNoEntry: false });
  if (!stat) return null;
  requireInput(stat.isFile() && stat.size <= 16777216, "\u4EA4\u4ED8\u9879\u9700\u8981\u53EF\u6838\u9A8C\u7684\u666E\u901A\u6587\u4EF6");
  return digest(fs25.readFileSync(name));
}
function testSnapshot(root, tests) {
  return hash2(tests.map((file) => [file, snapshot(root, file)]));
}
function schedule(root, ordered, saved, key, changed) {
  const completed = /* @__PURE__ */ new Map();
  const occupied = /* @__PURE__ */ new Set();
  const parallel = [];
  const waiting = [];
  let next;
  for (const item of ordered) {
    const { id: id2, files, needs } = item;
    if (!needs.every((dep) => completed.has(dep))) {
      waiting.push(id2);
      continue;
    }
    const binding = hash2([
      key,
      id2,
      needs.map((dep) => completed.get(dep)),
      files.map((f) => snapshot(root, f))
    ]);
    const receipt = saved[`deliver-${id2}`];
    const fresh = receipt?.binding === binding && (!receipt.tests || testSnapshot(root, receipt.tests) === receipt.testSnapshot);
    const status = fresh ? receipt.result : "unverified";
    if (status === "pass") {
      completed.set(id2, hash2(receipt));
      continue;
    }
    if (files.some((file) => occupied.has(file))) {
      waiting.push(id2);
      continue;
    }
    for (const file of files) occupied.add(file);
    if (next && next.status === "blocked" && status !== "blocked") {
      waiting.push(next.current.id);
      next = void 0;
    }
    if (!next) {
      next = {
        stage: "deliver",
        title: "\u5B9E\u73B0\u5E76\u9A8C\u8BC1\u4EA4\u4ED8\u9879",
        current: item,
        binding,
        status,
        criteria: ["\u5B9E\u73B0\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u9488\u5BF9\u6027\u6D4B\u8BD5\u548C\u53CD\u4F8B\u8BC1\u636E"],
        changed: files.some((f) => changed.includes(f))
      };
    } else if (status === "blocked") waiting.push(id2);
    else parallel.push(id2);
  }
  return {
    next,
    progress: { items: ordered, completed: [...completed.keys()], parallel, waiting },
    binding: hash2([...completed])
  };
}

// craft-super-code/scripts/lib/lifecycle.mjs
import fs26 from "node:fs";
import path24 from "node:path";
var criteria = {
  requirements: ["\u7528\u6237\u76EE\u6807\u4E0E\u6210\u529F\u6307\u6807", "\u975E\u76EE\u6807\u4E0E\u7EA6\u675F", "\u6B63\u5E38\u8DEF\u5F84\u548C\u5F02\u5E38\u573A\u666F"],
  model: ["\u9886\u57DF\u672F\u8BED\u4E0E\u5DF2\u6709\u5B9A\u4E49", "\u4E1A\u52A1\u4E0D\u53D8\u91CF\u4E0E\u8FB9\u754C"],
  design: ["\u7528\u6237\u8DEF\u5F84\u4E0E\u53EF\u89C2\u5BDF\u7ED3\u679C", "\u5907\u9009\u65B9\u6848\u53CA\u53D6\u820D", "\u517C\u5BB9\u6027\u4E0E\u5931\u8D25\u6062\u590D"],
  design_review: ["\u72EC\u7ACB\u590D\u8FF0\u76EE\u6807", "\u53CD\u4F8B\u4E0E\u9057\u6F0F\u68C0\u67E5", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  outcomes: ["\u53EF\u72EC\u7ACB\u9A8C\u6536\u7684\u5207\u7247", "\u4F9D\u8D56\u987A\u5E8F\u548C\u56DE\u5F52\u8303\u56F4"],
  implement: ["\u5148\u89C2\u5BDF\u5931\u8D25", "\u6700\u5C0F\u5B9E\u73B0\u4E0E\u56DE\u5F52"],
  verify: ["\u5B9E\u9645\u9879\u76EE\u547D\u4EE4\u548C\u65AD\u8A00\u6709\u6548\u6027"],
  coverage: ["\u589E\u91CF\u5355\u5143\u6D4B\u8BD5\u884C\u3001\u5206\u652F\u5206\u522B\u8FBE\u5230\u8BA1\u5212\u9608\u503C"],
  review: ["\u5F53\u524D\u589E\u91CF\u72EC\u7ACB\u8BC4\u5BA1\u901A\u8FC7"],
  audit: ["\u5206\u652F\u57FA\u7EBF\u4E0E\u8303\u56F4", "\u98CE\u9669\u4E0E\u5F02\u5E38\u8DEF\u5F84", "\u53EF\u7EF4\u62A4\u6027\u4E0E\u4F9D\u8D56\u65B9\u5411", "\u963B\u585E\u9879\u5173\u95ED\u4F9D\u636E"],
  documentation: ["\u6309\u53D8\u66F4\u8BF4\u660E\u6587\u6863\u5F71\u54CD\u6216\u65E0\u9700\u66F4\u65B0\u7684\u7406\u7531", "\u6838\u5BF9\u6743\u5A01\u6765\u6E90\u3001\u4EE3\u7801\u3001\u56DE\u5F52\u7ED3\u679C\u4E0E\u53D7\u5F71\u54CD\u7684\u5386\u53F2\u77E5\u8BC6"],
  qa: ["\u72EC\u7ACB\u9A8C\u6536\u6BCF\u4E2A\u573A\u666F\u53CA\u53EF\u89C2\u5BDF\u7ED3\u679C"],
  retro: ["\u95EE\u9898\u6216\u65E0\u5F02\u5E38\u7684\u8BC1\u636E", "\u6839\u56E0\u4E0E\u53CD\u4F8B", "\u9884\u9632\u63AA\u65BD\u6216\u65E0\u9700\u6C89\u6DC0\u7684\u4F9D\u636E"],
  learn: ["\u9002\u7528\u8303\u56F4", "\u590D\u9A8C\u65B9\u5F0F", "\u5931\u6548\u6761\u4EF6"],
  acceptance_gate: ["\u9A8C\u6536\u9879\u5168\u90E8\u901A\u8FC7\u4E14\u8BC1\u636E\u4ECD\u6709\u6548"]
};
var titles = {
  requirements: "\u9700\u6C42\u8BF4\u660E",
  model: "\u4E1A\u52A1\u6A21\u578B",
  design: "\u6280\u672F\u65B9\u6848",
  design_review: "\u65B9\u6848\u8BC4\u5BA1",
  outcomes: "\u5B9E\u65BD\u8BA1\u5212",
  implement: "\u7F16\u7801\u5B9E\u73B0",
  verify: "\u6D4B\u8BD5\u9A8C\u8BC1",
  coverage: "\u589E\u91CF\u8986\u76D6\u7387",
  review: "\u4EE3\u7801\u8BC4\u5BA1",
  audit: "\u5206\u652F\u5BA1\u8BA1",
  documentation: "\u6587\u6863\u7EF4\u62A4",
  qa: "\u72EC\u7ACB\u9A8C\u6536",
  retro: "\u590D\u76D8",
  learn: "\u7ECF\u9A8C\u6C89\u6DC0",
  acceptance_gate: "\u6574\u4F53\u9A8C\u6536"
};
var native = /* @__PURE__ */ new Set(["implement", "verify", "coverage", "review", "qa", "acceptance_gate"]);
var independent = /* @__PURE__ */ new Set(["audit", "design_review"]);
var hash3 = (value) => digest(JSON.stringify(value));
var docs = /\.(?:mdx?|rst|adoc|txt)$/iu;
function lifecyclePlan(checks, files) {
  const high = checks.some((c) => ["\u63A5\u53E3\u517C\u5BB9", "\u72B6\u6001\u4E0E\u5E76\u53D1", "\u5B89\u5168\u8FB9\u754C", "\u8C03\u7528\u65B9\u56DE\u5F52"].includes(c));
  const light = !high && files.length > 0 && files.every((f) => /\.(?:mdx?|rst|adoc|css|scss)$/iu.test(f));
  const stages = [
    ...light ? [] : ["requirements", ...high ? ["model", "design", "design_review", "outcomes"] : ["design", "outcomes"]],
    "implement",
    "verify",
    "coverage",
    "review",
    ...high ? ["audit"] : [],
    "documentation",
    "qa",
    "retro",
    "learn",
    "acceptance_gate"
  ];
  return stages.map((stage) => ({
    stage,
    title: titles[stage],
    criteria: criteria[stage],
    independent: independent.has(stage),
    native: native.has(stage),
    conditional: stage === "learn" || stage === "retro" && !high
  }));
}
function read2(root, file) {
  const target = safePath(root, file);
  const stat = fs26.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) return {};
  requireInput(stat.isFile() && stat.size <= 262144, "Invalid stage evidence");
  return JSON.parse(fs26.readFileSync(target, "utf8"));
}
var planning = ["requirements", "design", "outcomes"];
var standardChecks = ["\u9A8C\u8BC1", "\u589E\u91CF\u8986\u76D6\u7387", "\u72EC\u7ACB\u8BC4\u5BA1", "\u4EA7\u54C1\u9A8C\u6536"];
var riskSignal = /(?:^|[^a-z\d])(?:auth|security|crypto|secret|token|permission|rbac|acl|payment|billing|sql|ddl|migration|schema|hook|guard|policy|prisma|dbproxy|tenant|concurren|read[-_ ]only)|权限|鉴权|授权|认证|租户|隐私|敏感|资金|支付|退款|迁移|状态机|并发|只读|禁止写入/iu;
function concrete(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  const text3 = value.replace(/\[L[0-5]\]/giu, "").trim();
  return text3.length >= 4 && !sensitive(value) && !riskSignal.test(value) && !/^(?:todo|tbd|none|pass|passed|skip|done|ok|通过|待补充|符合预期|已完成)?$/iu.test(text3.replace(/[\s\p{P}\p{S}]/gu, ""));
}
function smallWorkspace(root, fp, limit) {
  if (fp.clean) return true;
  let lines = 0;
  const pending = new Set(fp.files);
  for (const row of git(root, "diff", "--numstat", "--no-renames", "-z", fp.baseSha, "--").split("\0")) {
    if (!row) continue;
    const match2 = /^(\d+)\t(\d+)\t(.+)$/u.exec(row);
    if (!match2 || !pending.delete(match2[3])) return false;
    lines += Number(match2[1]) + Number(match2[2]);
  }
  for (const file of fp.untrackedHashed) {
    if (!pending.delete(file)) return false;
    const text3 = fs26.readFileSync(safePath(root, file), "utf8");
    if (text3) lines += text3.split("\n", limit + 2).length - Number(text3.endsWith("\n"));
  }
  return !pending.size && lines > 0 && lines <= limit;
}
function canReusePlan(root, task, fp, saved) {
  const { configuration, scopeFiles: files, planSummary, acceptanceItems, checks } = task;
  if (task.mode !== "auto" || task.strictLifecycle !== false || process.env.SC_STRICT_LIFECYCLE === "1" || task.requirementsBaseline || planning.some((stage) => Object.hasOwn(saved, stage)) || task.gate !== "plan" || task.action !== "IMPLEMENT" || task.approved !== true || !task.planHash || task.planHash !== task.approvedPlanHash) return false;
  if (checks.length !== standardChecks.length || !standardChecks.every((check) => checks.includes(check)) || task.constraints?.some((rule) => rule !== "scope-only") || acceptanceItems.length !== 1 || !concrete(planSummary) || !concrete(acceptanceItems[0])) return false;
  const review = configuration?.review;
  if (configuration?.invalid !== false || !review || review.maxSmallLines <= 0 || !files.length || files.length > Math.min(2, review.maxSmallFiles) || fp.scope !== "workspace" || !fp.ok || !task.baseSha || fp.baseSha !== task.baseSha || fp.binaryFiles.length || fp.files.some((file) => !files.includes(file))) return false;
  const scope = classifyChangedFiles(root, { files });
  const impact = documentImpact(files, `${planSummary}
${acceptanceItems[0]}`);
  if (scope.files.length !== files.length || scope.configOrCiFiles.length || scope.otherFiles.length || !scope.executableFiles.some((file) => !testPath.test(file)) || impact.targets.some((key) => ["domain", "contracts"].includes(key) || configuration.authoritative.includes(key))) return false;
  try {
    for (const file of files) {
      if (coverageForPath(configuration, file).risk !== "low" || riskSignal.test(file) || /[*?\[\]{}]/u.test(file)) return false;
      const full = safePath(root, file);
      if (path24.relative(root, full).split(path24.sep).join("/") !== file || fp.files.includes(file) && !fs26.statSync(full).isFile()) return false;
    }
    return smallWorkspace(root, fp, Math.min(80, review.maxSmallLines));
  } catch {
    return false;
  }
}
function inspectStages(root, dir, task, fp, receipts, product, { strictLifecycle } = {}) {
  const plan = lifecyclePlan(task.checks, task.scopeFiles);
  const high = plan.some((r) => r.stage === "audit");
  const file = path24.join(dir, "stages.json");
  const saved = read2(dir, file);
  const correction = read2(dir, path24.join(dir, "correction.json"));
  const reasons = [.../* @__PURE__ */ new Set([
    ...task.retrospective ?? [],
    ...correction.plan === task.planHash ? ["correction"] : [],
    ...receipts.verify?.recoveredFromFailure ? ["recovery"] : []
  ])];
  let key = hash3([task.taskId, task.branch, task.planVersion, task.planHash, task.baseSha]);
  const completed = [];
  let progress;
  const reuse = !high && !strictLifecycle && !reasons.includes("replan") && canReusePlan(root, task, fp, saved);
  if (reuse) {
    const items = organize(task, [{ ...suggest(task)[0], goal: task.planSummary, check: task.acceptanceItems[0] }]);
    progress = { items, assessment: assess(items) };
    key = hash3([key, items]);
  }
  let candidate = false;
  let before = true;
  for (const row of plan) {
    const { stage } = row;
    if (reuse && planning.includes(stage)) continue;
    if (stage === "implement") {
      before = false;
      key = hash3([key, fp.scope, fp.digest, fp.headSha, receipts]);
    }
    if (stage === "qa") key = hash3([key, product?.rows, reasons]);
    if (row.native || stage === "retro" && !high && !reasons.length || stage === "learn" && !candidate) continue;
    const entry = saved[stage];
    if (entry?.binding !== key || entry.result !== "pass") {
      const status = entry?.binding === key ? entry.result : "unverified";
      const next = {
        ...row,
        binding: key,
        before,
        status,
        reasons,
        completed,
        documents: fp.files.filter((f) => docs.test(f)),
        impact: documentImpact(fp.files, task.planSummary),
        requiresDocument: task.checks.includes("\u63A5\u53E3\u517C\u5BB9") || documentImpact(fp.files, task.planSummary).targets.some((key2) => ["contracts", "domain"].includes(key2) || task.configuration?.authoritative?.includes(key2)),
        documentTargets: task.scopeFiles.filter((f) => docs.test(f)),
        scenarios: task.acceptanceItems
      };
      if (stage === "design" || stage === "requirements") {
        next.guidance = [
          ...task.acceptanceItems.length > 1 ? ["\u9010\u9879\u6838\u5BF9\u6210\u529F\u4E0E\u5931\u8D25\u573A\u666F\uFF0C\u627E\u51FA\u8DE8\u573A\u666F\u7EA6\u675F"] : [],
          ...high ? ["\u5217\u51FA\u5173\u952E\u4F9D\u8D56\u3001\u6062\u590D\u8DEF\u5F84\u548C\u72EC\u7ACB\u8BC4\u5BA1\u6240\u9700\u7684\u8BBE\u8BA1\u4F9D\u636E"] : [],
          ...next.requiresDocument && !next.documentTargets.length ? ["\u5C06\u516C\u5F00\u63A5\u53E3\u6587\u6863\u7EB3\u5165\u8BA1\u5212\u540E\u518D\u5F00\u59CB\u5B9E\u73B0"] : []
        ];
      }
      if (stage === "outcomes") {
        next.suggested = suggest(task);
        next.assessment = assess(next.suggested);
      }
      return { next, file, saved, progress, author: product?.author };
    }
    completed.push(stage);
    key = hash3([key, entry]);
    if (stage === "outcomes") {
      const items = organize(task, entry.outcomes);
      if (items.length > 1) {
        const work = schedule(root, items, saved, key, fp.files);
        progress = work.progress;
        if (work.next) {
          const proof = localProof(root, task, fp, work.next.current, receipts.verify);
          const required = { ...proof };
          delete required.verification;
          return { next: { ...work.next, progress, required, completed }, progress, file, saved, proof };
        }
        key = hash3([key, work.binding]);
      } else progress = { items };
      progress.assessment = assess(items);
    }
    if (stage === "retro") candidate = Boolean(entry.lesson);
  }
  return { completed, progress, saved };
}

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync as spawnSync6 } from "node:child_process";
import fs27 from "node:fs";
import os5 from "node:os";
import path25 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync as existsSync3, readFileSync as readFileSync2 } from "node:fs";
import { join as join4 } from "node:path";

// craft-super-code/scripts/lib/continuity.mjs
import path26 from "node:path";
import os6 from "node:os";
import fs28 from "node:fs";
import { randomUUID as randomUUID5 } from "node:crypto";
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var canon = (p) => {
  try {
    return fs28.realpathSync.native(p);
  } catch {
    return fs28.realpathSync(p);
  }
};
function sameWorktree(a, b) {
  return Boolean(a && b && fs28.existsSync(a) && fs28.existsSync(b) && canon(a) === canon(b));
}
var common = (root) => canon(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load2(dir) {
  const file = path26.join(dir, "worktrees.json");
  const stat = fs28.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs28.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function currentTaskId(root, branch) {
  if (!branch || !fs28.existsSync(path26.join(root, ".git"))) return null;
  const task = active(registry(root), branch);
  return sameWorktree(task?.worktreePath, root) ? task.taskId : null;
}
function registry(root) {
  return load2(storePath(root, false));
}
var SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

// craft-super-code/scripts/classify.mjs
import path27 from "node:path";
import { fileURLToPath as fileURLToPath5 } from "node:url";
var UsageError3 = class extends Error {
};
var SCHEMA = "super-code.classify.v1";
var DEFAULT_PROTECTED = ["infra/**", "schema/**", "migrations/**", ".github/workflows/**"];
var PUBLIC_API = /\bpublic[- ]api\b|(?:公开|公共|对外)\s*(?:接口|API)/iu;
var STATE_CHANGE = /并发|状态转换|状态迁移|状态机|\b(?:concurrency|concurrent|state[- ]transition)\b/iu;
var SECURITY_TOPIC = /鉴权|认证|授权|权限|租户隔离|数据隔离|个人信息|隐私数据|不可信输入|资金|支付|扣款|退款|删除|外发|\b(?:auth|oauth2?|authentication|authorization|permissions?|(?:tenant|data)[- ]isolation|pii|untrusted[-_ ]input|payments?|refunds?|delet(?:e|ion)|purge|egress)\b/iu;
var CORE_ARTIFACTS = ["CONTEXT.md", "CONTEXT-MAP.md"];
var ARTIFACT_KEYS = [
  "CONTEXT.md",
  "docs/adr",
  "docs/domain/aggregates.md",
  "docs/data/*.md",
  "CONTEXT-MAP.md"
];
var CI_PATHS = [
  ".github/workflows",
  ".gitlab-ci.yml",
  "Jenkinsfile",
  ".travis.yml",
  ".circleci",
  "circle.yml",
  "azure-pipelines.yml",
  "bitbucket-pipelines.yml"
];
var TEST_DIRS = ["test", "tests"];
var TEST_CONFIG_PREFIXES = ["jest.config.", "vitest.config.", "pytest.ini"];
var STAGE_SIGNALS = [
  { stage: "sc-retro", re: /^(?:\/?sc-retro\b|(?:请|帮我)?复盘(?:这次|本次|上次|这轮|一下|$))/iu },
  { stage: "sc-learn", re: /^(?:\/?sc-learn\b|(?:请|帮我)?(?:记录|沉淀)(?:这次|本次|这条)?(?:教训|经验))/iu },
  { stage: "sc-plan", re: /实施计划|拆分交付|交付依赖/u },
  { stage: "sc-requirements", re: /需求说明|验收场景/u },
  { stage: "craft-clarify", re: /(模糊|不清|不明|澄清|发散|探讨|头脑风暴|拷问|ambiguous|vague|unclear|clarify|clarification|brainstorm|grill)/i },
  { stage: "sc-model", re: /(schema|entity|entities|实体|模型|model|domain|领域|聚合|aggregate|er图|表结构)/i },
  { stage: "sc-tdd", re: /(bug|test|测试|修复|fix|缺陷|回归|red|green)/i },
  { stage: "sc-review", re: /(review|审查|评审|audit)/i }
];
var BROWSER_EXPLICIT_RE = /\b(?:ego-browser|playwright(?:-cli)?|chrome-devtools|puppeteer|selenium|headless|e2e|end-to-end|web\s*automation|browser\s*automation|screenshot|localstorage|devtools)\b|(?:浏览器|登录态|网页|截图|端到端测试|抓包|控制台报错|录屏)/iu;
var BROWSER_DOM_RE = /\b(?:dom|cookie|cookies)\b/iu;
var BROWSER_SURFACE_RE = /(?:页面|后台|控制台|网站|url|\bpage\b|\bweb\b|\bsite\b)/iu;
var BROWSER_ACTION_RE = /(?:打开|访问|抓取|点击|填表|填写|操作|实测|复现|爬虫|自动登录|\bopen\b|\bvisit\b|\bnavigate\b|\bclick\b|\bfill\b|\bscrape\b|\bcrawl\b|\bbrowse\b|\bautomate\b)/iu;
var COPY_OR_STYLE_EDIT_RE = /(?:文案|标题|错别字|翻译|措辞|字样|提示语|占位符|样式|颜色|间距|边距|字体|布局|\btypo\b|\bcopy\b|\blabel\b|\bwording\b|\bcss\b|\bstyle\b)/iu;
var BROWSER_REGRESSION_RE = /\b(?:playwright|e2e|end-to-end|regression)\b|(?:回归测试|端到端|自动化回归)/iu;
var DESKTOP_GUI_RE = /\b(?:cua-driver|desktop\s*(?:app|gui|automation)|mac\s*app|native\s*app|accessibility\s*tree|gui\s*automation)\b|(?:原生桌面|桌面应用|桌面客户端|桌面软件|操作桌面|操控桌面|桌面窗口|微信窗口|点击菜单栏|模拟键鼠|原生客户端)/iu;
var GH_PLATFORM_RE = /\b(?:github|gh\s+(?:pr|issue|run|release)|pull\s*request|github\s*actions?)\b|(?:查\s*PR|拉取\s*PR|查看\s*Issue|GitHub\s*仓库)/iu;
var CONTEXT7_RE = /\b(?:context7|library\s*docs?|framework\s*docs?|official\s*docs?)\b|(?:查官方文档|最新\s*API\s*文档|三方库文档)/iu;
var SENTRY_RE = /\b(?:sentry)\b|(?:线上异常监控|Sentry\s*报错|错误监控平台)/iu;
function detectEcosystemHints({ keywords = [], files = [], planSummary = "" } = {}) {
  const text3 = [...keywords, planSummary].filter(Boolean).join(" ").trim();
  const hints = [];
  if (!text3) return hints;
  const hasExplicitBrowser = BROWSER_EXPLICIT_RE.test(text3) || BROWSER_DOM_RE.test(text3);
  const hasInteractivePage = BROWSER_SURFACE_RE.test(text3) && BROWSER_ACTION_RE.test(text3) && !COPY_OR_STYLE_EDIT_RE.test(text3);
  if (hasExplicitBrowser || hasInteractivePage) {
    const isRegression = BROWSER_REGRESSION_RE.test(text3);
    const recommended = isRegression ? ["playwright", "ego-browser"] : ["ego-browser", "playwright", "chrome-devtools"];
    hints.push({
      category: "browser",
      recommended,
      matchedBy: isRegression ? "browser_regression" : "browser_interaction",
      guidance: isRegression ? "\u81EA\u52A8\u5316\u7F51\u9875\u56DE\u5F52\u4F18\u5148\u4F7F\u7528 playwright / playwright-cli\uFF1B\u9700\u590D\u7528\u7528\u6237\u767B\u5F55\u6001\u534F\u4F5C\u65F6\u4F7F\u7528 ego-browser\u3002" : "\u7F51\u9875\u4EA4\u4E92\u3001\u767B\u5F55\u6001\u64CD\u4F5C\u6216\u9875\u9762\u8BCA\u65AD\u4F18\u5148\u4F7F\u7528 ego-browser\uFF08\u590D\u7528\u767B\u5F55\u6001\uFF09\uFF0C\u81EA\u52A8\u5316\u56DE\u5F52\u4F7F\u7528 playwright\uFF1B\u82E5\u5F53\u524D\u73AF\u5883\u672A\u5B89\u88C5\u8BF7\u5148\u63D0\u793A\u7528\u6237\u3002",
      requiresUserAuthorization: false,
      reference: "references/ecosystem-routing.md"
    });
  }
  if (DESKTOP_GUI_RE.test(text3)) {
    hints.push({
      category: "desktop",
      recommended: ["cua-driver"],
      matchedBy: "desktop_gui",
      guidance: "\u539F\u751F\u684C\u9762 GUI \u81EA\u52A8\u5316\u8BF7\u4F7F\u7528 cua-driver\uFF08\u9AD8\u98CE\u9669\u80FD\u529B\u3001\u9ED8\u8BA4\u4E0D\u5B89\u88C5\uFF0C\u6267\u884C\u524D\u987B\u83B7\u7528\u6237\u660E\u786E\u6388\u6743\uFF09\u3002",
      requiresUserAuthorization: true,
      risk: "high_risk_not_default",
      reference: "references/ecosystem-routing.md"
    });
  }
  const externalTools = [];
  if (GH_PLATFORM_RE.test(text3)) externalTools.push("gh");
  if (CONTEXT7_RE.test(text3)) externalTools.push("context7");
  if (SENTRY_RE.test(text3)) externalTools.push("sentry");
  if (externalTools.length > 0) {
    hints.push({
      category: "external_platform",
      recommended: externalTools,
      matchedBy: "external_platform",
      guidance: `\u5916\u90E8\u4EE3\u7801\u6258\u7BA1/\u6587\u6863/\u76D1\u63A7\u4EFB\u52A1\u4F18\u5148\u4F7F\u7528\u5DF2\u914D\u7F6E\u7684\u53EA\u8BFB CLI/MCP\uFF1A${externalTools.join(", ")}\uFF1B\u7F3A\u5931\u65F6\u7ED9\u51FA\u6309\u9700\u5B89\u88C5\u6216\u6388\u6743\u5F15\u5BFC\u3002`,
      requiresUserAuthorization: false,
      reference: "references/ecosystem-routing.md"
    });
  }
  void files;
  return hints;
}
function detectContractHints({ files = [], publicApiChange = false } = {}) {
  const hints = [];
  const sqlFiles = files.filter((f) => /\.sql$/iu.test(String(f).trim()));
  if (sqlFiles.length > 0) {
    hints.push({
      kind: "ddl",
      files: sqlFiles,
      command: "craft-contract --root .",
      reason: `\u53D8\u66F4\u5305\u542B SQL/DDL \u6587\u4EF6\uFF08${sqlFiles.join(", ")}\uFF09\uFF0C\u5EFA\u8BAE\u8FD0\u884C craft-contract \u6267\u884C DDL \u4E0E\u5951\u7EA6\u68C0\u67E5\u3002`
    });
  }
  if (publicApiChange === true) {
    hints.push({
      kind: "public-api",
      files: [],
      command: "craft-contract --root .",
      reason: "\u53D8\u66F4\u6D89\u53CA\u516C\u5171 API\uFF0C\u5EFA\u8BAE\u8FD0\u884C craft-contract \u68C0\u67E5\u5BFC\u51FA\u7B7E\u540D\u517C\u5BB9\u6027\u4E0E\u6587\u6863\u6F02\u79FB\u3002"
    });
  }
  return hints;
}
function usage3() {
  return `classify.mjs \u2014 \u4EFB\u52A1\u5224\u6863\u548C\u9636\u6BB5\u95E8\u7981

\u7528\u6CD5\uFF1A
  node scripts/classify.mjs [--root DIR] [--json] [--files "a.ts,b.py"] [--keywords "auth,pii"]
  node scripts/classify.mjs --help

\u9009\u9879\uFF1A
  --root DIR       \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --json           stdout \u4EC5\u8F93\u51FA\u5355\u884C JSON
  --requirements-file FILE   \u5BF9\u7167\u4ED3\u5185\u539F\u59CB\u9700\u6C42 JSON\uFF0C\u7ED1\u5B9A\u540E\u81EA\u52A8\u6CBF\u7528
  --files LIST     \u9017\u53F7\u5206\u9694\u7684\u5F85\u6539\u6587\u4EF6\u8DEF\u5F84\uFF0C\u7528\u4E8E\u53D7\u4FDD\u62A4\u8DEF\u5F84\u547D\u4E2D
  --keywords LIST  \u9017\u53F7\u5206\u9694\u7684\u9700\u6C42\u5173\u952E\u8BCD\uFF0C\u7528\u4E8E\u98CE\u9669\u4E3B\u9898\u4E0E\u9636\u6BB5\u5EFA\u8BAE
  --mode manual|auto  \u9ED8\u8BA4\u4E3A\u81EA\u52A8\u5B8C\u6210\uFF08auto\uFF09\uFF0C\u9700\u8981\u4EBA\u5DE5\u95E8\u7981\u786E\u8BA4\u65F6\u4F7F\u7528 manual
  --gate plan|acceptance  \u5F00\u5DE5\u6216\u9A8C\u6536\u95E8\u7981\u3002\u7701\u7565\u65F6\u53EA\u91C7\u96C6\u5224\u6863\u4FE1\u53F7
  --verify-exit 0|1|2|3  \u5F53\u524D\u6539\u52A8\u7684\u5B9E\u9645\u9A8C\u8BC1\u9000\u51FA\u7801
  --review-verdict VALUE  \u8BC4\u5BA1\u7ED3\u679C\u53D6\u81EA craft-review --json
  --callers N      \u76F4\u63A5\u8C03\u7528\u65B9\u6570\u91CF
  --public-api-change / --state-or-concurrency  \u6807\u660E\u63A5\u53E3\u53D8\u66F4\u6216\u6838\u5FC3\u72B6\u6001\u5E76\u53D1\u98CE\u9669
  --task-id ID     \u7ED1\u5B9A\u6216\u6307\u5B9A\u4EFB\u52A1 ID\uFF08\u9ED8\u8BA4\u590D\u7528\u540C\u5206\u652F\u6D3B\u52A8\u4EFB\u52A1\u6216\u81EA\u52A8\u751F\u6210\uFF09
  --reject TEXT      \u660E\u786E\u5426\u51B3\u9879\uFF0C\u53EF\u91CD\u590D\u6307\u5B9A\uFF0C\u968F\u4EFB\u52A1\u7EA6\u675F\u4FDD\u7559
  --constraint TEXT  \u53EF\u91CD\u590D\u6307\u5B9A\u7528\u6237\u7EA6\u675F\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --line-threshold N / --branch-threshold N  \u4EFB\u52A1\u589E\u91CF\u884C\u3001\u5206\u652F\u767E\u5206\u6BD4\uFF0C\u666E\u901A\u6539\u52A8\u9ED8\u8BA4 90/85
  --coverage-risk critical|high|normal|low  \u98CE\u9669\u5206\u7EA7\uFF1B\u5173\u952E\u8DEF\u5F84\u81EA\u52A8\u63D0\u5347\uFF0C\u4E0D\u5F97\u8C03\u4F4E\u9879\u76EE\u53CA CI \u4E0B\u9650
  --plan-summary TEXT  \u5F53\u524D\u65B9\u6848\u6458\u8981\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --acceptance LIST  \u9017\u53F7\u5206\u9694\u7684\u9A8C\u6536\u9879\u5217\u8868\uFF0C\u53C2\u4E0E planHash \u8BA1\u7B97
  --require-coverage  \u6807\u8BB0\u672C\u6B21\u4EFB\u52A1\u5FC5\u987B\u6267\u884C\u589E\u91CF\u8986\u76D6\u7387\u95E8\u7981
  --strict-lifecycle  \u542F\u7528 15 \u9636\u6BB5\u4E25\u683C\u524D\u7F6E\u751F\u547D\u5468\u671F\u95E8\u7981\uFF08\u9ED8\u8BA4\u5173\u95ED\uFF0Cauto \u83B7\u6279\u540E\u53EF\u76F4\u63A5\u5B9E\u65BD\uFF09
  --help           \u663E\u793A\u672C\u5E2E\u52A9

\u8F93\u51FA\uFF1Astack\u3001artifacts\u3001ci\u3001tests\u3001protectedHits\u3001riskHits\u3001checks\u3001
reasonCodes\u3001nextStageSuggestion\u3001verificationHints\uFF08\u4EC5\u5EFA\u8BAE\uFF09\u3001human_confirmation_required\u3002
\u6309 checks \u68C0\u67E5\u53D8\u66F4\u3002READY \u4EC5\u8868\u793A\u672C\u5730\u53EF\u4EA4\u4ED8\uFF0C\u4E0D\u6388\u4E88\u5916\u90E8\u64CD\u4F5C\u6743\u9650\u3002

\u9000\u51FA\u7801\uFF1A0 \u6210\u529F\uFF0C1 \u68C0\u67E5\u5931\u8D25/\u62D2\u7EDD\uFF0C2 \u7528\u6CD5/IO \u9519\u8BEF\u3002`;
}
var FLOW_OPTIONS = /* @__PURE__ */ new Map([
  ["--mode", ["manual", "auto"]],
  ["--gate", ["plan", "acceptance"]],
  ["--verify-exit", ["0", "1", "2", "3"]],
  ["--review-verdict", ["LGTM", "FINDINGS", "EMPTY", "DRY_RUN", "TRUNCATED", "UNCONFIGURED"]]
]);
function parseArgs5(argv) {
  const args = { root: process.cwd(), json: false, files: [], keywords: [], acceptance: [], planSummary: "", taskId: null, requireCoverage: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLOW_OPTIONS.has(arg)) {
      const key = arg.slice(2);
      const value = argv[++i];
      if (Object.hasOwn(args, key) || !FLOW_OPTIONS.get(arg).includes(value)) {
        throw new UsageError3(`invalid or duplicate ${arg}`);
      }
      args[key] = value;
      continue;
    }
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError3("--root requires a value");
        break;
      case "--json":
        args.json = true;
        break;
      case "--requirements-file":
        if (args.requirementsFile || !argv[i + 1]?.trim() || argv[i + 1].startsWith("-")) {
          throw new UsageError3("--requirements-file requires one file");
        }
        args.requirementsFile = argv[++i];
        break;
      case "--files": {
        const value = argv[++i];
        if (!value) throw new UsageError3("--files requires a value");
        args.files = value.split(",").map((f) => f.trim()).filter(Boolean);
        break;
      }
      case "--keywords": {
        const value = argv[++i];
        if (!value) throw new UsageError3("--keywords requires a value");
        args.keywords = value.split(",").map((k) => k.trim()).filter(Boolean);
        break;
      }
      case "--task-id": {
        const value = argv[++i];
        if (!value) throw new UsageError3("--task-id requires a value");
        args.taskId = sanitizeTaskId(value);
        break;
      }
      case "--reject":
      case "--constraint": {
        const value = argv[++i]?.trim();
        if (!value) throw new UsageError3("--constraint requires a value");
        (args.constraints ??= []).push(arg === "--reject" ? "REJECT " + value : value);
        break;
      }
      case "--coverage-risk":
        args.coverageRisk = argv[++i];
        if (!Object.hasOwn(coverageRisks, args.coverageRisk)) throw new UsageError3("invalid --coverage-risk");
        break;
      case "--line-threshold":
      case "--branch-threshold": {
        const value = argv[++i];
        if (!/^\d+(?:\.\d+)?$/u.test(value) || Number(value) > 100) throw new UsageError3(arg + " expects 0..100");
        args[arg === "--line-threshold" ? "lineThreshold" : "branchThreshold"] = Number(value);
        break;
      }
      case "--plan-summary": {
        const value = argv[++i];
        if (!value) throw new UsageError3("--plan-summary requires a value");
        args.planSummary = value;
        break;
      }
      case "--acceptance": {
        const value = argv[++i];
        if (!value) throw new UsageError3("--acceptance requires a value");
        args.acceptance = value.split(",").map((a) => a.trim()).filter(Boolean);
        break;
      }
      case "--require-coverage":
        args.requireCoverage = true;
        break;
      case "--strict-lifecycle":
        args.strictLifecycle = true;
        break;
      case "--callers": {
        const value = Number(argv[++i]);
        if (!Number.isSafeInteger(value) || value < 0) throw new UsageError3("--callers requires a non-negative integer");
        args.callers = value;
        break;
      }
      case "--public-api-change":
        args.publicApiChange = true;
        break;
      case "--state-or-concurrency":
        args.stateOrConcurrency = true;
        break;
      case "--approve-plan":
        args.approvePlan = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError3(`unknown option: ${arg}`);
        throw new UsageError3(`unexpected argument: ${arg}`);
    }
  }
  if (args.gate !== "acceptance" && (args["verify-exit"] || args["review-verdict"])) {
    throw new UsageError3("check results require --gate acceptance");
  }
  if (args.requirementsFile && !args.gate) throw new UsageError3("--requirements-file requires --gate");
  if (args.approvePlan && args.gate !== "plan") {
    throw new UsageError3("--approve-plan requires --gate plan");
  }
  return args;
}
function exists(p) {
  try {
    return fs29.existsSync(p);
  } catch {
    return false;
  }
}
function isDir(p) {
  try {
    return fs29.existsSync(p) && fs29.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function readJsonSafe2(p) {
  try {
    return JSON.parse(fs29.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/^\.\//, "");
}
function globToRegExp(glob) {
  const escaped = normalizePath(glob).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${escaped}$`);
}
function matchesGlobFlexible(file, glob) {
  const normalized = normalizePath(file);
  const re = globToRegExp(glob);
  if (re.test(normalized)) return true;
  const parts = normalized.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    if (re.test(parts.slice(i).join("/"))) return true;
  }
  return false;
}
function hasMarkdown(dir) {
  if (!isDir(dir)) return false;
  return fs29.readdirSync(dir, { withFileTypes: true }).some((entry) => entry.isFile() && /\.md$/i.test(entry.name));
}
function hasConfigWithPrefix(root, prefixes) {
  if (!isDir(root)) return false;
  return fs29.readdirSync(root, { withFileTypes: true }).some((entry) => entry.isFile() && prefixes.some((prefix) => entry.name.startsWith(prefix)));
}
function suggestStage(keywords) {
  for (const keyword of keywords) {
    for (const signal of STAGE_SIGNALS) {
      if (signal.re.test(String(keyword))) return signal.stage;
    }
  }
  return "sc-classify";
}
function collectSignals2(root, options = {}) {
  const files = Array.isArray(options.files) ? options.files : [];
  const keywords = Array.isArray(options.keywords) ? options.keywords : [];
  const policy = readJsonSafe2(path27.join(root, ".super-code", "policy.json"));
  const stack = policy && policy.stack && typeof policy.stack === "object" && !Array.isArray(policy.stack) ? policy.stack : null;
  const artifacts = {};
  for (const key of ARTIFACT_KEYS) artifacts[key] = false;
  artifacts["CONTEXT.md"] = exists(path27.join(root, "CONTEXT.md"));
  artifacts["CONTEXT-MAP.md"] = exists(path27.join(root, "CONTEXT-MAP.md"));
  artifacts["docs/adr"] = isDir(path27.join(root, "docs", "adr"));
  artifacts["docs/domain/aggregates.md"] = exists(path27.join(root, "docs", "domain", "aggregates.md"));
  artifacts["docs/data/*.md"] = hasMarkdown(path27.join(root, "docs", "data"));
  const ci = CI_PATHS.some((p) => exists(path27.join(root, p)));
  const pkg = readJsonSafe2(path27.join(root, "package.json"));
  const hasTestScript = Boolean(pkg && pkg.scripts && typeof pkg.scripts.test === "string" && pkg.scripts.test.trim());
  const tests = TEST_DIRS.some((dir) => isDir(path27.join(root, dir))) || hasTestScript || hasConfigWithPrefix(root, TEST_CONFIG_PREFIXES);
  const policyProtected = Array.isArray(policy?.protectedPaths) ? policy.protectedPaths.filter((p) => typeof p === "string" && p.trim()) : [];
  const protectedPatterns = [.../* @__PURE__ */ new Set([...DEFAULT_PROTECTED, ...policyProtected])];
  const protectedHits = [...new Set(files.filter((file) => protectedPatterns.some((glob) => matchesGlobFlexible(file, glob))))];
  const policyTopics = Array.isArray(policy?.riskOverrides?.topics) ? policy.riskOverrides.topics.filter((t) => typeof t === "string" && t.trim()) : [];
  const topics = policyTopics.map((topic) => topic.trim().toLowerCase());
  const words = (text3) => text3.replaceAll("_", " ");
  const hasRisk = (text3) => PUBLIC_API.test(words(text3)) || SECURITY_TOPIC.test(words(text3)) || topics.some((topic) => text3.toLowerCase().includes(topic));
  const riskHits = [...new Set(keywords.filter(hasRisk))];
  const acceptanceItems = Array.isArray(options.acceptanceItems) ? options.acceptanceItems : [];
  const requirements = [options.planSummary || "", ...acceptanceItems];
  const riskDetected = riskHits.length > 0 || requirements.some(hasRisk);
  const signals = [...keywords, ...requirements].map(words);
  const callers = Number.isSafeInteger(options.callers) ? options.callers : 0;
  const publicApiChange = options.publicApiChange === true || signals.some((text3) => PUBLIC_API.test(text3));
  const stateOrConcurrency = options.stateOrConcurrency === true || signals.some((text3) => STATE_CHANGE.test(text3));
  const escalationRequired = callers > 5;
  const checks = ["\u9A8C\u8BC1", "\u589E\u91CF\u8986\u76D6\u7387", "\u72EC\u7ACB\u8BC4\u5BA1", "\u4EA7\u54C1\u9A8C\u6536"];
  if (publicApiChange) checks.push("\u63A5\u53E3\u517C\u5BB9");
  if (stateOrConcurrency) checks.push("\u72B6\u6001\u4E0E\u5E76\u53D1");
  if (protectedHits.length || riskDetected) checks.push("\u5B89\u5168\u8FB9\u754C");
  if (escalationRequired || files.length > 8) checks.push("\u8C03\u7528\u65B9\u56DE\u5F52");
  const reasonCodes = [];
  if (protectedHits.length > 0) reasonCodes.push("RISK_PATH");
  if (riskDetected) reasonCodes.push("RISK_TOPIC");
  if (escalationRequired) reasonCodes.push("IMPACT_ESCALATION");
  const contractHints = detectContractHints({ files, publicApiChange });
  const ecosystemHints = detectEcosystemHints({
    keywords,
    files,
    planSummary: options.planSummary || ""
  });
  if (contractHints.length > 0) reasonCodes.push("CONTRACT_CHECK");
  if (CORE_ARTIFACTS.some((key) => !artifacts[key])) reasonCodes.push("ARTIFACT_GAP");
  const resolvedRoot = path27.resolve(root);
  const branch = getCurrentBranch(resolvedRoot);
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const thresholds = options.thresholds;
  const planHash = computePlanHash({
    configuration: options.configuration,
    requirementsBaseline: options.requirementsBaseline,
    thresholds,
    constraints: options.constraints,
    planSummary: options.planSummary || "",
    files,
    keywords,
    checks,
    acceptanceItems,
    publicApiChange,
    stateOrConcurrency
  });
  const active2 = options.taskId ? null : readTaskState(resolvedRoot, { currentBranch: branch });
  const taskId = options.taskId ? sanitizeTaskId(options.taskId) : active2 && active2.exists && active2.taskId && !active2.stale ? active2.taskId : currentTaskId(resolvedRoot, branch) ?? generateTaskId(resolvedRoot, branch, planHash);
  return {
    schema: SCHEMA,
    root: resolvedRoot,
    ok: true,
    taskId,
    planHash,
    thresholds,
    requirementsBaseline: options.requirementsBaseline ?? null,
    lifecycle: lifecyclePlan(checks, files),
    branch,
    updatedAt,
    stack,
    artifacts,
    ci,
    tests,
    protectedPatterns,
    protectedHits,
    riskHits,
    checks,
    callers,
    escalationRequired,
    reasonCodes,
    ecosystemHints,
    contractHints,
    nextStageSuggestion: suggestStage(keywords),
    mode: options.mode === "manual" ? "manual" : "auto",
    human_confirmation_required: options.mode === "manual"
  };
}
function gateAction(report, options) {
  const manual = report.human_confirmation_required;
  if (options.gate === "plan") return manual && !options.approvePlan ? "WAIT_PLAN" : "IMPLEMENT";
  const verify = options["verify-exit"];
  const review = options["review-verdict"];
  if (verify === "3") return "STOP_BREAKER";
  if (verify === "1") return "REPAIR";
  if (verify !== "0") return "BLOCKED";
  if (review === "FINDINGS") return "REPAIR";
  if (review && review !== "LGTM") return "BLOCKED";
  return manual ? "WAIT_ACCEPTANCE" : "READY";
}
function replanReasons(root, previous, report, files) {
  const reasons = [];
  if (report.objectiveChanged) reasons.push("\u4EFB\u52A1\u76EE\u6807\u5DF2\u53D8\u5316");
  if (report.droppedAcceptance.length) reasons.push("\u79FB\u9664\u4E86\u539F\u9A8C\u6536\u573A\u666F");
  if (!previous.approved) reasons.push("\u4E0A\u6B21\u8BA1\u5212\u53D8\u66F4\u4ECD\u5728\u7B49\u5F85\u786E\u8BA4");
  if (previous.mode === "manual" && report.mode === "auto") reasons.push("\u624B\u52A8\u786E\u8BA4\u6539\u4E3A\u81EA\u52A8\u5B8C\u6210");
  if (!previous.approvedPlanHash) return reasons;
  const retained = new Set(implementationFiles(root, files));
  const removed = implementationFiles(root, previous.scopeFiles).filter((file) => !retained.has(file));
  if (removed.length) reasons.push(`\u79FB\u9664\u4E86 ${removed.length} \u4E2A\u539F\u5B9A\u529F\u80FD\u5B9E\u73B0\u6587\u4EF6`);
  for (const check of previous.checks) {
    if (!report.checks.includes(check)) reasons.push(`\u79FB\u9664\u4E86${check}\u68C0\u67E5`);
  }
  for (const [key, name] of [["lineThreshold", "\u884C"], ["branchThreshold", "\u5206\u652F"]]) {
    const before = previous.thresholds?.[key] ?? 100;
    const after = report.thresholds[key];
    if (after < before) reasons.push(`${name}\u8986\u76D6\u7387\u95E8\u69DB\u4ECE ${before}% \u964D\u81F3 ${after}%`);
  }
  if (previous.configuration?.riskPolicy || report.configuration.riskPolicy) {
    for (const file of retained) {
      const before = coverageForPath(previous.configuration ?? { thresholds: previous.thresholds }, file);
      const after = coverageForPath(report.configuration, file);
      if (Object.keys(coverageRisks.critical).some((key) => after.thresholds[key] < (before.thresholds?.[key] ?? 100))) {
        reasons.push(`\u964D\u4F4E\u4E86 ${file} \u7684\u8986\u76D6\u7387\u95E8\u69DB`);
      }
    }
  }
  return reasons;
}
function verificationHints(report, { files, keywords, planSummary, acceptance }) {
  const { hasAnyChanges, isPureDocs, hasExecutableChanges } = classifyChangedFiles(report.root, { files });
  if (!hasAnyChanges) return ["\u5148\u6309\u9A8C\u6536\u6761\u4EF6\u786E\u5B9A\u5165\u53E3\u548C\u6539\u52A8\u8303\u56F4"];
  if (isPureDocs) return ["\u6838\u5BF9\u539F\u59CB\u6765\u6E90\u3001\u94FE\u63A5\u548C\u793A\u4F8B\uFF0C\u6309\u9700\u8BD5\u8DD1\u6587\u6863\u4E2D\u7684\u547D\u4EE4"];
  const hints = [hasExecutableChanges ? "\u8FD0\u884C\u9879\u76EE\u9759\u6001\u68C0\u67E5\u548C\u589E\u91CF\u5355\u6D4B\uFF0C\u4FDD\u7559\u80FD\u590D\u73B0\u95EE\u9898\u7684\u53CD\u4F8B" : "\u6821\u9A8C\u914D\u7F6E\u5E76\u4ECE\u5B9E\u9645\u5165\u53E3\u8BD5\u7528"];
  const text3 = [...keywords, planSummary, ...acceptance].join(" ");
  const contract = report.contractHints.length > 0;
  if (contract) hints.push("\u7528\u73B0\u6709\u8C03\u7528\u65B9\u590D\u9A8C\u5951\u7EA6\uFF0C\u8986\u76D6\u65E7\u8F93\u5165\u548C\u4E0D\u517C\u5BB9\u8F93\u5165");
  if (contract || /跨层|跨端|跨进程|端到端|\b(?:e2e|end-to-end)\b/iu.test(text3)) hints.push("\u4ECE\u7528\u6237\u5165\u53E3\u505A\u7AEF\u5230\u7AEF\u68C0\u67E5\uFF0C\u72EC\u7ACB\u56DE\u8BFB\u7ED3\u679C");
  if (/界面|页面|布局|桌面窗口|\b(?:ui|gui|layout)\b/iu.test(text3) || files.some((f) => /\.(?:[jt]sx|vue|svelte|html|css|scss)$/iu.test(f))) {
    hints.push("\u5728\u83B7\u51C6\u7684\u771F\u5B9E\u754C\u9762\u68C0\u67E5\u6E32\u67D3\u548C\u4EA4\u4E92\uFF0C\u8986\u76D6\u7A84\u5C4F\u4E0E\u9519\u8BEF\u72B6\u6001");
  }
  if (/解析|转换|往返|序列化|导入导出|\b(?:parser|codec|round[- ]trip)\b/iu.test(text3)) hints.push("\u7528\u5C5E\u6027\u6D4B\u8BD5\u68C0\u67E5\u8FB9\u754C\u8F93\u5165\u3001\u5F80\u8FD4\u4E00\u81F4\u6027\u6216\u5E42\u7B49\u6027");
  if (report.checks.includes("\u72B6\u6001\u4E0E\u5E76\u53D1")) hints.push("\u505A\u6709\u9650\u72B6\u6001\u679A\u4E3E\uFF0C\u68C0\u67E5\u4E2D\u65AD\u3001\u4E71\u5E8F\u56DE\u6267\u548C\u91CD\u590D\u63D0\u4EA4");
  if (report.checks.includes("\u5B89\u5168\u8FB9\u754C") || report.coveragePlan.some((p) => p.risk === "critical")) {
    hints.push("\u9A8C\u8BC1\u8D8A\u6743\u8BF7\u6C42\u88AB\u62D2\u7EDD\uFF0C\u6838\u5BF9\u6CA1\u6709\u5199\u5165\u6216\u5916\u53D1\u526F\u4F5C\u7528");
  }
  return hints;
}
function formatText(report) {
  const yesNo = (value) => value ? "YES" : "NO";
  const lines = [
    `classify: root=${report.root}`,
    "stack: " + JSON.stringify(report.stack || report.project.stack.languages),
    "knowledge: " + report.project.knowledge.join(", "),
    "coverage: " + JSON.stringify(report.configuration.thresholds) + " " + JSON.stringify(report.configuration.sources),
    ...report.coveragePlan.map((p) => `  ${p.file}: ${p.risk} ${p.thresholds.lineThreshold}/${p.thresholds.branchThreshold}`),
    `artifacts: ${ARTIFACT_KEYS.map((key) => `${key}=${yesNo(report.artifacts[key])}`).join("  ")}`,
    `ci: ${yesNo(report.ci)}  tests: ${yesNo(report.tests)}`,
    `protectedHits: ${report.protectedHits.join(", ") || "(none)"}`,
    `riskHits: ${report.riskHits.join(", ") || "(none)"}`,
    `reasonCodes: ${report.reasonCodes.join(", ") || "(none)"}`,
    `nextStageSuggestion: ${report.nextStageSuggestion}`,
    `\u9A8C\u8BC1\u5EFA\u8BAE\uFF08\u672A\u6267\u884C\uFF09\uFF1A${report.verificationHints.join("\uFF1B")}`,
    `\u6267\u884C\u65B9\u5F0F\uFF1A${report.mode === "auto" ? "\u81EA\u52A8\u5B8C\u6210" : "\u624B\u52A8\u786E\u8BA4"} \xB7 ${report.checks.join("\u3001")}`,
    `human_confirmation_required: ${report.human_confirmation_required}`
  ];
  if (report.ecosystemHints?.length > 0) {
    lines.push(`ecosystemHints: ${report.ecosystemHints.map((h) => `${h.category}->${h.recommended.join("/")}`).join("; ")}`);
  }
  if (report.contractHints?.length > 0) {
    lines.push(`contractHints: ${report.contractHints.map((h) => `${h.kind}(${h.command})`).join("; ")}`);
  }
  if (report.blockingReason) lines.push(report.blockingReason);
  if (report.action) lines.push(`action: ${report.action}`);
  return lines.join("\n");
}
function persistTaskGate(root, report, options) {
  try {
    if (options.gate === "acceptance") {
      const evidence = evaluateDeliveryEvidence(root, { taskId: report.taskId });
      const task = evidence.taskState.task;
      const samePlan = evidence.taskState.effectiveApproved && task.planHash === report.planHash && task.mode === report.mode;
      report.maintenance = evidence.maintenance;
      report.approved = Boolean(samePlan);
      report.planVersion = task?.planVersion;
      report.deliveryStatus = samePlan ? evidence.deliveryStatus : "pending";
      report.blockingReason = samePlan ? evidence.blockingCheck?.reason : "plan_missing_or_changed";
      if (["READY", "WAIT_ACCEPTANCE"].includes(report.action) && (!samePlan || !evidence.ok)) {
        report.action = "BLOCKED";
        report.ok = false;
      }
      if (samePlan && evidence.ok && ["READY", "WAIT_ACCEPTANCE"].includes(report.action) && evidence.fileClasses.requiresVerification && !task.acceptanceItems.length) {
        report.ok = false;
        report.action = "BLOCKED";
        report.blockingReason = "missing_acceptance_items";
      } else if (samePlan && evidence.ok && !evidence.fileClasses.isPureDocs && task.acceptanceItems.length && ["READY", "WAIT_ACCEPTANCE"].includes(report.action)) {
        report.product = productStatus(root, report.taskId, evidence.fingerprint);
        if (!report.product.ready) {
          report.action = "BLOCKED";
          report.ok = false;
          report.blockingReason = "product_acceptance_pending";
        }
      }
      if (samePlan) {
        const status = report.action === "READY" ? "passed" : report.action === "STOP_BREAKER" ? "handed_off" : report.action === "REPAIR" ? "failed" : "pending";
        const saved = updateDeliveryStatus(root, status, { taskId: report.taskId });
        if (report.action === "READY" && saved?.deliveryStatus === "passed") {
          const owner = process.env.SC_SESSION_ID || process.env.CODEX_THREAD_ID || process.env.CLAUDE_SESSION_ID || process.env.ANTIGRAVITY_CONVERSATION_ID;
          settleTaskContext(root, report.taskId, owner);
        }
        report.deliveryStatus = status;
      }
      return;
    }
    const approved = report.action === "IMPLEMENT" || options.approvePlan === true;
    const deliveryStatus = "pending";
    const state = writeTaskState(
      root,
      {
        taskId: report.taskId,
        planHash: report.planHash,
        thresholds: report.thresholds,
        configuration: report.configuration,
        requirementsBaseline: report.requirementsBaseline,
        lifecycle: true,
        strictLifecycle: Boolean(options.strictLifecycle),
        planSummary: options.planSummary || "",
        gate: options.gate,
        mode: report.mode,
        action: report.action,
        checks: report.checks,
        approved,
        scopeFiles: options.files,
        constraints: options.constraints,
        acceptanceItems: options.acceptance || [],
        branch: report.branch,
        requireCoverage: options.requireCoverage === true,
        deliveryStatus
      },
      {
        approvePlan: options.gate === "plan" && approved,
        nowIso: report.updatedAt
      }
    );
    report.planVersion = state.planVersion;
    report.approved = state.approved;
    report.approvedPlanHash = state.approvedPlanHash;
  } catch (error) {
    report.ok = false;
    report.action = "BLOCKED";
    report.blockingReason = error.message;
  }
}
function main4(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs5(argv);
  } catch (err) {
    if (err instanceof UsageError3) {
      console.error(`classify: ${err.message}
`);
      console.error(usage3());
      return 2;
    }
    throw err;
  }
  if (options.help) {
    console.log(usage3());
    return 0;
  }
  const root = path27.resolve(options.root);
  if (!isDir(root)) {
    console.error(`classify: \u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55: ${root}`);
    return 2;
  }
  const started = performance.now();
  const selected = options.taskId || process.env.SC_TASK_ID;
  const prior = readTaskState(root, { taskId: selected });
  if (options.gate && prior.task && (selected || !prior.stale)) {
    options.constraints = [.../* @__PURE__ */ new Set([...prior.task.constraints || [], ...options.constraints || []])];
    if (!options.planSummary) options.planSummary = prior.task.planSummary;
    if (!options.acceptance.length) options.acceptance = prior.task.acceptanceItems;
    options.requirementsFile ??= prior.task.requirementsBaseline?.file;
  }
  const configuration = projectPolicy(root, options, prior.stale ? void 0 : prior.task?.configuration, !options.gate);
  const { thresholds } = configuration;
  let requirementsBaseline;
  let sourceError;
  if (options.requirementsFile) {
    try {
      requirementsBaseline = readBaseline(
        root,
        options.requirementsFile,
        options.acceptance,
        options.files
      );
    } catch (error) {
      sourceError = error.message;
    }
  }
  const report = collectSignals2(root, {
    configuration,
    requirementsBaseline,
    thresholds,
    mode: options.mode,
    files: options.files,
    keywords: options.keywords,
    callers: options.callers,
    publicApiChange: options.publicApiChange,
    stateOrConcurrency: options.stateOrConcurrency,
    taskId: options.taskId || process.env.SC_TASK_ID,
    planSummary: options.planSummary,
    constraints: options.constraints,
    acceptanceItems: options.acceptance
  });
  report.configuration = configuration;
  report.coveragePlan = options.files.map((file) => ({ file, ...coverageForPath(configuration, file) }));
  report.verificationHints = verificationHints(report, options);
  const entries = ["AGENTS.md", "README.md", ...Object.values(configuration.docs)];
  const present = knowledgeEntries(root, options.files, Object.values(configuration.docs));
  const detected = detect(root);
  if (detected.languages.includes("javascript/typescript")) {
    const scripts = readJsonSafe2(path27.join(root, "package.json"))?.scripts ?? {};
    for (const [key, value] of Object.entries(detected.commands)) {
      if (!value) continue;
      const name = Object.keys(scripts).find((n) => scripts[n] === value && /^[a-z][a-z0-9:._-]*$/i.test(n));
      detected.commands[key] = name ? "package.json#scripts." + name : "package.json#scripts";
    }
  }
  report.project = {
    stack: detected,
    knowledge: present,
    missing: entries.filter((f) => !present.includes(f)),
    impact: documentImpact(options.files, options.planSummary),
    context: "unverified",
    protectedPaths: report.protectedPatterns,
    branch: report.branch,
    root,
    ci: report.ci,
    checks: report.checks
  };
  if (options.gate) {
    report.action = gateAction(report, options);
    report.ok = ["IMPLEMENT", "READY"].includes(report.action);
    const previous = prior.task;
    if (previous && previous.taskId === report.taskId) {
      report.objectiveChanged = previous.planSummary !== options.planSummary;
      report.droppedAcceptance = previous.acceptanceItems.filter((item) => !options.acceptance.includes(item));
      if (options.gate === "plan" && !options.approvePlan) {
        const reasons = replanReasons(root, previous, report, options.files);
        if (reasons.length) {
          report.action = "WAIT_PLAN";
          report.ok = false;
          report.human_confirmation_required = true;
          report.confirmationReasons = reasons;
          report.blockingReason = `\u8BF7\u786E\u8BA4\u8BA1\u5212\u53D8\u66F4\u3002${reasons.join("\u3002")}\u3002`;
        }
      }
    }
    const baseline = previous?.requirementsBaseline;
    if (options.gate === "acceptance" && previous?.configuration && previous.taskId === report.taskId && JSON.stringify(configuration) !== JSON.stringify(previous.configuration)) {
      sourceError = "\u9879\u76EE\u914D\u7F6E\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u8BA1\u5212\u5E76\u9A8C\u8BC1";
    }
    if (sourceError) {
      report.action = "BLOCKED";
      report.ok = false;
      report.blockingReason = sourceError;
    } else if (requirementsBaseline && previous?.approvedPlanHash && !options.approvePlan && (baseline?.file !== requirementsBaseline.file || baseline.digest !== requirementsBaseline.digest)) {
      report.action = options.gate === "plan" ? "WAIT_PLAN" : "BLOCKED";
      report.ok = false;
      report.human_confirmation_required = true;
      report.blockingReason = "\u539F\u59CB\u9700\u6C42\u6E05\u5355\u6765\u6E90\u6216\u5185\u5BB9\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u8BA1\u5212";
    } else {
      persistTaskGate(root, report, options);
    }
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: "classify",
    taskId: report.taskId,
    outcome: report.ok ? "ok" : "fail",
    durationMs: performance.now() - started,
    repoRoot: root,
    metrics: {
      mode: report.mode,
      action: report.action ?? "CLASSIFY",
      check_count: report.checks.length,
      file_count: options.files.length,
      callers: report.callers,
      impact_escalated: report.escalationRequired,
      risk_hits: report.riskHits.length
    }
  });
  if (options.json) console.log(JSON.stringify(report));
  else console.log(formatText(report));
  return report.ok ? 0 : 1;
}
var invokedDirectly3 = Boolean(process.argv[1]) && fs29.existsSync(process.argv[1]) && fs29.realpathSync(process.argv[1]) === fileURLToPath5(import.meta.url);
if (invokedDirectly3) {
  try {
    process.exitCode = main4();
  } catch (err) {
    console.error(`classify: unexpected error: ${err && err.stack ? err.stack : err}`);
    process.exitCode = 2;
  }
}
export {
  collectSignals2 as collectSignals,
  detectContractHints,
  detectEcosystemHints,
  main4 as main
};
