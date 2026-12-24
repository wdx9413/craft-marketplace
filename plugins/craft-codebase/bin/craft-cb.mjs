#!/usr/bin/env node

// craft-codebase/runtime-path.ts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isUtf8 } from "node:buffer";

// craft-codebase/structural-parser.ts
import path from "node:path";
function detectLanguage(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".java") return "java";
  if (ext === ".ts" || ext === ".tsx" || ext === ".mts" || ext === ".cts") return "typescript";
  if (ext === ".js" || ext === ".jsx" || ext === ".mjs" || ext === ".cjs") return "javascript";
  if (ext === ".py") return "python";
  if (ext === ".go") return "go";
  return null;
}
function expandLeadingContext(lines, startLine, language) {
  let idx = Math.max(0, startLine - 1);
  let inBlockComment = false;
  while (idx > 0) {
    const prev = lines[idx - 1].trim();
    if (inBlockComment) {
      idx -= 1;
      if (prev.startsWith("/*")) inBlockComment = false;
      continue;
    }
    if (prev === "") break;
    if (language === "python") {
      if (prev.startsWith("@") || prev.startsWith("#")) {
        idx -= 1;
        continue;
      }
      break;
    }
    if (prev.startsWith("@") || prev.startsWith("//") || prev.startsWith("*")) {
      idx -= 1;
      continue;
    }
    if (prev.endsWith("*/")) {
      idx -= 1;
      if (!prev.startsWith("/*")) inBlockComment = true;
      continue;
    }
    if (prev.startsWith("/*")) {
      idx -= 1;
      continue;
    }
    break;
  }
  return idx + 1;
}
function findBraceBlockEnd(lines, startIdx, language) {
  let depth = 0;
  let seenOpen = false;
  let inBlockComment = false;
  let inBacktick = false;
  const templateExprBraces = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i];
    let quote = null;
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      const next = line[c + 1];
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          c += 1;
        }
        continue;
      }
      if (quote) {
        if (ch === "\\") {
          c += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (inBacktick) {
        if (language !== "go" && ch === "\\") {
          c += 1;
          continue;
        }
        if (language !== "go" && ch === "$" && next === "{") {
          inBacktick = false;
          templateExprBraces.push(0);
          c += 1;
          continue;
        }
        if (ch === "`") inBacktick = false;
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        c += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "`") {
        inBacktick = true;
        continue;
      }
      if (ch === "{") {
        if (templateExprBraces.length > 0) {
          templateExprBraces[templateExprBraces.length - 1] += 1;
        } else {
          depth += 1;
          seenOpen = true;
        }
      } else if (ch === "}") {
        if (templateExprBraces.length > 0) {
          const top = templateExprBraces[templateExprBraces.length - 1];
          if (top > 0) {
            templateExprBraces[templateExprBraces.length - 1] = top - 1;
          } else {
            templateExprBraces.pop();
            inBacktick = true;
          }
        } else {
          depth -= 1;
          if (seenOpen && depth <= 0) return i + 1;
        }
      }
    }
    if (!seenOpen && !inBlockComment && !inBacktick && line.trim().endsWith(";")) return i + 1;
  }
  return startIdx + 1;
}
function scanPythonTripleQuoteState(line, current) {
  let state = current;
  let singleQuote = null;
  for (let c = 0; c < line.length; c += 1) {
    const ch = line[c];
    if (state) {
      if (ch === "\\") {
        c += 1;
        continue;
      }
      if (line.startsWith(state, c)) {
        state = null;
        c += 2;
      }
      continue;
    }
    if (singleQuote) {
      if (ch === "\\") {
        c += 1;
        continue;
      }
      if (ch === singleQuote) singleQuote = null;
      continue;
    }
    if (ch === "#") break;
    if (line.startsWith('"""', c)) {
      state = '"""';
      c += 2;
    } else if (line.startsWith("'''", c)) {
      state = "'''";
      c += 2;
    } else if (ch === '"' || ch === "'") {
      singleQuote = ch;
    }
  }
  return state;
}
function findPythonBlockEnd(lines, startIdx) {
  const baseLine = lines[startIdx];
  const baseIndent = baseLine.length - baseLine.trimStart().length;
  let end = startIdx + 1;
  let tripleQuote = null;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    const raw = lines[i];
    if (tripleQuote) {
      end = i + 1;
      tripleQuote = scanPythonTripleQuoteState(raw, tripleQuote);
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent <= baseIndent) break;
    end = i + 1;
    tripleQuote = scanPythonTripleQuoteState(raw, null);
  }
  return end;
}
function cleanSignature(line) {
  return line.trim().replace(/\s*\{\s*$/u, "").replace(/\s*:\s*$/u, "").replace(/\s+/gu, " ");
}
function stripCCommentsPreservingLines(content) {
  const out = [];
  let inBlock = false;
  let quote = null;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    const next = content[i + 1];
    if (inBlock) {
      if (ch === "\n") {
        out.push("\n");
      } else if (ch === "*" && next === "/") {
        inBlock = false;
        out.push("  ");
        i += 1;
      } else {
        out.push(" ");
      }
      continue;
    }
    if (quote) {
      out.push(ch);
      if (ch === "\\" && i + 1 < content.length) {
        out.push(content[i + 1]);
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < content.length && content[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      if (i < content.length) out.push("\n");
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      out.push("  ");
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    }
    out.push(ch);
  }
  return out.join("");
}
function lineNumberAt(text2, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text2[i] === "\n") line += 1;
  }
  return line;
}
var TS_IMPORT_FROM_RE = /\bimport\s+(?:type\s+)?[^;'"`]+?\s+from\s+["']([^"'\n]+)["']/gu;
var TS_SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])\s*import\s+["']([^"'\n]+)["']/gu;
var TS_EXPORT_FROM_RE = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^{};'"]*\})\s+from\s+["']([^"'\n]+)["']/gu;
var TS_REQUIRE_RE = /\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/gu;
var TS_DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/gu;
var GO_IMPORT_SINGLE_RE = /^\s*import\s+(?:(?:[A-Za-z_]\w*|_|\.)\s+)?"([^"]+)"/u;
var GO_IMPORT_ENTRY_RE = /^\s*(?:(?:[A-Za-z_]\w*|_|\.)\s+)?"([^"]+)"/u;
var JAVA_IMPORT_RE = /^\s*import\s+(?:static\s+)?([A-Za-z_][\w.*]*)\s*;/u;
function extractImports(content, language) {
  const normalized = content.replace(/\r\n/gu, "\n");
  const imports = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (target, kind, line) => {
    const cleaned = target.trim();
    if (!cleaned) return;
    const key = `${line}\0${kind}\0${cleaned}`;
    if (seen.has(key)) return;
    seen.add(key);
    imports.push({ target: cleaned, kind, line });
  };
  if (language === "typescript" || language === "javascript") {
    const stripped = stripCCommentsPreservingLines(normalized);
    const collect = (re, kind) => {
      re.lastIndex = 0;
      for (const m of stripped.matchAll(re)) {
        add(m[1], kind, lineNumberAt(stripped, m.index));
      }
    };
    collect(TS_IMPORT_FROM_RE, "es");
    collect(TS_SIDE_EFFECT_IMPORT_RE, "es");
    collect(TS_EXPORT_FROM_RE, "reexport");
    collect(TS_REQUIRE_RE, "require");
    collect(TS_DYNAMIC_IMPORT_RE, "dynamic");
    return imports.sort((a, b) => a.line - b.line || a.target.localeCompare(b.target));
  }
  if (language === "python") {
    const lines2 = normalized.split("\n");
    let tripleQuote = null;
    for (let i = 0; i < lines2.length; i += 1) {
      const raw = lines2[i];
      if (tripleQuote) {
        tripleQuote = scanPythonTripleQuoteState(raw, tripleQuote);
        continue;
      }
      tripleQuote = scanPythonTripleQuoteState(raw, null);
      const code = raw.replace(/#.*$/u, "").trim();
      if (!code) continue;
      const impMatch = code.match(/^import\s+(.+)$/u);
      if (impMatch) {
        for (const part of impMatch[1].split(",")) {
          const mod = part.trim().split(/\s+as\s+/u)[0].trim();
          if (mod) add(mod, "python", i + 1);
        }
        continue;
      }
      const fromMatch = code.match(/^from\s+(\.+[A-Za-z_][\w.]*|\.+|[A-Za-z_][\w.]*)\s+import\s+(.+)$/u);
      if (fromMatch) {
        const mod = fromMatch[1];
        let namesSpec = fromMatch[2];
        const startLine = i + 1;
        if (namesSpec.includes("(") && !namesSpec.includes(")")) {
          while (i + 1 < lines2.length) {
            i += 1;
            const nextCode = lines2[i].replace(/#.*$/u, "").trim();
            namesSpec += ` ${nextCode}`;
            if (nextCode.includes(")")) break;
          }
        }
        if (/^\.+$/u.test(mod)) {
          const inner = namesSpec.replace(/[()]/gu, "");
          for (const part of inner.split(",")) {
            const sym = part.trim().split(/\s+as\s+/u)[0].trim();
            if (sym && sym !== "*") add(`${mod}${sym}`, "python", startLine);
          }
        } else {
          add(mod, "python", startLine);
        }
      }
    }
    return imports;
  }
  if (language === "go") {
    const lines2 = stripCCommentsPreservingLines(normalized).split("\n");
    let inImportGroup = false;
    for (let i = 0; i < lines2.length; i += 1) {
      const line = lines2[i];
      if (inImportGroup) {
        if (/^\s*\)/u.test(line)) {
          inImportGroup = false;
          continue;
        }
        const entry = line.match(GO_IMPORT_ENTRY_RE);
        if (entry) add(entry[1], "go", i + 1);
        continue;
      }
      if (/^\s*import\s*\(/u.test(line)) {
        inImportGroup = true;
        continue;
      }
      const single = line.match(GO_IMPORT_SINGLE_RE);
      if (single) add(single[1], "go", i + 1);
    }
    return imports;
  }
  const lines = stripCCommentsPreservingLines(normalized).split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(JAVA_IMPORT_RE);
    if (m) add(m[1], "java", i + 1);
  }
  return imports;
}
var JAVA_TYPE_RE = /^\s*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed)\s+)*(class|interface|record|enum)\s+([A-Za-z_][\w$]*)/u;
var JAVA_METHOD_WITH_RETURN_RE = /^\s*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default)\s+)*(?:<[^>]+>\s+)?([A-Za-z_][\w$<>,.?[\]]*(?:\s*\[\s*\])*)\s+([A-Za-z_][\w$]*)\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\s*(?:\{|;)\s*$/u;
var JAVA_CTOR_RE = /^\s*(?:(?:public|protected|private)\s+)*([A-Za-z_][\w$]*)\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\s*\{\s*$/u;
var JAVA_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "try", "else", "return", "new", "throw", "synchronized", "assert", "package", "import", "case", "yield"]);
var TS_DECL_RE = /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/u;
var TS_ARROW_RE = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/u;
var TS_METHOD_RE = /^\s*(?:(?:public|private|protected|static|readonly|override|async|get|set)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]+>)?\s*\([^)]*\)\s*(?::[^{;]+)?\s*\{/u;
var TS_CONTROL = /* @__PURE__ */ new Set(["if", "for", "while", "switch", "catch", "function", "constructor", "return", "super", "else", "try"]);
var PY_CLASS_RE = /^\s*class\s+([A-Za-z_]\w*)/u;
var PY_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/u;
var GO_TYPE_RE = /^\s*type\s+([A-Za-z_]\w*)\s*(?:\[[^\]]+\]\s*)?(?:=\s*)?(struct|interface|\S+)/u;
var GO_GROUP_TYPE_RE = /^\s*([A-Za-z_]\w*)\s*(?:\[[^\]]+\]\s*)?(?:=\s*)?(struct|interface|\S+)/u;
var GO_FUNC_RE = /^\s*func\s+(?:\(([^)]+)\)\s*)?([A-Za-z_]\w*)\s*(?:\[[^\]]+\])?\s*\(/u;
var CALL_TOKEN_RE = /\b([A-Za-z_$][\w$]*)\s*\(/gu;
var SKIP_CALLS = /* @__PURE__ */ new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "return",
  "throw",
  "new",
  "typeof",
  "super",
  "this",
  "function",
  "class",
  "def",
  "func",
  "import",
  "from",
  "require",
  "print",
  "println",
  "len",
  "make",
  "append"
]);
function joinMultiLineHeader(codeLines, startIndex, maxLookahead = 8) {
  const first = codeLines[startIndex];
  if (!first.includes("(")) return first;
  let depth = 0;
  for (const ch of first) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
  }
  if (depth <= 0) return first;
  let combined = first.trimEnd();
  const end = Math.min(codeLines.length - 1, startIndex + maxLookahead);
  for (let j = startIndex + 1; j <= end; j += 1) {
    const next = codeLines[j].trim();
    if (!next) continue;
    combined += ` ${next}`;
    for (const ch of next) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
    }
    if (depth <= 0 && (next.includes("{") || next.endsWith(";") || next.includes("=>") || next.endsWith(")"))) {
      break;
    }
  }
  return combined;
}
function enclosingParent(containers, lineNo) {
  for (let k = containers.length - 1; k >= 0; k -= 1) {
    if (lineNo <= containers[k].endLine) return containers[k].name;
  }
  return void 0;
}
function extractGoReceiverType(receiver) {
  if (!receiver) return void 0;
  const parts = receiver.trim().split(/\s+/u);
  const rawType = parts[parts.length - 1] ?? "";
  const cleaned = rawType.replace(/^\*/u, "").replace(/\[.*$/u, "").trim();
  return /^[A-Za-z_]\w*$/u.test(cleaned) ? cleaned : void 0;
}
function extractReferences(codeLines, rawLines, declNamesByLine, skipLines) {
  const refs = [];
  for (let i = 0; i < codeLines.length; i += 1) {
    const lineNo = i + 1;
    if (skipLines.has(lineNo)) continue;
    const declaredHere = declNamesByLine.get(lineNo);
    const code = codeLines[i];
    const trimmedCode = code.trim();
    if (!trimmedCode || trimmedCode.startsWith("//") || trimmedCode.startsWith("#") || trimmedCode.startsWith("*") || trimmedCode.startsWith("/*")) continue;
    const trimmedRaw = (rawLines[i] ?? code).trim();
    const seenOnLine = /* @__PURE__ */ new Set();
    for (const match of code.matchAll(CALL_TOKEN_RE)) {
      const name = match[1];
      if (SKIP_CALLS.has(name) || name.length < 2 || seenOnLine.has(name) || declaredHere?.has(name)) continue;
      seenOnLine.add(name);
      refs.push({ symbolName: name, line: lineNo, snippet: trimmedRaw.slice(0, 120) });
    }
  }
  return refs;
}
function parseSourceStructure(filePath, content, language) {
  const lang = language ?? detectLanguage(filePath);
  if (!lang) throw new Error(`unsupported language for ${filePath}`);
  const normalized = content.replace(/\r\n/gu, "\n");
  const lines = normalized.split("\n");
  const codeLines = lang === "python" ? lines : stripCCommentsPreservingLines(normalized).split("\n");
  const symbols = [];
  const declNamesByLine = /* @__PURE__ */ new Map();
  const skipRefLines = /* @__PURE__ */ new Set();
  const containers = [];
  const recordDecl = (lineNo, name) => {
    const set = declNamesByLine.get(lineNo) ?? /* @__PURE__ */ new Set();
    set.add(name);
    declNamesByLine.set(lineNo, set);
  };
  const pushSymbol = (sym, explicitParent) => {
    const parent = explicitParent ?? (sym.kind === "method" || sym.kind === "constructor" ? enclosingParent(containers, sym.startLine) : void 0);
    symbols.push({
      ...sym,
      ...parent ? { parentSymbol: parent, qualifiedName: `${parent}.${sym.name}` } : { qualifiedName: sym.name }
    });
    if (["class", "interface", "record", "struct", "enum"].includes(sym.kind)) {
      containers.push({ name: sym.name, endLine: sym.endLine });
    }
    recordDecl(sym.startLine, sym.name);
  };
  let pyTripleQuote = null;
  let inGoTypeGroup = false;
  let javaMethodEndLine = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = codeLines[i];
    const lineNo = i + 1;
    if (lang === "python") {
      if (pyTripleQuote) {
        skipRefLines.add(lineNo);
        pyTripleQuote = scanPythonTripleQuoteState(line, pyTripleQuote);
        continue;
      }
      const nextTriple = scanPythonTripleQuoteState(line, null);
      if (nextTriple) {
        skipRefLines.add(lineNo);
        pyTripleQuote = nextTriple;
        continue;
      }
      if (/^\s*(?:"""[\s\S]*"""|'''[\s\S]*''')\s*$/u.test(line)) {
        skipRefLines.add(lineNo);
        continue;
      }
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (lang === "java") {
      const typeMatch = line.match(JAVA_TYPE_RE);
      if (typeMatch) {
        const kind = typeMatch[1];
        const name = typeMatch[2];
        pushSymbol({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i, lang), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        continue;
      }
      if (lineNo <= javaMethodEndLine) continue;
      const parent = enclosingParent(containers, lineNo);
      const header = joinMultiLineHeader(codeLines, i);
      if (!header.includes("=") && !trimmed.startsWith("@")) {
        const retMatch = header.match(JAVA_METHOD_WITH_RETURN_RE);
        if (retMatch && !JAVA_CONTROL.has(retMatch[1]) && !JAVA_CONTROL.has(retMatch[2])) {
          const name = retMatch[2];
          const endLine = header.trimEnd().endsWith(";") ? lineNo : findBraceBlockEnd(lines, i, lang);
          if (endLine > lineNo) javaMethodEndLine = endLine;
          pushSymbol({ name, kind: "method", startLine: lineNo, endLine, docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(header) });
          continue;
        }
        const ctorMatch = parent ? header.match(JAVA_CTOR_RE) : null;
        if (ctorMatch && ctorMatch[1] === parent && !JAVA_CONTROL.has(ctorMatch[1])) {
          const name = ctorMatch[1];
          const endLine = findBraceBlockEnd(lines, i, lang);
          if (endLine > lineNo) javaMethodEndLine = endLine;
          pushSymbol({ name, kind: "constructor", startLine: lineNo, endLine, docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(header) });
        }
      }
      continue;
    }
    if (lang === "typescript" || lang === "javascript") {
      const declMatch = line.match(TS_DECL_RE);
      if (declMatch) {
        const kind = declMatch[1];
        const name = declMatch[2];
        pushSymbol({ name, kind, startLine: lineNo, endLine: findBraceBlockEnd(lines, i, lang), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        continue;
      }
      const header = joinMultiLineHeader(codeLines, i);
      const arrowMatch = header.match(TS_ARROW_RE);
      if (arrowMatch) {
        const name = arrowMatch[1];
        pushSymbol({ name, kind: "function", startLine: lineNo, endLine: findBraceBlockEnd(lines, i, lang), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(header) });
        continue;
      }
      const methodMatch = header.match(TS_METHOD_RE);
      if (methodMatch && !TS_CONTROL.has(methodMatch[1])) {
        const name = methodMatch[1];
        pushSymbol({ name, kind: "method", startLine: lineNo, endLine: findBraceBlockEnd(lines, i, lang), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(header) });
      }
      continue;
    }
    if (lang === "python") {
      const clsMatch = line.match(PY_CLASS_RE);
      if (clsMatch) {
        const name = clsMatch[1];
        pushSymbol({ name, kind: "class", startLine: lineNo, endLine: findPythonBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        continue;
      }
      const defMatch = line.match(PY_DEF_RE);
      if (defMatch) {
        const name = defMatch[1];
        const isMethod = line.length - line.trimStart().length > 0;
        pushSymbol({ name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findPythonBlockEnd(lines, i), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
      }
      continue;
    }
    if (lang === "go") {
      if (/^\s*type\s*\(\s*$/u.test(line)) {
        inGoTypeGroup = true;
        continue;
      }
      if (inGoTypeGroup) {
        if (/^\s*\)\s*$/u.test(line) && !enclosingParent(containers, lineNo)) {
          inGoTypeGroup = false;
          continue;
        }
        if (enclosingParent(containers, lineNo)) continue;
        const groupMatch = line.match(GO_GROUP_TYPE_RE);
        if (groupMatch) {
          const name = groupMatch[1];
          const rawKind = groupMatch[2];
          const kind = rawKind === "struct" || rawKind === "interface" ? rawKind : "type";
          const endLine = rawKind === "struct" || rawKind === "interface" ? findBraceBlockEnd(lines, i, lang) : lineNo;
          pushSymbol({ name, kind, startLine: lineNo, endLine, docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
          continue;
        }
      }
      const typeMatch = line.match(GO_TYPE_RE);
      if (typeMatch) {
        const name = typeMatch[1];
        const rawKind = typeMatch[2];
        const kind = rawKind === "struct" || rawKind === "interface" ? rawKind : "type";
        const endLine = rawKind === "struct" || rawKind === "interface" ? findBraceBlockEnd(lines, i, lang) : lineNo;
        pushSymbol({ name, kind, startLine: lineNo, endLine, docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(line) });
        continue;
      }
      const header = joinMultiLineHeader(codeLines, i);
      const funcMatch = header.match(GO_FUNC_RE);
      if (funcMatch) {
        const receiverType = extractGoReceiverType(funcMatch[1]);
        const name = funcMatch[2];
        const isMethod = Boolean(funcMatch[1]);
        pushSymbol(
          { name, kind: isMethod ? "method" : "function", startLine: lineNo, endLine: findBraceBlockEnd(lines, i, lang), docStartLine: expandLeadingContext(lines, lineNo, lang), signature: cleanSignature(header) },
          receiverType
        );
      }
    }
  }
  return {
    language: lang,
    symbols,
    references: extractReferences(codeLines, lines, declNamesByLine, skipRefLines),
    imports: extractImports(normalized, lang)
  };
}
var defaultStructuralBackend = {
  name: "craft-structural-v1",
  parse: (filePath, content, language) => parseSourceStructure(filePath, content, language)
};

// craft-codebase/runtime-path.ts
function ref(value) {
  return createHash("sha256").update(JSON.stringify([value])).digest("hex").slice(0, 24);
}
function readReport(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 1048576) throw Error("Expected regular report up to 1 MiB");
    const data = Buffer.alloc(stat.size);
    if (readSync(fd, data) !== data.length || !isUtf8(data)) throw Error("Unreadable report");
    return JSON.parse(data.toString());
  } finally {
    closeSync(fd);
  }
}
function git(root, args, maxBuffer) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    cwd: root,
    env: { PATH: process.env.PATH, GIT_NO_LAZY_FETCH: "1" },
    timeout: 1500,
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer,
    encoding: "utf8"
  });
}
function repository(root, pinned) {
  const commit = pinned ?? git(root, ["rev-parse", "--verify", "HEAD^{commit}"], 128).trim();
  const tree = git(root, ["ls-tree", "--full-tree", "-rz", commit], 4194304);
  const files = /* @__PURE__ */ new Map();
  for (const row of tree.split("\0")) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\r\n]+)$/u.exec(row);
    if (match && detectLanguage(match[2])) {
      files.set(ref(match[2]), { blob: match[1], file: match[2] });
    }
  }
  return { root, commit, files };
}
function locate(frame, repos) {
  const repo = repos.get(frame.revision);
  const { source } = frame;
  if (!repo || !source || !Number.isSafeInteger(source.line)) return null;
  const entry = repo.files.get(source.path);
  if (!entry) return null;
  const text2 = git(repo.root, ["cat-file", "blob", entry.blob], 131072);
  const lines = text2.split("\n");
  if (lines.some((line) => line.length > 4096)) return null;
  const parsed = parseSourceStructure(entry.file, text2);
  const symbols = parsed.symbols.filter((symbol) => symbol.startLine <= source.line && source.line <= symbol.endLine);
  if (!symbols.length) return null;
  return {
    span: frame.span,
    commit: repo.commit,
    file: entry.file,
    language: parsed.language,
    line: source.line,
    declarations: symbols.map(({ name, startLine, endLine }) => ({ name, startLine, endLine }))
  };
}
function identifier(value) {
  return typeof value === "string" && /^[a-f0-9]{24}$/u.test(value);
}
function runtimePath(file, roots) {
  return mapReport(readReport(file), roots);
}
function mapReport(report, roots, pinned) {
  const frames = report.timeline;
  if (!Array.isArray(frames) || frames.length > 50 || roots.length > 8 || new Set(frames.map((item) => item.span)).size !== frames.length) throw Error("Invalid trace bounds");
  const parents = new Map(frames.map((frame) => [frame.span, frame.parent]));
  for (const frame of frames) {
    let cursor = frame.parent;
    const visited = /* @__PURE__ */ new Set();
    while (cursor && parents.has(cursor)) {
      if (visited.has(cursor)) throw Error("Circular trace");
      visited.add(cursor);
      cursor = parents.get(cursor);
    }
  }
  const repos = new Map(roots.map((root) => {
    const repo = repository(root, pinned);
    return [ref(repo.commit), repo];
  }));
  const nodes = [];
  const edges = [];
  for (const frame of frames) {
    if (![frame.trace, frame.span, frame.service, frame.environment].every(identifier)) continue;
    const node = locate(frame, repos);
    if (node) nodes.push(node);
  }
  const connected = new Set(nodes.map((node) => node.span));
  for (const frame of frames) {
    const parent = frames.find((other) => other.span === frame.parent);
    if (!parent || !connected.has(frame.span) || !connected.has(parent.span) || frame.environment !== parent.environment || frame.trace !== parent.trace) continue;
    const crossService = frame.service !== parent.service;
    edges.push({ from: parent.span, to: frame.span, crossService });
  }
  const unresolved = frames.length - nodes.length;
  const complete = report.status === "observed" && report.omitted === 0 && nodes.length > 0 && !unresolved && edges.length === frames.filter((frame) => frame.parent !== null).length;
  return { status: complete ? "mapped" : "partial", nodes, edges, unresolved };
}

// craft-codebase/history.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
function symbolHistory(root, target, revisions) {
  if (process.env.CRAFT_CB_GRAPH === "off") return { status: "disabled" };
  if (!detectLanguage(target)) return { status: "unsupported" };
  const changes = [];
  let previous;
  let skipped = 0;
  for (const item of revisions.slice(0, 11).reverse()) {
    const commit = item.split(" ")[0];
    try {
      const source = execFileSync2(
        "git",
        ["cat-file", "blob", `${commit}:${target}`],
        { cwd: root, encoding: "utf8", timeout: 1e3, maxBuffer: 262144, stdio: ["ignore", "pipe", "ignore"] }
      );
      const lines = source.split("\n");
      if (lines.some((line) => line.length > 4096)) throw Error("Oversized source line");
      const current = /* @__PURE__ */ new Map();
      const { symbols } = parseSourceStructure(target, source);
      if (symbols.length > 512) throw Error("Symbol budget exceeded");
      for (const { name, startLine, endLine } of symbols) {
        const body = lines.slice(startLine - 1, endLine).join("\n");
        current.set(name, createHash2("sha256").update(current.get(name) ?? "").update(body).digest("hex"));
      }
      if (previous) {
        const base = previous;
        changes.unshift({
          commit,
          added: [...current.keys()].filter((name) => !base.has(name)),
          removed: [...base.keys()].filter((name) => !current.has(name)),
          modified: [...current.keys()].filter((name) => base.has(name) && base.get(name) !== current.get(name))
        });
      }
      previous = current;
    } catch {
      previous = void 0;
      skipped++;
    }
  }
  return { status: "partial", changes, skipped, truncated: revisions.length > 11 };
}

// craft-codebase/consumer-bindings.ts
var primitives = /* @__PURE__ */ new Map([
  ["string", "string"],
  ["number", "number"],
  ["boolean", "boolean"],
  ["float64", "number"],
  ["bool", "boolean"],
  ["String", "string"],
  ["str", "string"],
  ["Boolean", "boolean"],
  ["float", "number"],
  ["Double", "number"],
  ["double", "number"],
  ["Integer", "integer"],
  ["int", "integer"]
]);
function typeRisk(memberType, key, after, removed) {
  if (removed.has(key)) return "removed";
  const expected = primitives.get(memberType);
  const provider = after.get(key);
  if (!expected || !provider) return "unknown";
  const compatible = expected === provider.type || expected === "number" && provider.type === "integer";
  return compatible ? "shape-match" : "type-mismatch";
}
function namedBindings(files, fields2, after, removed, limit) {
  const result = /* @__PURE__ */ new Map();
  const unresolved = [];
  if (!fields2.size) return { result, unresolved };
  const types = /* @__PURE__ */ new Map();
  for (const file of files) {
    if (!/^[cm]?tsx?$/u.test(file.language)) continue;
    const declarations = /^(?:export\s+)?(?:interface\s+(\w+)|type\s+(\w+)\s*=)\s*\{([^{}]*)\}/gmu;
    let line = 1;
    let offset = 0;
    for (const match of file.content.matchAll(declarations)) {
      const name = match[1] || match[2];
      if (types.has(name)) {
        types.set(name, null);
        continue;
      }
      const members = /* @__PURE__ */ new Map();
      types.set(name, members);
      const start = match.index + match[0].indexOf("{") + 1;
      line += file.content.slice(offset, start).split("\n").length - 1;
      offset = start;
      for (const [index, row] of match[3].split("\n").entries()) {
        for (const part of row.split(/[;,]/u)) {
          const member = /^\s*(["']?)([\w-]+)\1(\??)\s*:\s*(\w+)\s*$/u.exec(part);
          if (!member) continue;
          const wire = member[2];
          members.set(wire, {
            member: wire,
            wire,
            memberType: member[4],
            optional: Boolean(member[3]),
            path: file.path,
            digest: file.digest,
            line: line + index
          });
        }
      }
    }
  }
  for (const field of fields2) {
    const [root, ...keys] = field.split(".");
    let owner = root;
    let leaf;
    const sources = [];
    for (const key of keys) {
      leaf = types.get(owner)?.get(key);
      if (!leaf) break;
      owner = leaf.memberType;
      sources.push({ path: leaf.path, digest: leaf.digest, line: leaf.line });
    }
    if (!leaf) {
      unresolved.push(field);
      continue;
    }
    const bindings = result.get(leaf.path) ?? [];
    if (bindings.length <= limit) {
      const risk = typeRisk(leaf.memberType, field, after, removed);
      bindings.push({ ...leaf, field, sources, risk });
    }
    result.set(leaf.path, bindings);
  }
  return { result, unresolved };
}
function consumerBindings(entry, affected, after, removed, limit) {
  const bindings = [];
  const go = entry.language === "go";
  const java = entry.language === "java";
  const python = entry.language === "py";
  if (!go && !java && !python && !/^[cm]?tsx?$/u.test(entry.language)) return bindings;
  let alias = "";
  let line = 0;
  for (const raw of entry.content.split("\n")) {
    line++;
    let match;
    if (java) {
      const property = /^\s*@JsonProperty\("([\w-]+)"\)\s*$/u.exec(raw);
      if (property) {
        alias = property[1];
        continue;
      }
      const field = /^\s*(?:private|public|protected)\s+(\w+)\s+(\w+);\s*$/u.exec(raw);
      if (field) match = ["", field[2], "", field[1], alias];
      alias = "";
    } else if (python) {
      const field = /^\s*(\w+)\s*:\s*(\w+)(\s*\|\s*None)?(?:\s*=\s*Field\(alias=["']([\w-]+)["']\))?\s*$/u.exec(raw);
      if (field) match = ["", field[1], field[3], field[2], field[4]];
    } else if (go) {
      match = /^\s*(\w+)\s+(\w+)\s+`json:"([\w-]+)(,omitempty)?"`/u.exec(raw);
    } else {
      const property = raw.replace(/^\s*(["'])([\w-]+)\1(?=\??\s*:)/u, "$2");
      match = /^\s*([\w-]+)(\??)\s*:\s*(\w+)\s*[,;]?\s*$/u.exec(property);
    }
    if (!match) continue;
    const wire = go ? match[3] : match[4] || match[1];
    if (!affected.has(wire)) continue;
    const memberType = go ? match[2] : match[3];
    const risk = typeRisk(memberType, `root.${wire}`, after, removed);
    const optional = Boolean(go ? match[4] : match[2]);
    bindings.push({ line, member: match[1], wire, memberType, optional, risk });
    if (bindings.length > limit) break;
  }
  return bindings;
}

// craft-codebase/contracts.ts
import { execFileSync as execFileSync4 } from "node:child_process";
import { existsSync as existsSync2 } from "node:fs";
import { join as join2, posix } from "node:path";

// craft-codebase/repository-files.ts
import { execFileSync as execFileSync3 } from "node:child_process";
import { createHash as createHash3 } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { extname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
var LANGUAGE_EXTENSIONS = Object.freeze({
  "typescript-javascript": [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  python: [".py"],
  java: [".java"],
  go: [".go"],
  rust: [".rs"],
  "c-cpp": [".c", ".h", ".cc", ".cxx", ".c++", ".hh", ".hpp", ".hxx", ".cpp", ".mm", ".m"],
  csharp: [".cs"],
  ruby: [".rb"],
  php: [".php"],
  jvm: [".kt", ".kts", ".scala", ".sc", ".groovy"],
  swift: [".swift"],
  dart: [".dart"],
  lua: [".lua"],
  shell: [".sh", ".bash"],
  elixir: [".ex", ".exs"],
  haskell: [".hs", ".lhs"],
  ocaml: [".ml", ".mli"],
  clojure: [".clj", ".cljs", ".cljc", ".edn"],
  perl: [".pl", ".pm"],
  r: [".r"],
  julia: [".jl"],
  zig: [".zig"],
  elm: [".elm"],
  erlang: [".erl", ".hrl"],
  fsharp: [".fs", ".fsi", ".fsx"],
  solidity: [".sol"],
  terraform: [".tf", ".tfvars", ".hcl"],
  nix: [".nix"],
  web: [".vue", ".svelte", ".astro", ".html", ".css", ".scss", ".sass", ".less"],
  sql: [".sql"],
  powershell: [".ps1", ".psm1"],
  graphql: [".graphql", ".gql"],
  protobuf: [".proto"],
  config: [".toml", ".yaml", ".yml"]
});
var LANGUAGE_GROUPS = Object.freeze(Object.fromEntries(
  Object.entries(LANGUAGE_EXTENSIONS).flatMap(([group, extensions]) => extensions.map((extension) => [extension, group]))
));
var EXTENSIONS = new Set(Object.keys(LANGUAGE_GROUPS));
var GENERATED = /(^|\/)(?:node_modules|vendor|dist|build|target|\.git|\.craft_data|\.next|venv|\.venv|virtualenv|__pycache__)(\/|$)/u;
var REPOSITORY_SELECTION_LIMITS = Object.freeze({
  maxFiles: 1500,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 24 * 1024 * 1024
});
var MAX_FILES = REPOSITORY_SELECTION_LIMITS.maxFiles;
var MAX_FILE_BYTES = REPOSITORY_SELECTION_LIMITS.maxFileBytes;
var MAX_TOTAL_BYTES = REPOSITORY_SELECTION_LIMITS.maxTotalBytes;
var GO_CONTEXT_FILES = /* @__PURE__ */ new Set(["go.mod", "go.sum", "go.work", "go.work.sum"]);
var MAX_CONTEXT_FILE_BYTES = 512 * 1024;
var MAX_CONTEXT_TOTAL_BYTES = 1024 * 1024;
var git2 = (root, args, input) => execFileSync3("git", ["-C", root, ...args], { encoding: "utf8", input, timeout: 5e3, maxBuffer: 8 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"] });
var fileVersion = (stat) => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
function hasSymlinkPath(root, path9) {
  let current = root;
  for (const component of path9.split("/")) {
    current = join(current, component);
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}
function repositoryFiles(root, _query = "", runGit = git2, includeManifests = false) {
  if (typeof _query !== "string") throw new Error("Expected text query");
  root = realpathSync(root);
  const configPath = join(root, ".craft-codebase.json");
  if (existsSync(configPath) && lstatSync(configPath).isSymbolicLink()) throw new Error("Repository config must be a regular file");
  const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("Invalid .craft-codebase.json");
  if (config.enabled !== void 0 && typeof config.enabled !== "boolean") throw new Error("enabled must be boolean");
  const excludes = config.exclude_paths ?? [];
  if (!Array.isArray(excludes) || excludes.some((p) => typeof p !== "string" || !p || isAbsolute(p) || p.includes("\\") || p.split("/").includes(".."))) throw new Error("exclude_paths must contain repository-relative paths");
  if (config.enabled === false || process.env.CRAFT_CODEBASE_AUTO_INDEX === "0") return { root, state: "disabled", files: [], context_files: [], context_files_omitted: 0, omitted: 0, omitted_by_language: {}, omitted_by_reason: {} };
  const paths = [...new Set(runGit(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean))].sort();
  const symlinkPaths = new Set(paths.filter((path9) => {
    const extension = extname(path9).toLowerCase();
    return EXTENSIONS.has(extension) && !GENERATED.test(path9) && !excludes.some((p) => path9 === p || path9.startsWith(`${String(p).replace(/\/$/u, "")}/`)) && hasSymlinkPath(root, path9);
  }));
  let ignored = "";
  try {
    ignored = runGit(root, ["check-ignore", "--no-index", "-z", "--stdin"], paths.filter((path9) => !symlinkPaths.has(path9)).map((path9) => `${path9}\0`).join(""));
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const ignoredPaths = new Set(ignored.split("\0"));
  const context_files = [];
  let contextFilesBytes = 0, context_files_omitted = 0;
  for (const path9 of paths) {
    const manifest = includeManifests && /(?:^|\/)(?:package\.json|pom\.xml|pyproject\.toml|Cargo\.toml|.*\.schema\.json|(?:openapi|swagger)\.json)$/i.test(path9);
    if (!manifest && !GO_CONTEXT_FILES.has(path9.split("/").pop()) || ignoredPaths.has(path9) || GENERATED.test(path9) || excludes.some((p) => path9 === p || path9.startsWith(`${String(p).replace(/\/$/u, "")}/`))) continue;
    const absolute = join(root, path9);
    if (!existsSync(absolute) || hasSymlinkPath(root, path9)) {
      context_files_omitted++;
      continue;
    }
    const stat = lstatSync(absolute);
    if (!stat.isFile() || stat.size > MAX_CONTEXT_FILE_BYTES || contextFilesBytes + stat.size > MAX_CONTEXT_TOTAL_BYTES) {
      context_files_omitted++;
      continue;
    }
    const content = readFileSync(absolute, "utf8");
    if (content.includes("\0")) {
      context_files_omitted++;
      continue;
    }
    contextFilesBytes += stat.size;
    context_files.push({ path: path9, content, digest: createHash3("sha256").update(content).digest("hex"), file_version: fileVersion(stat) });
  }
  const candidates = /* @__PURE__ */ new Map();
  const omitted_by_language = {};
  const omitted_by_reason = {};
  const omit = (extension, reason = "unspecified") => {
    const group = LANGUAGE_GROUPS[extension];
    omitted_by_language[group] = (omitted_by_language[group] ?? 0) + 1;
    omitted_by_reason[reason] = (omitted_by_reason[reason] ?? 0) + 1;
  };
  for (const path9 of paths) {
    const extension = extname(path9).toLowerCase();
    if (ignoredPaths.has(path9) || !EXTENSIONS.has(extension) || GENERATED.test(path9) || excludes.some((p) => path9 === p || path9.startsWith(`${String(p).replace(/\/$/u, "")}/`))) continue;
    const absolute = join(root, path9);
    if (!existsSync(absolute)) {
      if (symlinkPaths.has(path9)) omit(extension, "symlink");
      continue;
    }
    const stat = lstatSync(absolute);
    if (!stat.isFile() || hasSymlinkPath(root, path9)) {
      omit(extension, "symlink");
      continue;
    }
    if (stat.size > MAX_FILE_BYTES) {
      omit(extension, "too_large");
      continue;
    }
    const group = LANGUAGE_GROUPS[extension];
    const queue = candidates.get(group) ?? [];
    queue.push({ path: path9, absolute, size: stat.size, extension, file_version: fileVersion(stat) });
    candidates.set(group, queue);
  }
  const groups = [...candidates.keys()].sort();
  const cursors = new Map(groups.map((group) => [group, 0]));
  const files = [];
  let bytes = 0;
  let progressed = true;
  while (files.length < MAX_FILES && bytes < MAX_TOTAL_BYTES && progressed) {
    progressed = false;
    for (const group of groups) {
      if (bytes >= MAX_TOTAL_BYTES) break;
      const queue = candidates.get(group);
      const cursor = cursors.get(group);
      if (cursor >= queue.length) continue;
      progressed = true;
      const candidate = queue[cursor];
      cursors.set(group, cursor + 1);
      if (bytes + candidate.size > MAX_TOTAL_BYTES) {
        omit(candidate.extension, "total_budget");
        continue;
      }
      const content = readFileSync(candidate.absolute, "utf8");
      if (content.includes("\0")) {
        omit(candidate.extension, "binary");
        continue;
      }
      bytes += candidate.size;
      files.push({ path: candidate.path, content, digest: createHash3("sha256").update(content).digest("hex"), language: candidate.extension.slice(1), file_version: candidate.file_version });
    }
  }
  for (const [group, queue] of candidates) {
    const remaining = queue.length - cursors.get(group);
    if (remaining > 0) {
      omitted_by_language[group] = (omitted_by_language[group] ?? 0) + remaining;
      const reason = bytes >= MAX_TOTAL_BYTES ? "total_budget" : "file_budget";
      omitted_by_reason[reason] = (omitted_by_reason[reason] ?? 0) + remaining;
    }
  }
  files.sort((left, right) => left.path < right.path ? -1 : 1);
  const omitted = Object.values(omitted_by_language).reduce((sum, count) => sum + count, 0);
  return { root, state: "ready", files, context_files, context_files_omitted, omitted, omitted_by_language, omitted_by_reason };
}

// craft-codebase/contracts.ts
function fields(file, text2, load) {
  const result = /* @__PURE__ */ new Map();
  const add = (owner, name, type, required) => {
    const id = owner + "." + name;
    if (result.has(id)) throw new Error("Ambiguous field");
    result.set(id, { name, type, required });
  };
  if (file.endsWith(".json")) {
    const doc = JSON.parse(text2);
    const schemas = doc.components?.schemas ?? doc.definitions ?? doc.$defs ?? { root: doc };
    const documents = /* @__PURE__ */ new Map([[file, doc]]);
    let budget = 5e3;
    const resolve3 = (schema, source = file, depth = 0) => {
      if (--budget < 0 || depth > 24 || schema.oneOf || schema.anyOf) throw Error("Unsupported or cyclic schema");
      if (schema.$ref) {
        const [relative2, pointer] = schema.$ref.split("#");
        if (!/^\/(?:[\w.-]+\/)*[\w.-]+$/u.test(pointer || "") || !/^[\w./-]*$/u.test(relative2) || relative2.startsWith("/") || relative2.split("/").includes("..")) throw Error("Unsafe reference");
        const target = relative2 ? posix.join(posix.dirname(source), relative2) : source;
        if (!documents.has(target)) {
          if (documents.size >= 16) throw Error("Reference budget exceeded");
          documents.set(target, JSON.parse(load(target)));
        }
        let value = documents.get(target);
        for (const key of pointer.slice(1).split("/")) {
          if (!Object.hasOwn(value, key)) throw Error("Missing reference");
          value = value[key];
        }
        return resolve3(value, target, depth + 1);
      }
      if (schema.allOf) {
        const properties = /* @__PURE__ */ Object.create(null);
        const required = /* @__PURE__ */ new Set();
        for (const part of [...schema.allOf, { properties: schema.properties, required: schema.required }]) {
          const item = resolve3(part, source, depth + 1);
          for (const name of item.required ?? []) required.add(name);
          for (const [name, value] of Object.entries(item.properties ?? {})) {
            if (name in properties) throw Error("Overlapping composition");
            properties[name] = value;
          }
        }
        return { properties, required: [...required] };
      }
      if (schema.type === "array") return { ...schema, items: resolve3(schema.items, source, depth + 1) };
      if (!schema.properties) return schema;
      return {
        ...schema,
        properties: Object.fromEntries(Object.entries(schema.properties).map(([name, value]) => [name, resolve3(value, source, depth + 1)]))
      };
    };
    const visit = (owner, schema) => {
      if (schema.required !== void 0 && !Array.isArray(schema.required)) throw new Error("Invalid required list");
      for (const [name, field] of Object.entries(schema.properties)) {
        const item = field.type === "array" ? field.items : field;
        const type = item.type ?? (item.properties && "object");
        if (typeof type !== "string") throw new Error("Unresolved schema");
        const array = field.type === "array";
        add(owner, name, array ? "array/" + type : type, Boolean(schema.required?.includes(name)));
        if (item.properties) visit(owner + "." + name + (array ? "[]" : ""), item);
      }
    };
    for (const [key, schema] of Object.entries(schemas)) visit(key, resolve3(schema));
    if ((doc.definitions || doc.$defs) && doc.properties) visit("root", resolve3(doc));
  } else {
    const source = text2.replace(/\/\*[\s\S]*?\*\/|(?:\/\/|#|--).*$/gm, "");
    for (const [, owner, body] of source.matchAll(/\bmessage\s+(\w+)\s*\{([^{}]*)\}/g)) {
      for (const [, label, type, name, tag] of body.matchAll(/(?:(required|repeated|optional)\s+)?([\w.]+)\s+(\w+)\s*=\s*(\d+)/g)) {
        add(owner, name, [label === "repeated", type, tag].join("/"), label === "required");
      }
    }
    for (const [, owner, body] of source.matchAll(/\b(?:type|input)\s+(\w+)\s*\{([^{}]*)\}/g)) {
      for (const [, name, type, required] of body.matchAll(/(\w+)\s*:\s*(\w+|\[\w+!?\])(!?)/g)) add(owner, name, type, !!required);
    }
    for (const [, owner, body] of source.matchAll(/\bCREATE\s+TABLE\s+(\w+)\s*\(([^;]+)\)/gi)) {
      for (const row of body.split(",")) {
        const col = /^\s*(\w+)\s+(\w+)/.exec(row);
        if (col) add(owner, col[1], col[2].toLowerCase(), /not\s+null/i.test(row));
      }
    }
  }
  return result;
}
function compareContract(root, file, base, peers, limit = 50) {
  const unresolved = { status: "unresolved", file };
  const repo = repositoryFiles(root, "", void 0, true);
  const current = [...repo.files, ...repo.context_files].find((f) => f.path === file);
  if (base.startsWith("-") || !/\.(?:proto|graphql|gql|sql|json)$/.test(file) || !Number.isInteger(limit) || limit < 1 || limit > 500) return unresolved;
  try {
    if (!current) {
      const deleted = execFileSync4("git", [
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-renames",
        "--name-only",
        "--diff-filter=D",
        "-z",
        base,
        "--",
        file
      ], {
        cwd: root,
        timeout: 3e3,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
      });
      if (deleted !== file + "\0" || existsSync2(join2(root, file))) return unresolved;
    }
    const old = execFileSync4("git", ["cat-file", "blob", base + ":" + file], {
      cwd: root,
      timeout: 3e3,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    const indexed = new Map(repo.context_files.map((entry) => [entry.path, entry.content]));
    const load = (name) => {
      const content = indexed.get(name);
      if (content === void 0 || !name.endsWith(".schema.json")) throw Error("Unavailable schema");
      return content;
    };
    const before = fields(file, old, (name) => {
      load(name);
      return execFileSync4("git", ["cat-file", "blob", base + ":" + name], {
        cwd: root,
        timeout: 3e3,
        encoding: "utf8",
        maxBuffer: 524288,
        stdio: ["ignore", "pipe", "ignore"]
      });
    });
    const after = current ? fields(file, current.content, load) : /* @__PURE__ */ new Map();
    if (!before.size || current && !after.size && !file.endsWith(".json")) return { ...unresolved, reason: "no-supported-fields" };
    const changes = [];
    for (const [field, prior] of before) {
      const next = after.get(field);
      if (!next) changes.push({ field, name: prior.name, issue: "removed" });
      else {
        if (next.type !== prior.type) changes.push({ field, name: prior.name, issue: "type-or-tag" });
        if (next.required !== prior.required) changes.push({ field, name: prior.name, issue: "required-changed" });
      }
    }
    for (const [field, next] of after) {
      if (next.required && !before.has(field)) changes.push({ field, name: next.name, issue: "new-required" });
    }
    const nested = new Set(changes.map((change) => change.field).filter((key) => /^(?!root\.)\w+(?:\.[\w-]+){2,}$/u.test(key)));
    const affected = new Set(changes.filter((change) => !nested.has(change.field)).map((change) => change.name));
    const removed = new Set(changes.filter((item) => item.issue === "removed").map((item) => item.field));
    const consumers = peers.map((peer) => {
      const files = repositoryFiles(peer);
      const { result: named, unresolved: missing } = namedBindings(files.files, nested, after, removed, limit);
      const matches = [];
      let truncated = missing.length > limit;
      for (const entry of files.files) {
        const names = /* @__PURE__ */ new Set();
        for (const token of entry.content.matchAll(/\w+/g)) if (affected.has(token[0])) names.add(token[0]);
        for (const [, , wire] of entry.content.matchAll(/(["'])(\w+(?:-\w+)+)(?:,omitempty)?\1/gu)) {
          if (affected.has(wire)) names.add(wire);
        }
        const resolved = named.get(entry.path) ?? [];
        for (const binding of resolved) names.add(binding.wire);
        if (names.size > limit) truncated = true;
        if (names.size) {
          const bindings = matches.length < limit ? [...resolved, ...consumerBindings(entry, affected, after, removed, limit)] : [];
          if (bindings.length > limit) truncated = true;
          const affectedFields = [...names].slice(0, limit);
          matches.push({ path: entry.path, fields: affectedFields, bindings: bindings.slice(0, limit) });
        }
      }
      const tests = matches.filter((item) => /(?:^|\/)(?:tests?\/|test[-_])|[.-](?:test|spec)\./iu.test(item.path));
      return {
        peer: files.root,
        tests: tests.slice(0, limit).map((item) => item.path),
        state: files.state,
        omitted: files.omitted,
        unresolvedNamedFields: missing.slice(0, limit),
        candidates: matches.slice(0, limit),
        truncated: truncated || matches.length > limit
      };
    });
    return {
      status: "partial",
      provider: file,
      deleted: !current,
      base,
      changes: changes.slice(0, limit),
      truncated: changes.length > limit,
      consumers,
      confidence: "structural-subset-and-text-candidates"
    };
  } catch {
    return { ...unresolved, reason: "unsupported-or-unavailable-contract" };
  }
}

// ../craft-common/craft-common-base/dist/context-assets.js
import { realpathSync as realpathSync2, existsSync as existsSync3 } from "node:fs";
import { resolve as resolve2, relative, isAbsolute as isAbsolute2, dirname, join as join3, sep } from "node:path";

// ../craft-common/craft-common-base/dist/digest.js
import { createHash as createHash4 } from "node:crypto";

// ../craft-common/craft-common-base/dist/scope-policy.js
var COGNITIVE_SCOPE_KINDS = ["user", "project", "workspace", "task", "session", "team", "organization", "global"];

// ../craft-common/craft-common-base/dist/validation.js
var SCOPE_KINDS = new Set(COGNITIVE_SCOPE_KINDS);

// ../craft-common/craft-common-base/dist/context-assets.js
function knowledgeEntries(root, targets, locations = []) {
  const base = realpathSync2(root);
  const dirs = /* @__PURE__ */ new Set(["."]);
  for (const target of targets.slice(0, 100)) {
    const rel = relative(base, resolve2(base, target));
    if (rel.startsWith("..") || isAbsolute2(rel))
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
      candidates.add(join3(dir, file));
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
    const full = resolve2(base, candidate);
    if (!full.startsWith(base + sep) || !existsSync3(full) || realpathSync2(full) !== full)
      continue;
    found.push(candidate);
  }
  return found;
}

// craft-codebase/profile.ts
import { posix as posix2 } from "node:path";
import { execFileSync as execFileSync5 } from "node:child_process";
function inspectProject(root, command, target, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("expected --max 1..500");
  if (command === "history") {
    if (!target || target.startsWith("/") || target.split("/").includes("..")) throw new Error("expected relative file");
    return execFileSync5(
      "git",
      ["--literal-pathspecs", "log", "-n", String(limit), "--format=%H %as", "--", target],
      { cwd: root, encoding: "utf8", timeout: 3e3 }
    ).trim().split("\n").filter(Boolean);
  }
  const repo = repositoryFiles(root, "", void 0, true);
  const languages = /* @__PURE__ */ new Map();
  const modules = /* @__PURE__ */ new Map();
  const contracts = [];
  const entries = [];
  const matches = [];
  if (command === "field" && !/^[a-zA-Z_$][\w$]{0,127}$/.test(target)) throw new Error("expected field identifier");
  const pattern = command !== "field" ? /(?:)/ : new RegExp(`(?<![\\w$])${target.replaceAll("$", "\\$")}(?![\\w$])`);
  const manifests = repo.context_files.map((file) => {
    if (!/(^|\/)package\.json$/.test(file.path)) return { path: file.path };
    try {
      const pkg = JSON.parse(file.content);
      return { path: file.path, scripts: Object.keys(pkg.scripts ?? {}), dependencies: Object.keys(pkg.dependencies ?? {}) };
    } catch {
      return { path: file.path, unresolved: true };
    }
  });
  for (const file of [...repo.files, ...repo.context_files.map((f) => ({ ...f, language: "manifest" }))]) {
    languages.set(file.language, (languages.get(file.language) ?? 0) + 1);
    const module = file.path.includes("/") ? file.path.split("/")[0] : ".";
    modules.set(module, (modules.get(module) ?? 0) + 1);
    if (/\.(proto|graphql|gql|sql|schema\.json)$|(?:openapi|swagger)\./i.test(file.path)) contracts.push(file.path);
    if (/(?:^|\/)(?:main|index|app|server|cli|__main__)\./i.test(file.path)) entries.push(file.path);
    if (command !== "field" || matches.length > limit) continue;
    let line = 0;
    for (const text2 of file.content.split("\n")) {
      line++;
      const match = pattern.exec(text2);
      if (!match) continue;
      const tail = text2.slice(match.index + target.length);
      let kind = "reference";
      if (/^\s*=(?!=|>)/.test(tail)) kind = "possible-write";
      else if (/^\s*\??:/.test(tail)) kind = "possible-definition";
      matches.push({ file: file.path, line, kind });
      if (matches.length > limit) break;
    }
  }
  const candidates = command === "field" ? matches : contracts;
  const coverage = {
    state: repo.state,
    scanned: repo.files.length + manifests.length,
    omitted: repo.omitted + repo.context_files_omitted,
    reasons: repo.omitted_by_reason,
    confidence: "text-candidates",
    truncated: candidates.length > limit
  };
  if (command === "field" || command === "contracts") return { ...coverage, candidates: candidates.slice(0, limit) };
  return {
    ...coverage,
    knowledge: knowledgeEntries(root, target ? [target] : [...modules.keys()].slice(0, limit)),
    manifests,
    languages: Object.fromEntries(languages),
    modules: Object.fromEntries(modules),
    entries: entries.slice(0, limit),
    contracts: contracts.slice(0, limit),
    truncated: coverage.truncated || entries.length > limit
  };
}
function boundary(root, from, to, limit = 50) {
  if (![from, to].every((dir) => dir && /^[\w.-]+(?:\/[\w.-]+)*$/u.test(dir) && !dir.split("/").some((segment) => segment === "." || segment === "..")) || !Number.isInteger(limit) || limit < 1 || limit > 500) throw Error("Expected two repo-relative directories and --max 1..500");
  const repo = repositoryFiles(root);
  const candidates = [];
  let scanned = 0;
  let unresolved = 0;
  for (const file of repo.files) {
    if (!file.path.startsWith(from + "/")) continue;
    if (!/^[cm]?[jt]sx?$/u.test(file.language)) {
      unresolved++;
      continue;
    }
    scanned++;
    const imports = /(?:\bfrom\s+|\b(?:import|require)\s*\(?\s*)['"](\.{1,2}\/[^'"\r\n]+)['"]/gu;
    for (const match of file.content.matchAll(imports)) {
      const target = posix2.join(posix2.dirname(file.path), match[1]);
      if (!target.startsWith(to + "/")) continue;
      if (candidates.length <= limit) candidates.push({ file: file.path, target });
    }
  }
  return {
    from,
    to,
    scanned,
    unresolved,
    omitted: repo.omitted,
    state: repo.state,
    confidence: "relative-import-candidates",
    truncated: candidates.length > limit,
    candidates: candidates.slice(0, limit)
  };
}

// craft-codebase/cli.ts
import path8 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// ../craft-common/craft-common-base/dist/craft-config.js
import { existsSync as existsSync4, readFileSync as readFileSync2 } from "node:fs";
import { join as join4 } from "node:path";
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
function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function asPositiveInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
function asBoolean(value) {
  return typeof value === "boolean" ? value : void 0;
}
function asStringArray(value) {
  if (!Array.isArray(value))
    return void 0;
  const items = value.filter((item) => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
  return items.length > 0 ? items : void 0;
}
function parseLspConfig(raw) {
  const obj = asObject(raw);
  const out = {};
  for (const [lang, entry] of Object.entries(obj)) {
    const rec = asObject(entry);
    const command = asString(rec.command);
    if (!command)
      continue;
    const args = asStringArray(rec.args);
    const idleTimeoutMs = asPositiveInt(rec.idleTimeoutMs ?? rec.idle_timeout_ms);
    const queryTimeoutMs = asPositiveInt(rec.queryTimeoutMs ?? rec.query_timeout_ms);
    out[lang.toLowerCase()] = {
      command,
      ...args ? { args } : {},
      ...idleTimeoutMs ? { idleTimeoutMs } : {},
      ...queryTimeoutMs ? { queryTimeoutMs } : {}
    };
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function normalizeConfig(raw, sourcePath) {
  const v = asObject(raw.verify);
  const cb = asObject(raw.codebase);
  const ctx = asObject(raw.context);
  const rev = asObject(raw.review);
  const protocolRaw = asString(rev.protocol);
  const protocol = protocolRaw === "anthropic" || protocolRaw === "openai-compatible" ? protocolRaw : void 0;
  return {
    sourcePath,
    verify: {
      ...asString(v.build) ? { build: asString(v.build) } : {},
      ...asString(v.lint) ? { lint: asString(v.lint) } : {},
      ...asString(v.typecheck) ? { typecheck: asString(v.typecheck) } : {},
      ...asString(v.test) ? { test: asString(v.test) } : {},
      ...asStringArray(v.all) ? { all: asStringArray(v.all) } : {},
      ...asPositiveInt(v.timeoutMs ?? v.timeout_ms) ? { timeoutMs: asPositiveInt(v.timeoutMs ?? v.timeout_ms) } : {},
      ...asPositiveInt(v.maxLogLines ?? v.max_log_lines) ? { maxLogLines: asPositiveInt(v.maxLogLines ?? v.max_log_lines) } : {},
      ...asBoolean(v.antiGaming ?? v.anti_gaming) !== void 0 ? { antiGaming: asBoolean(v.antiGaming ?? v.anti_gaming) } : {},
      ...asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) ? { circuitBreakerLimit: asPositiveInt(v.circuitBreakerLimit ?? v.circuit_breaker_limit) } : {}
    },
    codebase: {
      ...asStringArray(cb.exclude) ? { exclude: asStringArray(cb.exclude) } : {},
      ...asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) ? { maxImpactItems: asPositiveInt(cb.maxImpactItems ?? cb.max_impact_items) } : {},
      ...parseLspConfig(cb.lsp) ? { lsp: parseLspConfig(cb.lsp) } : {}
    },
    context: {
      ...asPositiveInt(ctx.maxItems ?? ctx.max_items) ? { maxItems: asPositiveInt(ctx.maxItems ?? ctx.max_items) } : {},
      ...asPositiveInt(ctx.maxChars ?? ctx.max_chars) ? { maxChars: asPositiveInt(ctx.maxChars ?? ctx.max_chars) } : {},
      ...asString(ctx.globalDir ?? ctx.global_dir) ? { globalDir: asString(ctx.globalDir ?? ctx.global_dir) } : {},
      ...asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) ? { staleFailThreshold: asPositiveInt(ctx.staleFailThreshold ?? ctx.stale_fail_threshold) } : {}
    },
    review: {
      ...asString(rev.provider) ? { provider: asString(rev.provider) } : {},
      ...asString(rev.model) ? { model: asString(rev.model) } : {},
      ...asString(rev.baseUrl ?? rev.base_url) ? { baseUrl: asString(rev.baseUrl ?? rev.base_url) } : {},
      ...asString(rev.apiKeyEnv ?? rev.api_key_env) ? { apiKeyEnv: asString(rev.apiKeyEnv ?? rev.api_key_env) } : {},
      ...protocol ? { protocol } : {},
      ...asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) ? { maxDiffBytes: asPositiveInt(rev.maxDiffBytes ?? rev.max_diff_bytes) } : {}
    }
  };
}
var CONFIG_CANDIDATES = [".craft/config.yaml", ".craft/config.yml", ".craft/config.json"];
function loadCraftConfig(repoRoot) {
  for (const rel of CONFIG_CANDIDATES) {
    const full = join4(repoRoot, rel);
    if (!existsSync4(full))
      continue;
    const rawText = readFileSync2(full, "utf8");
    const parsed = rel.endsWith(".json") ? JSON.parse(rawText) : parseSimpleYaml(rawText);
    return normalizeConfig(asObject(parsed), full);
  }
  return normalizeConfig({}, null);
}

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash5 } from "node:crypto";
import fs from "node:fs";
import path2 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash5("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace.js
import { randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path3 from "node:path";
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
  const rawPrimary = options.traceDir ?? env.CRAFT_TRACE_DIR ?? path3.join(os.homedir(), ".craft-traces");
  const primaryDir = path3.resolve(rawPrimary.startsWith("~/") ? path3.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  const fallbackDir = options.repoRoot ? path3.join(path3.resolve(options.repoRoot), ".craft", "tmp") : null;
  return { primaryDir, fallbackDir };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl$/u.exec(name);
      if (!m)
        continue;
      const fileMs = Date.parse(`${m[1]}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path3.join(dir, name), { force: true });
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
    fs2.mkdirSync(dir, { recursive: true, mode: 448 });
    const target = path3.join(dir, filename);
    const isNewFile = !fs2.existsSync(target);
    fs2.appendFileSync(target, `${line}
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
  const event = {
    eventId: randomUUID(),
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host: input.host ?? detectTraceHost(env),
    repo: repoRoot ? path3.basename(path3.resolve(repoRoot)) : "(unknown)",
    duration_ms: Math.max(0, Math.round(input.durationMs)),
    outcome: input.outcome,
    metrics: repoRoot && env.SC_TASK_ID && (env.CRAFT_TASK_GROUP?.trim() || !input.metrics?.task_hash) ? { ...input.metrics, task_hash: taskHash(repoRoot, env.SC_TASK_ID, env.CRAFT_TASK_GROUP) } : input.metrics ?? {}
  };
  const day = formatDayUtc(now);
  const envRetention = Number(env.CRAFT_TRACE_RETENTION_DAYS);
  const retentionDays = options.retentionDays ?? (Number.isFinite(envRetention) && envRetention > 0 ? envRetention : DEFAULT_TRACE_RETENTION_DAYS);
  const { primaryDir, fallbackDir } = resolveTraceDirs({ ...options, repoRoot });
  const line = JSON.stringify(event);
  const primaryWritten = appendJsonl(primaryDir, `events-${day}.jsonl`, line, retentionDays, now.getTime());
  if (primaryWritten)
    return { written: true, path: primaryWritten, event };
  if (fallbackDir) {
    const fallbackWritten = appendJsonl(fallbackDir, `trace-${day}.jsonl`, line, retentionDays, now.getTime());
    if (fallbackWritten)
      return { written: true, path: fallbackWritten, event };
  }
  return { written: false, path: null, event };
}

// craft-codebase/behavior-index.ts
import { createHash as createHash6 } from "node:crypto";
var hash = (text2) => createHash6("sha256").update(text2).digest("hex");
var links = [
  ["implements", /\b(?:implements|extends)\s+([\w$]+)/u],
  ["injection", /\b(?:Autowired|Inject|Resource)\s+(?:(?:private|protected|public|final)\s+)*([\w$]+)/u],
  ["relation", /\b(?:ForeignKey|ManyToOne|OneToMany|belongsTo|hasMany)\s*\(\s*([\w$]+)/u],
  ["dynamic", /\b(?:getattr|invoke|Reflect|MethodByName|Class\.forName)\b/u]
];
function extract(file) {
  const lines = file.content.split("\n");
  const parsed = parseSourceStructure(file.path, file.content);
  const definitions = [];
  const relations = [];
  let truncated = false;
  for (const symbol of parsed.symbols) {
    if (definitions.length >= 256) {
      truncated = true;
      break;
    }
    const { name, startLine: start, endLine: end, docStartLine } = symbol;
    const header = lines.slice(docStartLine - 1, start).join(" ");
    const route = /@(?:\w+\.)?(?:route|get|post|RequestMapping|GetMapping|PostMapping)\s*\(/iu.test(header);
    const raw = lines[start - 1].split(`${name}(`)[1]?.split(")")[0];
    const parameters = raw ? raw.split(",").slice(0, 32).map((p) => {
      const names = p.trim().split(/[:=]/u)[0].trim().split(/\s+/u);
      const field = parsed.language === "java" ? names[names.length - 1] : names[0];
      return /^[a-zA-Z_$][\w$]{0,127}$/u.test(field) ? field : "";
    }) : [];
    const fingerprint = hash(lines.slice(start - 1, end).join("\n").replace(/\s+/gu, " "));
    definitions.push({ name, start, end, route, fingerprint, parameters });
  }
  for (let i = 0; i < lines.length; i++) {
    if (relations.length >= 256) {
      truncated = true;
      break;
    }
    const line = lines[i].trim();
    const text2 = /^@(Autowired|Inject|Resource)$/u.test(line) ? `${line} ${lines[i + 1]}` : line;
    for (const [kind, pattern] of links) {
      const match = pattern.exec(text2);
      if (match) relations.push({ line: i + 1, target: match[1] ?? "", kind });
    }
  }
  return { definitions, relations, truncated };
}
function behaviorIndex(db, files, target, limit) {
  if (process.env.CRAFT_CB_GRAPH === "off") {
    const report = { disabled: true, truncated: false };
    return { byName: /* @__PURE__ */ new Map(), report };
  }
  db.exec("CREATE TABLE IF NOT EXISTS behavior_units (path TEXT PRIMARY KEY, digest TEXT, body TEXT, checksum TEXT)");
  const load = db.prepare("SELECT body,checksum FROM behavior_units WHERE path=? AND digest=?");
  const put = db.prepare("INSERT OR REPLACE INTO behavior_units(path,digest,body,checksum) VALUES(?,?,?,?)");
  const byName = /* @__PURE__ */ new Map();
  const related = [];
  const paths = new Set(files.map((f) => f.path));
  let parsed = 0;
  let reused = 0;
  let truncated = false;
  let count = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { path: path9 } of db.prepare("SELECT path FROM behavior_units").all()) {
      if (!paths.has(String(path9))) db.prepare("DELETE FROM behavior_units WHERE path=?").run(path9);
    }
    for (const file of files) {
      if (!detectLanguage(file.path)) continue;
      if (count >= 16e3 || file.content.length > 262144 || file.content.split("\n").some((line) => line.length > 4096)) {
        truncated = true;
        continue;
      }
      const row = load.get(file.path, file.digest);
      let unit;
      if (typeof row?.body === "string" && hash(row.body) === row.checksum) {
        unit = JSON.parse(row.body);
        reused++;
      } else {
        unit = extract(file);
        const body = JSON.stringify(unit);
        put.run(file.path, file.digest, body, hash(body));
        parsed++;
      }
      truncated ||= unit.truncated;
      for (const symbol of unit.definitions) {
        const sites = byName.get(symbol.name) ?? [];
        sites.push({ ...symbol, path: file.path });
        byName.set(symbol.name, sites);
        count++;
      }
      for (const link of unit.relations) {
        if (link.target === target || !link.target && file.content.includes(target)) {
          if (related.length <= limit) related.push({ ...link, path: file.path });
        }
      }
    }
    db.exec("COMMIT");
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
  }
  const symbols = byName.get(target) ?? [];
  const groups = /* @__PURE__ */ new Map();
  for (const site of symbols) {
    const locations = groups.get(site.fingerprint) ?? [];
    if (locations.length < limit + 1) locations.push(`${site.path}:${site.start}`);
    groups.set(site.fingerprint, locations);
  }
  const duplicates = [...groups.values()].filter((sites) => sites.length > 1).slice(0, limit);
  return {
    byName,
    report: {
      parsed,
      reused,
      truncated: truncated || related.length > limit || symbols.length > limit,
      links: related.slice(0, limit),
      duplicates,
      symbols: symbols.slice(0, limit)
    }
  };
}
var dynamicCalls = /* @__PURE__ */ new Set(["invoke", "getattr", "MethodByName", "eval", "apply"]);
var sinkNames = /^(save|insert|persist|update|write|send|publish|emit|enqueue)$/iu;
var localAssignment = /^(?:(?:const|let|var|[\w<>]+)\s+)?([\w$]+)\s*:?=(?!=|>)\s*(.*)$/u;
var maxDepth = 8;
function parameterHops(files, byName, calls, limit) {
  const unresolved = /* @__PURE__ */ new Set();
  const hops = [];
  const boundaries = [];
  const lines = /* @__PURE__ */ new Map();
  const queue = calls.slice(0, limit).map((call) => ({ ...call, parent: null, ancestry: [] }));
  let truncated = calls.length > limit;
  for (const call of queue) {
    const { name, position, parent, ancestry } = call;
    const definitions = byName.get(name) ?? [];
    const language = detectLanguage(call.path);
    const sites = definitions.filter((site2) => detectLanguage(site2.path) === language);
    const site = sites[0];
    const parameter = site?.parameters[position];
    const key = JSON.stringify([site?.path, site?.start, position]);
    let reason = "";
    if (ancestry.length >= maxDepth) reason = "depth";
    else if (dynamicCalls.has(name)) reason = "dynamic";
    else if (!sites.length) reason = definitions.length ? "language" : "missing";
    else if (sites.length > 1) reason = "ambiguous";
    else if (!parameter) reason = "parameter";
    else if (ancestry.includes(key)) reason = "cycle";
    if (reason) {
      unresolved.add(name);
      const candidates = sites.slice(0, Math.min(8, limit)).map(({ path: path10, start }) => ({ path: path10, entry: start }));
      truncated ||= sites.length > candidates.length || reason === "depth";
      const { path: path9, line } = call;
      boundaries.push({ reason, parent, name, position, path: path9, line, candidates });
      continue;
    }
    const source = lines.get(site.path) ?? files.find((f) => f.path === site.path).content.split("\n");
    lines.set(site.path, source);
    const aliases = /* @__PURE__ */ new Set([parameter]);
    const sinks = [];
    const header = source[site.start - 1];
    const bodyStart = header.indexOf(")", header.indexOf(`${name}(`)) + 1;
    for (let i = site.start - 1; i < Math.min(site.end, site.start + 512); i++) {
      const text2 = source[i].slice(i === site.start - 1 ? bodyStart : 0).trim();
      if (/^(?:\/\/|#|\/\*|\*)/u.test(text2)) continue;
      for (const match of text2.matchAll(/([\w$]+)\s*\(([^()]*)\)/gu)) {
        const args = match[2].split(",");
        for (const [index, arg] of args.entries()) {
          if (!aliases.has(arg.trim())) continue;
          if (sinkNames.test(match[1])) {
            const kind = /^(send|publish|emit|enqueue)$/iu.test(match[1]) ? "message" : "storage";
            sinks.push({ line: i + 1, kind });
            if (!byName.has(match[1])) continue;
          }
          if (queue.length < limit) {
            queue.push({
              path: site.path,
              line: i + 1,
              name: match[1],
              position: index,
              parent: hops.length,
              ancestry: [...ancestry, key]
            });
          } else truncated = true;
        }
      }
      if (sinks.length >= 10) {
        truncated = true;
        break;
      }
      const assign = localAssignment.exec(text2);
      if (assign) {
        const rhs = assign[2].replace(/;$/u, "").trim();
        if (aliases.has(rhs)) aliases.add(assign[1]);
        else aliases.delete(assign[1]);
      }
    }
    truncated ||= site.end > site.start + 512;
    const edge = { from: call.path, line: call.line, to: site.path, entry: site.start };
    hops.push({ ...edge, name, parent, position, parameter, sinks: sinks.slice(0, 10) });
  }
  return { hops, boundaries, unresolved: [...unresolved], truncated };
}

// craft-codebase/behavior.ts
var configs = /* @__PURE__ */ new Set(["toml", "yaml", "yml"]);
var supported = /* @__PURE__ */ new Set(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "py", "go", "java", ...configs]);
var testPath = /(?:Test\.java$|\.(?:test|spec)\.[tj]sx?$|(?:^|\/)test_.*\.py$|_test\.(?:py|go)$|(?:^|\/)(?:tests?|__tests__)\/)/iu;
var identifiers = /[\w$]+(?:\.[\w$]+)*/gu;
var declaration = /\b(?:function|def|func)\s+([\w$]+)|^\s*(?:(?:public|private|protected|static|final|async)\s+)*[\w<>]+\s+([\w$]+)\s*\([^)]*\)\s*\{/u;
var stateChange = /([\w$.]+)\s*(={1,3})\s*(['"]?[\w$.:-]+['"]?)/u;
var assignment = /([\w$.]+)\s*:?=(?!=|>)(.*)/u;
var rules = [
  ["guard", /\b(?:if|elif|switch|case|while)\b/u],
  ["exception", /\b(?:throw|raise|panic)\b/u],
  ["storage", /\b(?:save|insert|persist|update|write)\s*\(/iu],
  ["message", /\b(?:send|publish|emit|enqueue)\s*\(/iu],
  ["return", /\breturn\b/u],
  ["dynamic", /\b(?:getattr|invoke|Reflect|MethodByName)\b/u]
];
var domainRules = [
  ["permission", /permission|authorize|hasRole|canAccess|accessDenied/iu],
  ["approval", /approv|reject|audit|review/iu],
  ["idempotency", /idempoten|dedup|putIfAbsent|setnx/iu],
  ["recovery", /retry|rollback|compensat|backoff/iu],
  ["consistency", /transaction|commit|compareAndSet|for update/iu],
  ["feature", /featureFlag|toggle|enabled|rollout|experiment/iu],
  ["calculation", /(?:amount|price|quantity|count|total|fee).*[+*/%-]/iu],
  ...rules.slice(2, 4),
  rules[5]
];
function behavior(db, root, mode, target, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw Error("Invalid traversal limit");
  if (!/^[\w$-]{1,128}(?:\.[\w$-]{1,128}){0,7}$/u.test(target)) throw Error("Expected a field or symbol");
  const domain = mode === "domain";
  const trackStates = domain || mode === "state";
  const repo = repositoryFiles(root);
  const { byName, report } = behaviorIndex(db, repo.files, target, limit);
  const calls = [];
  const unsupported = /* @__PURE__ */ new Set();
  const tests = /* @__PURE__ */ new Set();
  const events = [];
  const nodes = /* @__PURE__ */ new Map();
  const transitions = [];
  let truncated = false;
  for (const file of repo.files) {
    if (!file.content.includes(target)) continue;
    if (!supported.has(file.language)) {
      unsupported.add(file.language);
      continue;
    }
    const aliases = /* @__PURE__ */ new Map();
    let from;
    let guardLine;
    let inFunction = false;
    let line = 0;
    for (const raw of file.content.matchAll(/[^\n]*\n|[^\n]+$/gu)) {
      line++;
      if (raw[0].length > 4096) {
        truncated = true;
        aliases.clear();
        continue;
      }
      const source = raw[0].trim();
      if (/^(?:\/\/|#|\/\*|\*)/u.test(source)) continue;
      const code = domain ? source.replace(/"[^"]*"|'[^']*'|\x60[^\x60]*\x60|\/\/.*|#.*/gu, " ") : source;
      const entry = declaration.exec(code);
      if (entry) {
        aliases.clear();
        guardLine = void 0;
        from = void 0;
        inFunction = mode === "flow" && (entry[1] || entry[2]) === target;
      }
      const assign = assignment.exec(source);
      const tokens = code.match(identifiers) ?? [];
      const direct = tokens.some((token) => token === target || token.endsWith(`.${target}`)) || mode === "config-impact" && source.split(/[:=]/u, 1)[0].trim() === target;
      const rhs = assign ? assign[2].match(identifiers) ?? [] : tokens;
      const origin = rhs.map((token) => aliases.get(token)).find((value) => value !== void 0);
      if (assign) aliases.delete(assign[1]);
      const rule = rules.find(([, regex]) => regex.test(code))?.[0];
      if (!direct && !origin && !(inFunction && rule)) continue;
      if (events.length >= limit) {
        truncated = true;
        break;
      }
      const originLine = direct ? line : origin ?? line;
      if (assign && mode === "dataflow" && (origin || rhs.some((token) => token === target || token.endsWith(`.${target}`)))) {
        aliases.set(assign[1], originLine);
      }
      if (mode === "dataflow") {
        for (const match of source.matchAll(/([\w$]+)\s*\(([^()]*)\)/gu)) {
          for (const [position, arg] of match[2].split(",").entries()) {
            const name = arg.trim();
            if (name !== target && !name.endsWith(`.${target}`) && !aliases.has(name)) continue;
            if (calls.length <= limit) {
              calls.push({ path: file.path, line, name: match[1], position });
            }
          }
        }
      }
      if (rule === "guard") guardLine = line;
      let kind = rule ?? "reference";
      if (entry) kind = "entry";
      else if (configs.has(file.language)) kind = "configuration";
      else if (assign && !rule) kind = trackStates ? "transition" : "transform";
      if (trackStates) {
        const change = stateChange.exec(source);
        if (change && (change[1] === target || change[1].endsWith(`.${target}`))) {
          const key = `${change[1]}:${change[3]}`;
          const value = nodes.get(key) ?? nodes.size + 1;
          nodes.set(key, value);
          if (change[2] === "=") transitions.push({ path: file.path, line, from, to: value });
          else from = value;
        }
      }
      if (testPath.test(file.path)) tests.add(file.path);
      const event = { path: file.path, line, kind, originLine, guardLine };
      if (domain) {
        event.fields = [...new Set(tokens.filter((token) => token === target || token.endsWith("." + target)))];
        event.rules = domainRules.filter(([, pattern]) => pattern.test(code)).map(([name]) => name);
      }
      events.push(event);
    }
  }
  const edges = parameterHops(repo.files, byName, calls, limit);
  return {
    transitions,
    graph: { ...report, ...edges, truncated: report.truncated || edges.truncated },
    status: events.length ? "partial" : "unresolved",
    confidence: "lexical-candidate",
    events,
    tests: [...tests],
    unsupported: [...unsupported],
    truncated,
    state: repo.state,
    omitted: repo.omitted
  };
}

// craft-codebase/structural-index.ts
import { execFileSync as execFileSync6 } from "node:child_process";
import { createHash as createHash8 } from "node:crypto";
import fs4 from "node:fs";
import path5 from "node:path";
import { DatabaseSync } from "node:sqlite";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";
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
  const abs = path4.resolve(p || process.cwd());
  try {
    return fs3.realpathSync(abs);
  } catch {
    return abs;
  }
}
function sha(text2, len = 8) {
  return createHash7("sha256").update(String(text2)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs3.mkdirSync(dir, { recursive: true });
    fs3.accessSync(dir, fs3.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path4.join(options.homeDir || os2.homedir(), ".craft_data");
  if (isWritableDir(preferred)) return safeRealpath(preferred);
  const fallback = path4.join(os2.tmpdir(), "craft-data");
  try {
    fs3.mkdirSync(fallback, { recursive: true });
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
  const commonDir = safeRealpath(path4.isAbsolute(commonRaw) ? commonRaw : path4.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path4.basename(commonDir) === ".git" ? path4.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path4.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs3.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs3.existsSync(path4.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs3.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs3.existsSync(path4.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path4.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path4.sep) || path4.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path4.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path4.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash2 = sha(realCwd, 12);
    const dir = path4.join(ephemeralRoot, hash2);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash2}`,
      name: path4.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash2,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path4.join(dataRoot, "global", "knowledge"),
      envFile: path4.join(dir, "env.json"),
      projectMetaFile: path4.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path4.join(dir, "tmp"),
      codeIndexDb: path4.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path4.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path4.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path4.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path4.join(dataRoot, "projects", slug);
    const worktreeDir = path4.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path4.join(projectDir, "knowledge"),
      envFile: path4.join(projectDir, "env.json"),
      projectMetaFile: path4.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path4.join(worktreeDir, "tmp"),
      codeIndexDb: path4.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path4.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path4.join(dataRoot, "projects", slug);
    const worktreeDir = path4.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path4.join(projectDir, "knowledge"),
      envFile: path4.join(projectDir, "env.json"),
      projectMetaFile: path4.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path4.join(worktreeDir, "tmp"),
      codeIndexDb: path4.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// ../craft-common/craft-common-base/dist/compact-output.js
var DEFAULT_MAX_IMPACT_ITEMS = 15;
var HARD_MAX_IMPACT_ITEMS = 20;
var DEFAULT_MAX_OUTPUT_LINES = 150;
function formatPipeLine(location, kind, detail) {
  const cleanDetail = detail.replace(/\s+/gu, " ").trim();
  return `${location.trim()} | ${kind.trim()} | ${cleanDetail}`;
}
function directoryBucket(filePath, depth) {
  const normalized = filePath.replace(/\\/gu, "/").replace(/^\.\//u, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 1)
    return "./";
  const dirParts = parts.slice(0, Math.min(depth, parts.length - 1));
  return `${dirParts.join("/")}/`;
}
function formatBoundedList(items, options = {}) {
  const rawMax = options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS;
  const maxItems = Math.max(1, Math.min(HARD_MAX_IMPACT_ITEMS, rawMax));
  const dirDepth = Math.max(1, options.dirDepth ?? 1);
  if (items.length <= maxItems) {
    return { lines: items.map((item) => item.line), total: items.length, truncated: false, summary: null };
  }
  const counts = /* @__PURE__ */ new Map();
  for (const item of items) {
    const bucket = directoryBucket(item.path, dirDepth);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  const breakdown = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([dir, count]) => `${dir} (${count})`).join(", ");
  const summary = `\u5171 ${items.length} \u5904\uFF1A${breakdown}`;
  return {
    lines: [...items.slice(0, maxItems).map((item) => item.line), summary],
    total: items.length,
    truncated: true,
    summary
  };
}
function capOutputLines(lines, maxLines = DEFAULT_MAX_OUTPUT_LINES) {
  const limit = Math.max(1, maxLines);
  if (lines.length <= limit)
    return [...lines];
  const kept = lines.slice(0, Math.max(1, limit - 1));
  kept.push(`... truncated ${lines.length - kept.length} lines (limit ${limit})`);
  return kept;
}

// craft-codebase/structural-index.ts
var DEFAULT_EXCLUDES = /* @__PURE__ */ new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".craft",
  ".craft_data",
  "coverage",
  ".venv",
  "__pycache__",
  ".idea",
  ".gradle",
  "vendor",
  ".next"
]);
var TEST_FILE_PATTERN = /(?:Test\.java$|\.test\.[tj]sx?$|\.spec\.[tj]sx?$|^test_.*\.py$|_test\.py$|_test\.go$|(?:^|\/)(?:tests?|__tests__)\/)/iu;
var JS_TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
var JS_TO_TS_SWAP = [
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx", ".ts"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]]
];
function normalizePosixPath(p) {
  return p.split(path5.sep).join("/");
}
function readGoModuleName(repoRoot) {
  const goModPath = path5.join(repoRoot, "go.mod");
  if (!fs4.existsSync(goModPath)) return null;
  const text2 = fs4.readFileSync(goModPath, "utf8");
  const m = text2.match(/^\s*module\s+(\S+)/mu);
  return m ? m[1] : null;
}
function resolveImportTargets(fromRelPath, target, kind, repoFiles, goModule = null) {
  if (kind === "es" || kind === "reexport" || kind === "require" || kind === "dynamic") {
    if (!target.startsWith(".")) return [];
    const fromDir = path5.posix.dirname(fromRelPath);
    const base = path5.posix.normalize(path5.posix.join(fromDir, target));
    if (repoFiles.has(base)) return [base];
    for (const [jsExt, tsExts] of JS_TO_TS_SWAP) {
      if (base.endsWith(jsExt)) {
        const stem = base.slice(0, -jsExt.length);
        for (const tsExt of tsExts) {
          if (repoFiles.has(`${stem}${tsExt}`)) return [`${stem}${tsExt}`];
        }
      }
    }
    for (const ext of JS_TS_EXTENSIONS) {
      if (repoFiles.has(`${base}${ext}`)) return [`${base}${ext}`];
    }
    for (const ext of JS_TS_EXTENSIONS) {
      if (repoFiles.has(`${base}/index${ext}`)) return [`${base}/index${ext}`];
    }
    return [];
  }
  if (kind === "python") {
    if (target.startsWith(".")) {
      const dots = target.match(/^\.+/u)[0].length;
      const rest = target.slice(dots).replace(/\./gu, "/");
      let dir = path5.posix.dirname(fromRelPath);
      for (let i = 1; i < dots; i += 1) {
        dir = path5.posix.dirname(dir);
      }
      const base = dir === "." ? rest : rest ? path5.posix.join(dir, rest) : dir;
      if (repoFiles.has(`${base}.py`)) return [`${base}.py`];
      if (repoFiles.has(`${base}/__init__.py`)) return [`${base}/__init__.py`];
      return [];
    }
    const modPath = target.replace(/\./gu, "/");
    for (const candidate of [`${modPath}.py`, `${modPath}/__init__.py`, `src/${modPath}.py`, `src/${modPath}/__init__.py`]) {
      if (repoFiles.has(candidate)) return [candidate];
    }
    return [];
  }
  if (kind === "go") {
    const goFilesByDir = /* @__PURE__ */ new Map();
    for (const f of repoFiles) {
      if (!f.endsWith(".go") || f.endsWith("_test.go")) continue;
      const d = path5.posix.dirname(f);
      const list = goFilesByDir.get(d) ?? [];
      list.push(f);
      goFilesByDir.set(d, list);
    }
    if (goModule && target.startsWith(`${goModule}/`)) {
      const relDir = target.slice(goModule.length + 1);
      return (goFilesByDir.get(relDir) ?? []).sort();
    }
    if (target.includes("/")) {
      const segments = target.split("/");
      for (let i = 1; i < segments.length; i += 1) {
        const suffix = segments.slice(i).join("/");
        const matched = goFilesByDir.get(suffix);
        if (matched) return matched.sort();
      }
    }
    return [];
  }
  const javaFiles = [...repoFiles].filter((f) => f.endsWith(".java"));
  if (target.endsWith(".*")) {
    const pkgDir = target.slice(0, -2).replace(/\./gu, "/");
    return javaFiles.filter((f) => {
      const dir = path5.posix.dirname(f);
      return dir === pkgDir || dir.endsWith(`/${pkgDir}`);
    }).sort();
  }
  const exactSuffix = `${target.replace(/\./gu, "/")}.java`;
  const direct = javaFiles.filter((f) => f === exactSuffix || f.endsWith(`/${exactSuffix}`));
  if (direct.length > 0) return direct.sort();
  const lastDot = target.lastIndexOf(".");
  if (lastDot > 0) {
    const parentSuffix = `${target.slice(0, lastDot).replace(/\./gu, "/")}.java`;
    return javaFiles.filter((f) => f === parentSuffix || f.endsWith(`/${parentSuffix}`)).sort();
  }
  return [];
}
function parseUnifiedDiff(diffText) {
  const results = [];
  const lines = diffText.replace(/\r\n/gu, "\n").split("\n");
  let current = null;
  const flush = () => {
    if (!current) return;
    const status = current.isAdded ? "added" : current.isDeleted ? "deleted" : current.oldPath && current.newPath && current.oldPath !== current.newPath ? "renamed" : "modified";
    results.push({
      oldPath: current.oldPath,
      newPath: current.newPath,
      status,
      oldRanges: current.oldRanges,
      newRanges: current.newRanges
    });
  };
  for (const line of lines) {
    const header = line.match(/^diff --git a\/(.+) b\/(.+)$/u);
    if (header) {
      flush();
      current = {
        oldPath: header[1],
        newPath: header[2],
        isAdded: false,
        isDeleted: false,
        oldRanges: [],
        newRanges: []
      };
      continue;
    }
    if (!current) continue;
    if (line === "--- /dev/null") {
      current.isAdded = true;
      current.oldPath = null;
      continue;
    }
    if (line === "+++ /dev/null") {
      current.isDeleted = true;
      current.newPath = null;
      continue;
    }
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u);
    if (hunk) {
      const oldStart = Number(hunk[1]);
      const oldCount = hunk[2] === void 0 ? 1 : Number(hunk[2]);
      const newStart = Number(hunk[3]);
      const newCount = hunk[4] === void 0 ? 1 : Number(hunk[4]);
      if (oldCount > 0) current.oldRanges.push({ start: oldStart, end: oldStart + oldCount - 1 });
      if (newCount > 0) current.newRanges.push({ start: newStart, end: newStart + newCount - 1 });
    }
  }
  flush();
  return results;
}
function overlapsAny(startLine, endLine, ranges) {
  for (const r of ranges) {
    if (startLine <= r.end && endLine >= r.start) return true;
  }
  return false;
}
var StructuralCodebaseIndex = class {
  repoRoot;
  dbPath;
  #backend;
  #db;
  #excludes;
  constructor(repoRoot, options = {}) {
    this.repoRoot = path5.resolve(repoRoot);
    this.#backend = options.backend ?? defaultStructuralBackend;
    const cfg = loadCraftConfig(this.repoRoot);
    this.#excludes = /* @__PURE__ */ new Set([...DEFAULT_EXCLUDES, ...cfg.codebase.exclude ?? []]);
    this.dbPath = options.dbPath ?? resolveProjectAnchor(this.repoRoot).codeIndexDb;
    fs4.mkdirSync(path5.dirname(this.dbPath), { recursive: true });
    this.#db = new DatabaseSync(this.dbPath);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS files (
        rel_path TEXT PRIMARY KEY,
        language TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        imports_indexed INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS symbols (
        rel_path TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        doc_start_line INTEGER NOT NULL,
        signature TEXT NOT NULL,
        qualified_name TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
      CREATE INDEX IF NOT EXISTS idx_symbols_path ON symbols(rel_path);
      CREATE TABLE IF NOT EXISTS refs (
        rel_path TEXT NOT NULL,
        symbol_name TEXT NOT NULL,
        line INTEGER NOT NULL,
        snippet TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_refs_name ON refs(symbol_name);
      CREATE INDEX IF NOT EXISTS idx_refs_path ON refs(rel_path);
      CREATE TABLE IF NOT EXISTS imports (
        rel_path TEXT NOT NULL,
        target TEXT NOT NULL,
        kind TEXT NOT NULL,
        line INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_imports_path ON imports(rel_path);
      CREATE INDEX IF NOT EXISTS idx_imports_target ON imports(target);
    `);
    const cols = this.#db.prepare("PRAGMA table_info(files)").all();
    if (!cols.some((c) => c.name === "imports_indexed")) {
      this.#db.exec("ALTER TABLE files ADD COLUMN imports_indexed INTEGER NOT NULL DEFAULT 0");
    }
    const symCols = this.#db.prepare("PRAGMA table_info(symbols)").all();
    if (!symCols.some((c) => c.name === "qualified_name")) {
      this.#db.exec("ALTER TABLE symbols ADD COLUMN qualified_name TEXT");
      this.#db.exec("UPDATE files SET imports_indexed = 0");
    }
    this.#db.exec("CREATE INDEX IF NOT EXISTS idx_symbols_qname ON symbols(qualified_name)");
  }
  behavior(mode, target, limit) {
    return behavior(this.#db, this.repoRoot, mode, target, limit);
  }
  close() {
    try {
      this.#db.exec("PRAGMA wal_checkpoint(PASSIVE);");
    } catch {
    }
    this.#db.close();
  }
  walkSourceFiles(scopeRel) {
    const startDir = scopeRel ? path5.resolve(this.repoRoot, scopeRel) : this.repoRoot;
    if (!fs4.existsSync(startDir)) return [];
    const stat = fs4.statSync(startDir);
    if (stat.isFile()) {
      const rel = normalizePosixPath(path5.relative(this.repoRoot, startDir));
      return detectLanguage(rel) ? [rel] : [];
    }
    const found = [];
    const stack = [startDir];
    while (stack.length > 0) {
      const dir = stack.pop();
      for (const entry of fs4.readdirSync(dir, { withFileTypes: true })) {
        if (this.#excludes.has(entry.name)) continue;
        const full = path5.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && detectLanguage(entry.name)) {
          found.push(normalizePosixPath(path5.relative(this.repoRoot, full)));
        }
      }
    }
    return found.sort();
  }
  /** Incrementally refresh files whose `mtime_ms` + `size` + `sha256` changed, or backfill legacy DB imports. */
  sync(scopeRel) {
    const diskFiles = this.walkSourceFiles(scopeRel);
    const diskSet = new Set(diskFiles);
    const getFile = this.#db.prepare("SELECT mtime_ms, size, sha256, imports_indexed FROM files WHERE rel_path = ?");
    const upsertFile = this.#db.prepare("INSERT OR REPLACE INTO files (rel_path, language, mtime_ms, size, sha256, imports_indexed) VALUES (?, ?, ?, ?, ?, 1)");
    const deleteSymbols = this.#db.prepare("DELETE FROM symbols WHERE rel_path = ?");
    const deleteRefs = this.#db.prepare("DELETE FROM refs WHERE rel_path = ?");
    const deleteImports = this.#db.prepare("DELETE FROM imports WHERE rel_path = ?");
    const insertSymbol = this.#db.prepare("INSERT INTO symbols (rel_path, name, kind, start_line, end_line, doc_start_line, signature, qualified_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    const insertRef = this.#db.prepare("INSERT INTO refs (rel_path, symbol_name, line, snippet) VALUES (?, ?, ?, ?)");
    const insertImport = this.#db.prepare("INSERT INTO imports (rel_path, target, kind, line) VALUES (?, ?, ?, ?)");
    let parsed = 0;
    let reused = 0;
    let removed = 0;
    this.#db.exec("BEGIN");
    try {
      for (const rel of diskFiles) {
        const full = path5.join(this.repoRoot, rel);
        const st = fs4.statSync(full);
        const existing = getFile.get(rel);
        if (existing && existing.imports_indexed === 1 && existing.mtime_ms === st.mtimeMs && existing.size === st.size) {
          reused += 1;
          continue;
        }
        const content = fs4.readFileSync(full, "utf8");
        const sha2 = createHash8("sha256").update(content, "utf8").digest("hex");
        const language = detectLanguage(rel);
        if (existing && existing.imports_indexed === 1 && existing.sha256 === sha2) {
          upsertFile.run(rel, language, st.mtimeMs, st.size, sha2);
          reused += 1;
          continue;
        }
        const result = this.#backend.parse(rel, content, language);
        upsertFile.run(rel, language, st.mtimeMs, st.size, sha2);
        deleteSymbols.run(rel);
        deleteRefs.run(rel);
        deleteImports.run(rel);
        for (const sym of result.symbols) {
          insertSymbol.run(rel, sym.name, sym.kind, sym.startLine, sym.endLine, sym.docStartLine, sym.signature, sym.qualifiedName ?? sym.name);
        }
        for (const ref2 of result.references) {
          insertRef.run(rel, ref2.symbolName, ref2.line, ref2.snippet);
        }
        for (const imp of result.imports) {
          insertImport.run(rel, imp.target, imp.kind, imp.line);
        }
        parsed += 1;
      }
      if (!scopeRel) {
        const cached = this.#db.prepare("SELECT rel_path FROM files").all();
        const delFile = this.#db.prepare("DELETE FROM files WHERE rel_path = ?");
        for (const row of cached) {
          if (!diskSet.has(row.rel_path)) {
            delFile.run(row.rel_path);
            deleteSymbols.run(row.rel_path);
            deleteRefs.run(row.rel_path);
            deleteImports.run(row.rel_path);
            removed += 1;
          }
        }
      }
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    return { parsed, reused, removed };
  }
  /** Command 1: `craft-cb outline <file>` — pipe-delimited skeleton without bodies. */
  outline(fileRel) {
    const rel = normalizePosixPath(path5.relative(this.repoRoot, path5.resolve(this.repoRoot, fileRel)));
    this.sync(rel);
    const rows = this.#db.prepare(
      "SELECT rel_path, kind, start_line, end_line, signature FROM symbols WHERE rel_path = ? ORDER BY start_line ASC"
    ).all(rel);
    return capOutputLines(rows.map((r) => formatPipeLine(`${r.rel_path}:${r.start_line}-${r.end_line}`, r.kind, r.signature)));
  }
  /** Structured symbol definition lookup used by `symbol` and `--lsp` positioning. */
  findSymbolLocations(name, scopeRel) {
    this.sync(scopeRel);
    const isQualified = name.includes(".");
    const rows = isQualified ? this.#db.prepare(
      "SELECT rel_path, name, kind, start_line, end_line, signature FROM symbols WHERE qualified_name = ? ORDER BY rel_path ASC, start_line ASC"
    ).all(name) : this.#db.prepare(
      "SELECT rel_path, name, kind, start_line, end_line, signature FROM symbols WHERE name = ? ORDER BY rel_path ASC, start_line ASC"
    ).all(name);
    const filtered = scopeRel ? rows.filter((r) => r.rel_path === scopeRel || r.rel_path.startsWith(`${scopeRel.replace(/\/+$/u, "")}/`)) : rows;
    return filtered.map((r) => ({
      relPath: r.rel_path,
      name: r.name,
      kind: r.kind,
      startLine: r.start_line,
      endLine: r.end_line,
      signature: r.signature
    }));
  }
  /** Command 2: `craft-cb symbol <name> [scope]` — locate symbol definitions in pipe format. */
  symbol(name, scopeRel) {
    const locs = this.findSymbolLocations(name, scopeRel);
    return capOutputLines(locs.map((r) => formatPipeLine(`${r.relPath}:${r.startLine}-${r.endLine}`, r.kind, r.signature)));
  }
  /**
   * Command 3: `craft-cb read <file:start-end>` — slice code block while
   * automatically extending upward to capture contiguous doc comments and
   * annotations/decorators (`@Transactional`, `@Async`, Javadoc, JSDoc, etc.).
   */
  readSlice(spec, maxLines = 150) {
    const match = spec.match(/^(.+):(\d+)-(\d+)$/u);
    if (!match) throw new Error(`read expects <file:start-end>, got: ${spec}`);
    const rel = normalizePosixPath(path5.relative(this.repoRoot, path5.resolve(this.repoRoot, match[1])));
    const reqStart = Math.max(1, Number(match[2]));
    const reqEnd = Math.max(reqStart, Number(match[3]));
    const fullPath = path5.join(this.repoRoot, rel);
    if (!fs4.existsSync(fullPath)) throw new Error(`file not found: ${rel}`);
    const lines = fs4.readFileSync(fullPath, "utf8").replace(/\r\n/gu, "\n").split("\n");
    const lang = detectLanguage(rel) ?? "typescript";
    const expandedStart = expandLeadingContext(lines, reqStart, lang);
    const boundedEnd = Math.min(lines.length, reqEnd);
    const header = formatPipeLine(`${rel}:${expandedStart}-${boundedEnd}`, "slice", expandedStart < reqStart ? `expanded_from:${reqStart}` : "exact");
    const numbered = [header];
    for (let ln = expandedStart; ln <= boundedEnd; ln += 1) {
      numbered.push(`${String(ln).padStart(4, " ")} | ${lines[ln - 1]}`);
    }
    return capOutputLines(numbered, maxLines);
  }
  callers(target, testsOnly, limit = DEFAULT_MAX_IMPACT_ITEMS) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("Invalid traversal limit");
    this.sync();
    return this.traceCallers(target, testsOnly, limit);
  }
  traceCallers(target, testsOnly, limit) {
    const refs = this.#db.prepare("SELECT rel_path, line FROM refs WHERE symbol_name = ? ORDER BY rel_path, line LIMIT ?");
    const enclosing = this.#db.prepare("SELECT name FROM symbols WHERE rel_path = ? AND start_line <= ? AND end_line >= ? ORDER BY start_line DESC, end_line LIMIT 1");
    const queue = [[target]];
    const seen = /* @__PURE__ */ new Set();
    const lines = [];
    let visited = 0;
    while (queue.length) {
      const chain = queue.shift();
      const name = chain[chain.length - 1];
      if (seen.has(name)) continue;
      seen.add(name);
      const sites = refs.all(name, limit * 4 + 1);
      for (const site of sites) {
        if (++visited > limit * 4 || lines.length >= limit) return { lines, truncated: true, confidence: "candidate" };
        const test = TEST_FILE_PATTERN.test(site.rel_path);
        const owner = enclosing.get(site.rel_path, site.line, site.line);
        if (!test && owner) queue.push([...chain, owner.name]);
        if (test === testsOnly) {
          const reason = chain.join(" <- ");
          lines.push(formatPipeLine(site.rel_path + ":" + site.line, test ? "test" : "caller", reason));
        }
      }
    }
    return { lines, truncated: false, confidence: "candidate" };
  }
  /**
   * Command 4: `craft-cb impact <symbol>` — direct callers + related test files,
   * hard-capped at 15-20 items with directory-level aggregated count summary.
   */
  impact(symbolName, options = {}) {
    this.sync();
    const refRows = this.#db.prepare(
      "SELECT rel_path, line, snippet FROM refs WHERE symbol_name = ? ORDER BY rel_path ASC, line ASC"
    ).all(symbolName);
    const items = [];
    const testFiles = /* @__PURE__ */ new Set();
    let callerCount = 0;
    for (const row of refRows) {
      const isTest = TEST_FILE_PATTERN.test(row.rel_path);
      if (isTest) testFiles.add(row.rel_path);
      else callerCount += 1;
      items.push({
        path: row.rel_path,
        line: formatPipeLine(`${row.rel_path}:${row.line}`, isTest ? "test" : "caller", row.snippet)
      });
    }
    const allFiles = this.#db.prepare("SELECT rel_path FROM files").all();
    const stem = symbolName.toLowerCase();
    for (const f of allFiles) {
      if (TEST_FILE_PATTERN.test(f.rel_path) && f.rel_path.toLowerCase().includes(stem) && !testFiles.has(f.rel_path)) {
        testFiles.add(f.rel_path);
        items.push({
          path: f.rel_path,
          line: formatPipeLine(`${f.rel_path}:1`, "test", `related test for ${symbolName}`)
        });
      }
    }
    const bounded = formatBoundedList(items, { maxItems: options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS });
    return {
      lines: bounded.lines,
      callerCount,
      testCount: testFiles.size,
      verification: options.traceTests ? this.traceCallers(symbolName, true, Math.min(500, options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS)) : void 0,
      escalate: callerCount > 5,
      truncated: bounded.truncated,
      summary: bounded.summary
    };
  }
  /**
   * Command 5: `craft-cb deps <file>` — forward imports (local + external) and
   * reverse `importedBy` files across TS/JS, Python, Go, and Java.
   */
  deps(fileRel) {
    const rel = normalizePosixPath(path5.relative(this.repoRoot, path5.resolve(this.repoRoot, fileRel)));
    if (!fs4.existsSync(path5.join(this.repoRoot, rel))) {
      throw new Error(`file not found: ${rel}`);
    }
    this.sync();
    const allFileRows = this.#db.prepare("SELECT rel_path FROM files").all();
    const repoFiles = new Set(allFileRows.map((r) => r.rel_path));
    const goModule = readGoModuleName(this.repoRoot);
    const forwardRows = this.#db.prepare(
      "SELECT target, kind, line FROM imports WHERE rel_path = ? ORDER BY line ASC, target ASC"
    ).all(rel);
    const imports = forwardRows.map((row) => {
      const resolved = resolveImportTargets(rel, row.target, row.kind, repoFiles, goModule);
      return {
        target: row.target,
        resolvedPath: resolved[0] ?? null,
        kind: row.kind,
        line: row.line,
        external: resolved.length === 0
      };
    });
    const otherRows = this.#db.prepare(
      "SELECT rel_path, target, kind, line FROM imports WHERE rel_path != ? ORDER BY rel_path ASC, line ASC"
    ).all(rel);
    const importedBy = [];
    for (const row of otherRows) {
      const resolved = resolveImportTargets(row.rel_path, row.target, row.kind, repoFiles, goModule);
      if (resolved.includes(rel)) {
        importedBy.push({
          file: row.rel_path,
          target: row.target,
          kind: row.kind,
          line: row.line
        });
      }
    }
    const lines = [
      ...imports.map(
        (imp) => formatPipeLine(
          `${rel}:${imp.line}`,
          "import",
          imp.resolvedPath ? `${imp.target} -> ${imp.resolvedPath}` : `${imp.target} (external)`
        )
      ),
      ...importedBy.map(
        (rev) => formatPipeLine(`${rev.file}:${rev.line}`, "imported_by", rev.target)
      )
    ];
    return {
      file: rel,
      imports,
      importedBy,
      lines: capOutputLines(lines)
    };
  }
  readGitText(args) {
    return execFileSync6("git", [...args], {
      cwd: this.repoRoot,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"]
    });
  }
  readOldFileAtRef(ref2, relPath) {
    try {
      return this.readGitText(["show", `${ref2}:${relPath}`]);
    } catch {
      return null;
    }
  }
  /**
   * Command 6: `craft-cb diff-impact [--base REF] [--staged]` — maps changed
   * line ranges (plus old-version symbols for deletions/renames) to direct
   * callers, distinguishing import-resolved calls from syntactic text candidates.
   */
  diffImpact(options = {}) {
    const baseRef = options.baseRef ?? "HEAD";
    const staged = Boolean(options.staged);
    this.sync();
    const diffArgs = staged ? ["diff", "--cached", "--unified=0", "--no-color", "--no-ext-diff"] : ["diff", "--unified=0", "--no-color", "--no-ext-diff", baseRef];
    const diffText = this.readGitText(diffArgs);
    const fileDiffs = parseUnifiedDiff(diffText);
    const seenNewPaths = new Set(fileDiffs.map((d) => d.newPath).filter((p) => Boolean(p)));
    if (!staged) {
      const untrackedRaw = this.readGitText(["ls-files", "--others", "--exclude-standard"]);
      for (const rawLine of untrackedRaw.split("\n")) {
        const rel = rawLine.trim();
        if (!rel || seenNewPaths.has(rel) || !detectLanguage(rel)) continue;
        fileDiffs.push({
          oldPath: null,
          newPath: rel,
          status: "added",
          oldRanges: [],
          newRanges: [{ start: 1, end: Number.MAX_SAFE_INTEGER }]
        });
      }
    }
    const oldVersionRef = staged ? "HEAD" : baseRef;
    const changedFiles = [];
    const changedSymbols = [];
    const deletedFiles = /* @__PURE__ */ new Set();
    const getCurSymbols = this.#db.prepare(
      "SELECT name, kind, start_line, end_line, doc_start_line FROM symbols WHERE rel_path = ? ORDER BY start_line ASC"
    );
    for (const diff of fileDiffs) {
      const displayPath = diff.newPath ?? diff.oldPath;
      const lang = detectLanguage(displayPath);
      if (!lang) continue;
      changedFiles.push(displayPath);
      if (diff.status === "deleted" && diff.oldPath) deletedFiles.add(diff.oldPath);
      const curRows = diff.newPath ? getCurSymbols.all(diff.newPath) : [];
      const curByName = new Map(curRows.map((s) => [s.name, s]));
      let oldSymbols = [];
      if (diff.oldPath && diff.status !== "added") {
        const oldContent = this.readOldFileAtRef(oldVersionRef, diff.oldPath);
        if (oldContent !== null) {
          oldSymbols = this.#backend.parse(diff.oldPath, oldContent, lang).symbols;
        }
      }
      const oldByName = new Map(oldSymbols.map((s) => [s.name, s]));
      const removedOld = oldSymbols.filter((s) => !curByName.has(s.name));
      const matchedRemoved = /* @__PURE__ */ new Set();
      for (const cur of curRows) {
        const touched = diff.status === "added" || overlapsAny(cur.doc_start_line, cur.end_line, diff.newRanges);
        if (!touched) continue;
        if (oldByName.has(cur.name)) {
          changedSymbols.push({
            file: diff.newPath,
            name: cur.name,
            kind: cur.kind,
            status: "modified",
            startLine: cur.start_line,
            endLine: cur.end_line
          });
          continue;
        }
        const renameCandidate = removedOld.find(
          (old) => !matchedRemoved.has(old.name) && old.kind === cur.kind && overlapsAny(old.docStartLine, old.endLine, diff.oldRanges)
        );
        if (renameCandidate) {
          matchedRemoved.add(renameCandidate.name);
          changedSymbols.push({
            file: diff.newPath,
            name: cur.name,
            kind: cur.kind,
            status: "renamed",
            renamedFrom: renameCandidate.name,
            startLine: cur.start_line,
            endLine: cur.end_line
          });
        } else {
          changedSymbols.push({
            file: diff.newPath,
            name: cur.name,
            kind: cur.kind,
            status: "added",
            startLine: cur.start_line,
            endLine: cur.end_line
          });
        }
      }
      for (const old of removedOld) {
        if (matchedRemoved.has(old.name)) continue;
        changedSymbols.push({
          file: diff.oldPath,
          name: old.name,
          kind: old.kind,
          status: "deleted",
          startLine: old.startLine,
          endLine: old.endLine
        });
      }
    }
    const allFileRows = this.#db.prepare("SELECT rel_path FROM files").all();
    const repoFiles = /* @__PURE__ */ new Set([...allFileRows.map((r) => r.rel_path), ...deletedFiles]);
    const goModule = readGoModuleName(this.repoRoot);
    const allImportRows = this.#db.prepare("SELECT rel_path, target, kind FROM imports").all();
    const importedFilesByFile = /* @__PURE__ */ new Map();
    for (const row of allImportRows) {
      const targets = resolveImportTargets(row.rel_path, row.target, row.kind, repoFiles, goModule);
      if (targets.length === 0) continue;
      const set = importedFilesByFile.get(row.rel_path) ?? /* @__PURE__ */ new Set();
      for (const t of targets) set.add(t);
      importedFilesByFile.set(row.rel_path, set);
    }
    const queryRefs = this.#db.prepare(
      "SELECT rel_path, line, snippet FROM refs WHERE symbol_name = ? ORDER BY rel_path ASC, line ASC"
    );
    const resolvedCalls = [];
    const textCandidates = [];
    const tests = [];
    const seenSites = /* @__PURE__ */ new Set();
    const testFiles = /* @__PURE__ */ new Set();
    const collectForSymbol = (symbolName, definedIn) => {
      const refRows = queryRefs.all(symbolName);
      for (const row of refRows) {
        const siteKey = `${symbolName}\0${row.rel_path}\0${row.line}`;
        if (seenSites.has(siteKey)) continue;
        seenSites.add(siteKey);
        if (TEST_FILE_PATTERN.test(row.rel_path)) {
          testFiles.add(row.rel_path);
          tests.push({ symbol: symbolName, definedIn, file: row.rel_path, line: row.line, snippet: row.snippet, classification: "test" });
          continue;
        }
        const isResolved = row.rel_path === definedIn || Boolean(importedFilesByFile.get(row.rel_path)?.has(definedIn));
        if (isResolved) {
          resolvedCalls.push({ symbol: symbolName, definedIn, file: row.rel_path, line: row.line, snippet: row.snippet, classification: "resolved" });
        } else {
          textCandidates.push({ symbol: symbolName, definedIn, file: row.rel_path, line: row.line, snippet: row.snippet, classification: "candidate" });
        }
      }
      const stem = symbolName.toLowerCase();
      for (const f of allFileRows) {
        if (TEST_FILE_PATTERN.test(f.rel_path) && f.rel_path.toLowerCase().includes(stem) && !testFiles.has(f.rel_path)) {
          testFiles.add(f.rel_path);
          tests.push({
            symbol: symbolName,
            definedIn,
            file: f.rel_path,
            line: 1,
            snippet: `related test for ${symbolName}`,
            classification: "test"
          });
        }
      }
    };
    for (const sym of changedSymbols) {
      collectForSymbol(sym.name, sym.file);
      if (sym.renamedFrom) collectForSymbol(sym.renamedFrom, sym.file);
    }
    const boundedItems = [
      ...resolvedCalls.map((c) => ({
        path: c.file,
        line: formatPipeLine(`${c.file}:${c.line}`, "resolved_call", `${c.symbol} | ${c.snippet}`)
      })),
      ...textCandidates.map((c) => ({
        path: c.file,
        line: formatPipeLine(`${c.file}:${c.line}`, "text_candidate", `${c.symbol} | ${c.snippet}`)
      })),
      ...tests.map((c) => ({
        path: c.file,
        line: formatPipeLine(`${c.file}:${c.line}`, "test", `${c.symbol} | ${c.snippet}`)
      }))
    ];
    const bounded = formatBoundedList(boundedItems, { maxItems: options.maxItems ?? DEFAULT_MAX_IMPACT_ITEMS });
    const symbolLines = changedSymbols.map(
      (s) => formatPipeLine(
        `${s.file}:${s.startLine}-${s.endLine}`,
        `symbol:${s.status}`,
        s.renamedFrom ? `${s.renamedFrom} -> ${s.name}` : s.name
      )
    );
    const callerCount = resolvedCalls.length + textCandidates.length;
    return {
      baseRef,
      staged,
      changedFiles,
      changedSymbols,
      resolvedCalls,
      textCandidates,
      tests,
      callerCount,
      testCount: testFiles.size,
      escalate: callerCount > 5,
      truncated: bounded.truncated,
      summary: bounded.summary,
      lines: [...symbolLines, ...bounded.lines]
    };
  }
};

// craft-codebase/lsp-broker.ts
import { spawn, spawnSync as spawnSync2 } from "node:child_process";
import fs5 from "node:fs";
import path6 from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
var envTimeout = Number(process.env.CRAFT_LSP_TIMEOUT_MS);
var DEFAULT_LSP_QUERY_TIMEOUT_MS = Number.isFinite(envTimeout) && envTimeout >= 500 ? envTimeout : 12e3;
var KNOWN_LSP_CANDIDATES = {
  typescript: [{ command: "typescript-language-server", args: ["--stdio"] }],
  javascript: [{ command: "typescript-language-server", args: ["--stdio"] }],
  python: [
    { command: "pyright-langserver", args: ["--stdio"] },
    { command: "pylsp", args: [] }
  ],
  go: [{ command: "gopls", args: [] }],
  java: [{ command: "jdtls", args: [] }]
};
function detectInstalledLspServer(language, env = process.env) {
  if (env.CRAFT_LSP_AUTODETECT === "off") return void 0;
  const candidates = KNOWN_LSP_CANDIDATES[language];
  if (!candidates) return void 0;
  const finder = process.platform === "win32" ? "where" : "which";
  for (const cand of candidates) {
    const res = spawnSync2(finder, [cand.command], { env, encoding: "utf8", timeout: 1e3 });
    if (res.status === 0 && (res.stdout || "").trim()) return cand;
  }
  return void 0;
}
var LspRpcError = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
function escapeRegExp(text2) {
  return text2.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
function maskInlineCommentsPreservingUtf16(line) {
  let out = "";
  let inBlock = false;
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        out += "  ";
        i += 1;
      } else {
        out += " ";
      }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < line.length) {
        out += line[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      out += " ".repeat(line.length - i);
      break;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      out += "  ";
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    out += ch;
  }
  return out;
}
function utf16OffsetToPositionCharacter(lineText, utf16Offset, encoding) {
  const clamped = Math.max(0, Math.min(utf16Offset, lineText.length));
  if (encoding === "utf-8") {
    return Buffer.byteLength(lineText.slice(0, clamped), "utf8");
  }
  return clamped;
}
function positionCharacterToColumn1Based(lineText, character, encoding) {
  const safeChar = Math.max(0, Math.trunc(character));
  if (encoding === "utf-8" && lineText.length > 0) {
    const buf = Buffer.from(lineText, "utf8");
    const clamped = Math.min(safeChar, buf.length);
    return buf.subarray(0, clamped).toString("utf8").length + 1;
  }
  return safeChar + 1;
}
function findSymbolIdentifierPosition(content, line1Based, symbolName, encoding) {
  const lines = content.replace(/\r\n/gu, "\n").split("\n");
  const lineIdx = Math.max(0, Math.min(line1Based - 1, lines.length - 1));
  const lineText = lines[lineIdx] ?? "";
  const masked = maskInlineCommentsPreservingUtf16(lineText);
  const re = new RegExp(`(?<![\\w$])${escapeRegExp(symbolName)}(?![\\w$])`, "u");
  const match = masked.match(re);
  const utf16Offset = match?.index ?? 0;
  return {
    line: lineIdx,
    character: utf16OffsetToPositionCharacter(lineText, utf16Offset, encoding)
  };
}
function safeRealpath2(targetPath) {
  try {
    return fs5.realpathSync(targetPath);
  } catch {
    return path6.resolve(targetPath);
  }
}
function uriToPaths(uri, cwd) {
  if (!uri.startsWith("file://")) {
    return { absPath: null, relPath: uri };
  }
  const fsPath = fileURLToPath(uri);
  const realCwd = safeRealpath2(cwd);
  const realTarget = safeRealpath2(fsPath);
  const rel = path6.relative(realCwd, realTarget).split(path6.sep).join("/");
  if (!rel.startsWith("..") && !path6.isAbsolute(rel)) {
    return { absPath: realTarget, relPath: rel };
  }
  return { absPath: realTarget, relPath: fsPath.split(path6.sep).join("/") };
}
function readCachedLine(absPath, line0, cache) {
  if (!absPath) return "";
  let lines = cache.get(absPath);
  if (lines === void 0) {
    lines = fs5.existsSync(absPath) ? fs5.readFileSync(absPath, "utf8").replace(/\r\n/gu, "\n").split("\n") : null;
    cache.set(absPath, lines);
  }
  return lines?.[line0] ?? "";
}
function normalizeLspLocations(raw, kind, cwd, encoding, fileLinesCache = /* @__PURE__ */ new Map()) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const items = [];
  const seen = /* @__PURE__ */ new Set();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry;
    const uri = typeof obj.uri === "string" ? obj.uri : typeof obj.targetUri === "string" ? obj.targetUri : null;
    if (!uri) continue;
    const range = obj.targetSelectionRange ?? obj.targetRange ?? obj.range;
    const line0 = typeof range?.start?.line === "number" ? Math.max(0, Math.trunc(range.start.line)) : typeof obj.line === "number" ? Math.max(0, Math.trunc(obj.line) - 1) : 0;
    const char0 = typeof range?.start?.character === "number" ? Math.max(0, Math.trunc(range.start.character)) : 0;
    const { absPath, relPath } = uriToPaths(uri, cwd);
    const lineText = readCachedLine(absPath, line0, fileLinesCache);
    const line1 = line0 + 1;
    const col1 = positionCharacterToColumn1Based(lineText, char0, encoding);
    const location = `${relPath}:${line1}:${col1}`;
    const dedupKey = `${kind}\0${location}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    items.push({ kind, relPath, line: line1, column: col1, location, uri });
  }
  return items;
}
function encodeLspMessage(payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r
\r
`, "ascii"), body]);
}
function defaultSpawn(spec) {
  return spawn(spec.command, [...spec.args ?? []], {
    cwd: spec.cwd,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
}
function classifyError(error) {
  if (error instanceof LspRpcError) {
    return { status: error.status, message: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  const errCode = typeof error?.code === "number" ? error.code : null;
  if (errCode === -32601 || /unsupported|method not found/iu.test(message)) {
    return { status: "unsupported", message };
  }
  if (/timed out/iu.test(message)) {
    return { status: "timeout", message };
  }
  return { status: "error", message };
}
var SingleShotLspClient = class {
  #child;
  #pending = /* @__PURE__ */ new Map();
  #nextId = 1;
  #buffer = Buffer.alloc(0);
  #closedError = null;
  constructor(child) {
    this.#child = child;
    child.stdin.on("error", () => {
    });
    child.stderr.resume();
    child.on("error", (err) => {
      this.failAll(new LspRpcError("error", `LSP spawn failed: ${err.message}`));
    });
    child.on("close", (code, signal) => {
      this.failAll(new LspRpcError("error", `LSP server exited unexpectedly (code=${String(code)}, signal=${signal ?? "none"})`));
    });
    child.stdout.on("data", (chunk) => this.onData(chunk));
  }
  failAll(error) {
    if (this.#closedError) return;
    this.#closedError = error;
    for (const req of this.#pending.values()) {
      clearTimeout(req.timer);
      req.reject(error);
    }
    this.#pending.clear();
  }
  write(payload) {
    if (!this.#child.stdin.destroyed && this.#child.stdin.writable) {
      this.#child.stdin.write(encodeLspMessage(payload));
    }
  }
  onData(chunk) {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    while (true) {
      const sep2 = this.#buffer.indexOf("\r\n\r\n");
      if (sep2 === -1) return;
      const header = this.#buffer.subarray(0, sep2).toString("ascii");
      const lenMatch = header.match(/Content-Length:\s*(\d+)/iu);
      if (!lenMatch) {
        this.#buffer = this.#buffer.subarray(sep2 + 4);
        continue;
      }
      const len = Number(lenMatch[1]);
      const bodyEnd = sep2 + 4 + len;
      if (this.#buffer.length < bodyEnd) return;
      const jsonText = this.#buffer.subarray(sep2 + 4, bodyEnd).toString("utf8");
      this.#buffer = this.#buffer.subarray(bodyEnd);
      const msg = JSON.parse(jsonText);
      if (msg.id !== void 0 && msg.method !== void 0) {
        this.write({ jsonrpc: "2.0", id: msg.id, result: null });
        continue;
      }
      if (typeof msg.id === "number") {
        const req = this.#pending.get(msg.id);
        if (!req) continue;
        this.#pending.delete(msg.id);
        clearTimeout(req.timer);
        if (msg.error) {
          const isUnsupported = msg.error.code === -32601 || /unsupported|method not found/iu.test(msg.error.message ?? "");
          req.reject(new LspRpcError(isUnsupported ? "unsupported" : "error", msg.error.message ?? `LSP error ${String(msg.error.code)}`));
        } else {
          req.resolve(msg.result);
        }
      }
    }
  }
  notify(method, params) {
    this.write({ jsonrpc: "2.0", method, params });
  }
  request(method, params, timeoutMs) {
    if (this.#closedError) return Promise.reject(this.#closedError);
    const id = this.#nextId++;
    return new Promise((resolve3, reject) => {
      const boundedMs = Math.max(10, timeoutMs);
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new LspRpcError("timeout", `LSP ${method} timed out after ${boundedMs}ms`));
      }, boundedMs);
      timer.unref?.();
      this.#pending.set(id, { method, resolve: resolve3, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }
  async shutdownAndClose(graceful) {
    if (graceful && !this.#closedError && this.#child.exitCode === null) {
      try {
        await this.request("shutdown", {}, 300);
      } catch {
      }
      this.notify("exit", {});
    }
    this.#child.stdin.end();
    if (this.#child.exitCode === null) {
      await new Promise((resolve3) => {
        const killTimer = setTimeout(() => {
          if (this.#child.exitCode === null && !this.#child.killed) {
            this.#child.kill("SIGTERM");
          }
          resolve3();
        }, graceful ? 200 : 10);
        killTimer.unref?.();
        this.#child.once("close", () => {
          clearTimeout(killTimer);
          resolve3();
        });
      });
    }
  }
};
var LazyLspBroker = class {
  #activeChildren = /* @__PURE__ */ new Set();
  #spawnFn;
  #transport;
  constructor(options = {}) {
    this.#spawnFn = options.spawn ?? defaultSpawn;
    this.#transport = options.transport;
  }
  /** Number of currently running single-shot language server processes (0 once queries complete). */
  activeCount() {
    return this.#activeChildren.size;
  }
  /**
   * Low-level single method query (primarily used with the injected `transport`
   * seam or custom LSP method invocations).
   */
  async query(spec, method, params) {
    const timeoutMs = Math.max(20, spec.queryTimeoutMs ?? DEFAULT_LSP_QUERY_TIMEOUT_MS);
    const kind = method.includes("reference") ? "reference" : "implementation";
    if (this.#transport) {
      try {
        const raw = await new Promise((resolve3, reject) => {
          const timer = setTimeout(() => reject(new LspRpcError("timeout", `LSP query timed out after ${timeoutMs}ms`)), timeoutMs);
          timer.unref?.();
          this.#transport(spec, method, params, timeoutMs).then((res) => {
            clearTimeout(timer);
            resolve3(res);
          }).catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
        });
        const rawItems = Array.isArray(raw) ? raw : raw ? [raw] : [];
        const items = normalizeLspLocations(raw, kind, spec.cwd, "utf-16");
        return { mode: "lsp", status: "ok", language: spec.language, positionEncoding: "utf-16", reason: null, items, rawItems };
      } catch (error) {
        const classified = classifyError(error);
        return {
          mode: "syntactic_fallback",
          status: classified.status,
          language: spec.language,
          positionEncoding: "utf-16",
          reason: classified.message,
          items: [],
          rawItems: []
        };
      }
    }
    const child = this.#spawnFn(spec);
    this.#activeChildren.add(child);
    const client = new SingleShotLspClient(child);
    let graceful = true;
    try {
      const rootUri = pathToFileURL(safeRealpath2(spec.cwd)).href;
      const initResult = await client.request("initialize", {
        processId: process.pid,
        rootUri,
        capabilities: { general: { positionEncodings: ["utf-16", "utf-8"] } }
      }, timeoutMs);
      const encoding = initResult?.capabilities?.positionEncoding === "utf-8" ? "utf-8" : "utf-16";
      client.notify("initialized", {});
      const raw = await client.request(method, params, timeoutMs);
      const rawItems = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const items = normalizeLspLocations(raw, kind, spec.cwd, encoding);
      return { mode: "lsp", status: "ok", language: spec.language, positionEncoding: encoding, reason: null, items, rawItems };
    } catch (error) {
      const classified = classifyError(error);
      if (classified.status === "timeout") graceful = false;
      return {
        mode: "syntactic_fallback",
        status: classified.status,
        language: spec.language,
        positionEncoding: "utf-16",
        reason: classified.message,
        items: [],
        rawItems: []
      };
    } finally {
      await client.shutdownAndClose(graceful);
      this.#activeChildren.delete(child);
    }
  }
  /**
   * Full single-shot LSP 3.17 query for a symbol declaration:
   * `initialize` -> `initialized` -> `textDocument/didOpen` ->
   * `textDocument/implementation` and/or `textDocument/references` ->
   * `shutdown` -> `exit` -> process termination.
   */
  async querySymbol(spec, target, options = {}) {
    const timeoutMs = Math.max(20, spec.queryTimeoutMs ?? DEFAULT_LSP_QUERY_TIMEOUT_MS);
    const methods = options.methods ?? ["implementation", "references"];
    const fullPath = path6.resolve(spec.cwd, target.relPath);
    const content = target.content ?? fs5.readFileSync(fullPath, "utf8");
    const fileUri = pathToFileURL(safeRealpath2(fullPath)).href;
    const languageId = target.languageId ?? spec.language;
    if (this.#transport) {
      const position = findSymbolIdentifierPosition(content, target.line, target.symbolName, "utf-16");
      const allItems = [];
      const allRaw = [];
      let unsupportedCount = 0;
      let lastUnsupportedReason = null;
      const fileCache = /* @__PURE__ */ new Map();
      for (const reqKind of methods) {
        const rpcMethod = reqKind === "implementation" ? "textDocument/implementation" : "textDocument/references";
        const params = reqKind === "references" ? { textDocument: { uri: fileUri }, position, context: { includeDeclaration: false } } : { textDocument: { uri: fileUri }, position };
        const res = await this.query(spec, rpcMethod, params);
        if (res.status === "ok") {
          allRaw.push(...res.rawItems);
          allItems.push(...normalizeLspLocations(res.rawItems, reqKind === "implementation" ? "implementation" : "reference", spec.cwd, "utf-16", fileCache));
        } else if (res.status === "unsupported") {
          unsupportedCount += 1;
          lastUnsupportedReason = res.reason;
        } else {
          return res;
        }
      }
      if (unsupportedCount === methods.length) {
        return {
          mode: "syntactic_fallback",
          status: "unsupported",
          language: spec.language,
          positionEncoding: "utf-16",
          reason: lastUnsupportedReason ?? "LSP server does not support requested methods",
          items: [],
          rawItems: []
        };
      }
      return {
        mode: "lsp",
        status: "ok",
        language: spec.language,
        positionEncoding: "utf-16",
        reason: null,
        items: allItems,
        rawItems: allRaw
      };
    }
    const child = this.#spawnFn(spec);
    this.#activeChildren.add(child);
    const client = new SingleShotLspClient(child);
    const deadline = Date.now() + timeoutMs;
    const remainingMs = () => Math.max(10, deadline - Date.now());
    let graceful = true;
    let encoding = "utf-16";
    try {
      const rootUri = pathToFileURL(safeRealpath2(spec.cwd)).href;
      const initResult = await client.request(
        "initialize",
        {
          processId: process.pid,
          rootUri,
          workspaceFolders: [{ uri: rootUri, name: path6.basename(spec.cwd) }],
          capabilities: {
            general: { positionEncodings: ["utf-16", "utf-8"] },
            textDocument: {
              implementation: { linkSupport: true },
              references: {}
            }
          }
        },
        remainingMs()
      );
      const caps = initResult?.capabilities ?? {};
      encoding = caps.positionEncoding === "utf-8" ? "utf-8" : "utf-16";
      const supportedMethods = methods.filter(
        (m) => m === "implementation" ? Boolean(caps.implementationProvider) : Boolean(caps.referencesProvider)
      );
      client.notify("initialized", {});
      if (supportedMethods.length === 0) {
        return {
          mode: "syntactic_fallback",
          status: "unsupported",
          language: spec.language,
          positionEncoding: encoding,
          reason: `LSP server does not advertise ${methods.join(" or ")} capability`,
          items: [],
          rawItems: []
        };
      }
      client.notify("textDocument/didOpen", {
        textDocument: {
          uri: fileUri,
          languageId,
          version: 1,
          text: content
        }
      });
      const position = findSymbolIdentifierPosition(content, target.line, target.symbolName, encoding);
      const fileCache = /* @__PURE__ */ new Map();
      const allItems = [];
      const allRaw = [];
      let unsupportedCount = 0;
      let lastUnsupportedReason = null;
      for (const reqKind of supportedMethods) {
        const rpcMethod = reqKind === "implementation" ? "textDocument/implementation" : "textDocument/references";
        const params = reqKind === "references" ? { textDocument: { uri: fileUri }, position, context: { includeDeclaration: false } } : { textDocument: { uri: fileUri }, position };
        try {
          const raw = await client.request(rpcMethod, params, remainingMs());
          const rawList = Array.isArray(raw) ? raw : raw ? [raw] : [];
          allRaw.push(...rawList);
          allItems.push(
            ...normalizeLspLocations(
              raw,
              reqKind === "implementation" ? "implementation" : "reference",
              spec.cwd,
              encoding,
              fileCache
            )
          );
        } catch (error) {
          const classified = classifyError(error);
          if (classified.status === "unsupported" || reqKind === "implementation" && classified.status === "error" && supportedMethods.includes("references")) {
            unsupportedCount += 1;
            lastUnsupportedReason = classified.message;
            continue;
          }
          throw error;
        }
      }
      if (unsupportedCount === supportedMethods.length) {
        return {
          mode: "syntactic_fallback",
          status: "unsupported",
          language: spec.language,
          positionEncoding: encoding,
          reason: lastUnsupportedReason ?? "LSP server rejected requested method as unsupported",
          items: [],
          rawItems: []
        };
      }
      return {
        mode: "lsp",
        status: "ok",
        language: spec.language,
        positionEncoding: encoding,
        reason: null,
        items: allItems,
        rawItems: allRaw
      };
    } catch (error) {
      const classified = classifyError(error);
      if (classified.status === "timeout") graceful = false;
      return {
        mode: "syntactic_fallback",
        status: classified.status,
        language: spec.language,
        positionEncoding: encoding,
        reason: classified.message,
        items: [],
        rawItems: []
      };
    } finally {
      await client.shutdownAndClose(graceful);
      this.#activeChildren.delete(child);
    }
  }
  dispose() {
    for (const child of this.#activeChildren) {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    }
    this.#activeChildren.clear();
  }
};

// craft-codebase/arch-hotspots.ts
import { spawnSync as spawnSync3 } from "node:child_process";
import fs6 from "node:fs";
import path7 from "node:path";
function scanArchHotspots(repoRoot, options = {}) {
  const absRoot = path7.resolve(repoRoot);
  const maxCommits = Math.max(10, options.maxCommits ?? 100);
  const maxCandidates = Math.max(1, options.maxCandidates ?? 10);
  const hasGlossary = fs6.existsSync(path7.join(absRoot, "GLOSSARY.md"));
  const adrDir = path7.join(absRoot, "docs", "adr");
  const adrCount = fs6.existsSync(adrDir) && fs6.statSync(adrDir).isDirectory() ? fs6.readdirSync(adrDir).filter((f) => f.endsWith(".md")).length : 0;
  const git3 = spawnSync3("git", ["log", `-n`, String(maxCommits), "--name-only", "--pretty=format:"], {
    cwd: absRoot,
    encoding: "utf8",
    timeout: 5e3,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
  });
  const freq = /* @__PURE__ */ new Map();
  if (git3.status === 0 && git3.stdout) {
    for (const rawLine of git3.stdout.split(/\r?\n/u)) {
      const rel = rawLine.trim().replace(/\\/gu, "/");
      if (!rel || !detectLanguage(rel)) continue;
      if (/(?:^|\/)(?:tests?|__tests__|fixtures?)\/|(?:\.test\.|\.spec\.|_test\.)/iu.test(rel)) continue;
      if (!fs6.existsSync(path7.join(absRoot, rel))) continue;
      freq.set(rel, (freq.get(rel) ?? 0) + 1);
    }
  }
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxCandidates * 2);
  const index = new StructuralCodebaseIndex(absRoot);
  const candidates = [];
  try {
    for (const [file, commits] of ranked) {
      const absFile = path7.join(absRoot, file);
      const raw = fs6.readFileSync(absFile, "utf8");
      const lines = raw.split(/\r?\n/u).length;
      const outline = index.outline(file);
      const symbols = outline.length;
      const linesPerSymbol = symbols > 0 ? Number((lines / symbols).toFixed(1)) : lines;
      const tooFragmented = symbols >= 5 && linesPerSymbol <= 12;
      const oversizedChurn = lines >= 350 && commits >= 3;
      const shallowSignal = tooFragmented || oversizedChurn;
      let strength = "Speculative";
      let reason = `changed ${commits}x (${lines} lines, ${symbols} symbols)`;
      if (commits >= 3 && tooFragmented) {
        strength = "Strong";
        reason = `high-churn shallow wrappers (${commits} commits, ${symbols} symbols averaging ${linesPerSymbol} lines/symbol)`;
      } else if (oversizedChurn) {
        strength = "Strong";
        reason = `high-churn large module (${commits} commits, ${lines} lines across ${symbols} symbols)`;
      } else if (commits >= 2 || shallowSignal) {
        strength = "Worth exploring";
        reason = `recurring hotspot (${commits} commits, ${lines} lines, ${symbols} symbols)`;
      }
      candidates.push({ file, commits, lines, symbols, linesPerSymbol, shallowSignal, strength, reason });
      if (candidates.length >= maxCandidates) break;
    }
  } finally {
    index.close();
  }
  return { repoRoot: absRoot, hasGlossary, adrCount, candidates };
}
function formatArchHotspots(report) {
  const lines = [
    `HOTSPOTS | candidates=${report.candidates.length} | glossary=${report.hasGlossary ? "present" : "missing"} | adrs=${report.adrCount}`
  ];
  if (report.candidates.length === 0) {
    lines.push("  (no source code git hotspots found)");
    return lines.join("\n");
  }
  for (const c of report.candidates) {
    lines.push(`  [${c.strength}] ${c.file} | commits=${c.commits} lines=${c.lines} symbols=${c.symbols} (${c.linesPerSymbol}L/sym) \u2014 ${c.reason}`);
  }
  return lines.join("\n");
}

// craft-codebase/cli.ts
function parseCraftCbArgs(argv, defaultRoot) {
  let root = defaultRoot;
  let maxItems;
  let baseRef = "HEAD", staged = false;
  let useLsp = false;
  let json = false;
  let help = false;
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = argv[++i] ?? "";
    else if (arg === "--base") {
      baseRef = argv[++i] ?? "";
      if (!baseRef || baseRef.startsWith("-")) throw new Error("invalid base");
    } else if (arg === "--staged") staged = true;
    else if (arg === "--max") maxItems = Number(argv[++i]);
    else if (arg === "--lsp") useLsp = true;
    else if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
    else positional.push(arg);
  }
  return { root, baseRef, staged, maxItems, useLsp, json, help, positional };
}
function runCraftCb(argv, defaultRoot = process.cwd()) {
  let opts;
  try {
    opts = parseCraftCbArgs(argv, defaultRoot);
  } catch (error) {
    return { exitCode: 2, output: `craft-cb: ${error.message}` };
  }
  if (opts.help) {
    return {
      exitCode: 0,
      output: "Usage: craft-cb <outline|symbol|read|impact|deps|diff-impact|hotspots|profile|onboard|field|map|history|contracts|tests|flow|dataflow|state|domain|config-impact|architecture|runtime-path> [target] [scope] [--root DIR] [--max N] [--lsp] [--json]"
    };
  }
  const cmd = opts.positional[0];
  const target = opts.positional[1] ?? (cmd === "diff-impact" ? opts.baseRef : "");
  if (["profile", "map", "onboard", "field", "history", "contracts", "runtime-path"].includes(cmd) || cmd === "architecture" && target) {
    try {
      if (cmd === "runtime-path") {
        const roots = [opts.root, ...opts.positional.slice(2)];
        const result = runtimePath(path8.resolve(opts.root, target), roots);
        return { exitCode: 0, output: JSON.stringify(result) };
      }
      if (cmd === "architecture") {
        const result = boundary(opts.root, target, opts.positional[2], opts.maxItems);
        return { exitCode: 0, output: JSON.stringify(result) };
      }
      if (cmd === "contracts" && target) {
        const report = compareContract(opts.root, target, opts.baseRef, opts.positional.slice(2), opts.maxItems);
        return { exitCode: 0, output: JSON.stringify(report) };
      }
      const reports = [opts.root, ...opts.positional.slice(2)].map((root) => {
        const result = inspectProject(root, cmd, target, opts.maxItems);
        const evolution = cmd === "history" && opts.json && Array.isArray(result) ? symbolHistory(root, target, result) : void 0;
        return { root: path8.resolve(root), result, evolution };
      });
      return { exitCode: 0, output: JSON.stringify(reports, null, 2) };
    } catch (error) {
      if (cmd === "runtime-path") return { exitCode: 1, output: "Invalid trace or unavailable Git source" };
      return { exitCode: 1, output: error.message };
    }
  }
  if (cmd === "hotspots" || cmd === "architecture") {
    const started2 = performance.now();
    const report = scanArchHotspots(opts.root, { maxCandidates: opts.maxItems });
    const output = opts.json ? JSON.stringify(report, null, 2) : formatArchHotspots(report);
    recordTrace({
      plugin: "craft-codebase",
      cmd: "hotspots",
      outcome: "ok",
      durationMs: performance.now() - started2,
      repoRoot: opts.root,
      metrics: { candidates: report.candidates.length, output_chars: output.length }
    });
    return { exitCode: 0, output };
  }
  if (!cmd || !target) {
    return { exitCode: 2, output: "craft-cb: requires <outline|symbol|read|impact|deps|diff-impact|hotspots|profile|onboard|field|map|history|contracts|tests|flow|dataflow|state|domain|config-impact|architecture|runtime-path> and <target>" };
  }
  const started = performance.now();
  const index = new StructuralCodebaseIndex(opts.root);
  try {
    if (cmd === "deps" || cmd === "diff-impact") {
      const result = cmd === "deps" ? index.deps(target) : index.diffImpact(opts);
      const output = opts.json ? JSON.stringify(result) : result.lines.join("\n");
      recordTrace({
        plugin: "craft-codebase",
        cmd,
        outcome: "ok",
        repoRoot: opts.root,
        durationMs: performance.now() - started,
        metrics: { output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "outline") {
      const lines = index.outline(target);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n") || "(no symbols)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "outline",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { lang: detectLanguage(target) ?? "unknown", output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "symbol") {
      const lines = index.symbol(target, opts.positional[2]);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n") || "(not found)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "symbol",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (cmd === "read") {
      const lines = index.readSlice(target);
      const output = opts.json ? JSON.stringify({ lines }) : lines.join("\n");
      const filePart = target.split(":")[0] ?? target;
      recordTrace({
        plugin: "craft-codebase",
        cmd: "read",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: { lang: detectLanguage(filePart) ?? "unknown", output_lines: lines.length, output_chars: output.length }
      });
      return { exitCode: 0, output };
    }
    if (["dataflow", "domain", "state", "config-impact"].includes(cmd)) {
      const report = index.behavior(cmd, target, opts.maxItems);
      return { exitCode: 0, output: JSON.stringify(report) };
    }
    if (cmd === "flow" && /^[\w$]+$/u.test(target)) {
      const callers = index.callers(target, false, opts.maxItems);
      const report = index.behavior(cmd, target, opts.maxItems);
      return { exitCode: 0, output: JSON.stringify({ ...callers, behavior: report }) };
    }
    if (cmd === "tests" || cmd === "flow") {
      return { exitCode: 0, output: JSON.stringify(index.callers(target, cmd === "tests", opts.maxItems)) };
    }
    if (cmd === "impact") {
      const res = index.impact(target, { maxItems: opts.maxItems, traceTests: opts.json });
      const lines = [...res.lines];
      if (res.escalate) lines.push(`ESCALATE | callers=${res.callerCount} (>5), check affected callers and regression tests`);
      const output = opts.json ? JSON.stringify(res) : lines.join("\n") || "(no callers)";
      recordTrace({
        plugin: "craft-codebase",
        cmd: "impact",
        outcome: "ok",
        durationMs: performance.now() - started,
        repoRoot: opts.root,
        metrics: {
          callers: res.callerCount,
          escalated_gt5: res.escalate,
          truncated: res.truncated,
          output_lines: lines.length,
          output_chars: output.length,
          lsp_used: false
        }
      });
      return { exitCode: 0, output };
    }
    return { exitCode: 2, output: `craft-cb: unsupported command ${cmd}` };
  } catch (error) {
    recordTrace({
      plugin: "craft-codebase",
      cmd,
      outcome: "error",
      durationMs: performance.now() - started,
      repoRoot: opts.root
    });
    return { exitCode: 1, output: `craft-cb: ${error instanceof Error ? error.message : String(error)}` };
  } finally {
    index.close();
  }
}
async function runCraftCbAsync(argv, defaultRoot = process.cwd(), broker = new LazyLspBroker()) {
  let opts;
  try {
    opts = parseCraftCbArgs(argv, defaultRoot);
  } catch (error) {
    return { exitCode: 2, output: `craft-cb: ${error.message}` };
  }
  if (!opts.useLsp || opts.positional[0] !== "impact" || !opts.positional[1]) {
    return runCraftCb(argv, defaultRoot);
  }
  const target = opts.positional[1];
  const base = runCraftCb(argv.filter((a) => a !== "--lsp"), defaultRoot);
  if (base.exitCode !== 0) return base;
  const index = new StructuralCodebaseIndex(opts.root);
  let defs = [];
  try {
    defs = index.findSymbolLocations(target, opts.positional[2]);
  } finally {
    index.close();
  }
  const lspStarted = performance.now();
  const cfgLsp = loadCraftConfig(path8.resolve(opts.root)).codebase.lsp ?? {};
  const bareSymbol = target.includes(".") ? target.slice(target.lastIndexOf(".") + 1) : target;
  const locations = [];
  const seenLocs = /* @__PURE__ */ new Set();
  const primaryLang = defs.length > 0 ? detectLanguage(defs[0].relPath) : null;
  let lspNote;
  let lspMode = "fallback";
  let lastFallbackReason = null;
  let anyConfigured = false;
  let usedLang = primaryLang;
  try {
    for (const definition of defs.slice(0, 5)) {
      const lang = detectLanguage(definition.relPath);
      if (!lang) continue;
      const explicitCfg = cfgLsp[lang];
      const detected = explicitCfg ? void 0 : Object.keys(cfgLsp).length === 0 ? detectInstalledLspServer(lang) : void 0;
      const server = explicitCfg ?? detected;
      if (!server) continue;
      anyConfigured = true;
      usedLang = lang;
      const res = await broker.querySymbol(
        {
          language: lang,
          command: server.command,
          args: server.args,
          cwd: path8.resolve(opts.root),
          queryTimeoutMs: explicitCfg?.queryTimeoutMs
        },
        { relPath: definition.relPath, line: definition.startLine, symbolName: bareSymbol }
      );
      if (res.mode === "lsp") {
        lspMode = "lsp";
        for (const item of res.items) {
          const key = `${item.kind}:${item.location}`;
          if (!seenLocs.has(key)) {
            seenLocs.add(key);
            locations.push(item);
          }
        }
      } else if (res.reason) {
        lastFallbackReason = res.reason;
      }
    }
  } finally {
    broker.dispose();
  }
  if (defs.length === 0) {
    lspNote = `[syntactic] LSP skipped: symbol "${target}" not found in structural index`;
  } else if (!anyConfigured) {
    lspNote = `[syntactic] LSP not configured for ${usedLang ?? "unknown"} in .craft/config.yaml`;
  } else if (lspMode === "lsp") {
    lspNote = `[lsp:${usedLang ?? "unknown"}] ${locations.length} semantic implementation/reference item(s) ${locations.map((i) => i.location).join(", ")}`;
  } else {
    lspNote = `[syntactic] LSP fallback (${lastFallbackReason ?? "unavailable"})`;
  }
  recordTrace({
    plugin: "craft-codebase",
    cmd: "impact-lsp",
    outcome: lspMode === "lsp" ? "ok" : "skipped",
    durationMs: performance.now() - lspStarted,
    repoRoot: opts.root,
    metrics: { lang: usedLang ?? "unknown", defs_queried: Math.min(defs.length, 5), lsp_used: lspMode === "lsp", lsp_fallback: lspMode !== "lsp" }
  });
  if (opts.json) {
    const parsed = JSON.parse(base.output);
    return { exitCode: 0, output: JSON.stringify({ ...parsed, lsp: lspNote, locations }) };
  }
  return { exitCode: 0, output: `${base.output}
${lspNote}` };
}
var invokedDirectly = Boolean(process.argv[1]) && path8.resolve(process.argv[1]) === fileURLToPath2(import.meta.url);
if (invokedDirectly) {
  const result = await runCraftCbAsync(process.argv.slice(2));
  process.stdout.write(`${result.output}
`);
  process.exitCode = result.exitCode;
}
export {
  runCraftCb,
  runCraftCbAsync
};
