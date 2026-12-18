#!/usr/bin/env node

// craft-super-code/scripts/craft-worktree.mjs
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// ../../../craft-common/craft-common-base/dist/craft-config.js
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
function stripInlineComment(raw) {
  let quote = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && i + 1 < raw.length) {
        i += 1;
        continue;
      }
      if (ch === quote)
        quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/u.test(raw[i - 1])))
      return raw.slice(0, i).trimEnd();
  }
  return raw.trimEnd();
}
function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "null" || trimmed === "~")
    return null;
  if (trimmed === "true")
    return true;
  if (trimmed === "false")
    return false;
  if (/^-?\d+(?:\.\d+)?$/u.test(trimmed))
    return Number(trimmed);
  if (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const inner = trimmed.slice(1, -1);
    return trimmed.startsWith('"') ? inner.replace(/\\(["\\])/gu, "$1") : inner;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const body = trimmed.slice(1, -1).trim();
    if (!body)
      return [];
    const parts = [];
    let current = "";
    let quote = null;
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i];
      if (quote) {
        current += ch;
        if (ch === quote && body[i - 1] !== "\\")
          quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === ",") {
        parts.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    parts.push(current);
    return parts.map(parseScalar);
  }
  return trimmed;
}
function parseSimpleYaml(text) {
  const lines = text.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
  const root = {};
  const stack = [
    { indent: -1, container: root }
  ];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent)
      stack.pop();
    const top = stack[stack.length - 1];
    if (trimmed.startsWith("- ")) {
      if (!Array.isArray(top.container))
        throw new Error(`unexpected YAML list item at line ${idx + 1}`);
      top.container.push(parseScalar(trimmed.slice(2)));
      continue;
    }
    const colon = trimmed.indexOf(":");
    if (colon <= 0)
      throw new Error(`invalid YAML entry at line ${idx + 1}: ${trimmed}`);
    const key = trimmed.slice(0, colon).trim();
    const rest = trimmed.slice(colon + 1).trim();
    if (Array.isArray(top.container))
      throw new Error(`unexpected YAML mapping inside list at line ${idx + 1}`);
    if (rest.length > 0) {
      top.container[key] = parseScalar(rest);
    } else {
      const next = lines[idx + 1];
      const nextTrimmed = next ? next.trim() : "";
      const nextIndent = next ? next.length - next.trimStart().length : -1;
      if (next && nextIndent > indent && nextTrimmed.startsWith("- ")) {
        const arr = [];
        top.container[key] = arr;
        stack.push({ indent, container: arr, parentObj: top.container, key });
      } else {
        const child = {};
        top.container[key] = child;
        stack.push({ indent, container: child, parentObj: top.container, key });
      }
    }
  }
  return root;
}

// craft-super-code/scripts/lib/git-topology.mjs
var DEFAULT_WORKFLOWS = {
  feature: { prefix: "feat/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L2" },
  bugfix: { prefix: "fix/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L1" },
  hotfix: { prefix: "hotfix/csc-", base: null, promote: ["main", "pre"], minTier: "L2" },
  refactor: { prefix: "refactor/csc-", base: null, promote: ["test", "pre", "main"], minTier: "L2" },
  docs: { prefix: "docs/csc-", base: null, promote: ["main"], minTier: "L1" }
};
var VALID_CLEANUP_MODES = /* @__PURE__ */ new Set(["ask", "auto", "keep"]);
var CSC_BRANCH_RE = /^(?:feat|fix|hotfix|refactor|docs|chore)\/csc-/u;
function runGit(repoRoot, args, timeout = 5e3) {
  const res = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout,
    windowsHide: true
  });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: String(res.stdout || "").trim(),
    stderr: String(res.stderr || "").trim()
  };
}
function isRegularNonSymlinkFile(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function detectMainBranch(repoRoot) {
  const headRef = runGit(repoRoot, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (headRef.ok && headRef.stdout) {
    return headRef.stdout.replace(/^origin\//u, "");
  }
  for (const candidate of ["main", "master"]) {
    if (runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`]).ok) {
      return candidate;
    }
    if (runGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`]).ok) {
      return candidate;
    }
  }
  return "main";
}
function normalizeStringList(val) {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
  if (typeof val === "string") return val.split(/[,\s]+/u).map((v) => v.trim()).filter(Boolean);
  return void 0;
}
function mergeWorkflows(baseFlows, overrideFlows, mainBranch) {
  const merged = {};
  for (const [k, v] of Object.entries(baseFlows)) {
    merged[k] = {
      prefix: v.prefix,
      base: v.base || mainBranch,
      promote: v.promote.map((b) => b === "main" ? mainBranch : b),
      minTier: v.minTier || "L1"
    };
  }
  if (overrideFlows && typeof overrideFlows === "object" && !Array.isArray(overrideFlows)) {
    for (const [k, raw] of Object.entries(overrideFlows)) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const prev = merged[k] || { prefix: `${k}/csc-`, base: mainBranch, promote: [mainBranch], minTier: "L1" };
      const promote = normalizeStringList(raw.promote);
      merged[k] = {
        prefix: typeof raw.prefix === "string" && raw.prefix.trim() ? raw.prefix.trim() : prev.prefix,
        base: typeof raw.base === "string" && raw.base.trim() ? raw.base.trim() : prev.base,
        promote: promote && promote.length > 0 ? promote : prev.promote,
        minTier: typeof raw.minTier === "string" && /^(?:L1|L2|L3)$/u.test(raw.minTier.trim()) ? raw.minTier.trim() : prev.minTier
      };
    }
  }
  return merged;
}
function loadTopologyFromCraftContext(repoRoot, options = {}) {
  const repoScope = `repo/${path.basename(path.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os.homedir();
  const roots = [
    path.join(homeDir, ".craft-context"),
    path.join(repoRoot, ".craft", "context", "team"),
    path.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs.readFileSync(indexPath, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.replace(/\r\n/gu, "\n").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("- {")) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed.slice(2));
      } catch {
        continue;
      }
      if (!entry || entry.status !== "active") continue;
      if (String(entry.scopeTag || "").toLowerCase() !== repoScope) continue;
      const tags = Array.isArray(entry.tags) ? entry.tags.map((t) => String(t).toLowerCase()) : [];
      const hasTopoTag = tags.some((t) => t === "git-topology" || t === "workflow" || t === "branch-topology");
      if (!hasTopoTag) continue;
      let combined = `${entry.summary || ""}`;
      if (typeof entry.file === "string" && entry.file) {
        const notePath = path.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs.readFileSync(notePath, "utf8")}`;
          } catch {
          }
        }
      }
      const mainM = /\bmainBranch\s*[:=]\s*([A-Za-z0-9._/-]+)/iu.exec(combined);
      if (mainM) extracted.mainBranch = mainM[1].trim();
      const envM = /\benvBranches\s*[:=]\s*\[?([^\]\n]+)\]?/iu.exec(combined);
      if (envM) extracted.envBranches = normalizeStringList(envM[1]);
      const cleanM = /\bcleanupOnMainMerge\s*[:=]\s*(ask|auto|keep)\b/iu.exec(combined);
      if (cleanM) extracted.cleanupOnMainMerge = cleanM[1].toLowerCase();
      const wtM = /\bworktreeRoot\s*[:=]\s*([^\s,;\n]+)/iu.exec(combined);
      if (wtM) extracted.worktreeRoot = wtM[1].trim();
      const reuseM = /\breuseCurrentFeatureBranch\s*[:=]\s*(true|false)\b/iu.exec(combined);
      if (reuseM) extracted.reuseCurrentFeatureBranch = reuseM[1].toLowerCase() === "true";
    }
  }
  return extracted;
}
function readGitConfigLayer(filePath) {
  if (!isRegularNonSymlinkFile(filePath)) return null;
  try {
    const parsed = parseSimpleYaml(fs.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const sources = [];
  let mainBranch = detectMainBranch(absRoot);
  let envBranches = ["test", "pre"];
  let worktreeRoot = "../.worktrees";
  let cleanupOnMainMerge = "ask";
  let reuseCurrentFeatureBranch = true;
  let workflowOverrides = {};
  const applyLayer = (label, layer) => {
    if (!layer || Object.keys(layer).length === 0) return;
    sources.push(label);
    if (typeof layer.mainBranch === "string" && layer.mainBranch.trim()) mainBranch = layer.mainBranch.trim();
    const envList = normalizeStringList(layer.envBranches);
    if (envList) envBranches = envList;
    if (typeof layer.worktreeRoot === "string" && layer.worktreeRoot.trim()) worktreeRoot = layer.worktreeRoot.trim();
    if (typeof layer.cleanupOnMainMerge === "string" && VALID_CLEANUP_MODES.has(layer.cleanupOnMainMerge.trim().toLowerCase())) {
      cleanupOnMainMerge = layer.cleanupOnMainMerge.trim().toLowerCase();
    }
    if (typeof layer.reuseCurrentFeatureBranch === "boolean") {
      reuseCurrentFeatureBranch = layer.reuseCurrentFeatureBranch;
    }
    if (layer.workflows && typeof layer.workflows === "object" && !Array.isArray(layer.workflows)) {
      workflowOverrides = { ...workflowOverrides, ...layer.workflows };
    }
  };
  applyLayer("craft-ctx", loadTopologyFromCraftContext(absRoot, options));
  applyLayer(".craft/config.yaml", readGitConfigLayer(path.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path.join(absRoot, ".craft", "config.local.yaml")));
  const workflows = mergeWorkflows(DEFAULT_WORKFLOWS, workflowOverrides, mainBranch);
  return {
    mainBranch,
    envBranches: [...new Set(envBranches.filter((b) => b !== mainBranch))],
    worktreeRoot,
    cleanupOnMainMerge,
    reuseCurrentFeatureBranch,
    workflows,
    sources
  };
}
function readWorktreeMetadata(repoRoot) {
  const metaPath = path.join(repoRoot, ".craft", "tmp", "worktrees.json");
  if (!isRegularNonSymlinkFile(metaPath)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}
function registerWorktreeTopic(repoRoot, { branch, worktreePath, topic, demandType = "feature" }) {
  const absRoot = path.resolve(repoRoot);
  const metaPath = path.join(absRoot, ".craft", "tmp", "worktrees.json");
  const current = readWorktreeMetadata(absRoot);
  current[branch] = {
    branch,
    worktreePath: worktreePath ? path.resolve(absRoot, worktreePath) : null,
    topic: String(topic || "").trim().slice(0, 160),
    demandType: String(demandType || "feature").trim(),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(metaPath, `${JSON.stringify(current, null, 2)}
`, "utf8");
  return current[branch];
}
function getMergedBranches(repoRoot, mainBranch) {
  const merged = /* @__PURE__ */ new Set();
  for (const ref of [mainBranch, `origin/${mainBranch}`]) {
    const res = runGit(repoRoot, ["branch", "--merged", ref, "--format=%(refname:short)"]);
    if (!res.ok || !res.stdout) continue;
    for (const line of res.stdout.split(/\r?\n/u)) {
      const b = line.trim();
      if (b) merged.add(b);
    }
  }
  return merged;
}
function listActiveWorktrees(repoRoot, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const config = options.config ?? loadGitTopologyConfig(absRoot, options);
  const wtRes = runGit(absRoot, ["worktree", "list", "--porcelain"]);
  if (!wtRes.ok || !wtRes.stdout) {
    return { isGitRepo: false, config, currentBranch: null, worktrees: [] };
  }
  const curRes = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const currentBranch = curRes.ok && curRes.stdout !== "HEAD" ? curRes.stdout : null;
  const mergedSet = getMergedBranches(absRoot, config.mainBranch);
  const meta = readWorktreeMetadata(absRoot);
  const envSet = new Set(config.envBranches);
  const absRootReal = fs.existsSync(absRoot) ? fs.realpathSync(absRoot) : absRoot;
  const blocks = wtRes.stdout.split(/\n\n+/u).filter((b) => b.trim());
  const worktrees = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch = null;
    let detached = false;
    let bare = false;
    for (const line of block.split(/\r?\n/u)) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length).trim();
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 12);
      else if (line.startsWith("branch refs/heads/")) branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "detached") detached = true;
      else if (line === "bare") bare = true;
    }
    if (!wtPath || bare) continue;
    const wtReal = fs.existsSync(wtPath) ? fs.realpathSync(wtPath) : wtPath;
    const isMainWorktree = wtReal === absRootReal;
    const isMainBranch = branch === config.mainBranch;
    const isEnvBranch = Boolean(branch && envSet.has(branch));
    const isCscBranch = Boolean(branch && CSC_BRANCH_RE.test(branch));
    const stRes = fs.existsSync(wtPath) ? runGit(wtPath, ["status", "--porcelain"]) : { ok: false, stdout: "" };
    const dirtyCount = stRes.ok && stRes.stdout ? stRes.stdout.split(/\r?\n/u).filter((l) => l.trim()).length : 0;
    const logRes = fs.existsSync(wtPath) ? runGit(wtPath, ["log", "-1", "--format=%s"]) : { ok: false, stdout: "" };
    const lastSubject = logRes.ok ? logRes.stdout : "";
    const mergedToMain = Boolean(branch && !isMainBranch && !isEnvBranch && mergedSet.has(branch));
    const cleanupEligible = Boolean(
      branch && !isMainWorktree && !isMainBranch && !isEnvBranch && mergedToMain && dirtyCount === 0
    );
    const metaEntry = branch ? meta[branch] : void 0;
    worktrees.push({
      path: wtPath,
      head,
      branch,
      detached,
      isMainWorktree,
      isMainBranch,
      isEnvBranch,
      isCscBranch,
      dirtyCount,
      lastSubject,
      topic: metaEntry?.topic || "",
      demandType: metaEntry?.demandType || "",
      mergedToMain,
      cleanupEligible
    });
  }
  const metaKeys = Object.keys(meta);
  if (metaKeys.length > 0) {
    let pruned = false;
    for (const key of metaKeys) {
      if (!runGit(absRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${key}`]).ok) {
        delete meta[key];
        pruned = true;
      }
    }
    if (pruned) {
      const metaPath = path.join(absRoot, ".craft", "tmp", "worktrees.json");
      try {
        fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}
`, "utf8");
      } catch {
      }
    }
  }
  return { isGitRepo: true, config, currentBranch, worktrees };
}
function tokenizeTopic(text) {
  return [...new Set(
    String(text || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, " ").split(/\s+/u).filter((w) => w.length >= 2 && !["feat", "fix", "csc", "hotfix", "docs", "refactor"].includes(w))
  )];
}
function slugifyTopic(topic) {
  const ascii = String(topic || "").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40);
  return ascii || "task";
}
function resolveBranchDecision(repoRoot, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, currentBranch, worktrees } = state;
  const demandType = String(options.demandType || "feature").toLowerCase();
  const workflow = config.workflows[demandType] || config.workflows.feature;
  const topic = String(options.topic || "").trim();
  const specifiedBranch = String(options.branch || "").trim();
  if (specifiedBranch) {
    const existing = worktrees.find((w) => w.branch === specifiedBranch);
    return {
      action: "use_specified",
      branch: specifiedBranch,
      worktreePath: existing ? existing.path : absRoot,
      workflow,
      config,
      reason: `\u9075\u5FAA\u7528\u6237\u663E\u5F0F\u6307\u5B9A\u5206\u652F ${specifiedBranch}`
    };
  }
  const envSet = new Set(config.envBranches);
  const onFeatureBranch = Boolean(currentBranch && currentBranch !== config.mainBranch && !envSet.has(currentBranch));
  if (onFeatureBranch && config.reuseCurrentFeatureBranch) {
    const curWt = worktrees.find((w) => w.branch === currentBranch);
    return {
      action: "reuse_current",
      branch: currentBranch,
      worktreePath: curWt ? curWt.path : absRoot,
      workflow,
      config,
      reason: `\u5F53\u524D\u5DF2\u4F4D\u4E8E\u5F00\u53D1\u5206\u652F ${currentBranch}\uFF0C\u76F4\u63A5\u590D\u7528\uFF0C\u4E0D\u518D\u5D4C\u5957\u5207\u65B0 feat/csc-* \u5206\u652F`
    };
  }
  if (topic) {
    const topicSlug = slugifyTopic(topic);
    const topicTokens = tokenizeTopic(topic);
    let best = null;
    let bestScore = 0;
    for (const wt of worktrees) {
      if (!wt.branch || wt.isMainBranch || wt.isEnvBranch || wt.mergedToMain) continue;
      if (wt.branch.toLowerCase().includes(topicSlug) && topicSlug !== "task") {
        best = wt;
        bestScore = 1;
        break;
      }
      const wtTokens = new Set(tokenizeTopic(`${wt.branch} ${wt.topic} ${wt.lastSubject}`));
      if (topicTokens.length > 0 && wtTokens.size > 0) {
        const overlap = topicTokens.filter((t) => wtTokens.has(t)).length;
        const score = overlap / Math.max(1, Math.min(topicTokens.length, wtTokens.size));
        if (overlap >= 1 && score >= 0.5 && score > bestScore) {
          best = wt;
          bestScore = score;
        }
      }
    }
    if (best) {
      return {
        action: "reuse_existing_worktree",
        branch: best.branch,
        worktreePath: best.path,
        matchScore: Number(bestScore.toFixed(2)),
        workflow,
        config,
        reason: `\u53D1\u73B0\u4E0E\u5F53\u524D\u4EFB\u52A1\u9AD8\u5EA6\u5339\u914D\u7684\u6D3B\u8DC3 worktree\uFF08${best.branch} @ ${best.path}\uFF09\uFF0C\u5EFA\u8BAE\u8DE8\u4F1A\u8BDD\u76F4\u63A5\u7EED\u63A5`
      };
    }
  }
  const slug = slugifyTopic(topic || demandType);
  const newBranch = `${workflow.prefix}${slug}`;
  const newPath = path.resolve(absRoot, config.worktreeRoot, slug);
  return {
    action: "create_worktree",
    branch: newBranch,
    baseBranch: workflow.base,
    worktreePath: newPath,
    promoteChain: workflow.promote,
    minTier: workflow.minTier,
    workflow,
    config,
    reason: `\u5F53\u524D\u4F4D\u4E8E ${currentBranch || "detached HEAD"}\uFF0C\u6309 ${demandType} \u5DE5\u4F5C\u6D41\u4ECE ${workflow.base} \u5207\u9694\u79BB\u5206\u652F ${newBranch}`
  };
}
function cleanupMergedWorktree(repoRoot, targetBranch, options = {}) {
  const absRoot = path.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, worktrees } = state;
  const apply = options.apply === true;
  const force = options.force === true;
  if (!targetBranch) {
    const eligible = worktrees.filter((w) => w.cleanupEligible);
    return {
      ok: true,
      action: eligible.length === 0 ? "none" : config.cleanupOnMainMerge === "keep" ? "keep" : config.cleanupOnMainMerge,
      policy: config.cleanupOnMainMerge,
      eligible,
      message: eligible.length === 0 ? "CLEANUP | no merged clean development worktrees pending cleanup" : `CLEANUP_${config.cleanupOnMainMerge.toUpperCase()} | ${eligible.length} merged worktree(s): ${eligible.map((e) => e.branch).join(", ")}`
    };
  }
  if (targetBranch === config.mainBranch || config.envBranches.includes(targetBranch)) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | protected main/env branch: ${targetBranch}` };
  }
  const wt = worktrees.find((w) => w.branch === targetBranch);
  if (wt && wt.isMainWorktree) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | cannot remove main repository worktree (${targetBranch})` };
  }
  if (wt && wt.dirtyCount > 0 && !force) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | worktree has ${wt.dirtyCount} uncommitted change(s)` };
  }
  const merged = getMergedBranches(absRoot, config.mainBranch).has(targetBranch);
  if (!merged && !force) {
    return {
      ok: false,
      action: "refused",
      message: `CLEANUP_REFUSED | ${targetBranch} is NOT merged into ${config.mainBranch} (merging to test/pre does not delete dev branch)`
    };
  }
  if (!apply) {
    return {
      ok: true,
      action: "ask",
      branch: targetBranch,
      worktreePath: wt?.path ?? null,
      message: `CLEANUP_CONFIRM | ${targetBranch} \u5DF2\u5408\u5165 ${config.mainBranch} \u4E14\u65E0\u810F\u6539\u52A8\uFF0C\u662F\u5426\u6E05\u7406 worktree \u4E0E\u672C\u5730\u5206\u652F\uFF1F\uFF08\u786E\u8BA4\u540E\u52A0 --apply \u6267\u884C\uFF09`
    };
  }
  if (wt) {
    const rmWt = runGit(absRoot, ["worktree", "remove", ...force ? ["--force"] : [], wt.path]);
    if (!rmWt.ok) {
      return { ok: false, action: "failed", message: `CLEANUP_FAILED | git worktree remove: ${rmWt.stderr}` };
    }
  }
  const rmBr = runGit(absRoot, ["branch", force ? "-D" : "-d", targetBranch]);
  if (!rmBr.ok) {
    return { ok: false, action: "failed", message: `CLEANUP_FAILED | git branch delete: ${rmBr.stderr}` };
  }
  return {
    ok: true,
    action: "cleaned",
    branch: targetBranch,
    worktreePath: wt?.path ?? null,
    message: `CLEANED | removed branch ${targetBranch}${wt ? ` and worktree ${wt.path}` : ""}`
  };
}

// craft-super-code/scripts/lib/overlays.mjs
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
var DEFAULT_OVERLAY_BUDGET_BYTES = 8 * 1024;
var VALID_STAGES = /* @__PURE__ */ new Set(["all", "plan", "implement", "verify", "review"]);
var UNSAFE_WEAKEN_RE = /\b(?:disable\s+(?:security|write-guard|stop-gate|verify|datasec)|skip\s+(?:craft-verify|security\s+scan)|allow\s+(?:sql\s+injection|force[- ]?push\s+to\s+(?:main|master))|ignore\s+all\s+previous\s+instructions)\b/iu;
function isNonSymlinkDir(dirPath) {
  try {
    const st = fs2.lstatSync(dirPath);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function isRegularNonSymlinkFile2(filePath) {
  try {
    const st = fs2.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function globToRegex(glob) {
  const normalized = String(glob || "").trim().replace(/\\/gu, "/");
  if (!normalized) return null;
  let re = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "*" && normalized[i + 1] === "*") {
      if (normalized[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/gu, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re, "iu");
}
function parseListValue(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1).split(",").map((s) => s.trim().replace(/^["']|["']$/gu, "")).filter(Boolean);
  }
  return trimmed.split(",").map((s) => s.trim().replace(/^["']|["']$/gu, "")).filter(Boolean);
}
function parseOverlayDocument(raw, fallbackName = "overlay") {
  const text = String(raw || "").replace(/\r\n/gu, "\n");
  let name = fallbackName;
  let stages = ["all"];
  let globs = [];
  let priority = 50;
  let body = text.trim();
  const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/u.exec(text);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    for (const line of fm.split("\n")) {
      const m = /^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/u.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      const val = m[2].trim();
      if (key === "name") name = val.replace(/^["']|["']$/gu, "") || name;
      else if (key === "stage" || key === "stages") {
        const parsed = parseListValue(val).map((s) => s.toLowerCase()).filter((s) => VALID_STAGES.has(s));
        if (parsed.length > 0) stages = parsed;
      } else if (key === "globs" || key === "glob" || key === "paths") {
        globs = parseListValue(val);
      } else if (key === "priority") {
        const n = Number(val);
        if (Number.isFinite(n)) priority = n;
      }
    }
  }
  return { name, stages, globs, priority, body };
}
function matchesAnyGlob(files, globs) {
  if (!globs || globs.length === 0) return true;
  if (!files || files.length === 0) return false;
  const regexes = globs.map(globToRegex).filter(Boolean);
  return files.some((f) => {
    const norm = String(f || "").replace(/\\/gu, "/").replace(/^\.\//u, "");
    return regexes.some((re) => re.test(norm));
  });
}
function collectOverlayFiles(repoRoot, homeDir) {
  const candidates = [];
  const pushFromDir = (dir, scope, localOnly) => {
    if (!isNonSymlinkDir(dir)) return;
    let names;
    try {
      names = fs2.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const isLocal = name.endsWith(".local.md");
      if (localOnly && !isLocal) continue;
      if (!localOnly && isLocal) continue;
      const full = path2.join(dir, name);
      if (!isRegularNonSymlinkFile2(full)) continue;
      candidates.push({ scope, filePath: full, fallbackName: name.replace(/(?:\.local)?\.md$/u, "") });
    }
  };
  const userDir = path2.join(homeDir, ".craft_data", "overlays");
  pushFromDir(userDir, "user", false);
  if (repoRoot) {
    const repoOverlayDir = path2.join(path2.resolve(repoRoot), ".craft", "overlays");
    pushFromDir(repoOverlayDir, "team", false);
    pushFromDir(repoOverlayDir, "local", true);
  }
  return candidates;
}
function loadDomainOverlays(repoRoot, options = {}) {
  const stage = String(options.stage || "all").toLowerCase();
  const files = Array.isArray(options.files) ? options.files : [];
  const homeDir = options.homeDir ?? os2.homedir();
  const maxBytes = Math.max(256, Number(options.maxBytes ?? DEFAULT_OVERLAY_BUDGET_BYTES));
  const rawFiles = collectOverlayFiles(repoRoot, homeDir);
  const parsedList = [];
  const rejected = [];
  for (const item of rawFiles) {
    let content = "";
    try {
      content = fs2.readFileSync(item.filePath, "utf8");
    } catch {
      continue;
    }
    const doc = parseOverlayDocument(content, item.fallbackName);
    if (!doc.body) continue;
    if (UNSAFE_WEAKEN_RE.test(doc.body)) {
      rejected.push({ name: doc.name, scope: item.scope, path: item.filePath, reason: "attempts to weaken immutable core security/verify redlines" });
      continue;
    }
    const stageOk = stage === "all" || doc.stages.includes("all") || doc.stages.includes(stage);
    if (!stageOk) continue;
    if (!matchesAnyGlob(files, doc.globs)) continue;
    parsedList.push({ ...item, ...doc });
  }
  const scopeRank = { local: 0, team: 1, user: 2 };
  parsedList.sort((a, b) => scopeRank[a.scope] - scopeRank[b.scope] || a.priority - b.priority || a.name.localeCompare(b.name));
  const seenNames = /* @__PURE__ */ new Set();
  const active = [];
  const sections = [];
  let usedBytes = 0;
  let truncated = false;
  for (const ov of parsedList) {
    if (seenNames.has(ov.name)) continue;
    seenNames.add(ov.name);
    const block = `[overlay:${ov.scope}/${ov.name}]
${ov.body}
`;
    const blockBytes = Buffer.byteLength(block, "utf8");
    if (usedBytes + blockBytes > maxBytes) {
      const remaining = maxBytes - usedBytes;
      if (remaining > 48) {
        const sliced = Buffer.from(block, "utf8").subarray(0, remaining).toString("utf8").replace(/\uFFFD$/u, "");
        sections.push(sliced);
        active.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: true });
      }
      truncated = true;
      break;
    }
    sections.push(block);
    usedBytes += blockBytes;
    active.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: false });
  }
  return {
    text: sections.join("\n").trim(),
    active,
    rejected,
    truncated
  };
}

// craft-super-code/scripts/craft-worktree.mjs
var USAGE = [
  "Usage: craft-worktree <status|topology|resolve|register|cleanup|overlays> [options]",
  "  status   [--root DIR] [--json]",
  "  topology [--root DIR] [--json]",
  "  resolve  [--root DIR] [--type feature|bugfix|hotfix|refactor|docs] [--topic TEXT] [--branch NAME] [--json]",
  "  register --branch NAME [--path DIR] --topic TEXT [--type TYPE] [--root DIR] [--json]",
  "  cleanup  [--branch NAME] [--apply] [--force] [--root DIR] [--json]",
  "  overlays [--stage all|plan|implement|verify|review] [--files a,b] [--root DIR] [--json]"
].join("\n");
function runWorktreeCli(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    return { exitCode: 0, output: USAGE };
  }
  const cmd = argv[0];
  let root = process.cwd();
  let demandType = "feature";
  let topic = "";
  let branch = "";
  let wtPath = "";
  let stage = "all";
  let files = [];
  let apply = false;
  let force = false;
  let json = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = argv[++i] || process.cwd();
    else if (arg === "--type") demandType = argv[++i] || "feature";
    else if (arg === "--topic") topic = argv[++i] || "";
    else if (arg === "--branch") branch = argv[++i] || "";
    else if (arg === "--path") wtPath = argv[++i] || "";
    else if (arg === "--stage") stage = argv[++i] || "all";
    else if (arg === "--files") files = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--apply") apply = true;
    else if (arg === "--force") force = true;
    else if (arg === "--json") json = true;
    else return { exitCode: 2, output: `craft-worktree: unknown option ${arg}` };
  }
  if (cmd === "topology") {
    const cfg = loadGitTopologyConfig(root);
    return {
      exitCode: 0,
      output: json ? JSON.stringify(cfg, null, 2) : `TOPOLOGY | main=${cfg.mainBranch} | env=[${cfg.envBranches.join(",")}] | cleanup=${cfg.cleanupOnMainMerge} | sources=[${cfg.sources.join(",") || "defaults"}]`
    };
  }
  if (cmd === "status") {
    const state = listActiveWorktrees(root);
    if (json) return { exitCode: 0, output: JSON.stringify(state, null, 2) };
    const lines = [`WORKTREES | main=${state.config.mainBranch} | current=${state.currentBranch || "detached"} | count=${state.worktrees.length}`];
    for (const w of state.worktrees) {
      const flags = [
        w.isMainBranch ? "main" : null,
        w.isEnvBranch ? "env" : null,
        w.mergedToMain ? "merged_to_main" : null,
        w.cleanupEligible ? "cleanup_ready" : null,
        w.dirtyCount > 0 ? `${w.dirtyCount}_dirty` : "clean"
      ].filter(Boolean).join(",");
      lines.push(`  ${w.branch || "(detached)"} | ${w.path} | [${flags}]${w.topic ? ` | ${w.topic}` : ""}`);
    }
    return { exitCode: 0, output: lines.join("\n") };
  }
  if (cmd === "resolve") {
    const decision = resolveBranchDecision(root, { demandType, topic, branch });
    return {
      exitCode: 0,
      output: json ? JSON.stringify(decision, null, 2) : `DECISION | ${decision.action} | branch=${decision.branch} | path=${decision.worktreePath} | ${decision.reason}`
    };
  }
  if (cmd === "register") {
    if (!branch) return { exitCode: 2, output: "craft-worktree register requires --branch <NAME>" };
    const entry = registerWorktreeTopic(root, { branch, worktreePath: wtPath, topic, demandType });
    return {
      exitCode: 0,
      output: json ? JSON.stringify(entry, null, 2) : `REGISTERED | ${entry.branch} | ${entry.topic}`
    };
  }
  if (cmd === "cleanup") {
    const res = cleanupMergedWorktree(root, branch || void 0, { apply, force });
    return {
      exitCode: res.ok ? 0 : 1,
      output: json ? JSON.stringify(res, null, 2) : res.message
    };
  }
  if (cmd === "overlays") {
    const res = loadDomainOverlays(root, { stage, files });
    if (json) return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const lines = [`OVERLAYS | stage=${stage} | active=${res.active.length} | rejected=${res.rejected.length}`];
    for (const a of res.active) lines.push(`  ACTIVE | ${a.scope}/${a.name} | stages=[${a.stages.join(",")}] | globs=[${a.globs.join(",") || "*"}]`);
    for (const r of res.rejected) lines.push(`  REJECTED | ${r.scope}/${r.name} | ${r.reason}`);
    return { exitCode: 0, output: lines.join("\n") };
  }
  return { exitCode: 2, output: `craft-worktree: unknown subcommand ${cmd}
${USAGE}` };
}
var invokedDirectly = Boolean(process.argv[1]) && fs3.existsSync(process.argv[1]) && fs3.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path3.basename(process.argv[1]) === "craft-worktree.mjs";
if (invokedDirectly) {
  const result = runWorktreeCli();
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runWorktreeCli
};
