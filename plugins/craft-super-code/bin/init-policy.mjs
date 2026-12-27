#!/usr/bin/env node

// craft-super-code/scripts/init-policy.mjs
import fs3 from "node:fs";
import path3 from "node:path";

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
  const docs = pick("docs:generate", "docs:gen", "docs") || null;
  for (const [key, entry] of Object.entries({ lint, typecheck, test, coverage, build, docs })) {
    if (entry) {
      const prefix = result.packageManager === "pnpm" ? "pnpm run" : result.packageManager === "yarn" ? "yarn" : result.packageManager === "bun" ? "bun run" : result.packageManager === "npm" ? "npm run" : null;
      result.commands[key] = key === "docs" && prefix ? `${prefix} ${entry.script}` : entry.command;
      result.evidence.push(`package.json#scripts.${entry.script}`);
    }
  }
}
function pythonDeps(pyprojectText, requirementTexts, setupCfgText) {
  const names = /* @__PURE__ */ new Set();
  for (const text of requirementTexts) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
      const match = trimmed.match(/^([A-Za-z0-9_.-]+)/);
      if (match) names.add(match[1].toLowerCase());
    }
  }
  for (const line of pyprojectText.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=/);
    if (match) names.add(match[1].toLowerCase());
    for (const quoted of trimmed.matchAll(/["']([A-Za-z0-9_.-]+)[^"']*["']/g)) {
      names.add(quoted[1].toLowerCase());
    }
  }
  for (const line of setupCfgText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
    if (!trimmed.includes("=") && !trimmed.includes(":")) {
      const match = trimmed.match(/^([A-Za-z0-9_.-]+)/);
      if (match) names.add(match[1].toLowerCase());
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
    const text = readText(pom);
    texts.push(text);
    if (/pmd|p3c|spotbugs|checkstyle/i.test(text)) {
      result.commands.lint = result.commands.lint || `${mvnCommand} -q verify`;
      result.evidence.push("pom.xml#plugins(lint)");
    }
    result.commands.typecheck = result.commands.typecheck || `${mvnCommand} -q -DskipTests compile`;
    result.commands.test = result.commands.test || `${mvnCommand} -q test`;
    result.commands.build = result.commands.build || `${mvnCommand} -q -DskipTests package`;
    if (/jacoco/i.test(text)) {
      result.commands.coverage = result.commands.coverage || `${mvnCommand} -q test jacoco:report`;
      result.evidence.push("pom.xml#jacoco");
    }
    result.evidence.push(mvnWrapper ? `pom.xml (${mvnWrapper})` : "pom.xml");
  }
  if (gradle) {
    result.packageManager = result.packageManager || "gradle";
    const text = readText(path.join(root, gradle));
    texts.push(text);
    if (/checkstyle|spotbugs|pmd/i.test(text)) {
      result.commands.lint = result.commands.lint || `${gradleCommand} check`;
      result.evidence.push(`${gradle}#plugins(lint)`);
    }
    result.commands.typecheck = result.commands.typecheck || `${gradleCommand} classes`;
    result.commands.test = result.commands.test || `${gradleCommand} test`;
    result.commands.build = result.commands.build || `${gradleCommand} build`;
    if (/jacoco/i.test(text)) {
      result.commands.coverage = result.commands.coverage || `${gradleCommand} jacocoTestReport`;
      result.evidence.push(`${gradle}#jacoco`);
    }
    result.evidence.push(gradleWrapper ? `${gradle} (${gradleWrapper})` : gradle);
  }
  const frameworks = [];
  if (texts.some((text) => /spring-boot/i.test(text))) frameworks.push("spring-boot");
  if (texts.some((text) => /quarkus/i.test(text))) frameworks.push("quarkus");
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
    const text = readText(pnpmWorkspace);
    const section = text.split(/^packages\s*:/m)[1];
    if (section) {
      for (const line of section.split(/\r?\n/)) {
        if (/^\S/.test(line) && !line.startsWith("-")) break;
        const match = line.match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/);
        if (match) patterns.push(match[1].trim());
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
import { createHash } from "node:crypto";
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

// craft-super-code/scripts/init-policy.mjs
var UsageError2 = class extends Error {
};
function usage2() {
  return `init-policy.mjs \u2014 create .super-code/policy.json

Usage:
  node scripts/init-policy.mjs [options]

Options:
  --dir DIR        Project root; policy goes to <DIR>/.super-code/policy.json
                   (default: current working directory)
  --path FILE      Explicit policy path (overrides --dir)
  --detect         Read the project's manifests and fill checks.* from its own
                   declared commands (read-only; no package manager is run)
  --coverage-risk critical|high|normal|low   Set risk tier (default normal, 90% lines / 85% branches)
  --force          Overwrite an existing policy.json
  --dry-run        Print the policy without writing it
  --json           Emit machine-readable JSON on stdout
  --help           Show this help and exit 0

Exit codes: 0 created/dry-run, 1 refused or write failure, 2 usage error.`;
}
function parseArgs2(argv) {
  const args = {
    dir: process.cwd(),
    path: null,
    force: false,
    dryRun: false,
    json: false,
    help: false,
    detect: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--dir":
        args.dir = argv[++i];
        if (!args.dir) throw new UsageError2("--dir requires a value");
        break;
      case "--path":
        args.path = argv[++i];
        if (!args.path) throw new UsageError2("--path requires a value");
        break;
      case "--coverage-risk":
        args.coverageRisk = argv[++i];
        if (!Object.hasOwn(coverageRisks, args.coverageRisk)) throw new UsageError2("invalid --coverage-risk");
        break;
      case "--force":
        args.force = true;
        break;
      case "--detect":
        args.detect = true;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError2(`unknown option: ${arg}`);
        throw new UsageError2(`unexpected argument: ${arg}`);
    }
  }
  return args;
}
function buildChecks(detected) {
  if (!detected || !detected.commands) {
    return {
      fast: ["pnpm lint", "pnpm typecheck"],
      full: ["pnpm test"],
      docs: ["pnpm run docs:generate --check"]
    };
  }
  const fast = [detected.commands.lint, detected.commands.typecheck].filter(Boolean);
  const full = [detected.commands.test].filter(Boolean);
  const docs = detected.commands.docs ? [detected.commands.docs] : ["# TODO: wire the docs generator check for this project (see references/documentation.md)"];
  return {
    fast: fast.length ? fast : ["# TODO: set lint/typecheck commands (detect-stack found none)"],
    full: full.length ? full : ["# TODO: set test command (detect-stack found none)"],
    docs
  };
}
function stackOf(detected) {
  if (!detected) return void 0;
  return {
    languages: detected.languages,
    frameworks: detected.frameworks || [],
    typescript: detected.typescript === true,
    packageManager: detected.packageManager,
    workspaces: detected.workspaces || [],
    workspaceTool: detected.workspaceTool || null
  };
}
function buildPolicy(detected) {
  return {
    version: 1,
    stack: stackOf(detected),
    coverage: { ...coverageRisks.normal },
    testStrategy: defaultTestStrategy,
    git: { isolation: "auto", reuseActiveBranch: true },
    verify: { scope: "incremental", mavenDisableJacocoCheck: true },
    docs: {
      language: "zh-CN",
      glossary: "CONTEXT.md",
      contextMap: "CONTEXT-MAP.md",
      adr: "docs/adr",
      domain: "docs/domain",
      data: "docs/data",
      architecture: "docs/architecture",
      issues: ".tmp/craft",
      erGenerator: detected?.commands?.docs ? detected.commands.docs : "# TODO: wire the docs generator (see references/documentation.md)"
    },
    riskOverrides: {
      paths: ["schema/**", "migrations/**", "infra/**", ".github/workflows/**"],
      topics: ["auth", "permissions", "tenant-isolation", "public-api", "pii"]
    },
    gates: {
      requireReview: true,
      requireHumanMerge: true
    },
    protectedPaths: ["infra/**", "schema/**", "migrations/**", ".github/workflows/**"],
    requiredArtifacts: ["CONSTRAINTS.md"],
    checks: buildChecks(detected),
    review: {
      mode: "smart",
      maxSmallFiles: 2,
      maxSmallLines: 80,
      axes: ["standards", "spec"],
      optionalAxes: ["model-drift", "security"],
      maxReviewers: 3
    }
  };
}
function main2() {
  let options;
  try {
    options = parseArgs2(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError2) {
      console.error(`init-policy: ${err.message}
`);
      console.error(usage2());
      process.exit(2);
    }
    throw err;
  }
  if (options.help) {
    console.log(usage2());
    return;
  }
  const policyPath = options.path ? path3.resolve(options.path) : path3.join(path3.resolve(options.dir), ".super-code", "policy.json");
  let detected = null;
  if (options.detect) {
    detected = detect(path3.resolve(options.dir));
    if (!options.json) {
      console.error(
        `init-policy: detected ${detected.languages.join(", ") || "(no manifest)"}; test=${detected.commands.test || "(none)"}`
      );
    }
  }
  const policy = buildPolicy(detected);
  if (options.coverageRisk) policy.coverage = { risk: options.coverageRisk, paths: {} };
  const serialized = `${JSON.stringify(policy, null, 2)}
`;
  if (fs3.existsSync(policyPath) && !options.force) {
    console.error(`init-policy: refusing to overwrite existing policy: ${policyPath}`);
    console.error("Use --force to replace it, or --dry-run to inspect the template.");
    process.exit(1);
  }
  if (options.dryRun) {
    if (options.json) {
      console.log(
        JSON.stringify(
          { ok: true, path: policyPath, wrote: false, policy },
          null,
          2
        )
      );
    } else {
      console.log(`# dry-run: would write ${policyPath}
`);
      console.log(serialized);
    }
    return;
  }
  try {
    fs3.mkdirSync(path3.dirname(policyPath), { recursive: true });
    fs3.writeFileSync(policyPath, serialized, {
      encoding: "utf8",
      flag: options.force ? "w" : "wx"
    });
  } catch (err) {
    if (err && err.code === "EEXIST") {
      console.error(`init-policy: refusing to overwrite existing policy: ${policyPath}`);
      process.exit(1);
    }
    console.error(`init-policy: cannot write ${policyPath}: ${err.message}`);
    process.exit(1);
  }
  if (options.json) {
    console.log(
      JSON.stringify(
        { ok: true, path: policyPath, wrote: true, policy },
        null,
        2
      )
    );
  } else {
    console.log(`Created ${policyPath}`);
    console.log(
      `maxReviewers=${policy.review.maxReviewers}`
    );
    console.log("Review the policy before committing it; gates are project-specific.");
  }
}
try {
  main2();
} catch (err) {
  console.error(`init-policy: unexpected error: ${err && err.stack ? err.stack : err}`);
  process.exit(2);
}
