#!/usr/bin/env node

// craft-super-code/scripts/lib/continuity.mjs
import path2 from "node:path";
import fs2 from "node:fs";
import { randomUUID as randomUUID2 } from "node:crypto";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
var digest = (data) => createHash("sha256").update(data).digest("hex");
function git(root, ...args) {
  return execFileSync("git", ["--literal-pathspecs", "-C", root, ...args], {
    encoding: "utf8",
    timeout: 4e3,
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).replace(/\n$/u, "");
}
function directory(parent, name, create = true) {
  const dir = path.join(parent, name);
  if (create) fs.mkdirSync(dir, { recursive: true, mode: 448 });
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw Error("Unsafe storage directory");
  return dir;
}
function atomic(file, data) {
  const temp = `${file}.${randomUUID()}`;
  fs.writeFileSync(temp, data, { flag: "wx", mode: 384, flush: true });
  fs.renameSync(temp, file);
}
var forbidden = /(^|\/)(?:\.git|\.craft|\.scratch|\.super-code|\.env|\.ssh|\.aws|\.npmrc|\.netrc|\.pnpm-store|node_modules|dist|vendor|coverage|build|target|id_rsa|id_ed25519|credentials|secrets?)(?:[./_-]|$)|\.(?:pem|key|pfx|p12|jks|sqlite|db|log|lock)$|(?:pnpm-lock|package-lock)\./iu;
var allowed = /\.(?:[cm]?[jt]sx?|py|go|java|kt|rs|c|cpp|h|rb|php|swift|vue|css|scss|html|sql|sh|md|txt|json|yaml|yml|toml)$/iu;
var sensitive = (text2) => /-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token|authorization)["']?\s*[:=]\s*["']?[^\s]{4,}|Bearer\s+\S+|(?:gh[pousr]_|sk-|AKIA)[A-Za-z0-9_-]{12,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b/iu.test(text2);
function target(root, name) {
  if (!name || /[\\\u0000-\u001f\ufffd]/u.test(name) || forbidden.test(name) || path.isAbsolute(name) || name.split("/").some((part) => !part || part === "." || part === "..")) return null;
  let full = root;
  for (const part of name.split("/")) {
    full = path.join(full, part);
    if (fs.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  return full;
}
function checkedRead(dir, hash) {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw Error("Invalid snapshot digest");
  const file = path.join(dir, hash);
  if (!fs.lstatSync(file).isFile()) throw Error("Invalid snapshot file");
  const data = fs.readFileSync(file);
  if (digest(data) !== hash) throw Error("Corrupt snapshot");
  return data;
}
function capture(root, store, task) {
  const head = git(root, "rev-parse", "HEAD");
  const split = (raw) => raw.split("\0").filter(Boolean);
  const changed = () => `${git(root, "diff", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD", "--")}\0${git(root, "ls-files", "--others", "--exclude-standard", "-z")}`;
  const initial = changed();
  const names = [...new Set(split(initial))];
  const objects = directory(store, "objects");
  const rows = [];
  let bytes = 0;
  const pending = /* @__PURE__ */ new Map();
  const save = (data) => {
    const key = digest(data);
    pending.set(key, data);
    return key;
  };
  const ok = (data) => data.length <= 1024 * 1024 && !data.includes(0) && !sensitive(data.toString()) && Buffer.from(data.toString()).equals(data);
  if (names.length > 250 || git(root, "ls-files", "-u")) throw Error("Checkpoint blocked by bulk changes or unmerged index");
  const index = names.length ? git(root, "ls-files", "--stage", "-z", "--", ...names) : "";
  const byName = new Map(split(index).map((line) => [line.slice(line.indexOf("	") + 1), line.split(" ")]));
  for (const name of names) {
    const file = target(root, name);
    if (!file || !allowed.test(name)) continue;
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.size > 1024 * 1024 || stat.nlink > 1)) continue;
    const [mode, oid] = byName.get(name) ?? [];
    if (mode && !["100644", "100755"].includes(mode)) continue;
    const work = stat ? fs.readFileSync(file) : null;
    if (work && !ok(work)) continue;
    if (oid && Number(git(root, "cat-file", "-s", oid)) > 1024 * 1024) continue;
    const staged = oid ? execFileSync("git", ["-C", root, "cat-file", "blob", oid], { timeout: 2e3 }) : null;
    if (staged && !ok(staged)) continue;
    bytes += (work?.length ?? 0) + (staged?.length ?? 0);
    if (bytes > 12 * 1024 * 1024) throw Error("Checkpoint exceeds 12 MiB");
    rows.push({ name, mode, index: staged && save(staged), work: work && save(work), executable: Boolean(stat?.mode & 73) });
  }
  if (head !== git(root, "rev-parse", "HEAD") || initial !== changed() || names.length && index !== git(root, "ls-files", "--stage", "-z", "--", ...names)) throw Error("Workspace changed during checkpoint");
  for (const row of rows) {
    const file = target(root, row.name);
    if (!file || (row.work ? digest(fs.readFileSync(file)) !== row.work : fs.existsSync(file))) throw Error("Workspace changed during checkpoint");
  }
  const skipped = names.length - rows.length;
  const id = save(Buffer.from(JSON.stringify({ taskId: task.taskId, head, rows, skipped })));
  for (const [key, data] of pending) {
    const file = path.join(objects, key);
    if (fs.existsSync(file)) checkedRead(objects, key);
    else atomic(file, data);
  }
  git(root, "update-ref", `refs/craft/checkpoints/${id}`, head);
  return { id, head, skipped, files: rows.length, at: (/* @__PURE__ */ new Date()).toISOString() };
}

// craft-super-code/scripts/lib/continuity.mjs
var now = () => (/* @__PURE__ */ new Date()).toISOString();
var text = (value) => sensitive(String(value)) ? "[redacted]" : String(value || "").replace(/[\r\n\x00-\x1f]+/gu, " ").trim().slice(0, 320);
var active = (tasks, branch) => tasks.find((t) => t.branch === branch && !t.archivedAt);
var ownerKey = (owner) => owner ? digest(String(owner)).slice(0, 24) : null;
var occupied = (task, owner) => task?.lease && Date.parse(task.lease.until) > Date.now() && task.lease.key !== ownerKey(owner);
var branchOf = (root) => git(root, "branch", "--show-current");
var common = (root) => fs2.realpathSync(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"));
var storePath = (root, write) => directory(common(root), "craft", write);
function load(dir) {
  const file = path2.join(dir, "worktrees.json");
  const stat = fs2.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile()) throw Error("Unsafe registry");
  const data = JSON.parse(fs2.readFileSync(file, "utf8"));
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw Error("Unsupported registry");
  return data.tasks;
}
function transaction(root, fn) {
  const dir = storePath(root, true);
  const lock = path2.join(dir, "writer.lock");
  fs2.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 384 });
  try {
    const tasks = load(dir);
    const save = () => atomic(path2.join(dir, "worktrees.json"), JSON.stringify({ version: 1, tasks }));
    const value = fn(tasks, dir, save);
    save();
    return value;
  } finally {
    fs2.unlinkSync(lock);
  }
}
function event(task, kind) {
  task.updatedAt = now();
  task.events.push({
    kind,
    at: task.updatedAt,
    head: task.head,
    point: task.snapshot?.id,
    verification: task.verification,
    review: task.review,
    progress: task.progress,
    next: task.next
  });
}
function fresh(root, branch, worktreePath, opts) {
  const head = git(root, "rev-parse", "--verify", `refs/heads/${branch}`);
  const taskId = `task-${randomUUID2().slice(0, 12)}`;
  return {
    taskId,
    branch,
    worktreePath,
    topic: text(opts.topic || branch),
    demandType: opts.demandType || "feature",
    baseSha: head,
    head,
    createdAt: now(),
    events: [],
    points: [],
    decisions: [],
    contextIds: []
  };
}
function update(task, opts) {
  if (occupied(task, opts.owner)) throw Error(`Task occupied by another session until ${task.lease.until}`);
  if (opts.owner) task.lease = { key: ownerKey(opts.owner), host: text(opts.host || "cli"), until: new Date(Date.now() + 30 * 60 * 1e3).toISOString() };
  for (const key of ["progress", "next", "ticket", "topic"]) if (opts[key]) task[key] = text(opts[key]);
  if (opts.decision && !task.decisions.includes(text(opts.decision))) task.decisions.push(text(opts.decision));
  if (opts.context) task.contextIds = [.../* @__PURE__ */ new Set([...task.contextIds, ...opts.context.split(",").filter((id) => /^[\w-]{1,80}$/u.test(id))])];
}
function verifyPath(root, task) {
  const wt = task.worktreePath;
  if (!wt || !fs2.existsSync(wt) || common(root) !== common(wt) || branchOf(wt) !== task.branch || fs2.realpathSync(wt) !== fs2.realpathSync(git(wt, "rev-parse", "--show-toplevel"))) throw Error("Worktree missing or branch changed; use doctor");
  return wt;
}
function observe(root, task) {
  const wt = verifyPath(root, task);
  task.head = git(wt, "rev-parse", "HEAD");
  task.lastCommitAt = git(wt, "log", "-1", "--format=%cI");
  task.dirtyCount = git(wt, "status", "--porcelain", "--untracked-files=all", "-z").split("\0").filter(Boolean).length;
  const read = (name) => {
    const file = path2.join(wt, ".craft", "tmp", `${name}.json`);
    try {
      if (fs2.realpathSync(file) !== path2.join(fs2.realpathSync(wt), ".craft", "tmp", `${name}.json`) || fs2.statSync(file).size > 512 * 1024) return {};
      return JSON.parse(fs2.readFileSync(file, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const gate = read("task-gate");
  if (gate.taskId && gate.branch === task.branch) {
    task.gateId = text(gate.taskId);
    task.delivery = text(gate.deliveryStatus);
    const state = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}$/u.test(gate.taskId) ? read(`tasks/${gate.taskId}/state`) : {};
    if (!task.progress) task.progress = text(state.planSummary);
    if (!task.next && Array.isArray(state.acceptanceItems)) task.next = text(state.acceptanceItems.join(", "));
    const verify = read("verify-last");
    const review = read("review-last");
    if (verify.taskId === gate.taskId && verify.planHash === gate.planHash) {
      task.verification = verify.ok === true ? "pass" : "fail";
      task.verifiedAt = text(verify.at);
    }
    if (review.taskId === gate.taskId && review.planHash === gate.planHash) task.review = text(review.verdict);
  }
  return wt;
}
function checkpoint(root, dir, task, kind) {
  const wt = observe(root, task);
  if (kind === "switch" && process.env.SC_SNAPSHOT === "off") {
    event(task, kind);
    return;
  }
  const point = capture(wt, dir, task);
  task.snapshot = point;
  if (!task.points.some((p) => p.id === point.id)) task.points.push(point);
  event(task, kind);
}
function ownerFor(input, env = process.env) {
  return env.SC_SESSION_ID || input?.session_id || input?.sessionId || input?.conversationId;
}
function hookTask(root, input, kind, env = process.env, protectedBranches = ["main", "master", "pre", "test", "release"]) {
  if (env.SC_CONTINUITY === "off" || !fs2.existsSync(path2.join(root, ".git"))) return;
  const branch = branchOf(root);
  if (!branch || protectedBranches.includes(branch) || branch.startsWith("release/")) return;
  const owner = ownerFor(input, env);
  return transaction(root, (tasks, dir) => {
    const task = active(tasks, branch) ?? fresh(root, branch, fs2.realpathSync(root), {});
    if (task.worktreePath !== fs2.realpathSync(root)) {
      if (fs2.existsSync(task.worktreePath)) throw Error("Worktree path changed; check doctor");
      task.worktreePath = fs2.realpathSync(root);
    }
    const host = env.CODEX_HOME ? "codex" : "cli";
    update(task, { owner, host: input?.hookEventName ? "antigravity" : host });
    if (kind === "open" || env.SC_SNAPSHOT === "off") {
      observe(root, task);
      event(task, kind);
    } else checkpoint(root, dir, task, kind);
    if (!tasks.includes(task)) tasks.push(task);
    return task;
  });
}

// craft-super-code/hooks/pre-compact.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process2 from "node:process";
var HERE = dirname(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = resolve(HERE, "..");
function log(message) {
  try {
    writeSync(2, `[super-code pre-compact] ${message}
`);
  } catch {
  }
}
function emit(payload) {
  try {
    writeSync(1, `${JSON.stringify(payload)}
`);
  } catch {
  }
}
async function readInput(argv) {
  const arg = (argv[2] || "").trim();
  if (arg) {
    try {
      if (arg.startsWith("{")) return JSON.parse(arg);
      if (existsSync(arg)) return JSON.parse(readFileSync(arg, "utf8"));
    } catch {
    }
  }
  if (process2.stdin.isTTY) return {};
  let data = "";
  for await (const chunk of process2.stdin) data += chunk;
  try {
    return JSON.parse(data.trim() || "{}");
  } catch {
    return {};
  }
}
function hasFreshHandoff(root) {
  try {
    const indexPath = resolve(root, ".super-code", "handoff-index.json");
    if (!existsSync(indexPath)) return false;
    const index = JSON.parse(readFileSync(indexPath, "utf8"));
    if (!index || index.status !== "active" || !index.path) return false;
    if (!existsSync(resolve(root, index.path))) return false;
    const generated = Date.parse(index.generated_at || "");
    return Number.isFinite(generated) && Date.now() - generated < 24 * 60 * 60 * 1e3;
  } catch {
    return false;
  }
}
async function main() {
  const input = await readInput(process2.argv);
  const root = resolve(input.cwd || process2.cwd());
  try {
    hookTask(root, input, "compact");
  } catch (error) {
    log("Checkpoint failed: " + error.message);
  }
  if (hasFreshHandoff(root)) {
    log(`${root}: \u5DF2\u6709\u65B0\u9C9C\u4EA4\u63A5\uFF0C\u8DF3\u8FC7`);
    emit({ continue: true });
    return;
  }
  const script = resolve(PLUGIN_ROOT, "scripts", "handoff.mjs");
  if (!existsSync(script)) {
    emit({ continue: true });
    return;
  }
  const result = spawnSync(process2.execPath, [script, "generate", "--root", root, "--reason", "compact", "--json"], {
    encoding: "utf8",
    timeout: 1e4,
    windowsHide: true,
    cwd: root
  });
  if (result.status === 0) {
    log(`\u5DF2\u751F\u6210\u4EA4\u63A5\u6E05\u5355\uFF08\u538B\u7F29\u524D\uFF09`);
    emit({
      continue: true,
      systemMessage: "Super Code: \u538B\u7F29\u524D\u5DF2\u751F\u6210\u4EA4\u63A5\u6E05\u5355 .scratch/super-code-handoff/handoff.md\u3002\u538B\u7F29\u540E\u5148\u8BFB\u5B83\u518D\u7EE7\u7EED\uFF0C\u4E0D\u8981\u4ECE\u96F6\u91CD\u505A\u3002"
    });
  } else {
    log(`\u751F\u6210\u4EA4\u63A5\u5931\u8D25\uFF08fail-open\uFF09\uFF1A${(result.stderr || "").slice(0, 200)}`);
    emit({ continue: true });
  }
}
main().catch((error) => {
  log(`hook \u9519\u8BEF\uFF0Cfail-open\uFF1A${error && error.message ? error.message : error}`);
  emit({ continue: true });
});
