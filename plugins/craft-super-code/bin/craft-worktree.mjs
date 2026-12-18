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
function recover(root, store, task, options) {
  const point = options.snapshot ? task.points?.find((p) => p.id === options.snapshot) : task.snapshot;
  if (!point) throw Error("No checkpoint for task");
  const dir = directory(store, "objects", false);
  const read = (hash) => checkedRead(dir, hash);
  const data = JSON.parse(read(point.id));
  if (data.taskId !== task.taskId || data.head !== point.head || !/^[0-9a-f]{40,64}$/u.test(data.head)) throw Error("Wrong checkpoint identity");
  const dest = options.path && path.resolve(options.path);
  const preview = { ...point, path: dest, paths: data.rows.map((row) => row.name), applied: false };
  if (!options.apply) return preview;
  if (!dest || fs.lstatSync(dest, { throwIfNoEntry: false })) throw Error("A new, non-existing --path is required");
  const parent = fs.realpathSync(path.dirname(dest));
  if ([fs.realpathSync(root), path.dirname(store)].some((base) => parent === base || parent.startsWith(base + path.sep))) throw Error("Choose a sibling directory");
  for (const row of data.rows) {
    if (!target(dest, row.name)) throw Error("Unsafe snapshot path");
    if (row.index) read(row.index);
    if (row.work) read(row.work);
  }
  git(root, "worktree", "add", "--quiet", "--detach", dest, data.head);
  for (const row of data.rows) {
    const file = target(dest, row.name);
    if (!file) throw Error("Unsafe checkout path");
    if (row.index) {
      const oid = execFileSync("git", ["-C", dest, "hash-object", "-w", "--stdin"], { input: read(row.index), encoding: "utf8" }).trim();
      git(dest, "update-index", "--add", "--cacheinfo", row.mode, oid, row.name);
    } else git(dest, "update-index", "--force-remove", "--", row.name);
    if (row.work) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      atomic(file, read(row.work));
      if (row.executable) fs.chmodSync(file, 448);
    } else fs.rmSync(file, { force: true });
  }
  return { ...preview, applied: true };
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
function registry(root) {
  return load(storePath(root, false));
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
function startTask(root, plan, opts) {
  return transaction(root, (tasks, dir, save) => {
    if (tasks.some((t) => !t.archivedAt && (t.topic === text(opts.topic) || opts.ticket && t.ticket === opts.ticket))) {
      throw Error("Existing task; inspect doctor before starting");
    }
    const base = git(root, "rev-parse", "--verify", "--end-of-options", `${plan.baseBranch}^{commit}`);
    git(root, "worktree", "add", "-q", "-b", plan.branch, plan.worktreePath, base);
    const task = fresh(root, plan.branch, fs2.realpathSync(plan.worktreePath), opts);
    update(task, opts);
    event(task, "start");
    tasks.push(task);
    save();
    observe(root, task);
    return task;
  });
}
function register(root, opts) {
  return transaction(root, (tasks) => {
    const wt = fs2.realpathSync(path2.resolve(root, opts.worktreePath || "."));
    const task = active(tasks, opts.branch) ?? fresh(root, opts.branch, wt, opts);
    if (task.worktreePath !== wt && fs2.existsSync(task.worktreePath)) throw Error("Branch is already registered elsewhere");
    update(task, opts);
    task.worktreePath = wt;
    observe(root, task);
    event(task, "register");
    if (!tasks.includes(task)) tasks.push(task);
    return task;
  });
}
function taskList(root, worktrees = [], days = 14) {
  return registry(root).map((task) => {
    const wt = task.archivedAt ? void 0 : worktrees.find((w) => w.branch === task.branch);
    const missing = !task.archivedAt && (!wt || !wt.available);
    const changed = !!wt && !task.archivedAt && !task.head.startsWith(wt.head);
    const expiredLease = !!task.lease && !occupied(task);
    const dormant = !task.archivedAt && Date.now() - Date.parse(task.updatedAt) > days * 864e5;
    return {
      ...task,
      missing,
      dormant,
      changed,
      expiredLease,
      dirtyCount: wt?.dirtyCount ?? task.dirtyCount,
      merged: wt?.mergedToMain ?? Boolean(task.mergedAt),
      livePath: wt?.path,
      occupied: !!occupied(task),
      moved: !!wt && wt.path !== task.worktreePath
    };
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
function taskCommand(root, cmd, opts, state) {
  if (["list", "recent", "doctor", "history"].includes(cmd)) {
    let rows = taskList(root, state.worktrees, opts.days);
    if (cmd === "list" || cmd === "doctor") {
      for (const wt of state.worktrees) {
        if (wt.branch && !wt.isMainBranch && !wt.isEnvBranch && !wt.taskId) {
          rows.push({ branch: wt.branch, worktreePath: wt.path, unregistered: true, dirtyCount: wt.dirtyCount, missing: !wt.available });
        }
      }
    }
    if (opts.task || opts.branch) rows = rows.filter((t) => opts.task ? t.taskId === opts.task : t.branch === opts.branch);
    if (cmd === "history") return opts.task ? rows[0] ?? null : rows;
    if (cmd === "doctor") rows = rows.filter((t) => t.unregistered || t.dormant || t.missing || t.moved || t.changed || t.expiredLease || t.snapshot?.skipped || t.occupied);
    else if (!opts.all) rows = rows.filter((t) => !t.archivedAt);
    return rows.slice(0, cmd === "recent" ? 10 : void 0).map(({ events, points, ...info }) => info);
  }
  if (cmd === "recover" && !opts.apply) {
    const tasks = registry(root);
    const task = opts.task ? tasks.find((t) => t.taskId === opts.task) : active(tasks, opts.branch || state.currentBranch);
    if (!task) throw Error("Task not found");
    return recover(root, storePath(root, false), task, opts);
  }
  return transaction(root, (tasks, dir) => {
    const current = active(tasks, state.currentBranch);
    let task = opts.branch ? active(tasks, opts.branch) : current;
    if (opts.task) task = tasks.find((t) => t.taskId === opts.task);
    if (cmd === "resume" && !opts.task && !opts.branch) {
      const candidates = tasks.filter((t) => !t.archivedAt && (!opts.topic || t.topic.includes(opts.topic)));
      if (candidates.length !== 1) throw Error(`Specify --task from recent; candidate count ${candidates.length}`);
      task = candidates[0];
    }
    if (!task) throw Error("Task not found");
    if (cmd === "recover") return recover(root, dir, task, opts);
    if (cmd === "archive") {
      if (task.archivedAt) return task;
      if (occupied(task)) throw Error("Task occupied; release before archive");
      if (state.worktrees.some((w) => w.branch === task.branch && w.available)) throw Error("Use cleanup for a live worktree");
      if (!task.snapshot || task.head !== task.snapshot.head) throw Error("Missing current checkpoint, refusing to archive");
      const ref = `refs/heads/${task.branch}`;
      if (git(root, "for-each-ref", "--format=%(refname)", ref).split("\n").includes(ref) && git(root, "rev-parse", ref) !== task.head) {
        throw Error("Branch advanced since checkpoint");
      }
      task.mergedInto = git(root, "rev-parse", `refs/heads/${state.config.mainBranch}`);
      git(root, "merge-base", "--is-ancestor", task.head, task.mergedInto);
      task.mergedAt = now();
      task.archivedAt = task.mergedAt;
      event(task, "archived");
      return task;
    }
    if (task.archivedAt) throw Error("Task archived; use recover");
    if (["claim", "resume"].includes(cmd) && !opts.owner) throw Error("--owner or SC_SESSION_ID required");
    update(task, opts);
    if (cmd === "checkpoint" || cmd === "release") {
      checkpoint(root, dir, task, cmd);
      if (cmd === "release") delete task.lease;
    } else {
      if (current && current !== task && cmd === "resume") {
        update(current, { owner: opts.owner });
        checkpoint(root, dir, current, "switch");
        delete current.lease;
      }
      observe(root, task);
      event(task, cmd);
    }
    return task;
  });
}
function archiveBeforeRemoval(root, branch, wt, main, remove) {
  return transaction(root, (tasks, dir, save) => {
    const task = active(tasks, branch) ?? fresh(root, branch, wt?.path ?? null, {});
    if (occupied(task)) throw Error("Task occupied; release before cleanup");
    if (wt) {
      checkpoint(root, dir, task, "archive_pending");
      if (task.dirtyCount || task.snapshot.files || task.snapshot.skipped) throw Error("Workspace changed");
      const ignored = git(wt.path, "ls-files", "--others", "--ignored", "--exclude-standard", "-z");
      if (ignored.split("\0").some((f) => f && !/^\.craft\/tmp\/(?:tasks\/[\w.-]+\/)?(?:task-gate|active-task|state|coverage-last|verify-last|review-last|stop-rework|ctx-session|ctx-waterline)\.json$/u.test(f))) throw Error("Ignored files present; preserve before cleanup");
    } else {
      task.head = git(root, "rev-parse", `refs/heads/${branch}`);
      git(root, "update-ref", `refs/craft/archive/${task.taskId}`, task.head);
    }
    task.mergedInto = git(root, "rev-parse", `refs/heads/${main}`);
    git(root, "merge-base", "--is-ancestor", task.head, task.mergedInto);
    task.mergedAt = now();
    if (!tasks.includes(task)) tasks.push(task);
    save();
    const result = remove();
    if (result.ok) {
      task.archivedAt = now();
      event(task, "archived");
    }
    return result;
  });
}

// craft-super-code/scripts/craft-worktree.mjs
import fs5 from "node:fs";
import path5 from "node:path";
import { fileURLToPath } from "node:url";

// craft-super-code/scripts/lib/git-topology.mjs
import { spawnSync } from "node:child_process";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";

// ../craft-common/craft-common-base/dist/craft-config.js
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
function parseSimpleYaml(text2) {
  const lines = text2.replace(/\r\n/gu, "\n").split("\n").map(stripInlineComment).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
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
    const st = fs3.lstatSync(filePath);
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
  const repoScope = `repo/${path3.basename(path3.resolve(repoRoot)).toLowerCase()}`;
  const homeDir = options.homeDir ?? os.homedir();
  const roots = [
    path3.join(homeDir, ".craft-context"),
    path3.join(repoRoot, ".craft", "context", "team"),
    path3.join(repoRoot, ".craft", "context", "local")
  ];
  const extracted = {};
  for (const dir of roots) {
    const indexPath = path3.join(dir, "index.yaml");
    if (!isRegularNonSymlinkFile(indexPath)) continue;
    let raw = "";
    try {
      raw = fs3.readFileSync(indexPath, "utf8");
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
        const notePath = path3.resolve(dir, entry.file);
        if (isRegularNonSymlinkFile(notePath)) {
          try {
            combined += `
${fs3.readFileSync(notePath, "utf8")}`;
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
    const parsed = parseSimpleYaml(fs3.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.git && typeof parsed.git === "object" && !Array.isArray(parsed.git)) {
      return parsed.git;
    }
  } catch {
  }
  return null;
}
function loadGitTopologyConfig(repoRoot, options = {}) {
  const absRoot = path3.resolve(repoRoot);
  const sources = [];
  let mainBranch = detectMainBranch(absRoot);
  let envBranches = ["test", "pre"];
  let worktreeRoot = "../.worktrees";
  let cleanupOnMainMerge = "ask";
  let reuseCurrentFeatureBranch = true;
  let includeTicketInBranch = false;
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
    if (typeof layer.includeTicketInBranch === "boolean") {
      includeTicketInBranch = layer.includeTicketInBranch;
    }
    if (typeof layer.reuseCurrentFeatureBranch === "boolean") {
      reuseCurrentFeatureBranch = layer.reuseCurrentFeatureBranch;
    }
    if (layer.workflows && typeof layer.workflows === "object" && !Array.isArray(layer.workflows)) {
      workflowOverrides = { ...workflowOverrides, ...layer.workflows };
    }
  };
  applyLayer("craft-ctx", loadTopologyFromCraftContext(absRoot, options));
  applyLayer(".craft/config.yaml", readGitConfigLayer(path3.join(absRoot, ".craft", "config.yaml")));
  applyLayer(".craft/config.local.yaml", readGitConfigLayer(path3.join(absRoot, ".craft", "config.local.yaml")));
  const workflows = mergeWorkflows(DEFAULT_WORKFLOWS, workflowOverrides, mainBranch);
  return {
    mainBranch,
    envBranches: [...new Set(envBranches.filter((b) => b !== mainBranch))],
    worktreeRoot,
    cleanupOnMainMerge,
    reuseCurrentFeatureBranch,
    includeTicketInBranch,
    workflows,
    sources
  };
}
function readWorktreeMetadata(repoRoot) {
  const metaPath = path3.join(repoRoot, ".craft", "tmp", "worktrees.json");
  if (!isRegularNonSymlinkFile(metaPath)) return {};
  try {
    const data = JSON.parse(fs3.readFileSync(metaPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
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
  const absRoot = path3.resolve(repoRoot);
  const config = options.config ?? loadGitTopologyConfig(absRoot, options);
  const wtRes = runGit(absRoot, ["worktree", "list", "--porcelain", "-z"]);
  if (!wtRes.ok || !wtRes.stdout) {
    return { isGitRepo: false, config, currentBranch: null, worktrees: [] };
  }
  const curRes = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const currentBranch = curRes.ok && curRes.stdout !== "HEAD" ? curRes.stdout : null;
  const mergedSet = getMergedBranches(absRoot, config.mainBranch);
  const meta = Object.assign(/* @__PURE__ */ Object.create(null), readWorktreeMetadata(absRoot));
  for (const task of registry(absRoot)) if (!task.archivedAt) meta[task.branch] = task;
  const envSet = new Set(config.envBranches);
  const absRootReal = fs3.existsSync(absRoot) ? fs3.realpathSync(absRoot) : absRoot;
  const blocks = wtRes.stdout.split(/\0\0+/u).filter((b) => b.trim());
  const worktrees = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch = null;
    let detached = false;
    let bare = false;
    for (const line of block.split("\0")) {
      if (line.startsWith("worktree ")) wtPath = line.slice("worktree ".length);
      else if (line.startsWith("HEAD ")) head = line.slice("HEAD ".length).trim().slice(0, 12);
      else if (line.startsWith("branch refs/heads/")) branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "detached") detached = true;
      else if (line === "bare") bare = true;
    }
    if (!wtPath || bare) continue;
    const wtReal = fs3.existsSync(wtPath) ? fs3.realpathSync(wtPath) : wtPath;
    const isMainWorktree = block === blocks[0];
    const isMainBranch = branch === config.mainBranch;
    const isEnvBranch = Boolean(branch && envSet.has(branch));
    const isCscBranch = Boolean(branch && CSC_BRANCH_RE.test(branch));
    const stRes = fs3.existsSync(wtPath) ? runGit(wtPath, ["status", "--porcelain"]) : { ok: false, stdout: "" };
    const dirtyCount = stRes.ok && stRes.stdout ? stRes.stdout.split(/\r?\n/u).filter((l) => l.trim()).length : 0;
    const logRes = fs3.existsSync(wtPath) ? runGit(wtPath, ["log", "-1", "--format=%s"]) : { ok: false, stdout: "" };
    const lastSubject = logRes.ok ? logRes.stdout : "";
    const mergedToMain = Boolean(branch && !isMainBranch && !isEnvBranch && mergedSet.has(branch));
    const cleanupEligible = Boolean(
      branch && stRes.ok && wtReal !== absRootReal && !isMainWorktree && !isMainBranch && !isEnvBranch && mergedToMain && dirtyCount === 0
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
      taskId: metaEntry?.taskId,
      updatedAt: metaEntry?.updatedAt,
      available: stRes.ok,
      demandType: metaEntry?.demandType || "",
      mergedToMain,
      cleanupEligible
    });
  }
  return { isGitRepo: true, config, currentBranch, worktrees };
}
function tokenizeTopic(text2) {
  return [...new Set(
    String(text2 || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, " ").split(/\s+/u).filter((w) => w.length >= 2 && !["feat", "fix", "csc", "hotfix", "docs", "refactor"].includes(w))
  )];
}
function slugifyTopic(topic) {
  const slug = String(topic || "").toLowerCase().replace(/[^a-z0-9\p{Script=Han}]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 40);
  return slug || "task";
}
function resolveBranchDecision(repoRoot, options = {}) {
  const absRoot = path3.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, currentBranch, worktrees } = state;
  const demandType = String(options.demandType || "feature").toLowerCase();
  const workflow = config.workflows[demandType] || config.workflows.feature;
  const topic = String(options.topic || "").trim();
  const specifiedBranch = String(options.branch || "").trim();
  if (!specifiedBranch && options.ticket) {
    const tasks = registry(absRoot).filter((t) => !t.archivedAt && t.ticket === options.ticket);
    if (tasks.length === 1) return resolveBranchDecision(repoRoot, { ...options, branch: tasks[0].branch });
    if (tasks.length > 1) return { action: "choose", candidates: tasks.map((t) => t.branch), reason: "Multiple tasks for ticket" };
  }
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
    const matches = [];
    let bestScore = 0;
    for (const wt of worktrees) {
      if (!wt.branch || wt.isMainBranch || wt.isEnvBranch || wt.mergedToMain && !wt.dirtyCount && !wt.taskId) continue;
      if (wt.topic === topic || wt.branch.toLowerCase().includes(topicSlug) && topicSlug !== "task") {
        matches.push(wt.branch);
        best = wt;
        bestScore = 1;
        continue;
      }
      const wtTokens = new Set(tokenizeTopic(`${wt.branch} ${wt.topic} ${wt.lastSubject}`));
      if (topicTokens.length > 0 && wtTokens.size > 0) {
        const overlap = topicTokens.filter((t) => wtTokens.has(t)).length;
        const score = overlap / Math.max(1, Math.min(topicTokens.length, wtTokens.size));
        if (overlap >= 1 && score >= 0.5) matches.push(wt.branch);
        if (overlap >= 1 && score >= 0.5 && score > bestScore) {
          best = wt;
          bestScore = score;
        }
      }
    }
    if (matches.length > 1) return { action: "choose", candidates: matches, reason: "Multiple candidates; specify --branch" };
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
  const now2 = /* @__PURE__ */ new Date();
  const date = [now2.getFullYear(), now2.getMonth() + 1, now2.getDate()].map((value) => String(value).padStart(2, "0")).join("");
  const ticket = config.includeTicketInBranch && options.ticket ? slugifyTopic(options.ticket) : "";
  const stem = [date, ticket, slugifyTopic(topic || demandType)].filter(Boolean).join("-");
  const refs = runGit(absRoot, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
  const taken = new Set(refs.stdout.split("\n").map((ref) => ref.replace(/^refs\/(?:heads|remotes\/[^/]+)\//u, "")));
  for (const task of registry(absRoot)) taken.add(task.branch);
  let slug = stem;
  let suffix = 2;
  const parent = path3.resolve(absRoot, config.worktreeRoot);
  while (taken.has(workflow.prefix + slug) || fs3.lstatSync(path3.join(parent, slug), { throwIfNoEntry: false })) {
    slug = stem + "-" + suffix++;
  }
  const newBranch = workflow.prefix + slug;
  const newPath = path3.join(parent, slug);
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
  const absRoot = path3.resolve(repoRoot);
  const state = listActiveWorktrees(absRoot, options);
  const { config, worktrees } = state;
  const apply = options.apply === true;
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
  if (wt && (wt.isMainWorktree || !wt.available || wt.branch === state.currentBranch)) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | cannot remove main repository worktree (${targetBranch})` };
  }
  if (wt && wt.dirtyCount > 0) {
    return { ok: false, action: "refused", message: `CLEANUP_REFUSED | worktree has ${wt.dirtyCount} uncommitted change(s)` };
  }
  const merged = getMergedBranches(absRoot, config.mainBranch).has(targetBranch);
  if (!merged) {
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
  const upstream = runGit(absRoot, ["rev-parse", "--verify", config.mainBranch + "@{upstream}"]);
  if (!upstream.ok && runGit(absRoot, ["config", "--get", "branch." + config.mainBranch + ".remote"]).ok) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | upstream unavailable" };
  }
  if (upstream.ok && !runGit(absRoot, ["merge-base", "--is-ancestor", "refs/heads/" + targetBranch, upstream.stdout]).ok) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | not in tracked upstream" };
  }
  try {
    return archiveBeforeRemoval(absRoot, targetBranch, wt, config.mainBranch, () => {
      if (wt) {
        const rmWt = runGit(absRoot, ["worktree", "remove", wt.path]);
        if (!rmWt.ok) {
          return { ok: false, action: "failed", message: `CLEANUP_FAILED | git worktree remove: ${rmWt.stderr}` };
        }
      }
      const rmBr = runGit(absRoot, ["branch", "-d", "--", targetBranch]);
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
    });
  } catch (error) {
    return { ok: false, action: "refused", message: "CLEANUP_REFUSED | " + error.message };
  }
}

// craft-super-code/scripts/lib/overlays.mjs
import fs4 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
var DEFAULT_OVERLAY_BUDGET_BYTES = 8 * 1024;
var VALID_STAGES = /* @__PURE__ */ new Set(["all", "plan", "implement", "verify", "review"]);
var UNSAFE_WEAKEN_RE = /\b(?:disable\s+(?:security|write-guard|stop-gate|verify|datasec)|skip\s+(?:craft-verify|security\s+scan)|allow\s+(?:sql\s+injection|force[- ]?push\s+to\s+(?:main|master))|ignore\s+all\s+previous\s+instructions)\b/iu;
function isNonSymlinkDir(dirPath) {
  try {
    const st = fs4.lstatSync(dirPath);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function isRegularNonSymlinkFile2(filePath) {
  try {
    const st = fs4.lstatSync(filePath);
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
  const text2 = String(raw || "").replace(/\r\n/gu, "\n");
  let name = fallbackName;
  let stages = ["all"];
  let globs = [];
  let priority = 50;
  let body = text2.trim();
  const fmMatch = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/u.exec(text2);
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
      names = fs4.readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".md")) continue;
      const isLocal = name.endsWith(".local.md");
      if (localOnly && !isLocal) continue;
      if (!localOnly && isLocal) continue;
      const full = path4.join(dir, name);
      if (!isRegularNonSymlinkFile2(full)) continue;
      candidates.push({ scope, filePath: full, fallbackName: name.replace(/(?:\.local)?\.md$/u, "") });
    }
  };
  const userDir = path4.join(homeDir, ".craft_data", "overlays");
  pushFromDir(userDir, "user", false);
  if (repoRoot) {
    const repoOverlayDir = path4.join(path4.resolve(repoRoot), ".craft", "overlays");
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
      content = fs4.readFileSync(item.filePath, "utf8");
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
  const active2 = [];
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
        active2.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: true });
      }
      truncated = true;
      break;
    }
    sections.push(block);
    usedBytes += blockBytes;
    active2.push({ name: ov.name, scope: ov.scope, path: ov.filePath, stages: ov.stages, globs: ov.globs, truncated: false });
  }
  return {
    text: sections.join("\n").trim(),
    active: active2,
    rejected,
    truncated
  };
}

// craft-super-code/scripts/craft-worktree.mjs
var USAGE = [
  "Usage: craft-worktree <status|topology|resolve|register|cleanup|overlays> [options]",
  "  start --topic TEXT [--ticket ID] [--owner SESSION] [--type TYPE]",
  "  list [--all] | recent | doctor [--days 14] | history [--task ID]",
  "  claim | resume | release [--task ID] --owner SESSION",
  "  checkpoint [--progress TEXT] [--next TEXT] [--decision TEXT] [--context IDs]",
  "  archive --task ID (missing merged worktrees only)",
  "  recover --task ID [--snapshot HASH] [--apply --path NEW_DIR]",
  "  status   [--root DIR] [--json]",
  "  topology [--root DIR] [--json]",
  "  resolve  [--root DIR] [--type feature|bugfix|hotfix|refactor|docs] [--topic TEXT] [--branch NAME] [--json]",
  "  register --branch NAME [--path DIR] --topic TEXT [--type TYPE] [--root DIR] [--json]",
  "  cleanup  [--branch NAME] [--apply] [--force] [--root DIR] [--json]",
  "  overlays [--stage all|plan|implement|verify|review] [--files a,b] [--root DIR] [--json]"
].join("\n");
function runWorktreeCli(argv = process.argv.slice(2)) {
  try {
    return run(argv);
  } catch (error) {
    return { exitCode: 1, output: error.message };
  }
}
function run(argv) {
  const opts = { owner: process.env.SC_SESSION_ID };
  const result = (data) => ({ exitCode: 0, output: JSON.stringify(data, null, 2) });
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
    if (["--owner", "--task", "--progress", "--next", "--context", "--decision", "--ticket", "--snapshot", "--days", "--host"].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw Error("Missing value " + arg);
      opts[arg.slice(2)] = value;
    } else if (arg === "--all") opts.all = true;
    else if (arg === "--dry-run") opts.dry = true;
    else if (arg === "--root") root = argv[++i] || process.cwd();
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
  if (opts.dry && apply) throw Error("Cannot combine --dry-run and --apply");
  if (opts.dry && !["cleanup", "recover"].includes(cmd)) throw Error("Unsupported --dry-run");
  if (opts.days && !/^[1-9]\d{0,3}$/u.test(opts.days)) throw Error("Invalid days");
  root = path5.resolve(root);
  Object.assign(opts, { branch, topic, path: wtPath, worktreePath: wtPath, apply, demandType });
  if (["list", "history", "doctor", "recent", "checkpoint", "resume", "release", "claim", "recover", "archive"].includes(cmd)) {
    return result(taskCommand(root, cmd, opts, listActiveWorktrees(root)));
  }
  if (cmd === "start") {
    if (!topic) throw Error("Specify --topic");
    const plan = resolveBranchDecision(root, opts);
    if (plan.action === "choose") return result(plan);
    if (plan.action === "create_worktree") {
      return result(startTask(root, plan, opts));
    } else if (plan.action === "use_specified" && git(plan.worktreePath, "branch", "--show-current") !== plan.branch) {
      throw Error("Specified branch has no active worktree");
    }
    const existing = registry(root).find((t) => !t.archivedAt && t.branch === plan.branch);
    return result(register(root, { ...opts, topic: existing?.topic || topic, branch: plan.branch, worktreePath: plan.worktreePath }));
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
    const decision = resolveBranchDecision(root, opts);
    return {
      exitCode: 0,
      output: json ? JSON.stringify(decision, null, 2) : `DECISION | ${decision.action} | branch=${decision.branch} | path=${decision.worktreePath} | ${decision.reason}`
    };
  }
  if (cmd === "register") {
    if (!branch) return { exitCode: 2, output: "craft-worktree register requires --branch <NAME>" };
    if (!wtPath) {
      opts.worktreePath = listActiveWorktrees(root).worktrees.find((w) => w.branch === branch)?.path;
    }
    const entry = register(root, opts);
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
var invokedDirectly = Boolean(process.argv[1]) && fs5.existsSync(process.argv[1]) && fs5.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && path5.basename(process.argv[1]) === "craft-worktree.mjs";
if (invokedDirectly) {
  const result = runWorktreeCli();
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runWorktreeCli
};
