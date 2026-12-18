#!/usr/bin/env node

// craft-super-code/scripts/ddl-check.mjs
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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

// craft-super-code/scripts/ddl-check.mjs
var UsageError = class extends Error {
};
var IoError = class extends Error {
};
var SKIP_DIRS = /* @__PURE__ */ new Set([".git", "node_modules", ".super-code"]);
var RESERVED_WORDS = new Set(
  "select from where group order table index key primary unique foreign constraint default null not and or in is like join on using limit offset insert update delete create alter drop values into set as by having union distinct case when then else end exists between desc asc range rank rows row system window add all any column database describe grant revoke lock mode modify references rename replace schema share show signal start trigger truncate under user variable view with interval current_date current_time current_timestamp if elseif while repeat loop leave iterate call return declare cursor condition handler exit partition over recursive lateral read write keys match regexp rlike div mod unsigned zerofill integer int bigint smallint tinyint mediumint decimal numeric float double real char varchar binary varbinary blob text json date time timestamp datetime year enum bit boolean bool true false outer inner left right cross natural straight_join force ignore high_priority low_priority delayed quick explain analyze optimize repair check checksum load data infile outfile lines terminated enclosed escaped starting fields dumpfile soname sql_calc_found_rows sql_no_cache sql_cache sql_small_result sql_big_result sql_buffer_result deterministic reads modifies contains sql security definer invoker algorithm merge undefined temptable start transaction commit rollback savepoint release isolation level serializable repeatable read committed uncommitted consistent snapshot master_bind master_ssl_verify_server_cert offline online".split(/\s+/)
);
var NULLABLE_TYPES = /* @__PURE__ */ new Set([
  "json",
  "tinytext",
  "text",
  "mediumtext",
  "longtext",
  "tinyblob",
  "blob",
  "mediumblob",
  "longblob"
]);
var BIGINT_ID_NAMES = /* @__PURE__ */ new Set(["cfrnid", "uid", "duid"]);
var INT_ID_NAMES = /* @__PURE__ */ new Set(["funds_channl_id", "funds_source_id", "product_id"]);
function isRegularNonSymlink(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}
function loadDdlRulesOverlay(root) {
  const extraReserved = new Set(RESERVED_WORDS);
  const extraBigint = new Set(BIGINT_ID_NAMES);
  const extraInt = new Set(INT_ID_NAMES);
  const extraPiiTerms = [];
  let tablePrefixRequired = null;
  const forbiddenPatterns = [];
  for (const name of ["ddl-rules.yaml", "ddl-rules.local.yaml"]) {
    const filePath = path.join(path.resolve(root), ".craft", name);
    if (!isRegularNonSymlink(filePath)) continue;
    let parsed;
    try {
      parsed = parseSimpleYaml(fs.readFileSync(filePath, "utf8"));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    if (Array.isArray(parsed.extraReservedWords)) {
      for (const w of parsed.extraReservedWords) if (typeof w === "string" && w.trim()) extraReserved.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraBigintIdNames)) {
      for (const w of parsed.extraBigintIdNames) if (typeof w === "string" && w.trim()) extraBigint.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraIntIdNames)) {
      for (const w of parsed.extraIntIdNames) if (typeof w === "string" && w.trim()) extraInt.add(w.trim().toLowerCase());
    }
    if (Array.isArray(parsed.extraPiiColumns)) {
      for (const w of parsed.extraPiiColumns) if (typeof w === "string" && w.trim()) extraPiiTerms.push(w.trim());
    }
    if (typeof parsed.tablePrefixRequired === "string" && parsed.tablePrefixRequired.trim()) {
      tablePrefixRequired = parsed.tablePrefixRequired.trim();
    }
    if (parsed.forbiddenPatterns && typeof parsed.forbiddenPatterns === "object" && !Array.isArray(parsed.forbiddenPatterns)) {
      for (const [ruleKey, spec] of Object.entries(parsed.forbiddenPatterns)) {
        if (!spec || typeof spec !== "object" || typeof spec.pattern !== "string") continue;
        try {
          forbiddenPatterns.push({
            rule: `custom.${ruleKey}`,
            severity: spec.severity === "warning" ? "warning" : "error",
            regex: new RegExp(spec.pattern, "iu"),
            message: typeof spec.message === "string" && spec.message.trim() ? spec.message.trim() : `\u547D\u4E2D\u81EA\u5B9A\u4E49 DDL \u89C4\u5219 ${ruleKey}`
          });
        } catch {
        }
      }
    }
  }
  let extraPiiRe = null;
  if (extraPiiTerms.length > 0) {
    const escaped = extraPiiTerms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
    extraPiiRe = new RegExp(`(?:^|_)(?:${escaped.join("|")})(?:$|_)`, "iu");
  }
  let tablePrefixRe = null;
  if (tablePrefixRequired) {
    try {
      tablePrefixRe = tablePrefixRequired.startsWith("^") ? new RegExp(tablePrefixRequired, "u") : new RegExp(`^${tablePrefixRequired.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u");
    } catch {
      tablePrefixRe = null;
    }
  }
  return { extraReserved, extraBigint, extraInt, extraPiiRe, tablePrefixRequired, tablePrefixRe, forbiddenPatterns };
}
var IDENT = "`(?:[^`]|``)+`|[A-Za-z0-9_$]+";
var TABLE_NAME_RE = new RegExp(`^(${IDENT})(?:\\s*\\.\\s*(${IDENT}))?`);
var ALTER_TABLE_RE = new RegExp(
  `^\\s*ALTER\\s+TABLE\\s+(?:ONLINE\\s+|OFFLINE\\s+|IGNORE\\s+)*(${IDENT})(?:\\s*\\.\\s*(${IDENT}))?`,
  "i"
);
var CREATE_TABLE_PREFIX_RE = /^\s*CREATE\s+(TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?/i;
var FORBIDDEN_CREATE_RE = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:ALGORITHM\s*=\s*\w+|DEFINER\s*=\s*\S+|SQL\s+SECURITY\s+\w+)\s+)*(?:AGGREGATE\s+)?(TRIGGER|PROCEDURE|FUNCTION|VIEW|EVENT)\b/i;
var DROP_OBJECT_RE = /^\s*DROP\s+(?:TEMPORARY\s+)?(TABLE|VIEW|TRIGGER|PROCEDURE|FUNCTION|DATABASE|SCHEMA|EVENT)\b/i;
var ATTR_RE = /\b(NOT\s+NULL|NULL|DEFAULT|COMMENT|AUTO_INCREMENT|PRIMARY\s+KEY|UNIQUE|KEY|COLLATE|CHARACTER\s+SET|CHARSET|GENERATED|ON\s+UPDATE|REFERENCES|CHECK|INVISIBLE|VISIBLE|SRID|COLUMN_FORMAT|STORAGE)\b/i;
var DEFAULT_CLAUSE_RE = /\bDEFAULT\s+(?:\([^)]*\)|NULL\b|'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.)*"|[A-Za-z0-9_.+\-]+)/gi;
function log(message) {
  process.stderr.write(`[super-code ddl-check] ${message}
`);
}
function usage() {
  return `ddl-check.mjs \u2014 MySQL DDL \u89C4\u8303\u626B\u63CF\u5668\uFF08\u9759\u6001\u5206\u6790\uFF0C\u4E0D\u8FDE\u6570\u636E\u5E93\uFF09

\u7528\u6CD5\uFF1A
  node scripts/ddl-check.mjs (--files a.sql[,b.sql] | --staged | --base REF | --range A..B | --all)
                              [--root DIR] [--strict] [--json] [--help]

\u9009\u62E9\u5668\uFF08\u81F3\u5C11\u7ED9\u4E00\u4E2A\uFF09\uFF1A
  --files a.sql,b.sql  \u6307\u5B9A\u6587\u4EF6\uFF08\u53EF\u91CD\u590D\uFF1B\u76F8\u5BF9 --root \u89E3\u6790\uFF09
  --staged             \u68C0\u67E5\u6682\u5B58\u533A\u65B0\u589E/\u4FEE\u6539\u7684 SQL\uFF08git diff --cached\uFF09
  --base REF           \u68C0\u67E5\u5DE5\u4F5C\u533A\u76F8\u5BF9 REF \u7684\u65B0\u589E/\u4FEE\u6539 SQL
  --range A..B         \u68C0\u67E5 A..B \u4E4B\u95F4\u7684\u65B0\u589E/\u4FEE\u6539 SQL
  --all                \u9012\u5F52\u626B\u63CF --root \u4E0B\u6240\u6709 *.sql\uFF08\u8DF3\u8FC7 .git / node_modules / .super-code\uFF09

\u5176\u5B83\u9009\u9879\uFF1A
  --root DIR   \u9879\u76EE\u6839\u76EE\u5F55\uFF08\u9ED8\u8BA4\uFF1A\u5F53\u524D\u76EE\u5F55\uFF09
  --strict     warning \u4E5F\u89C6\u4E3A\u5931\u8D25\uFF08exit 1\uFF09
  --json       \u4EC5\u8F93\u51FA\u5355\u884C JSON\uFF1A{ok, files, violations:[{file,line,rule,severity,message}]}
  --help       \u663E\u793A\u672C\u5E2E\u52A9

\u89C4\u5219 id\uFF08severity\uFF09\uFF1A
  object.forbidden(error/warning)  \u7981\u7528\u89E6\u53D1\u5668\u3001\u5B58\u50A8\u8FC7\u7A0B\u3001\u51FD\u6570\u3001\u89C6\u56FE\uFF08DROP TABLE \u4E3A warning\uFF09
  table.engine / table.charset / table.comment / table.primary-key / table.foreign-key / table.name
  column.not-null / column.nullable-type / column.comment / column.name
  index.name / convention.type / time.datetime(warning) / ddl.one-per-table

\u9000\u51FA\u7801\uFF1A0 \u901A\u8FC7\uFF0C1 \u6709 error\uFF08--strict \u65F6 warning \u4E5F\u7B97\uFF09\uFF0C2 \u7528\u6CD5/IO/git \u9519\u8BEF\u3002`;
}
function parseArgs(argv) {
  const args = {
    root: process.cwd(),
    files: [],
    staged: false,
    base: null,
    range: null,
    all: false,
    strict: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--files": {
        const value = argv[++i];
        if (!value) throw new UsageError("--files \u9700\u8981\u4E00\u4E2A\u503C");
        for (const part of value.split(",")) {
          if (part.trim()) args.files.push(part.trim());
        }
        break;
      }
      case "--staged":
        args.staged = true;
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A ref");
        break;
      case "--range": {
        const value = argv[++i];
        if (!value) throw new UsageError("--range \u9700\u8981\u4E00\u4E2A A..B \u8303\u56F4");
        args.range = value;
        break;
      }
      case "--all":
        args.all = true;
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--json":
        args.json = true;
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
    }
  }
  return args;
}
function countNewlines(text) {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") count += 1;
  return count;
}
function stripComments(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  let quote = null;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote) {
      out.push(ch);
      if (ch === "\\" && quote !== "`") {
        if (i + 1 < n) {
          out.push(next);
          i += 2;
          continue;
        }
      } else if (ch === quote) {
        if (next === quote) {
          out.push(next);
          i += 2;
          continue;
        }
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      out.push(ch);
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      const after = text[i + 2];
      if (after === void 0 || /\s/.test(after)) {
        while (i < n && text[i] !== "\n") {
          out.push(" ");
          i += 1;
        }
        continue;
      }
    }
    if (ch === "#") {
      while (i < n && text[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
        out.push(text[i] === "\n" ? "\n" : " ");
        i += 1;
      }
      if (i < n) {
        out.push(" ", " ");
        i += 2;
      }
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}
function makeStatement(text, start, end) {
  const raw = text.slice(start, end);
  const first = raw.search(/\S/);
  if (first === -1) return null;
  const startLine = 1 + countNewlines(text.slice(0, start + first));
  return { text: raw, startLine };
}
function splitStatements(text) {
  const statements = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) {
      const statement = makeStatement(text, start, i);
      if (statement) statements.push(statement);
      start = i + 1;
    }
  }
  const last = makeStatement(text, start, text.length);
  if (last) statements.push(last);
  return statements;
}
function findMatchingParen(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
function splitTopLevel(text) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") i += 1;
      else if (ch === quote) {
        if (text[i + 1] === quote) i += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push({ text: text.slice(start, i), offset: start });
      start = i + 1;
    }
  }
  parts.push({ text: text.slice(start), offset: start });
  return parts.filter((part) => part.text.trim());
}
function lineAt(statement, index) {
  const clamped = Math.max(0, Math.min(index, statement.text.length));
  return statement.startLine + countNewlines(statement.text.slice(0, clamped));
}
function unquoteIdent(value) {
  const s = String(value).trim();
  if (s.length >= 2 && s.startsWith("`") && s.endsWith("`")) return s.slice(1, -1).replace(/``/g, "`");
  return s;
}
function addViolation(ctx, file, line, rule, severity, message) {
  ctx.violations.push({
    file: displayPath(ctx.root, file),
    line: Math.max(1, Number(line) || 1),
    rule,
    severity,
    message
  });
}
function displayPath(root, absPath) {
  const rel = path.relative(root, absPath);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel.split(path.sep).join("/");
  return absPath.split(path.sep).join("/");
}
var PII_COLUMN_RE = /(?:^|_)(?:phone|mobile|tel|telephone|id_card|idcard|id_no|identity_no|passport|driver_license|work_card|badge_no|social_security|residence_permit|credit_no|bank_card|card_no|email)(?:$|_)/i;
var PII_SAFE_SUFFIX_RE = /(?:_enc|_encrypted|_cipher|_hash|_mask|_digest|_hmac)$/i;
var PII_SAFE_COMMENT_RE = /加密|密文|脱敏|哈希|hash|cipher|encrypt|mask|公司邮箱|corp/i;
var CREATE_INDEX_RE = /^\s*CREATE\s+(?:(?:UNIQUE|FULLTEXT|SPATIAL)\s+)?INDEX\b/i;
var SET_AUTOCOMMIT_ZERO_RE = /^\s*SET\s+(?:(?:SESSION|GLOBAL|@@)\s*)?autocommit\s*=\s*(?:0|OFF|FALSE)\b/i;
var REPLACE_INTO_RE = /^\s*REPLACE\s+(?:LOW_PRIORITY\s+|DELAYED\s+)?INTO\b/i;
var DELETE_OR_UPDATE_RE = /^\s*(DELETE\s+FROM|UPDATE)\b/i;
function checkForbiddenObject(statement, file, ctx) {
  const create = statement.text.match(FORBIDDEN_CREATE_RE);
  if (create) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "object.forbidden",
      "error",
      `\u7981\u7528\u7684\u6570\u636E\u5E93\u5BF9\u8C61\uFF1ACREATE ${create[1].toUpperCase()}\uFF08\u7981\u7528\u89E6\u53D1\u5668\u3001\u5B58\u50A8\u8FC7\u7A0B\u3001\u51FD\u6570\u3001\u89C6\u56FE\u3001\u4E8B\u4EF6\uFF09`
    );
  }
  if (CREATE_INDEX_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "index.create-syntax",
      "error",
      "DDL \u5DE5\u5355\u4E0D\u652F\u6301 CREATE INDEX \u8BED\u6CD5\uFF0C\u8BF7\u6539\u7528 ALTER TABLE <\u8868\u540D> ADD [UNIQUE] INDEX <\u7D22\u5F15\u540D> (...)"
    );
  }
  if (SET_AUTOCOMMIT_ZERO_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dbproxy.autocommit",
      "error",
      "DBProxy \u89C4\u8303\u7981\u6B62\u4F7F\u7528 SET autocommit=0 \u5F00\u542F\u4E8B\u52A1\uFF0C\u8BF7\u6539\u7528 START TRANSACTION / BEGIN \u4E0E COMMIT / ROLLBACK"
    );
  }
  if (REPLACE_INTO_RE.test(statement.text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dml.replace-into",
      "warning",
      "REPLACE INTO \u9501\u7C92\u5EA6\u5927\u4E14\u6613\u5F15\u53D1\u6B7B\u9501/\u4E3B\u4ECE\u5EF6\u8FDF\uFF0C\u8BF7\u6539\u7528 INSERT / UPDATE \u6216 INSERT ... ON DUPLICATE KEY UPDATE"
    );
  }
  const dmlMatch = statement.text.match(DELETE_OR_UPDATE_RE);
  if (dmlMatch && !/\bWHERE\b/i.test(stripStringLiterals(statement.text))) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "dml.missing-where",
      "error",
      `${dmlMatch[1].toUpperCase()} \u5FC5\u987B\u643A\u5E26\u660E\u786E\u7684 WHERE \u6761\u4EF6`
    );
  }
  const drop = statement.text.match(DROP_OBJECT_RE);
  if (drop) {
    const kind = drop[1].toUpperCase();
    const severity = kind === "TABLE" ? "warning" : "error";
    addViolation(
      ctx,
      file,
      statement.startLine,
      "object.forbidden",
      severity,
      kind === "TABLE" ? "DROP TABLE \u5C5E\u4E8E\u7834\u574F\u6027\u64CD\u4F5C\uFF0C\u8BC4\u5BA1\u65F6\u987B\u786E\u8BA4\u5907\u4EFD\u4E0E\u56DE\u6EDA\u8DEF\u5F84" : `\u7981\u7528\u7684\u6570\u636E\u5E93\u5BF9\u8C61\uFF1ADROP ${kind}`
    );
  }
  if (ctx.custom?.forbiddenPatterns?.length) {
    for (const rule of ctx.custom.forbiddenPatterns) {
      if (rule.regex.test(statement.text)) {
        addViolation(ctx, file, statement.startLine, rule.rule, rule.severity, rule.message);
      }
    }
  }
}
function stripStringLiterals(text) {
  const out = [];
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote !== "`") {
        out.push(" ", " ");
        i += 1;
        continue;
      }
      if (ch === quote) {
        if (text[i + 1] === quote) {
          out.push(" ", " ");
          i += 1;
          continue;
        }
        quote = null;
      }
      out.push(ch === "\n" ? "\n" : " ");
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out.push(" ");
      continue;
    }
    out.push(ch);
  }
  return out.join("");
}
function parseColumn(itemText) {
  const m = itemText.match(/^\s*(`(?:[^`]|``)+`|[A-Za-z0-9_$]+)\s+([\s\S]*)$/);
  if (!m) return null;
  const name = unquoteIdent(m[1]);
  const rest = m[2];
  const attrMatch = stripStringLiterals(rest).match(ATTR_RE);
  const typeText = (attrMatch ? rest.slice(0, attrMatch.index) : rest).trim().replace(/\s+/g, " ");
  const attrs = attrMatch ? rest.slice(attrMatch.index) : "";
  const attrText = attrMatch ? stripStringLiterals(attrs) : "";
  const attrNoDefault = attrText.replace(DEFAULT_CLAUSE_RE, "");
  const baseType = (typeText.match(/^[A-Za-z]+/) || [""])[0].toLowerCase();
  return {
    name,
    typeText,
    baseType,
    attrs,
    attrText,
    attrNoDefault,
    hasUnsigned: /\bunsigned\b/i.test(typeText)
  };
}
function checkColumn(col, line, file, ctx, options = {}) {
  const { name, typeText, baseType, attrs, attrText, attrNoDefault, hasUnsigned } = col;
  const includeTimeWarning = options.includeTimeWarning !== false;
  const hasNotNull = /\bNOT\s+NULL\b/i.test(attrText);
  const hasExplicitNull = !hasNotNull && /\bNULL\b/i.test(attrNoDefault);
  const hasDefault = /\bDEFAULT\b/i.test(attrText);
  const hasComment = /\bCOMMENT\s*=?\s*['"]/i.test(attrs);
  if (NULLABLE_TYPES.has(baseType)) {
    const problems = [];
    if (hasNotNull) problems.push("\u5199\u4E86 NOT NULL");
    if (hasDefault) problems.push("\u5199\u4E86 DEFAULT");
    if (!hasExplicitNull) problems.push("\u7F3A\u5C11\u663E\u5F0F NULL");
    if (problems.length > 0) {
      addViolation(
        ctx,
        file,
        line,
        "column.nullable-type",
        "error",
        `\u5217 ${name} \u4E3A ${baseType.toUpperCase()} \u7C7B\u578B\uFF0C\u5FC5\u987B\u663E\u5F0F NULL \u4E14\u4E0D\u5F97\u6709 DEFAULT\uFF08${problems.join("\u3001")}\uFF09`
      );
    }
  } else if (!hasNotNull && !hasExplicitNull) {
    addViolation(ctx, file, line, "column.not-null", "error", `\u5217 ${name} \u5FC5\u987B\u663E\u5F0F\u58F0\u660E NOT NULL`);
  }
  if (!hasComment) {
    addViolation(ctx, file, line, "column.comment", "error", `\u5217 ${name} \u7F3A\u5C11 COMMENT \u8BF4\u660E\u4E1A\u52A1\u542B\u4E49`);
  }
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    addViolation(
      ctx,
      file,
      line,
      "column.name",
      "error",
      `\u5217\u540D ${name} \u5FC5\u987B\u4E3A\u5C0F\u5199\u4E0B\u5212\u7EBF\uFF08^[a-z][a-z0-9_]*$\uFF09`
    );
  }
  const reservedWords = ctx.custom?.extraReserved ?? RESERVED_WORDS;
  const bigintIds = ctx.custom?.extraBigint ?? BIGINT_ID_NAMES;
  const intIds = ctx.custom?.extraInt ?? INT_ID_NAMES;
  if (reservedWords.has(name.toLowerCase())) {
    addViolation(ctx, file, line, "column.name", "error", `\u5217\u540D ${name} \u547D\u4E2D MySQL \u4FDD\u7559\u5B57`);
  }
  if (bigintIds.has(name.toLowerCase()) && (baseType !== "bigint" || !hasUnsigned)) {
    addViolation(
      ctx,
      file,
      line,
      "convention.type",
      "error",
      `\u5217 ${name} \u5FC5\u987B\u4E3A BIGINT UNSIGNED\uFF0C\u5B9E\u9645\u4E3A ${typeText || "(\u7F3A\u5C11\u7C7B\u578B)"}`
    );
  }
  if (intIds.has(name.toLowerCase()) && (!["int", "integer"].includes(baseType) || !hasUnsigned)) {
    addViolation(
      ctx,
      file,
      line,
      "convention.type",
      "error",
      `\u5217 ${name} \u5FC5\u987B\u4E3A INT UNSIGNED\uFF0C\u5B9E\u9645\u4E3A ${typeText || "(\u7F3A\u5C11\u7C7B\u578B)"}`
    );
  }
  if (includeTimeWarning && baseType === "timestamp") {
    addViolation(
      ctx,
      file,
      line,
      "time.datetime",
      "warning",
      `\u5217 ${name} \u4F7F\u7528 TIMESTAMP\uFF08\u4E0A\u9650 2038-01-19\uFF09\uFF0C\u65F6\u95F4\u5217\u4F18\u5148\u7528 DATETIME`
    );
  }
  const isPiiCol = PII_COLUMN_RE.test(name) || Boolean(ctx.custom?.extraPiiRe?.test(name));
  if (isPiiCol && !PII_SAFE_SUFFIX_RE.test(name) && !PII_SAFE_COMMENT_RE.test(attrs)) {
    addViolation(
      ctx,
      file,
      line,
      "column.pii-encryption",
      "warning",
      `\u5217 ${name} \u7591\u4F3C\u654F\u611F PII \u4E2A\u4EBA\u8EAB\u4EFD\u4FE1\u606F\uFF0C\u6309\u6570\u636E\u5B89\u5168\u89C4\u8303\u65B0\u5EFA\u8868\u987B\u5B57\u6BB5\u7EA7\u52A0\u5BC6\u5B58\u50A8\uFF08\u82E5\u5DF2\u52A0\u5BC6\u8BF7\u5728\u5217\u540D\u52A0 _enc/_cipher \u6216\u5728 COMMENT \u5199\u660E\u52A0\u5BC6\u65B9\u5F0F\uFF09`
    );
  }
}
function extractIndexColumns(text) {
  const open = text.indexOf("(");
  if (open === -1) return [];
  const close = findMatchingParen(text, open);
  if (close === -1) return [];
  return splitTopLevel(text.slice(open + 1, close)).map((part) => {
    const m = part.text.trim().match(/^`?([A-Za-z0-9_$]+)`?\s*(?:\(\s*\d+\s*\))?(?:\s+(?:ASC|DESC))?$/i);
    return m ? m[1] : null;
  }).filter(Boolean);
}
function parseIndex(itemText) {
  const m = itemText.match(
    /^\s*(?:(UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:KEY|INDEX)?\s*(?:USING\s+[A-Za-z]+\s*)?((?!USING\b)(?:`(?:[^`]|``)+`|[A-Za-z0-9_$]+))?\s*(?:USING\s+[A-Za-z]+\s*)?\(/i
  );
  if (!m) return null;
  const kind = m[1] ? m[1].toUpperCase() : "KEY";
  const name = m[2] ? unquoteIdent(m[2]) : null;
  const columns = extractIndexColumns(itemText.slice(m.index + m[0].length - 1));
  return { kind, name, columns };
}
function nameContainsColumns(name, columns) {
  const lower = name.toLowerCase();
  let pos = 0;
  for (const column of columns) {
    const idx = lower.indexOf(column.toLowerCase(), pos);
    if (idx === -1) return false;
    pos = idx + column.length;
  }
  return true;
}
function checkIndex(itemText, line, file, ctx) {
  const index = parseIndex(itemText);
  if (!index) return;
  const { kind, name, columns } = index;
  if (!name) {
    addViolation(ctx, file, line, "index.name", "error", "\u7D22\u5F15\u5FC5\u987B\u547D\u540D");
    return;
  }
  if (kind === "UNIQUE" && !/^uniq_/.test(name)) {
    addViolation(ctx, file, line, "index.name", "error", `\u552F\u4E00\u7D22\u5F15 ${name} \u5FC5\u987B\u4EE5 uniq_ \u5F00\u5934`);
  } else if (kind === "KEY" && !/^idx_/.test(name)) {
    addViolation(ctx, file, line, "index.name", "error", `\u666E\u901A\u7D22\u5F15 ${name} \u5FC5\u987B\u4EE5 idx_ \u5F00\u5934`);
  }
  if (columns.length >= 2 && kind !== "FULLTEXT" && kind !== "SPATIAL" && !nameContainsColumns(name, columns)) {
    addViolation(
      ctx,
      file,
      line,
      "index.name",
      "warning",
      `\u8054\u5408\u7D22\u5F15 ${name} \u7684\u540D\u79F0\u5E94\u5305\u542B\u5404\u5217\u540D\uFF08\u6309\u5217\u987A\u5E8F\uFF09\uFF1A${columns.join(", ")}`
    );
  }
}
function checkTableOptions(statement, file, ctx, tableName, tail, tailOffset) {
  const line = lineAt(statement, tailOffset);
  const code = stripStringLiterals(tail);
  if (!/\bENGINE\s*=?\s*InnoDB\b/i.test(code)) {
    const actual = (code.match(/\bENGINE\s*=?\s*([A-Za-z0-9_]+)/i) || [])[1];
    addViolation(
      ctx,
      file,
      line,
      "table.engine",
      "error",
      actual ? `CREATE TABLE ${tableName} \u5FC5\u987B\u4F7F\u7528 ENGINE=InnoDB\uFF0C\u5B9E\u9645\u4E3A ${actual}` : `CREATE TABLE ${tableName} \u7F3A\u5C11 ENGINE=InnoDB`
    );
  }
  const charsetMatches = [
    ...code.matchAll(/\b(?:DEFAULT\s+)?(?:CHARSET|CHARACTER\s+SET)\s*=?\s*([A-Za-z0-9_]+)/gi)
  ];
  if (charsetMatches.length === 0) {
    addViolation(ctx, file, line, "table.charset", "error", `CREATE TABLE ${tableName} \u7F3A\u5C11 DEFAULT CHARSET=utf8mb4`);
  } else {
    const bad = charsetMatches.map((m) => m[1]).find((value) => value.toLowerCase() !== "utf8mb4");
    if (bad) {
      addViolation(
        ctx,
        file,
        line,
        "table.charset",
        "error",
        `CREATE TABLE ${tableName} \u5B57\u7B26\u96C6\u5FC5\u987B\u4E3A utf8mb4\uFF0C\u5B9E\u9645\u4E3A ${bad}`
      );
    }
  }
  if (!/\bCOMMENT\s*=?\s*['"]/i.test(tail)) {
    addViolation(ctx, file, line, "table.comment", "error", `CREATE TABLE ${tableName} \u7F3A\u5C11\u8868\u7EA7 COMMENT`);
  }
}
function checkPrimaryKey(pkSeen, pkColumns, columns, statement, file, ctx) {
  const expected = "\u5355\u5217 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT";
  if (!pkSeen || pkColumns.length === 0) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `CREATE TABLE \u7F3A\u5C11 PRIMARY KEY\uFF08\u65B0\u8868\u4E3B\u952E\u7EA6\u5B9A\uFF1A${expected}\uFF09`
    );
    return;
  }
  const unique = [...new Set(pkColumns)];
  if (unique.length !== pkColumns.length) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      "PRIMARY KEY \u91CD\u590D\u5B9A\u4E49\uFF08\u540C\u4E00\u5217\u65E2\u5199\u4E86\u5217\u7EA7\u53C8\u5199\u4E86\u8868\u7EA7\u4E3B\u952E\uFF09"
    );
    return;
  }
  if (unique.length > 1) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u590D\u5408\u4E3B\u952E\uFF08${unique.join(", ")}\uFF09\u4E0D\u7B26\u5408\u65B0\u8868\u4E3B\u952E\u7EA6\u5B9A\uFF1A${expected}`
    );
    return;
  }
  const name = unique[0];
  const column = columns.find((col) => col.name === name);
  if (!column) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u4E3B\u952E\u5217 ${name} \u672A\u627E\u5230\u5217\u5B9A\u4E49\uFF0C\u65E0\u6CD5\u786E\u8BA4 ${expected}`
    );
    return;
  }
  const problems = [];
  if (column.baseType !== "bigint") problems.push(`\u7C7B\u578B\u5E94\u4E3A BIGINT\uFF08\u5B9E\u9645 ${column.typeText || "\u672A\u77E5"}\uFF09`);
  if (!column.hasUnsigned) problems.push("\u7F3A\u5C11 UNSIGNED");
  if (!/\bNOT\s+NULL\b/i.test(column.attrText)) problems.push("\u7F3A\u5C11 NOT NULL");
  if (!/\bAUTO_INCREMENT\b/i.test(column.attrText)) problems.push("\u7F3A\u5C11 AUTO_INCREMENT");
  if (problems.length > 0) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.primary-key",
      "error",
      `\u4E3B\u952E\u5217 ${name} \u5FC5\u987B\u4E3A ${expected}\uFF08${problems.join("\uFF1B")}\uFF09`
    );
  }
}
function checkCreateTable(statement, file, ctx) {
  const text = statement.text;
  const prefix = text.match(CREATE_TABLE_PREFIX_RE);
  if (!prefix) return;
  const temporary = Boolean(prefix[1]);
  const rest = text.slice(prefix[0].length);
  const nameMatch = rest.match(TABLE_NAME_RE);
  if (!nameMatch) return;
  const tableName = unquoteIdent(nameMatch[2] || nameMatch[1]);
  if (!/^[a-z][a-z0-9_]*$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.name",
      "error",
      `\u8868\u540D ${tableName} \u5FC5\u987B\u4E3A\u5C0F\u5199\u4E0B\u5212\u7EBF\uFF08^[a-z][a-z0-9_]*$\uFF09`
    );
  }
  if (temporary && !/^temp_/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.name",
      "error",
      `\u4E34\u65F6\u8868 ${tableName} \u5FC5\u987B\u4EE5 temp_ \u5F00\u5934`
    );
  }
  if (!temporary && ctx.custom?.tablePrefixRe && !ctx.custom.tablePrefixRe.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.prefix-custom",
      "error",
      `\u8868\u540D ${tableName} \u4E0D\u7B26\u5408\u9879\u76EE\u81EA\u5B9A\u4E49\u8868\u524D\u7F00\u89C4\u8303\uFF08${ctx.custom.tablePrefixRequired}\uFF09`
    );
  }
  if (/_\d+_\d+$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.sharding",
      "error",
      `\u8868\u540D ${tableName} \u5C5E\u4E8E\u591A\u7EA7\u5206\u8868\u683C\u5F0F\uFF08\u8868\u540D_xx_xx\uFF09\uFF0C\u6570\u636E\u94FE\u8DEF\u89C4\u8303\u7981\u6B62\u591A\u7EA7\u5206\u8868`
    );
  } else if (/_0\d+$/.test(tableName)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.sharding",
      "error",
      `\u5206\u8868 ${tableName} \u5E8F\u53F7\u7981\u6B62\u524D\u5BFC\u8865\u96F6\uFF0C\u8BF7\u4F7F\u7528\u81EA\u7136\u6570\u547D\u540D\uFF08\u5982 _1 \u800C\u975E _01\uFF09`
    );
  }
  ctx.ddlRecords.push({ table: tableName.toLowerCase(), file, line: statement.startLine });
  const afterName = prefix[0].length + nameMatch[0].length;
  const open = text.indexOf("(", afterName);
  if (open === -1) return;
  const close = findMatchingParen(text, open);
  if (close === -1) return;
  const body = text.slice(open + 1, close);
  const tail = text.slice(close + 1);
  checkTableOptions(statement, file, ctx, tableName, tail, close + 1);
  const columns = [];
  const pkColumns = [];
  let pkSeen = false;
  for (const item of splitTopLevel(body)) {
    const line = lineAt(statement, open + 1 + item.offset);
    const itemText = item.text;
    const head = itemText.trim().toUpperCase();
    if (/^PRIMARY\s+KEY\b/.test(head)) {
      pkSeen = true;
      pkColumns.push(...extractIndexColumns(itemText));
      continue;
    }
    if (/^UNIQUE\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^(FULLTEXT|SPATIAL)\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^(KEY|INDEX)\b/.test(head)) {
      checkIndex(itemText, line, file, ctx);
      continue;
    }
    if (/^CONSTRAINT\b/.test(head)) {
      if (/\bFOREIGN\s+KEY\b|\bREFERENCES\b/i.test(itemText)) {
        addViolation(
          ctx,
          file,
          line,
          "table.foreign-key",
          "error",
          "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1A\u8BF7\u53BB\u6389 FOREIGN KEY/REFERENCES\uFF0C\u7531\u5E94\u7528\u7EF4\u62A4\u5F15\u7528\u5B8C\u6574\u6027"
        );
      } else if (/\bPRIMARY\s+KEY\b/i.test(itemText)) {
        pkSeen = true;
        pkColumns.push(...extractIndexColumns(itemText));
      }
      continue;
    }
    if (/^FOREIGN\s+KEY\b/.test(head) || /^REFERENCES\b/.test(head)) {
      addViolation(
        ctx,
        file,
        line,
        "table.foreign-key",
        "error",
        "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1A\u8BF7\u53BB\u6389 FOREIGN KEY/REFERENCES\uFF0C\u7531\u5E94\u7528\u7EF4\u62A4\u5F15\u7528\u5B8C\u6574\u6027"
      );
      continue;
    }
    if (/^(CHECK|EXCLUDE|LIKE)\b/.test(head)) continue;
    const column = parseColumn(itemText);
    if (!column) continue;
    columns.push(column);
    checkColumn(column, line, file, ctx, { includeTimeWarning: true });
    if (/\bPRIMARY\s+KEY\b/i.test(column.attrText)) {
      pkSeen = true;
      pkColumns.push(column.name);
    }
    if (/\bREFERENCES\b/i.test(column.attrText)) {
      addViolation(
        ctx,
        file,
        line,
        "table.foreign-key",
        "error",
        `\u5217 ${column.name} \u4F7F\u7528\u4E86 REFERENCES\uFF0C\u7981\u7528\u7269\u7406\u5916\u952E`
      );
    }
  }
  checkPrimaryKey(pkSeen, pkColumns, columns, statement, file, ctx);
}
function checkAlterTable(statement, file, ctx) {
  const text = statement.text;
  const m = text.match(ALTER_TABLE_RE);
  if (!m) return;
  const tableName = unquoteIdent(m[2] || m[1]);
  ctx.ddlRecords.push({ table: tableName.toLowerCase(), file, line: statement.startLine });
  if (/\bREFERENCES\b/i.test(text) || /\bADD\b[\s\S]*?\bFOREIGN\s+KEY\b/i.test(text)) {
    addViolation(
      ctx,
      file,
      statement.startLine,
      "table.foreign-key",
      "error",
      "\u7981\u7528\u7269\u7406\u5916\u952E\uFF1AALTER TABLE \u4E0D\u5F97\u65B0\u589E FOREIGN KEY/REFERENCES"
    );
  }
  const restStart = m[0].length;
  const rest = text.slice(restStart);
  for (const item of splitTopLevel(rest)) {
    const addMatch = item.text.match(/^\s*ADD\s+([\s\S]*)$/i);
    if (!addMatch) continue;
    let inner = addMatch[1].trim();
    if (/^COLUMN\b/i.test(inner)) {
      inner = inner.replace(/^COLUMN\b\s*/i, "");
    } else if (/^(CONSTRAINT|FOREIGN|PRIMARY|UNIQUE|KEY|INDEX|FULLTEXT|SPATIAL|CHECK|PARTITION)\b/i.test(inner)) {
      continue;
    }
    const column = parseColumn(inner);
    if (!column) continue;
    const line = lineAt(statement, restStart + item.offset);
    checkColumn(column, line, file, ctx, { includeTimeWarning: false });
  }
}
function checkStatement(statement, file, ctx) {
  checkForbiddenObject(statement, file, ctx);
  if (/^\s*CREATE\s+(TEMPORARY\s+)?TABLE\b/i.test(statement.text)) {
    checkCreateTable(statement, file, ctx);
  } else if (/^\s*ALTER\s+TABLE\b/i.test(statement.text)) {
    checkAlterTable(statement, file, ctx);
  }
}
function checkOnePerTable(ctx) {
  const groups = /* @__PURE__ */ new Map();
  for (const record of ctx.ddlRecords) {
    if (!groups.has(record.table)) groups.set(record.table, []);
    groups.get(record.table).push(record);
  }
  for (const [table, records] of groups) {
    if (records.length <= 1) continue;
    const first = records[0];
    for (const record of records.slice(1)) {
      addViolation(
        ctx,
        record.file,
        record.line,
        "ddl.one-per-table",
        "error",
        `\u8868 ${table} \u5171\u6709 ${records.length} \u6761 DDL\uFF08\u9996\u4E2A\u4F4D\u4E8E ${displayPath(ctx.root, first.file)}:${first.line}\uFF09\uFF1B\u540C\u4E00\u4EA4\u4ED8\u9636\u6BB5\u6BCF\u5F20\u8868\u53EA\u5141\u8BB8\u4E00\u6761 CREATE/ALTER TABLE`
      );
    }
  }
}
function walkSqlFiles(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSqlFiles(full, out);
    else if (entry.isFile() && /\.sql$/i.test(entry.name)) out.push(full);
  }
}
function gitSqlFiles(root, diffArgs) {
  const result = spawnSync("git", ["-C", root, "diff", "--relative", "--name-only", "--diff-filter=AM", ...diffArgs, "--", "*.sql"], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.error) {
    throw new IoError(`git \u6267\u884C\u5931\u8D25\uFF1A${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || "").trim().split(/\r?\n/).slice(0, 3).join(" | ");
    throw new IoError(
      `git \u547D\u4EE4\u5931\u8D25\uFF08\u975E git \u4ED3\u5E93\u6216 ref \u4E0D\u5B58\u5728\uFF1F\uFF09\uFF1Agit -C ${root} diff ${diffArgs.join(" ")}${detail ? ` \u2014 ${detail}` : ""}`
    );
  }
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}
function collectSelectedFiles(args, root) {
  const selected = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (absPath) => {
    const resolved = path.resolve(absPath);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    selected.push(resolved);
  };
  for (const given of args.files) {
    const absPath = path.resolve(root, given);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      throw new IoError(`SQL \u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u6587\u4EF6\uFF1A${absPath}`);
    }
    push(absPath);
  }
  const gitSelections = [];
  if (args.staged) gitSelections.push(["--cached"]);
  if (args.base) gitSelections.push([args.base]);
  if (args.range) gitSelections.push([args.range]);
  for (const diffArgs of gitSelections) {
    for (const relPath of gitSqlFiles(root, diffArgs)) {
      const absPath = path.resolve(root, relPath);
      if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) push(absPath);
      else log(`\u8DF3\u8FC7\u4E0D\u5B58\u5728\u7684 SQL \u6587\u4EF6\uFF08\u53EF\u80FD\u5DF2\u88AB\u5220\u9664\uFF09\uFF1A${relPath}`);
    }
  }
  if (args.all) {
    const all = [];
    walkSqlFiles(root, all);
    for (const absPath of all) push(absPath);
  }
  return selected;
}
function runCheck(args) {
  const hasSelector = args.files.length > 0 || args.staged || args.base || args.range || args.all;
  if (!hasSelector) {
    throw new UsageError("\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u9009\u62E9\u5668\uFF1A--files / --staged / --base / --range / --all");
  }
  const root = path.resolve(args.root);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new IoError(`\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u5B58\u5728\u6216\u4E0D\u662F\u76EE\u5F55\uFF1A${root}`);
  }
  const files = collectSelectedFiles(args, root);
  const ctx = { root, violations: [], ddlRecords: [], custom: loadDdlRulesOverlay(root) };
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (err) {
      throw new IoError(`\u65E0\u6CD5\u8BFB\u53D6 SQL \u6587\u4EF6 ${file}\uFF1A${err && err.message ? err.message : err}`);
    }
    const clean = stripComments(text.replace(/^﻿/, ""));
    for (const statement of splitStatements(clean)) {
      checkStatement(statement, file, ctx);
    }
  }
  checkOnePerTable(ctx);
  const violations = ctx.violations.slice().sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule) || a.message.localeCompare(b.message));
  const errors = violations.filter((v) => v.severity === "error").length;
  const warnings = violations.filter((v) => v.severity === "warning").length;
  const failed = errors > 0 || args.strict && warnings > 0;
  const report = { ok: !failed, files: files.map((file) => displayPath(root, file)), violations };
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report)}
`);
  } else {
    console.log(`ddl-check: ${report.files.length} \u4E2A SQL \u6587\u4EF6`);
    for (const v of violations) {
      console.log(`  ${v.file}:${v.line} [${v.severity}] ${v.rule} \u2014 ${v.message}`);
    }
    console.log(`\u7ED3\u8BBA: ${failed ? "FAIL" : "PASS"}\uFF08${errors} error, ${warnings} warning${args.strict ? "\uFF1B--strict \u5DF2\u542F\u7528" : ""}\uFF09`);
  }
  return failed ? 1 : 0;
}
function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      return 2;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(`${usage()}
`);
    return 0;
  }
  try {
    return runCheck(args);
  } catch (err) {
    if (err instanceof UsageError || err instanceof IoError) {
      log(err.message);
      if (err instanceof UsageError) log(usage());
      return 2;
    }
    throw err;
  }
}
function scanSqlTextForDdl(text, filePath = "inline.sql", root = process.cwd()) {
  const resolvedRoot = path.resolve(root);
  const absFile = path.isAbsolute(filePath) ? filePath : path.resolve(resolvedRoot, filePath);
  const ctx = { root: resolvedRoot, violations: [], ddlRecords: [], custom: loadDdlRulesOverlay(resolvedRoot) };
  const clean = stripComments(String(text || "").replace(/^\uFEFF/, ""));
  for (const statement of splitStatements(clean)) {
    checkStatement(statement, absFile, ctx);
  }
  checkOnePerTable(ctx);
  const violations = ctx.violations.slice().sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
  const errors = violations.filter((v) => v.severity === "error").length;
  const warnings = violations.filter((v) => v.severity === "warning").length;
  return { ok: errors === 0, errors, warnings, violations };
}
var invokedDirectly = Boolean(process.argv[1]) && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) && (path.basename(process.argv[1]) === "ddl-check.mjs" || path.basename(process.argv[1]) === "craft-ddl-check.mjs");
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (err) {
    log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
    process.exitCode = 2;
  }
}
export {
  loadDdlRulesOverlay,
  scanSqlTextForDdl
};
