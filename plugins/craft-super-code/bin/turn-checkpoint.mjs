#!/usr/bin/env node
// craft-super-code/hooks/turn-checkpoint.mjs
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var digest = (value) => createHash("sha256").update(value).digest("hex");
var limit = 50;
function turnCheckpoint(input, session, env) {
  const tool = input.tool_use_id || input.call_id;
  if (env.SC_TURN_CHECKPOINT === "off" || typeof input.turn_id !== "string" || !input.turn_id || typeof tool !== "string" || !tool) return {};
  try {
    const dir = path.join(env.XDG_STATE_HOME || path.join(os.homedir(), ".local/state"), "craft", "turn-checkpoints");
    const file = path.join(dir, digest(JSON.stringify([session, input.turn_id])));
    const marker = file + ".shown";
    if (fs.existsSync(marker)) return {};
    fs.mkdirSync(dir, { recursive: true, mode: 448 });
    const flags = fs.constants;
    const fd = fs.openSync(file, flags.O_CREAT | flags.O_APPEND | flags.O_RDWR | flags.O_NOFOLLOW, 384);
    try {
      if (fs.fstatSync(fd).size >= 65536) return {};
      fs.writeSync(fd, digest(tool) + "\n");
      const buf = Buffer.alloc(Math.min(65536, fs.fstatSync(fd).size));
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      if (new Set(buf.toString("utf8", 0, n).trim().split("\n")).size < limit) return {};
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(marker, "", { flag: "wx", mode: 384 });
    return { hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: "\u672C\u8F6E\u5DF2\u8BB0\u5F55 50 \u6B21\u5E38\u89C4\u5DE5\u5177\u8C03\u7528\u3002\u5148\u6838\u5BF9\u5269\u4F59\u9A8C\u6536\u9879\u4E0E\u65B0\u589E\u8BC1\u636E\uFF0C\u590D\u7528\u672A\u53D8\u5316\u7684\u89C4\u5219\u548C\u7ED3\u679C\uFF0C\u5408\u5E76\u91CD\u590D\u67E5\u8BE2\u3002\u7F3A\u5C11\u5FC5\u8981\u9A8C\u8BC1\u65F6\u7EE7\u7EED\u3002"
    } };
  } catch {
  }
  return {};
}
export {
  turnCheckpoint
};
