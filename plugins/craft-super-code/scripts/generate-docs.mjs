#!/usr/bin/env node

// craft-super-code/scripts/generate-docs.mjs
import fs from "node:fs";
import path from "node:path";
var GENERATOR_VERSION = "0.4.0";
var DEFAULT_OUT = path.join("docs", "data", "physical-er.md");
var DEFAULT_DICT = path.join("docs", "data", "data-dictionary.md");
var DEFAULT_REF = "schema";
var SOURCE_CANDIDATES = [
  "db/schema.sql",
  "schema.sql",
  "prisma/schema.prisma",
  "schema.prisma",
  "src/schema.ts",
  "schema.graphql",
  "graphql/schema.graphql",
  "api/schema.graphql",
  "schema.proto",
  "proto/schema.proto",
  "db/migrations",
  "migrations"
];
var UNSUPPORTED_EXTENSIONS = /* @__PURE__ */ new Map([
  [".ts", "TypeScript schema (Zod/Drizzle/ORM entities)"],
  [".js", "JavaScript schema"]
]);
var TABLE_CONSTRAINT_RE = /^(?:CONSTRAINT\s+\S+\s+)?(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|KEY|INDEX|EXCLUDE)\b/i;
var UsageError = class extends Error {
};
var UnsupportedSourceError = class extends Error {
};
var MergeConflictError = class extends Error {
};
function usage() {
  return `generate-docs.mjs \u2014 docs:generate [--check]

Usage:
  node scripts/generate-docs.mjs [options]

Options:
  --root DIR      Project root (default: current working directory)
  --source FILE   Schema source (default: auto-detect common schema paths)
  --out FILE      Physical ERD output (default: ${DEFAULT_OUT})
  --dict FILE     Data dictionary output (default: ${DEFAULT_DICT})
  --ref REF       Value written into "Generated from: <source> at <ref>".
                  Use a stable label such as "schema" (default: ${DEFAULT_REF}).
                  Do NOT pass a commit SHA: the header would change on every
                  commit and --check would fail on every commit.
  --check         Regenerate in memory and byte-compare (never writes)
  --plan          Print the resolved plan and exit 0
  --json          Emit machine-readable JSON on stdout
  --help          Show this help and exit 0

Supported input: SQL DDL (*.sql), Prisma (*.prisma), JSON Schema (*.json),
GraphQL SDL (*.graphql / *.gql), and protobuf SDL (*.proto). GraphQL/proto are
rendered as a labelled contract view, not a physical database schema. Other
formats are rejected with exit 2 so CI cannot mistake "nothing parsed" for a
clean run.

Exit codes: 0 generated/check-pass/plan, 1 --check diff, 2 unsupported/usage.`;
}
function parseArgs(argv) {
  const args = {
    root: process.cwd(),
    source: null,
    out: DEFAULT_OUT,
    dict: DEFAULT_DICT,
    ref: DEFAULT_REF,
    check: false,
    plan: false,
    json: false,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--source":
        args.source = argv[++i];
        if (!args.source) throw new UsageError("--source requires a value");
        break;
      case "--out":
        args.out = argv[++i];
        if (!args.out) throw new UsageError("--out requires a value");
        break;
      case "--dict":
        args.dict = argv[++i];
        if (!args.dict) throw new UsageError("--dict requires a value");
        break;
      case "--ref":
        args.ref = argv[++i];
        if (!args.ref) throw new UsageError("--ref requires a value");
        break;
      case "--check":
        args.check = true;
        break;
      case "--plan":
        args.plan = true;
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
function detectSource(root) {
  for (const candidate of SOURCE_CANDIDATES) {
    const resolved = path.join(root, candidate);
    if (!fs.existsSync(resolved)) continue;
    if (fs.statSync(resolved).isDirectory()) {
      const files = fs.readdirSync(resolved).filter((name) => name.endsWith(".sql")).sort(compareStrings);
      if (files.length) return { kind: "dir", path: resolved, files };
      continue;
    }
    return { kind: "file", path: resolved, files: [resolved] };
  }
  return null;
}
function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
function stripSqlComments(sql) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (quote === "'" && next === "'") {
          out += next;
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
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        if (sql[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}
function splitTopLevel(text, delimiter = ",") {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === quote) {
        if (quote === "'" && text[i + 1] === "'") {
          current += text[i + 1];
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === delimiter && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}
function unquoteIdent(raw) {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') || s.startsWith("`") && s.endsWith("`") || s.startsWith("[") && s.endsWith("]")) {
    s = s.slice(1, -1);
  }
  return s.trim();
}
function splitQualifiedName(raw) {
  return splitTopLevel(raw.replace(/\([^)]*\)/g, ""), ".").map(unquoteIdent).filter(Boolean);
}
function mermaidType(sqlType) {
  const base = String(sqlType || "unknown").replace(/\([^)]*\)/g, "").replace(/\[[^\]]*\]/g, "").trim().toLowerCase().split(/\s+/)[0];
  return base.replace(/[^a-z0-9_]/g, "_") || "unknown";
}
function sanitizeIdent(name) {
  const cleaned = String(name).replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}
function parseSqlDdl(sql) {
  const cleaned = stripSqlComments(sql);
  const tables = /* @__PURE__ */ new Map();
  const statements = splitTopLevel(cleaned, ";");
  for (const statement of statements) {
    const text = statement.trim();
    if (!text) continue;
    const match = text.match(
      /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)\s*\(/i
    );
    if (!match) continue;
    const open = text.indexOf("(", match.index + match[0].length - 1);
    let depth = 0;
    let close = -1;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close === -1) continue;
    const qualified = splitQualifiedName(match[1]);
    const tableName = qualified[qualified.length - 1];
    const body = text.slice(open + 1, close);
    const definitions = splitTopLevel(body, ",").map((part) => part.trim()).filter(Boolean);
    const table = { name: tableName, columns: [], uniques: [] };
    const tableLevel = [];
    const columnDefs = [];
    for (const def of definitions) {
      if (TABLE_CONSTRAINT_RE.test(def)) tableLevel.push(def);
      else columnDefs.push(def);
    }
    for (const def of columnDefs) {
      const column = parseColumnDef(def);
      if (column) table.columns.push(column);
    }
    for (const def of tableLevel) {
      applyTableConstraint(def, table);
    }
    tables.set(tableName, table);
  }
  return [...tables.values()].sort((a, b) => compareStrings(a.name, b.name));
}
function parseColumnDef(def) {
  const tokens = def.match(
    /^((?:"[^"]*"|`[^`]*`|\[[^\]]*\]|[^\s,]+))\s+([A-Za-z_][A-Za-z0-9_]*(?:\s*\([^)]*\))?(?:\s*\[\])?)([\s\S]*)$/
  );
  if (!tokens) return null;
  const name = unquoteIdent(tokens[1]);
  const type = tokens[2].replace(/\s+/g, "");
  const rest = tokens[3] || "";
  const column = {
    name,
    type,
    nullable: !/\bNOT\s+NULL\b/i.test(rest),
    default: null,
    pk: /\bPRIMARY\s+KEY\b/i.test(rest),
    fk: false,
    unique: /\bUNIQUE\b/i.test(rest),
    references: null
  };
  if (column.pk) column.nullable = false;
  const defaultMatch = rest.match(/\bDEFAULT\s+('(?:[^']|'')*'|[^\s,]+(?:\([^)]*\))?)/i);
  if (defaultMatch) column.default = defaultMatch[1].trim();
  const refMatch = rest.match(/\bREFERENCES\s+([^\s(]+)\s*\(\s*([^)]+)\)/i);
  if (refMatch) {
    const target = splitQualifiedName(refMatch[1]);
    column.references = {
      table: target[target.length - 1],
      column: unquoteIdent(refMatch[2].split(",")[0])
    };
    column.fk = true;
  }
  return column;
}
function applyTableConstraint(def, table) {
  const body = def.replace(/^CONSTRAINT\s+\S+\s+/i, "").trim();
  const pk = body.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
  if (pk) {
    for (const name of pk[1].split(",").map(unquoteIdent)) {
      const column = table.columns.find((c) => c.name === name);
      if (column) {
        column.pk = true;
        column.nullable = false;
      }
    }
    return;
  }
  const fk = body.match(/^FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([^\s(]+)\s*\(([^)]+)\)/i);
  if (fk) {
    const local = unquoteIdent(fk[1].split(",")[0]);
    const target = splitQualifiedName(fk[2]);
    const column = table.columns.find((c) => c.name === local);
    if (column) {
      column.fk = true;
      column.references = {
        table: target[target.length - 1],
        column: unquoteIdent(fk[3].split(",")[0])
      };
    }
    return;
  }
  const unique = body.match(/^UNIQUE\s*\(([^)]+)\)/i);
  if (unique) {
    const cols = unique[1].split(",").map(unquoteIdent);
    table.uniques.push(cols);
    if (cols.length === 1) {
      const column = table.columns.find((c) => c.name === cols[0]);
      if (column) column.unique = true;
    }
  }
}
function relationshipFor(child, column, parentName) {
  const required = !column.nullable;
  const unique = column.unique;
  const parentSide = required ? "||" : "|o";
  const childSide = unique ? "o|" : "o{";
  return `  ${sanitizeIdent(parentName)} ${parentSide}--${childSide} ${sanitizeIdent(child.name)} : "${sanitizeIdent(column.name)}"`;
}
function viewLine(meta) {
  const contract = (meta.views || []).some((view) => view === "graphql" || view === "proto");
  return contract ? "View: contract view from GraphQL/proto SDL; not a physical database schema." : null;
}
function renderErd(tables, meta) {
  const view = viewLine(meta);
  const lines = [
    "# \u7269\u7406 ERD\uFF08\u81EA\u52A8\u751F\u6210\uFF09",
    "",
    `Generated from: ${meta.source} at ${meta.ref}. Do not edit.`,
    `Generator: generate-docs.mjs v${GENERATOR_VERSION}.`,
    ...view ? [view] : [],
    "",
    "```mermaid",
    "erDiagram"
  ];
  for (const table of tables) {
    lines.push(`  ${sanitizeIdent(table.name)} {`);
    for (const column of table.columns) {
      const keys = [];
      if (column.pk) keys.push("PK");
      if (column.fk) keys.push("FK");
      if (column.unique && !column.pk) keys.push("UK");
      const suffix = keys.length ? ` ${keys.join(", ")}` : "";
      lines.push(`    ${mermaidType(column.type)} ${sanitizeIdent(column.name)}${suffix}`);
    }
    lines.push("  }");
  }
  const relationships = [];
  for (const table of tables) {
    for (const column of table.columns) {
      if (!column.references) continue;
      const parentExists = tables.some((t) => t.name === column.references.table);
      if (!parentExists) continue;
      relationships.push(relationshipFor(table, column, column.references.table));
    }
  }
  relationships.sort(compareStrings);
  if (relationships.length) {
    lines.push("");
    lines.push(...relationships);
  }
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}
function renderDictionary(tables, meta) {
  const view = viewLine(meta);
  const lines = [
    "<!-- BEGIN GENERATED: structural block. Do not edit between these markers. -->",
    "",
    `Generated from: ${meta.source} at ${meta.ref}. Do not edit.`,
    `Generator: generate-docs.mjs v${GENERATOR_VERSION}.`,
    ...view ? [view] : [],
    "",
    "| table | column | type | nullable | default | key |",
    "| --- | --- | --- | --- | --- | --- |"
  ];
  for (const table of tables) {
    for (const column of table.columns) {
      const keys = [];
      if (column.pk) keys.push("PK");
      if (column.fk) keys.push(`FK\u2192${column.references.table}.${column.references.column}`);
      if (column.unique && !column.pk) keys.push("UK");
      const cells = [
        table.name,
        column.name,
        column.type,
        column.nullable ? "yes" : "no",
        column.default === null ? "" : column.default,
        keys.join(", ")
      ].map((cell) => String(cell).replace(/\|/g, "\\|"));
      lines.push(`| ${cells.join(" | ")} |`);
    }
  }
  lines.push("");
  lines.push("<!-- END GENERATED -->");
  lines.push("");
  return lines.join("\n");
}
var DICT_BEGIN = "<!-- BEGIN GENERATED";
var DICT_END = "<!-- END GENERATED -->";
var DEFAULT_SEMANTIC_BLOCK = `## \u8BED\u4E49\uFF08\u4EBA\u5DE5\u7EF4\u62A4\uFF09

Status: stale
Last verified: 1970-01-01
Owner: @unassigned

> \u7531\u4EBA\u586B\u5199\uFF1A\u4E1A\u52A1\u542B\u4E49\u3001\u679A\u4E3E\u53D6\u503C\u3001PII \u7EA7\u522B\u3002\u6B64\u533A\u5757\u4E0D\u88AB\u751F\u6210\u5668\u6539\u5199\u3002
> \u586B\u5B8C\u540E\u628A Status \u6539\u6210 current\uFF0CLast verified \u6539\u6210\u4ECA\u5929\uFF0COwner \u6539\u6210\u5177\u4F53\u7684\u4EBA\u3002

| \u5B57\u6BB5 | \u4E1A\u52A1\u542B\u4E49 | \u53D6\u503C / \u679A\u4E3E | PII | \u5907\u6CE8 |
| --- | --- | --- | --- | --- |
`;
function mergeDictionary(existing, generatedBlock, relPath) {
  if (existing === null) return `${generatedBlock}
${DEFAULT_SEMANTIC_BLOCK}`;
  const begin = existing.indexOf(DICT_BEGIN);
  const end = existing.indexOf(DICT_END);
  if (begin === -1 || end === -1 || end < begin) {
    throw new MergeConflictError(
      `${relPath} exists but has no "<!-- BEGIN GENERATED" / "<!-- END GENERATED -->" markers. Wrap the structural table in those markers once, or delete the file and let the generator recreate it. Refusing to guess which lines are generated.`
    );
  }
  const afterEnd = existing.indexOf("\n", end);
  const tail = afterEnd === -1 ? "" : existing.slice(afterEnd + 1);
  const head = existing.slice(0, begin);
  return `${head}${generatedBlock}${tail}`;
}
function graphqlFields(body) {
  const fields = [];
  let current = "";
  let depth = 0;
  for (const ch of body) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "\n" && depth === 0) {
      if (current.trim()) fields.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) fields.push(current.trim());
  return fields;
}
function parseGraphqlSchema(text) {
  const cleaned = text.replace(/"""[\s\S]*?"""/g, "").replace(/#[^\n]*/g, "");
  const tables = [];
  const typeRe = /\b(type|input|interface)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:implements[^{]+)?\{/g;
  let match;
  while ((match = typeRe.exec(cleaned)) !== null) {
    const name = match[2];
    const start = typeRe.lastIndex;
    let depth = 1;
    let i = start;
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === "{") depth += 1;
      else if (cleaned[i] === "}") depth -= 1;
      i += 1;
    }
    const body = cleaned.slice(start, i - 1);
    const columns = [];
    for (const field of graphqlFields(body)) {
      const fm = field.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?\s*:\s*(\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_]*)(!?)/);
      if (!fm) continue;
      const fieldName = fm[1];
      const typeExpr = fm[2] + fm[3];
      const baseType = typeExpr.replace(/[\[\]!]/g, "");
      columns.push({
        name: fieldName,
        type: baseType.toLowerCase(),
        nullable: !typeExpr.endsWith("!"),
        default: null,
        pk: false,
        fk: false,
        unique: false,
        references: null,
        list: typeExpr.includes("[")
      });
    }
    tables.push({ name, columns, uniques: [] });
  }
  const byLower = new Map(tables.map((table) => [table.name.toLowerCase(), table.name]));
  for (const table of tables) {
    for (const column of table.columns) {
      if (column.name.toLowerCase() === "id" && column.type === "id" && !column.nullable) column.pk = true;
      const target = byLower.get(column.type);
      if (target) {
        column.fk = true;
        column.references = { table: target, column: "id" };
      }
      if (column.list) column.nullable = true;
    }
  }
  return tables.map(({ name, columns, uniques }) => ({
    name,
    columns: columns.map(({ list: _list, ...column }) => column),
    uniques
  }));
}
var PROTO_SCALARS = /* @__PURE__ */ new Set([
  "double",
  "float",
  "int32",
  "int64",
  "uint32",
  "uint64",
  "sint32",
  "sint64",
  "fixed32",
  "fixed64",
  "sfixed32",
  "sfixed64",
  "bool",
  "string",
  "bytes"
]);
function parseProtoSchema(text) {
  const cleaned = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const tables = [];
  const messageRe = /\bmessage\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/g;
  let match;
  while ((match = messageRe.exec(cleaned)) !== null) {
    const name = match[1];
    const start = messageRe.lastIndex;
    let depth = 1;
    let i = start;
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === "{") depth += 1;
      else if (cleaned[i] === "}") depth -= 1;
      i += 1;
    }
    const body = cleaned.slice(start, i - 1);
    const flatBody = body.replace(/\bmessage\s+[A-Za-z_][A-Za-z0-9_]*\s*\{[^{}]*\}/g, "");
    const columns = [];
    for (const line of flatBody.split(/\r?\n/)) {
      const fm = line.trim().match(/^(repeated\s+|optional\s+|required\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\d+\s*;/);
      if (!fm) continue;
      const qualifier = (fm[1] || "").trim();
      const rawType = fm[2];
      const fieldName = fm[3];
      const baseType = rawType.split(".").pop();
      columns.push({
        name: fieldName,
        type: baseType.toLowerCase(),
        // proto3 scalars are non-null by default; optional/repeated and
        // message-typed fields are nullable.
        nullable: qualifier === "optional",
        default: null,
        pk: false,
        fk: false,
        unique: false,
        references: null,
        repeated: qualifier === "repeated",
        scalar: PROTO_SCALARS.has(baseType.toLowerCase())
      });
    }
    tables.push({ name, columns, uniques: [] });
  }
  const byLower = new Map(tables.map((table) => [table.name.toLowerCase(), table.name]));
  for (const table of tables) {
    for (const column of table.columns) {
      if (column.name.toLowerCase() === "id" && !column.nullable) column.pk = true;
      const target = byLower.get(column.type);
      if (target) {
        column.fk = true;
        column.nullable = true;
        column.references = { table: target, column: "id" };
      }
      if (column.repeated) column.nullable = true;
    }
  }
  return tables.map(({ name, columns, uniques }) => ({
    name,
    columns: columns.map(({ repeated: _repeated, scalar: _scalar, ...column }) => column),
    uniques
  }));
}
function readSources(source) {
  const entries = [];
  for (const file of source.files) {
    const ext = path.extname(file).toLowerCase();
    if (UNSUPPORTED_EXTENSIONS.has(ext)) {
      throw new UnsupportedSourceError(
        `${UNSUPPORTED_EXTENSIONS.get(ext)} is not supported yet: ${file}`
      );
    }
    const sql = fs.readFileSync(file, "utf8");
    if (ext === ".sql") {
      entries.push({ file, kind: "sql", text: sql });
    } else if (ext === ".prisma") {
      entries.push({ file, kind: "prisma", text: sql });
    } else if (ext === ".json") {
      entries.push({ file, kind: "json", text: sql });
    } else if (ext === ".graphql" || ext === ".gql") {
      entries.push({ file, kind: "graphql", text: sql });
    } else if (ext === ".proto") {
      entries.push({ file, kind: "proto", text: sql });
    } else {
      throw new UnsupportedSourceError(`unsupported schema extension "${ext}": ${file}`);
    }
  }
  return entries;
}
function prismaType(prismaType2) {
  const base = String(prismaType2 || "").replace(/\[.*\]/g, "").replace(/\?$/, "").trim().toLowerCase().split(/\s+/)[0];
  return base.replace(/[^a-z0-9_]/g, "_") || "unknown";
}
function parsePrismaSchema(text) {
  const tables = [];
  let currentTable = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i].trim();
    const modelMatch = raw.match(/^model\s+(\w+)\s*\{/);
    if (modelMatch) {
      currentTable = { name: modelMatch[1], columns: [], uniques: [] };
      tables.push(currentTable);
      continue;
    }
    if (raw === "}" && currentTable) {
      currentTable = null;
      continue;
    }
    if (!currentTable) continue;
    if (raw.startsWith("//") || raw.startsWith("/*") || raw.startsWith("datasource") || raw.startsWith("generator") || raw.startsWith("enum")) continue;
    const fieldMatch = raw.match(/^(\w+)\s+([\w\[\]\?]+)(\s+@[^\n]*)?$/);
    if (!fieldMatch) continue;
    const name = fieldMatch[1];
    const prismaTypeRaw = fieldMatch[2];
    const attrs = fieldMatch[3] || "";
    const type = prismaType(prismaTypeRaw);
    const nullable = !/\b@id\b/.test(attrs) && !/\b@unique\b/.test(attrs);
    const pk = /\b@id\b/.test(attrs);
    const unique = /\b@unique\b/.test(attrs);
    const fk = /\b@relation\b/.test(attrs);
    const references = null;
    currentTable.columns.push({
      name,
      type,
      nullable,
      default: null,
      pk,
      fk,
      unique,
      references
    });
  }
  return tables;
}
function parseJsonSchema(text) {
  let root;
  try {
    root = JSON.parse(text);
  } catch {
    return [];
  }
  if (!root || typeof root !== "object" || !root.properties) return [];
  const tables = [];
  const objectName = root.title || root.id || "Root";
  const properties = root.properties || {};
  const required = Array.isArray(root.required) ? new Set(root.required) : /* @__PURE__ */ new Set();
  const columns = [];
  for (const [name, value] of Object.entries(properties)) {
    if (!value || typeof value !== "object") continue;
    const type = String(value.type || "unknown").toLowerCase();
    columns.push({
      name,
      type: type.replace(/[^a-z0-9_]/g, "_") || "unknown",
      nullable: !required.has(name),
      default: null,
      pk: false,
      fk: false,
      unique: false,
      references: null
    });
  }
  tables.push({ name: objectName, columns, uniques: [] });
  const refs = [];
  function collectRefs(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) collectRefs(item);
      return;
    }
    if (typeof node.$ref === "string") refs.push(node.$ref);
    for (const value of Object.values(node)) collectRefs(value);
  }
  collectRefs(root);
  const defs = root.$defs || root.definitions || {};
  for (const ref of refs) {
    const match = ref.match(/^#\/\$defs\/([^/]+)$/) || ref.match(/#\/definitions\/([^/]+)$/);
    if (!match) continue;
    const def = defs[match[1]];
    if (!def || !def.properties) continue;
    const subColumns = [];
    const subRequired = Array.isArray(def.required) ? new Set(def.required) : /* @__PURE__ */ new Set();
    for (const [name, value] of Object.entries(def.properties)) {
      if (!value || typeof value !== "object") continue;
      const type = String(value.type || "unknown").toLowerCase();
      subColumns.push({
        name,
        type: type.replace(/[^a-z0-9_]/g, "_") || "unknown",
        nullable: !subRequired.has(name),
        default: null,
        pk: false,
        fk: false,
        unique: false,
        references: null
      });
    }
    tables.push({ name: match[1], columns: subColumns, uniques: [] });
  }
  return tables;
}
function generate(source, meta) {
  const entries = readSources(source);
  meta.views = [...new Set(entries.map((entry) => {
    if (entry.kind === "graphql") return "graphql";
    if (entry.kind === "proto") return "proto";
    return "schema";
  }))].sort(compareStrings);
  const tables = [];
  for (const entry of entries) {
    let parsed;
    if (entry.kind === "sql") parsed = parseSqlDdl(entry.text);
    else if (entry.kind === "prisma") parsed = parsePrismaSchema(entry.text);
    else if (entry.kind === "json") parsed = parseJsonSchema(entry.text);
    else if (entry.kind === "graphql") parsed = parseGraphqlSchema(entry.text);
    else if (entry.kind === "proto") parsed = parseProtoSchema(entry.text);
    tables.push(...parsed);
  }
  if (tables.length === 0) {
    throw new UnsupportedSourceError(
      `no table definition found in ${source.files.map((f) => path.basename(f)).join(", ")}`
    );
  }
  const byName = /* @__PURE__ */ new Map();
  for (const table of tables) {
    if (byName.has(table.name)) {
      const existing = byName.get(table.name);
      existing.columns.push(...table.columns);
      existing.uniques.push(...table.uniques);
    } else {
      byName.set(table.name, { ...table, columns: [...table.columns], uniques: [...table.uniques] });
    }
  }
  const merged = [...byName.values()].sort((a, b) => compareStrings(a.name, b.name));
  return {
    tables: merged,
    erd: renderErd(merged, meta),
    dictionary: renderDictionary(merged, meta)
  };
}
function describeSource(root, source) {
  if (!source) return null;
  return source.files.map((file) => path.relative(root, file).split(path.sep).join("/")).join(", ");
}
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`generate-docs: ${err.message}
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
    console.error(`generate-docs: project root not found: ${root}`);
    process.exit(2);
  }
  let source;
  if (options.source) {
    const resolved = path.resolve(root, options.source);
    if (!fs.existsSync(resolved)) {
      console.error(`generate-docs: schema source not found: ${resolved}`);
      process.exit(2);
    }
    source = fs.statSync(resolved).isDirectory() ? {
      kind: "dir",
      path: resolved,
      files: fs.readdirSync(resolved).filter((name) => name.endsWith(".sql")).sort(compareStrings).map((name) => path.join(resolved, name))
    } : { kind: "file", path: resolved, files: [resolved] };
  } else {
    source = detectSource(root);
  }
  const outPath = path.resolve(root, options.out);
  const dictPath = path.resolve(root, options.dict);
  if (!source || source.files.length === 0) {
    const payload2 = {
      ok: false,
      error: "no schema source found; pass --source FILE",
      searched: SOURCE_CANDIDATES
    };
    if (options.json) console.log(JSON.stringify(payload2, null, 2));
    else {
      console.error("generate-docs: no schema source found. Searched:");
      for (const candidate of SOURCE_CANDIDATES) console.error(`  ${candidate}`);
    }
    process.exit(2);
  }
  const meta = { source: describeSource(root, source), ref: options.ref };
  if (options.plan) {
    const plan = {
      generator: GENERATOR_VERSION,
      root,
      source: { kind: source.kind, files: source.files.map((f) => path.relative(root, f)) },
      outputs: { erd: path.relative(root, outPath), dictionary: path.relative(root, dictPath) },
      ref: options.ref,
      supported: ["SQL DDL (*.sql)", "Prisma (*.prisma)", "JSON Schema (*.json)", "GraphQL SDL (*.graphql/*.gql)", "protobuf SDL (*.proto)"],
      unsupported: [...UNSUPPORTED_EXTENSIONS.values()],
      determinism: "source bytes + generator version + --ref only; no clock, locale, or git"
    };
    if (options.json) console.log(JSON.stringify({ ok: true, ...plan }, null, 2));
    else {
      console.log("generate-docs plan");
      console.log(`  source: ${plan.source.files.join(", ")}`);
      console.log(`  ERD:    ${plan.outputs.erd}`);
      console.log(`  dict:   ${plan.outputs.dictionary}`);
      console.log(`  ref:    ${plan.ref}`);
      console.log(`  supported: ${plan.supported.join(", ")}`);
    }
    return;
  }
  let generated;
  try {
    generated = generate(source, meta);
  } catch (err) {
    if (err instanceof UnsupportedSourceError) {
      const payload2 = { ok: false, error: err.message };
      if (options.json) console.log(JSON.stringify(payload2, null, 2));
      else console.error(`generate-docs: ${err.message}`);
      process.exit(2);
    }
    throw err;
  }
  const existingDict = fs.existsSync(dictPath) ? fs.readFileSync(dictPath, "utf8") : null;
  let mergedDict;
  try {
    mergedDict = mergeDictionary(existingDict, generated.dictionary, path.relative(root, dictPath));
  } catch (err) {
    if (err instanceof MergeConflictError) {
      const payload2 = { ok: false, error: err.message };
      if (options.json) console.log(JSON.stringify(payload2, null, 2));
      else console.error(`generate-docs: ${err.message}`);
      process.exit(2);
    }
    throw err;
  }
  if (options.check) {
    const diffs = [];
    for (const [target, expected] of [
      [outPath, generated.erd],
      [dictPath, mergedDict]
    ]) {
      const actual = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
      if (actual === null) diffs.push({ file: path.relative(root, target), reason: "missing" });
      else if (actual !== expected) {
        diffs.push({ file: path.relative(root, target), reason: "content differs" });
      }
    }
    const payload2 = {
      ok: diffs.length === 0,
      check: true,
      generator: GENERATOR_VERSION,
      tables: generated.tables.length,
      diffs
    };
    if (options.json) console.log(JSON.stringify(payload2, null, 2));
    else if (diffs.length === 0) {
      console.log(
        `generate-docs --check: ${generated.tables.length} table(s) match the committed documents.`
      );
    } else {
      console.error("generate-docs --check: generated output differs from the committed files:");
      for (const diff of diffs) console.error(`  ${diff.file}: ${diff.reason}`);
      console.error("Run without --check to regenerate, then review the diff.");
    }
    process.exit(diffs.length === 0 ? 0 : 1);
  }
  for (const [target, content] of [
    [outPath, generated.erd],
    [dictPath, mergedDict]
  ]) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const payload = {
    ok: true,
    generator: GENERATOR_VERSION,
    source: meta.source,
    ref: meta.ref,
    tables: generated.tables.length,
    written: [path.relative(root, outPath), path.relative(root, dictPath)]
  };
  if (options.json) console.log(JSON.stringify(payload, null, 2));
  else {
    console.log(
      `generate-docs: ${generated.tables.length} table(s) -> ${payload.written.join(", ")}`
    );
  }
}
try {
  main();
} catch (err) {
  console.error(`generate-docs: unexpected error: ${err && err.stack ? err.stack : err}`);
  process.exit(2);
}
