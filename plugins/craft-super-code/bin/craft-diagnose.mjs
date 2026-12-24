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
function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === "\n") line += 1;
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

// craft-codebase/runtime-path.ts
function ref(value) {
  return createHash("sha256").update(JSON.stringify([value])).digest("hex").slice(0, 24);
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
  const text = git(repo.root, ["cat-file", "blob", entry.blob], 131072);
  const lines = text.split("\n");
  if (lines.some((line) => line.length > 4096)) return null;
  const parsed = parseSourceStructure(entry.file, text);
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
function traceSourceMap(report, root) {
  const usable = report.timeline.filter((frame) => frame.source && frame.environment && frame.revision);
  if (!usable.length) return { status: "missing_evidence" };
  try {
    const commit = git(root, ["--git-dir=.git", "rev-parse", "--verify", "HEAD^{commit}"], 128).trim();
    const revision = ref(commit);
    if (!usable.some((frame) => frame.revision === revision)) return { status: "revision_mismatch" };
    const mapped = mapReport(report, [root], commit);
    const nodes = mapped.nodes.map(({ span: span2, language, file, line, declarations }) => ({
      span: span2,
      language,
      path: ref(file),
      line,
      declarations: declarations.map(({ startLine, endLine }) => ({ startLine, endLine }))
    }));
    return { ...mapped, nodes };
  } catch {
    return { status: "unavailable" };
  }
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

// craft-super-code/scripts/lib/local-probe.mjs
import http from "node:http";
import net from "node:net";

// craft-super-code/scripts/lib/tool-cli.mjs
import fs3 from "node:fs";
import path4 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2 } from "node:crypto";
import fs from "node:fs";
import path2 from "node:path";
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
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

// craft-super-code/scripts/lib/tool-cli.mjs
function requireInput(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { exitCode: 2 });
}
async function runTool(name, strings, flags, handler) {
  const start = performance.now();
  let root = process.cwd();
  let result;
  try {
    const options = {};
    for (const key of ["root", "task-id", ...strings]) options[key] = { type: "string" };
    for (const key of ["json", "help", ...flags]) options[key] = { type: "boolean" };
    const { values, positionals } = parseArgs({ options, allowPositionals: true });
    root = fs3.realpathSync(values.root || root);
    const git2 = (...args) => execFileSync2("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref2) => git2("rev-parse", "--verify", "--end-of-options", ref2 + "^{commit}");
    result = await handler({ root, git: git2, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  recordTrace({
    plugin: "craft-super-code",
    cmd: name,
    outcome: process.exitCode ? "error" : "ok",
    repoRoot: root,
    durationMs: performance.now() - start,
    metrics: {
      exit_code: process.exitCode,
      ...result?.analysis?.performed ? { local_analyses: result.analysis.performed } : {}
    }
  });
}
function safePath(root, file) {
  const full = path4.resolve(root, file);
  const rel = path4.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path4.isAbsolute(rel) && !rel.split(path4.sep).includes(".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path4.sep)) {
    cursor = path4.join(cursor, part);
    requireInput(!fs3.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
  }
  return full;
}

// craft-super-code/scripts/lib/local-probe.mjs
var networkErrors = /* @__PURE__ */ new Map([
  ["ECONNREFUSED", "closed"],
  ["ENOENT", "missing"],
  ["EACCES", "denied"],
  ["EPERM", "denied"],
  ["ETIMEDOUT", "timeout"],
  ["HPE_HEADER_OVERFLOW", "truncated"]
]);
var unavailable = (status) => ({ code: 3, status });
var containerStates = /* @__PURE__ */ new Set(["created", "running", "paused", "restarting", "removing", "exited", "dead"]);
async function inspect(response) {
  const pieces = [];
  let total = 0;
  for await (const chunk of response) {
    total += chunk.length;
    if (total > 1024 * 1024) return unavailable("truncated");
    pieces.push(chunk);
  }
  const state = JSON.parse(Buffer.concat(pieces).toString()).State?.Status;
  return containerStates.has(state) ? { status: "observed", state } : unavailable("invalid");
}
async function responseSummary(response, action, expected) {
  const httpStatus = response.statusCode;
  const observed = response.headers["x-revision"];
  let revision = "unknown";
  if (expected && observed) revision = observed === expected ? "match" : "different";
  if (httpStatus < 200 || httpStatus >= 300) {
    const status = (/* @__PURE__ */ new Map([[401, "denied"], [403, "denied"], [404, "missing"]])).get(httpStatus) ?? "unhealthy";
    return { ...unavailable(status), httpStatus, revision };
  }
  if (action === "container") return inspect(response);
  return { status: "observed", revision, httpStatus };
}
async function probe(action, opts, dockerSocket = "/var/run/docker.sock") {
  const timeout = Number(opts["timeout-ms"] ?? 2e3);
  requireInput(Number.isInteger(timeout) && timeout >= 100 && timeout <= 5e3, "Expected 100\u20135000 ms");
  let target;
  if (action === "container") {
    requireInput(/^[a-f0-9]{12,64}$/u.test(opts.container), "Expected a container ID");
    target = { socketPath: dockerSocket, path: `/containers/${opts.container}/json` };
  } else {
    const port = Number(opts.port);
    requireInput(Number.isInteger(port) && port >= 1 && port <= 65535, "Expected a single local port");
    const path20 = opts.path ?? "/health";
    requireInput(["/health", "/healthz", "/ready", "/readyz", "/livez"].includes(path20), "Unsupported health endpoint");
    target = { host: "127.0.0.1", port };
    if (action === "http") target.path = path20;
  }
  const start = performance.now();
  let request;
  let timer;
  let result;
  try {
    result = await new Promise((resolve, reject) => {
      if (action === "port") request = net.connect(target, () => resolve({ status: "open" }));
      else {
        request = http.get({ ...target, agent: false, maxHeaderSize: 16384 }, (response) => {
          resolve(responseSummary(response, action, opts.revision));
        });
      }
      request.on("error", reject);
      timer = setTimeout(() => request.destroy(Object.assign(new Error(), { code: "ETIMEDOUT" })), timeout);
    });
  } catch (error) {
    result = unavailable(networkErrors.get(error.code) ?? "failed");
  }
  clearTimeout(timer);
  request?.destroy();
  return { ...result, durationMs: Math.round(performance.now() - start) };
}
async function replayHealth(opts) {
  const revision = opts["before-revision"];
  const port = opts["before-port"];
  requireInput(
    revision?.trim() && opts.revision?.trim() && revision !== opts.revision && Number.isInteger(Number(port)) && Number.isInteger(Number(opts.port)) && Number(port) !== Number(opts.port) && Number(opts.port) >= 1 && Number(opts.port) <= 65535,
    "Expected two distinct ports and revisions"
  );
  const before = await probe("http", { ...opts, port, revision });
  const current = await probe("http", opts);
  const reproduced = before.revision === "match" && before.httpStatus >= 500 && before.httpStatus <= 599 && current.revision === "match" && current.status === "observed";
  return { before, current, reproduced, source: "loopback-health", code: reproduced ? 0 : 3 };
}

// craft-super-code/scripts/lib/metric-links.mjs
var durations = /* @__PURE__ */ new Set([
  "http.server.request.duration",
  "http.client.request.duration",
  "rpc.server.duration",
  "rpc.client.duration",
  "db.client.operation.duration",
  "http.server.duration",
  "http.client.duration"
]);
function deployment(attributes) {
  const tags = attributes.filter((attr) => ["deployment.environment.name", "deployment.environment"].includes(attr.key));
  const names = new Set(tags.map((attr) => attr.value.stringValue));
  if (names.size > 1 || tags.some(({ value }) => typeof value.stringValue !== "string" || !value.stringValue.trim())) {
    throw new Error("Invalid deployment environment");
  }
  return tags[0]?.value.stringValue;
}
function resourceIdentity({ attributes }) {
  function tag(key) {
    const matches = attributes.filter((attr) => attr.key === key);
    if (matches.length > 1) throw new Error("Duplicate resource identity");
    if (!matches.length) return void 0;
    const value = matches[0].value.stringValue;
    if (typeof value !== "string" || !value || value.trim() !== value) throw new Error("Invalid resource tag");
    return value;
  }
  const service = tag("service.name");
  const revision = tag("service.version");
  if (!service) throw new Error("Missing service");
  return { service, revision, environment: deployment(attributes) };
}
function logLinks(input, lookup) {
  if (input.status) return { status: input.status };
  const logs = { linked: 0, unmatched: 0, invalid: 0, links: [] };
  try {
    for (const group of JSON.parse(input.text).resourceLogs) {
      const identity = resourceIdentity(group.resource);
      for (const scope of group.scopeLogs) {
        for (const event of scope.logRecords) {
          const { traceId, spanId, timeUnixNano, severityNumber } = event;
          if (typeof timeUnixNano !== "string" || !/^\d{1,20}$/u.test(timeUnixNano)) {
            logs.invalid++;
            continue;
          }
          const link = lookup(traceId, spanId, identity, BigInt(timeUnixNano));
          if (!link) {
            logs.unmatched++;
            continue;
          }
          logs.linked++;
          const valid = Number.isInteger(severityNumber) && severityNumber >= 1 && severityNumber <= 24;
          const severity = valid ? severityNumber : null;
          if (logs.links.length < 50) logs.links.push({ ...link, severity });
        }
      }
    }
  } catch {
    return { status: "invalid" };
  }
  let status = logs.linked ? "observed" : "no-match";
  if (logs.invalid || logs.unmatched) status = "partial";
  return { ...logs, status };
}
function metricLinks(input, lookup) {
  if (input.status) return { status: input.status };
  const result = { linked: 0, unmatched: 0, unsupported: 0, invalid: 0, duplicates: 0, links: [] };
  const seen = /* @__PURE__ */ new Set();
  function collect(metric, identity) {
    const series = metric.histogram ?? metric.exponentialHistogram ?? metric.gauge;
    if (!durations.has(metric.name) || !["s", "ms"].includes(metric.unit) || !Array.isArray(series?.dataPoints)) {
      result.unsupported++;
      return;
    }
    for (const point of series.dataPoints) {
      for (const sample2 of point.exemplars ?? []) {
        const { traceId, spanId, timeUnixNano } = sample2;
        const integer = Object.hasOwn(sample2, "asInt");
        const value = integer ? Number(sample2.asInt) : sample2.asDouble;
        if (integer === Object.hasOwn(sample2, "asDouble") || !Number.isFinite(value) || integer && (!Number.isSafeInteger(value) || !/^\d{1,20}$/u.test(sample2.asInt))) {
          result.invalid++;
          continue;
        }
        const durationMs = value * (metric.unit === "s" ? 1e3 : 1);
        if (![traceId, spanId].every((id) => typeof id === "string" && id.trim()) || typeof timeUnixNano !== "string" || !/^\d{1,20}$/u.test(timeUnixNano) || !Number.isFinite(durationMs) || durationMs < 0) {
          result.invalid++;
          continue;
        }
        const link = lookup(traceId, spanId, identity, BigInt(timeUnixNano));
        if (!link) {
          result.unmatched++;
          continue;
        }
        const key = JSON.stringify([link.span, metric.name, timeUnixNano, durationMs]);
        if (seen.has(key)) {
          result.duplicates++;
          continue;
        }
        seen.add(key);
        result.linked++;
        if (result.links.length < 50) result.links.push({ ...link, name: metric.name, durationMs });
      }
    }
  }
  try {
    for (const group of JSON.parse(input.text).resourceMetrics) {
      const identity = resourceIdentity(group.resource);
      for (const scope of group.scopeMetrics) {
        for (const metric of scope.metrics) collect(metric, identity);
      }
    }
  } catch {
    return { status: "invalid" };
  }
  let status = result.linked ? "observed" : "no-match";
  if (result.invalid || result.unsupported || result.unmatched) status = "partial";
  return { ...result, status };
}

// craft-super-code/scripts/lib/span-summary.mjs
import { createHash as createHash3 } from "node:crypto";
function reference(...values) {
  return createHash3("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 24);
}
function scopedTrace(traceId, environment2) {
  return environment2 === void 0 ? traceId : [environment2, traceId];
}
function sourceLocation(attributes = []) {
  const paths = attributes.filter((attr) => attr.key === "code.file.path");
  const lines = attributes.filter((attr) => attr.key === "code.line.number");
  const file = paths[0]?.value.stringValue;
  const line = lines[0]?.value.intValue;
  if (paths.length !== 1 || lines.length !== 1 || typeof file !== "string" || typeof line !== "string" || !/^[1-9]\d{0,6}$/u.test(line)) return null;
  return { path: reference(file), line: Number(line) };
}
function span({ service, revision, environment: environment2 }, raw) {
  const { traceId, spanId, parentSpanId, startTimeUnixNano, endTimeUnixNano } = raw;
  if (![traceId, spanId].every((id) => typeof id === "string" && id.trim()) || ![startTimeUnixNano, endTimeUnixNano].every((n) => typeof n === "string" && /^\d{1,20}$/u.test(n))) return null;
  const scope = scopedTrace(traceId, environment2);
  const duration = BigInt(endTimeUnixNano) - BigInt(startTimeUnixNano);
  if (duration < 0n || parentSpanId === spanId) return null;
  const status = /* @__PURE__ */ new Map([[1, "success"], [2, "failure"], ["STATUS_CODE_OK", "success"], ["STATUS_CODE_ERROR", "failure"]]);
  return {
    trace: reference(scope),
    span: reference(scope, spanId),
    parent: parentSpanId ? reference(scope, parentSpanId) : null,
    service: reference(service),
    environment: environment2 && reference(environment2),
    revision: revision && reference(revision),
    source: sourceLocation(raw.attributes),
    startMs: Number(BigInt(startTimeUnixNano) / 1000000n),
    durationMs: Number(duration) / 1e6,
    outcome: status.get(raw.status?.code) ?? "unknown"
  };
}
function spans(input, evidence, records) {
  if (input.status) return { status: input.status, code: 3 };
  const index = /* @__PURE__ */ new Map();
  const windows = /* @__PURE__ */ new Map();
  const variants = /* @__PURE__ */ new Set();
  let duplicates = 0;
  let conflicts = 0;
  let invalid = 0;
  let seen = 0;
  try {
    for (const resource of JSON.parse(input.text).resourceSpans) {
      const identity = resourceIdentity(resource.resource);
      for (const scope of resource.scopeSpans) {
        for (const raw of scope.spans) {
          if (++seen > 5e3) return { status: "truncated", code: 3 };
          const item = span(identity, raw);
          if (!item) {
            invalid++;
            continue;
          }
          const start = BigInt(raw.startTimeUnixNano);
          const end = BigInt(raw.endTimeUnixNano);
          const variant = reference(item, String(start), String(end));
          if (variants.has(variant)) {
            duplicates++;
            continue;
          }
          variants.add(variant);
          if (index.has(item.span)) {
            index.set(item.span, null);
            conflicts++;
          } else {
            index.set(item.span, item);
            windows.set(item.span, [start, end]);
          }
        }
      }
    }
  } catch {
    return { status: "invalid", code: 3 };
  }
  const ordered = [...index.values()].filter(Boolean).sort((a, b) => a.startMs - b.startMs);
  const durations2 = ordered.map((s) => s.durationMs).sort((a, b) => a - b);
  const orphans = ordered.filter((s) => s.parent && !index.get(s.parent)).length;
  const failures = ordered.filter((s) => s.outcome === "failure").length;
  const unknown = ordered.filter((s) => s.outcome === "unknown").length;
  let status = seen ? "observed" : "no-match";
  if (conflicts || invalid || orphans || unknown) status = "partial";
  function lookup(traceId, spanId, { service, revision, environment: environment2 }, time) {
    if (typeof traceId !== "string" || typeof spanId !== "string") return null;
    const entry = index.get(reference(scopedTrace(traceId, environment2), spanId));
    const build = revision && reference(revision);
    if (!entry || entry.service !== reference(service) || entry.revision !== build) return null;
    const [start, end] = windows.get(entry.span);
    if (time < start || time > end) return null;
    return { trace: entry.trace, span: entry.span, service: entry.service };
  }
  const metrics = evidence && metricLinks(evidence, lookup);
  const logs = records && logLinks(records, lookup);
  let code;
  for (const signal of [metrics, logs].filter(Boolean)) {
    if (signal.status !== "observed") status = "partial";
    if (["invalid", "truncated"].includes(signal.status)) code = 3;
  }
  return {
    status,
    metrics,
    logs,
    code,
    spans: ordered.length,
    failures,
    unknown,
    invalid,
    orphans,
    conflicts,
    duplicates,
    p95Ms: durations2[Math.ceil(durations2.length * 0.95) - 1] ?? null,
    timeline: ordered.slice(0, 50),
    omitted: Math.max(0, ordered.length - 50)
  };
}

// craft-super-code/scripts/lib/runtime.mjs
import fs4 from "node:fs";
import { isUtf8 as isUtf82 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash as createHash4 } from "node:crypto";
var limit = 1024 * 1024;
var causes = /* @__PURE__ */ new Set(["timeout", "connection", "permission", "validation", "exception", "configuration", "inconsistency", "backlog", "retry", "dependency"]);
var fingerprint = (text) => createHash4("sha256").update(text).digest("hex").slice(0, 16);
function decode(data) {
  return isUtf82(data) ? { text: data.toString("utf8") } : { status: "invalid" };
}
function validRevision(value) {
  return value === void 0 || typeof value === "string" && value.length > 0 && value.trim() === value;
}
function read(root, file) {
  if (file === void 0) {
    const result = spawnSync(
      process.execPath,
      ["-e", "process.stdin.pipe(process.stdout)"],
      { stdio: ["inherit", "pipe", "ignore"], timeout: 3e3, maxBuffer: limit }
    );
    if (result.status !== 0) return { status: result.error?.code === "ENOBUFS" ? "truncated" : "failed" };
    return decode(result.stdout);
  }
  const target = safePath(root, file);
  requireInput(fs4.lstatSync(target, { throwIfNoEntry: false })?.isFile() !== false, "Expected a regular file");
  const fd = fs4.openSync(target, fs4.constants.O_RDONLY | fs4.constants.O_NOFOLLOW | fs4.constants.O_NONBLOCK);
  try {
    const data = Buffer.alloc(limit + 1);
    let size = 0;
    while (size <= limit) {
      const n = fs4.readSync(fd, data, size, data.length - size);
      if (!n) break;
      size += n;
    }
    return size > limit ? { status: "truncated" } : decode(data.subarray(0, size));
  } finally {
    fs4.closeSync(fd);
  }
}
function location(root, row, scrub2) {
  if (!Number.isSafeInteger(row.line) || row.line < 1 || typeof row.file !== "string" || !/^[\w-]+(?:\/[\w-]+)*\.(?:[mc]?[jt]sx?|java|go|py)$/u.test(row.file) || row.file.length > 180) return null;
  if (!fs4.existsSync(safePath(root, row.file))) return null;
  return `${scrub2.text(row.file)}:${row.line}`;
}
function sample(root, file, opts, scrub2) {
  const input = read(root, file);
  if (input.status) return { status: input.status };
  const rows = /* @__PURE__ */ new Map();
  const metadata = ["inputDigest", "configDigest", "dependencyDigest"];
  let duplicates = 0;
  let invalid = 0;
  for (const line of input.text.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      invalid++;
      continue;
    }
    if (typeof row?.id !== "string" || !row.id.trim() || row.durationMs !== void 0 && (!Number.isFinite(row.durationMs) || row.durationMs < 0 || row.durationMs > Number.MAX_SAFE_INTEGER) || !metadata.every((key2) => validRevision(row[key2])) || !validRevision(row.revision) || Object.hasOwn(row, "environment") && (typeof row.environment !== "string" || !row.environment.trim()) || !["success", "failure", "unknown"].includes(row.outcome)) {
      invalid++;
      continue;
    }
    const value = {
      ...Object.fromEntries(metadata.filter((key2) => row[key2]).map((key2) => [key2, fingerprint(row[key2])])),
      durationMs: row.durationMs,
      outcome: row.outcome,
      cause: row.outcome === "failure" && causes.has(row.cause) ? row.cause : "unknown",
      environment: row.environment ? fingerprint(row.environment) : null,
      service: typeof row.service === "string" && row.service.trim() ? fingerprint(row.service) : null,
      revision: row.revision ? fingerprint(row.revision) : null,
      location: location(root, row, scrub2)
    };
    const key = JSON.stringify([opts.crossEnvironment ? null : value.environment, value.service, row.id]);
    if (rows.has(key)) {
      duplicates++;
      if (JSON.stringify(rows.get(key)) !== JSON.stringify(value)) rows.set(key, { outcome: "unknown", cause: "conflict" });
    } else rows.set(key, value);
    if (rows.size > 5e3) return { status: "truncated" };
  }
  const total = Number(opts.total ?? rows.size);
  requireInput(Number.isSafeInteger(total) && total >= rows.size, "Invalid population size");
  const counts = /* @__PURE__ */ new Map();
  const outcomes = { success: 0, failure: 0, unknown: 0 };
  const revisions = /* @__PURE__ */ new Set();
  for (const value of rows.values()) {
    outcomes[value.outcome]++;
    revisions.add(value.revision);
    const group = { ...value };
    delete group.durationMs;
    const key = JSON.stringify(group);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const groups = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([key, count]) => ({ ...JSON.parse(key), count }));
  let status = invalid || outcomes.unknown || total > rows.size ? "partial" : "observed";
  if (!rows.size) status = invalid ? "invalid" : "no-match";
  let revision = "unknown";
  if (opts.revision && rows.size && !revisions.has(null) && !revisions.has(void 0)) {
    revision = revisions.has(fingerprint(opts.revision)) ? "match" : "different";
    if (revisions.size > 1) revision = "mixed";
  }
  return {
    status,
    rows,
    revision,
    outcomes,
    total,
    successRate: total ? outcomes.success / total : null,
    failureRate: total ? outcomes.failure / total : null,
    missing: total - rows.size,
    duplicates,
    invalid,
    groups,
    omittedGroups: counts.size - groups.length
  };
}
function local(root, opts) {
  const result = { node: process.version, process: "not-requested", scripts: [] };
  if (opts.pid !== void 0) {
    const pid = Number(opts.pid);
    requireInput(Number.isInteger(pid) && pid > 0 && pid <= 2147483647, "Invalid process id");
    try {
      process.kill(pid, 0);
      result.process = "present";
    } catch (error) {
      result.process = error.code === "ESRCH" ? "absent" : "unknown";
    }
  }
  if (!fs4.existsSync(safePath(root, "package.json"))) return { ...result, manifest: "missing" };
  const input = read(root, "package.json");
  if (input.status) return { ...result, manifest: input.status };
  let manifest;
  try {
    manifest = JSON.parse(input.text);
  } catch {
    return { ...result, manifest: "invalid" };
  }
  const names = Object.keys(manifest?.scripts ?? {});
  result.scripts = ["build", "test", "typecheck", "lint", "start", "dev", "debug"].filter((key) => names.includes(key));
  return { ...result, manifest: "observed" };
}
function runtime(root, action, opts, scrub2) {
  requireInput(process.env.SC_RUNTIME !== "off", "Runtime disabled");
  requireInput(validRevision(opts.revision) && validRevision(opts["before-revision"]), "Invalid revision");
  if (action === "replay") return replayHealth(opts);
  if (["http", "container", "port"].includes(action)) return probe(action, opts);
  requireInput(action === "trace" || action === "local" || action === "observe" || ["compare", "environments"].includes(action) && opts.before && opts.log, "Expected local, observe or compare --before FILE --log FILE");
  try {
    if (action === "trace") {
      const evidence = opts.evidence && read(root, opts.evidence);
      const report = spans(read(root, opts.log), evidence, opts.logs && read(root, opts.logs));
      if (report.failures) {
        report.sourceMap = process.env.SC_RUNTIME_SOURCE === "off" ? { status: "disabled" } : traceSourceMap(report, root);
      }
      return report;
    }
    if (action === "local") return local(root, opts);
    const crossEnvironment = action === "environments";
    opts = { ...opts, crossEnvironment };
    const { rows, ...current } = sample(root, opts.log, opts, scrub2);
    if (!rows) return { ...current, code: 3 };
    if (action === "observe") return current;
    const { rows: previous, ...before } = sample(root, opts.before, { ...opts, revision: opts["before-revision"] }, scrub2);
    if (!previous) return { before, current, code: 3 };
    const changed = { revision: 0, configDigest: 0, dependencyDigest: 0 };
    let timed = 0;
    let durationDelta = 0;
    let paired = 0;
    let recovered = 0;
    let regressed = 0;
    for (const [id, row] of rows) {
      const prior = previous.get(id);
      if (!prior || prior.service !== row.service || prior.outcome === "unknown" || row.outcome === "unknown") continue;
      if (crossEnvironment && (!row.environment || !prior.environment || row.environment === prior.environment || !row.service || !row.inputDigest)) continue;
      if (row.inputDigest !== prior.inputDigest) continue;
      for (const key of Object.keys(changed)) {
        if (row[key] && prior[key] && row[key] !== prior[key]) changed[key]++;
      }
      if (row.durationMs !== void 0 && prior.durationMs !== void 0) {
        durationDelta += row.durationMs - prior.durationMs;
        timed++;
      }
      paired++;
      if (row.outcome !== prior.outcome) {
        if (row.outcome === "success") recovered++;
        else regressed++;
      }
    }
    const comparable = before.status === "observed" && current.status === "observed" && paired === rows.size && paired === previous.size;
    const verifiedRecovery = !crossEnvironment && comparable && recovered > 0 && !current.outcomes.failure && before.revision === "match" && current.revision === "match" && opts["before-revision"] !== opts.revision && [...rows.values()].every((row) => row.environment && row.service);
    return {
      before,
      current,
      paired,
      recovered,
      regressed,
      comparable,
      verifiedRecovery,
      unpairedBefore: previous.size - paired,
      unpairedCurrent: rows.size - paired,
      changed,
      timed,
      meanDurationDeltaMs: timed ? durationDelta / timed : null
    };
  } catch (error) {
    if (error.exitCode) throw error;
    const status = error.code === "EACCES" ? "denied" : "failed";
    return { code: 3, status: error.code === "ENOENT" ? "missing" : status };
  }
}

// craft-datasec/dist/rules.js
var TOKEN_PREFIX = `${"CRAFT"}_${"DATASEC"}_`;
var EMAIL_LOCAL_MAX = 64;
var MAX_SCAN_CHARS = 8 * 1024 * 1024;
var PHONE = String.raw`(?<![0-9A-Za-z])(?:\+?86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})(?![0-9A-Za-z]|\.\d)`;
var EMAIL = String.raw`(?<![A-Z0-9._%+-])[A-Z0-9][A-Z0-9._%+-]{0,${EMAIL_LOCAL_MAX}}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}(?![A-Z0-9.-])`;
var SSH_SCHEME = /(?:^|[^A-Za-z0-9+.-])(?:git\+)?ssh:\/\/$/i;
var OTHER_SCHEME = /(?::\/\/|mailto:)$/i;
var GIT_SSH_URL_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/;
var GIT_SSH_URL_DOTGIT_PATH = /^(?::\d{1,5})?\/~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
var GIT_SCP_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:(?:\/[A-Za-z0-9._+-]+)+(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])|\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-]))/i;
var GIT_SCP_DOTGIT_PATH = /^:\/?~?[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)*\.git(?![A-Za-z0-9_/@+-]|\.[A-Za-z0-9_/@+-])/i;
function isGitSshAddress(subject, start, end) {
  const local2 = subject.slice(start, subject.indexOf("@", start)).toLowerCase();
  const prefix = subject.slice(Math.max(0, start - 11), start);
  const after = subject.slice(end, end + 512);
  if (SSH_SCHEME.test(prefix)) {
    return (local2 === "git" ? GIT_SSH_URL_PATH : GIT_SSH_URL_DOTGIT_PATH).test(after);
  }
  if (OTHER_SCHEME.test(prefix))
    return false;
  return (local2 === "git" ? GIT_SCP_PATH : GIT_SCP_DOTGIT_PATH).test(after);
}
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
  { name: "private_key", pattern: String.raw`-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----` },
  { name: "chinese_name", pattern: String.raw`姓名["'\s:：]+([\p{Script=Han}]{2,4})`, flags: "u", group: 1, enabled: false },
  { name: "service_400", pattern: String.raw`(?<!\d)400[ -]?\d{3}[ -]?\d{4}(?!\d)`, enabled: false },
  { name: "landline", pattern: String.raw`(?<!\d)0(?:10|2\d|[3-9]\d{2})[ -]?\d{7,8}(?!\d)`, enabled: false },
  { name: "license_plate", pattern: String.raw`[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-HJ-NP-Z0-9]{5,6}`, flags: "u", enabled: false },
  { name: "us_ssn", pattern: String.raw`(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)`, enabled: false },
  { name: "iban", pattern: String.raw`\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b`, enabled: false },
  { name: "cn_address", pattern: String.raw`(?:[\p{Script=Han}]{2,6}(?:省|市|自治区))[\p{Script=Han}0-9]{2,20}(?:区|县|市)[\p{Script=Han}0-9A-Za-z-]{2,30}(?:路|街|道|巷|弄|号|栋|楼|室)`, flags: "u", enabled: false }
];
var DEFAULT_RULES = EXTENDED_RULES.map((rule) => rule.name === "phone" || rule.name === "email" ? rule : { ...rule, enabled: false });
var FULLWIDTH = /[０-９＠]/;
function fold(text) {
  return text.replace(/[０-９＠]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
}
var TOKEN_PATTERN = new RegExp(`\\[${TOKEN_PREFIX}[a-z0-9_]+_[a-f0-9]{32}\\]`, "g");
var Sanitizer = class {
  rules;
  token;
  isProtected;
  bypass;
  count = 0;
  names = /* @__PURE__ */ new Set();
  /** Every replaced span, in order. Ask mode uses it to record per-value review digests. */
  values = [];
  constructor(rules, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active = rules.filter((rule) => rule.enabled !== false);
    for (const rule of DEFAULT_RULES) {
      if ((rule.name === "password" || rule.name === "api_key") && active.some((item) => item.name === rule.name)) {
        const prefix = rule.pattern.split(String.raw`\s*[:=]`)[0];
        active.push({ ...rule, pattern: prefix + String.raw`\s*[:=]\s*(["'])((?:\\.|(?!\1)[^\\\r\n])+)\1`, group: 2 });
      }
    }
    this.rules = active.map((rule) => {
      const group = rule.group ?? 0;
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(rule.name) || !rule.pattern || !Number.isInteger(group) || group < 0)
        throw new Error("Invalid rule");
      return { name: rule.name, regex: new RegExp(rule.pattern, [...new Set(`gd${rule.flags ?? ""}`)].join("")), group, needsAt: rule.pattern.includes("@") };
    });
    if (!this.rules.length)
      throw new Error("No rules enabled");
  }
  text(text) {
    if (text.length > MAX_SCAN_CHARS)
      throw new Error("Text exceeds the redaction scan limit");
    if (/\\(?:u[\da-f]{4}|")/iu.test(text)) {
      let decoded = text;
      for (let depth = 0; depth < 5; depth++) {
        const next = decoded.replace(/\\(u[\da-f]{4}|["\\/])/giu, (_, escape) => escape.length === 1 ? escape : String.fromCharCode(parseInt(escape.slice(1), 16)));
        if (next === decoded)
          break;
        decoded = next;
      }
      if (/\\(?:u[\da-f]{4}|")/iu.test(decoded))
        throw Error("Nested escape limit");
      const previous = this.count;
      this.text(decoded);
      if (this.count > previous)
        return "[REDACTED]";
    }
    const subject = FULLWIDTH.test(text) ? fold(text) : text;
    const hasAt = subject.includes("@");
    const protectedRanges = [...subject.matchAll(TOKEN_PATTERN)].filter((match) => this.isProtected === void 0 || this.isProtected(match[0])).map((match) => [match.index, match.index + match[0].length]);
    const matches = [];
    for (const rule of this.rules) {
      if (rule.needsAt && !hasAt)
        continue;
      for (const match of subject.matchAll(rule.regex)) {
        const range = match.indices[rule.group];
        if (range && range[0] < range[1])
          matches.push({ start: range[0], end: range[1], name: rule.name });
      }
    }
    matches.sort((a, b) => a.start - b.start || b.end - a.end);
    let end = 0, result = "";
    for (const match of matches) {
      if (match.start < end || protectedRanges.some(([start, stop]) => match.start < stop && match.end > start))
        continue;
      const value = text.slice(match.start, match.end);
      const candidate = subject.slice(match.start, match.end);
      if (match.name === "email" && !/^[^@]+@[^@]+$/.test(candidate))
        throw new Error("Invalid email rule match");
      if (match.name === "email" && isGitSshAddress(subject, match.start, match.end))
        continue;
      if (match.name !== "email" && this.bypass?.(match.name, value))
        continue;
      const replacement = match.name === "email" ? `${candidate[0]}*@${candidate.slice(candidate.indexOf("@") + 1)}` : this.token(match.name, value);
      result += text.slice(end, match.start) + replacement;
      end = match.end;
      this.count++;
      this.names.add(match.name);
      this.values.push({ name: match.name, value });
    }
    return result + text.slice(end);
  }
  field(key, value, depth) {
    if (typeof value === "string" && /^(?:password|passwd|pwd|api[_-]?(?:key|secret)|(?:access[_-]?)?token|secret[_-]?key|authorization)$/i.test(key)) {
      const name = /^(?:password|passwd|pwd)$/i.test(key) ? "password" : "api_key";
      if (value && this.rules.some((rule) => rule.name === name)) {
        if (this.bypass?.(name, value))
          return value;
        this.count++;
        this.names.add(name);
        this.values.push({ name, value });
        return this.token(name, value);
      }
    }
    return this.value(value, depth);
  }
  value(value, depth = 0) {
    if (depth > 64)
      throw new Error("Result nesting exceeds text redaction limit");
    if (typeof value === "string")
      return this.text(value);
    if (typeof value === "number") {
      const safe = this.text(String(value));
      return safe === String(value) ? value : safe;
    }
    if (Array.isArray(value))
      return value.map((item) => this.value(item, depth + 1));
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.field(key, item, depth + 1)]));
    return value;
  }
};

// craft-super-code/scripts/craft-diagnose.mjs
import fs22 from "node:fs";
import path19 from "node:path";
import { randomUUID as randomUUID3 } from "node:crypto";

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
    const full = join(repoRoot, rel);
    if (!existsSync(full))
      continue;
    const rawText = readFileSync(full, "utf8");
    const parsed = rel.endsWith(".json") ? JSON.parse(rawText) : parseSimpleYaml(rawText);
    return normalizeConfig(asObject(parsed), full);
  }
  return normalizeConfig({}, null);
}

// craft-super-code/scripts/lib/project-policy.mjs
import fs5 from "node:fs";
import path5 from "node:path";
import { createHash as createHash5 } from "node:crypto";
function projectPolicy(root, options = {}, previous, probe2 = false) {
  const file = path5.join(root, ".super-code", "policy.json");
  const raw = fs5.existsSync(file) ? fs5.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe2) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash5("sha256").update(raw).digest("hex");
  const thresholds = {}, sources = {}, overrides = {};
  for (const section of [policy, policy.coverage, policy.docs, policy.review, policy.git, policy.verify, policy.ci?.coverage]) {
    if (section !== void 0 && (!section || typeof section !== "object" || Array.isArray(section)))
      throw Error("Invalid project policy");
  }
  for (const key of ["lineThreshold", "branchThreshold"]) {
    const project = policy.coverage?.[key];
    const floor = policy.ci?.coverage?.[key];
    const task = options[key] ?? previous?.overrides?.[key];
    for (const value of [task, project, floor]) {
      if (value !== void 0 && (!Number.isFinite(value) || value < 0 || value > 100))
        throw Error("Invalid coverage." + key);
    }
    if (task !== void 0) overrides[key] = task;
    const requested = task ?? project ?? 100;
    thresholds[key] = Math.max(requested, floor ?? 0);
    sources[key] = floor > requested ? "ci.coverage" : task !== void 0 ? "task" : project !== void 0 ? ".super-code/policy.json" : "default";
  }
  const docs = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs5.existsSync(path5.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path5.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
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
  const authoritative = Object.keys(docs).filter((key) => Object.hasOwn(policy.docs ?? {}, key));
  return { thresholds, sources, overrides, docs, docsLanguage, review, git: git2, verify, authoritative, digest: digest2, invalid, scope: "repository-diff" };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path7 from "node:path";
import fs7 from "node:fs";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs6 from "node:fs";
import path6 from "node:path";
import { createHash as createHash6, randomUUID as randomUUID2 } from "node:crypto";
import { execFileSync as execFileSync3 } from "node:child_process";

// craft-super-code/scripts/lib/progress.mjs
import fs15 from "node:fs";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
import fs8 from "node:fs";
import path8 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs9 from "node:fs";
import os2 from "node:os";
import path9 from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/lib/steering.mjs
import fs11 from "node:fs";
import path10 from "node:path";

// craft-super-code/scripts/lib/report.mjs
import fs10 from "node:fs";

// craft-usage/transcripts.ts
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join as join2 } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash8 } from "node:crypto";

// craft-usage/pricing.ts
import fs12 from "node:fs";
import os3 from "node:os";
import path11 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync as readFileSync2 } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path12 from "node:path";
import fs13 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs14 from "node:fs";
import path13 from "node:path";

// craft-super-code/scripts/lib/document-impact.mjs
import fs16 from "node:fs";
import path14 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs17 from "node:fs";

// craft-super-code/scripts/lib/lifecycle.mjs
import fs18 from "node:fs";
import path15 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync4 } from "node:child_process";
import { createHash as createHash10 } from "node:crypto";
import fs21 from "node:fs";
import path18 from "node:path";

// craft-super-code/scripts/lib/runtime-paths.mjs
import fs20 from "node:fs";
import path17 from "node:path";

// shared/project-anchor.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash9 } from "node:crypto";
import fs19 from "node:fs";
import os4 from "node:os";
import path16 from "node:path";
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
  const abs = path16.resolve(p || process.cwd());
  try {
    return fs19.realpathSync(abs);
  } catch {
    return abs;
  }
}
function sha(text, len = 8) {
  return createHash9("sha256").update(String(text)).digest("hex").slice(0, len);
}
function slugName(raw) {
  const clean = String(raw || "project").toLowerCase().replace(/[^a-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return (clean || "project").slice(0, 40);
}
function isWritableDir(dir) {
  try {
    fs19.mkdirSync(dir, { recursive: true });
    fs19.accessSync(dir, fs19.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
function resolveCraftDataRoot(options = {}) {
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path16.join(options.homeDir || os4.homedir(), ".craft_data");
  if (isWritableDir(preferred)) return safeRealpath(preferred);
  const fallback = path16.join(os4.tmpdir(), "craft-data");
  try {
    fs19.mkdirSync(fallback, { recursive: true });
  } catch {
  }
  return fallback;
}
function isBlacklistedPath(realPath, homeDir = os4.homedir()) {
  const norm = realPath.replace(/\\/gu, "/");
  const homeReal = safeRealpath(homeDir).replace(/\\/gu, "/");
  const tmpReal = safeRealpath(os4.tmpdir()).replace(/\\/gu, "/");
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
  const res = spawnSync3("git", ["-C", cwd, "rev-parse", "--git-common-dir", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  const lines = String(res.stdout || "").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const commonRaw = lines[0];
  const topRaw = lines[1];
  const commonDir = safeRealpath(path16.isAbsolute(commonRaw) ? commonRaw : path16.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path16.basename(commonDir) === ".git" ? path16.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os4.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path16.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs19.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs19.existsSync(path16.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs19.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs19.existsSync(path16.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path16.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path16.sep) || path16.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os4.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path16.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path16.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path16.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path16.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path16.join(dataRoot, "global", "knowledge"),
      envFile: path16.join(dir, "env.json"),
      projectMetaFile: path16.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path16.join(dir, "tmp"),
      codeIndexDb: path16.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path16.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path16.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path16.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path16.join(dataRoot, "projects", slug);
    const worktreeDir = path16.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path16.join(projectDir, "knowledge"),
      envFile: path16.join(projectDir, "env.json"),
      projectMetaFile: path16.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path16.join(worktreeDir, "tmp"),
      codeIndexDb: path16.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path16.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path16.join(dataRoot, "projects", slug);
    const worktreeDir = path16.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path16.join(projectDir, "knowledge"),
      envFile: path16.join(projectDir, "env.json"),
      projectMetaFile: path16.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path16.join(worktreeDir, "tmp"),
      codeIndexDb: path16.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path17.resolve(root || process.cwd());
  if (process.env.CRAFT_LEGACY_REPO_TMP === "1") return path17.join(abs, ".craft", "tmp");
  return resolveProjectAnchor(abs, options).worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path17.join(resolveRuntimeTmpDir(root), ...parts);
  if (fs20.existsSync(primary)) return primary;
  const legacy = path17.join(path17.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs20.existsSync(legacy) ? legacy : primary;
}

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs21.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs21.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id)) throw new Error("invalid task id");
  return id;
}
function getCurrentBranch(root) {
  const res = spawnSync4("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3e3,
    windowsHide: true
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}
function getTaskDir(root, taskId) {
  const base = resolveRuntimeTmpDir(root);
  let cursor = base;
  for (const part of ["tasks", sanitizeTaskId(taskId)]) {
    cursor = path18.join(cursor, part);
    if (fs21.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
  }
  return cursor;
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
  const resolvedRoot = path18.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  const tmpDir = resolveRuntimeTmpDir(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path18.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path18.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path18.join(getTaskDir(resolvedRoot, taskId), "state.json")) || readJsonSafe(path18.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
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

// craft-super-code/scripts/craft-diagnose.mjs
var scrub = new Sanitizer(EXTENDED_RULES, () => "[REDACTED]");
function analyze(root, text) {
  const events = [];
  let event, pythonFrames = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.includes("Traceback (most recent call last)")) {
      pythonFrames = [];
      event = null;
    }
    const py = line.match(/File "([^"]+)", line (\d+)/);
    if (py) {
      pythonFrames.unshift([py[1], py[2]]);
      continue;
    }
    const error = line.match(/\b(TS\d{3,6}|[\w.]*?(?:Exception|Error|Failure)|panic|FAIL|error|fatal)\b/);
    if (error) {
      const type = error[1].split(".").pop();
      const lang = pythonFrames.length ? "py" : type.startsWith("TS") ? "ts" : type === "panic" ? "go" : /Exception|\.java/.test(line) ? "java" : "js";
      event = { type: lang + ":" + type, frames: pythonFrames };
      events.push(event);
      pythonFrames = [];
    }
    const frame = line.match(/([\w./@-]+\.(?:[cm]?[jt]sx?|java|go|py))[:(](\d+)/);
    if (frame && !event) {
      event = { type: "build:error", frames: [] };
      events.push(event);
    }
    if (frame) event.frames.push([frame[1], frame[2]]);
  }
  const groups = /* @__PURE__ */ new Map();
  for (const item of events) {
    const frames = [];
    for (const [name, line] of item.frames) {
      const rel = path19.relative(root, path19.resolve(root, name));
      if (rel.startsWith("..") || rel.includes("node_modules/") || !fs22.existsSync(path19.join(root, rel))) continue;
      frames.push({ file: rel, line: Number(line) });
    }
    const errorSig = item.type + (frames.length ? ":" + frames[0].file : "");
    const group = groups.get(errorSig) ?? { errorSig, count: 0, locations: [], search: ["craft-ctx", "search", "--error", errorSig] };
    group.count++;
    for (const f of frames) {
      if (group.locations.length >= 5 || group.locations.some((l) => l.file === f.file && l.line === f.line)) continue;
      group.locations.push({ ...f, read: ["craft-cb", "read", f.file + ":" + Math.max(1, f.line - 3) + "-" + (f.line + 3)] });
    }
    groups.set(errorSig, group);
  }
  return { groups: [...groups.values()].sort((a, b) => b.count - a.count) };
}
function environment(root) {
  const toggles = {};
  for (const key of ["CRAFT_SLIM", "CRAFT_DATASEC_MODE", "SC_STOP_GATE", "SC_WRITE_GUARD", "SC_BASH_GUARD"]) {
    toggles[key] = /^(on|off|silent|block|warn|0|1)$/i.test(process.env[key]) ? process.env[key] : process.env[key] ? "configured" : "default";
  }
  const lsp = {};
  for (const [lang, spec] of Object.entries(loadCraftConfig(root).codebase.lsp ?? {})) {
    lsp[lang] = process.env.PATH.split(path19.delimiter).some((dir2) => {
      try {
        fs22.accessSync(path19.resolve(dir2, spec.command), fs22.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }
  const dir = resolveRuntimeTmpDir(root);
  let tmpBytes = 0;
  if (fs22.existsSync(dir)) for (const d of fs22.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (d.isFile()) tmpBytes += fs22.statSync(path19.join(d.parentPath, d.name)).size;
  }
  return {
    node: process.version,
    code: Number(process.versions.node.split(".")[0]) >= 23 ? 0 : 3,
    toggles,
    lsp,
    tmpBytes,
    hookTrust: "unknown: verify Codex /hooks and observe a real invocation"
  };
}
runTool("diagnose", ["log", "logs", "pid", "before-port", "before-revision", "port", "path", "container", "timeout-ms", "before", "total", "revision", "text", "id", "evidence", "error"], [], ({ root, args, opts }) => {
  const [cmd, action] = args;
  if (opts.help) return { text: "craft-diagnose env | runtime local [--pid PID] | runtime observe [--log FILE] [--revision SHA] [--total N] | runtime environments --before FILE --log FILE | runtime compare --before FILE --log FILE [--before-revision OLD --revision NEW] | runtime replay --before-port A --before-revision OLD --port B --revision NEW | runtime trace [--log FILE] [--evidence METRICS] [--logs LOGS] | runtime http|port --port N [--path /health] | runtime container --container ID | analyze [--log FILE] | hypothesis add|list|confirm|reject|clear --task-id ID" };
  if (cmd === "env") return environment(root);
  if (cmd === "runtime") return runtime(root, action, opts, scrub);
  const taskId = opts["task-id"] || readTaskState(root).taskId;
  const dir = taskId ? getTaskDir(root, taskId) : null;
  if (cmd === "analyze") {
    if (opts.log) return analyze(root, fs22.readFileSync(path19.resolve(root, opts.log), "utf8"));
    const input = process.stdin.isTTY ? "" : fs22.readFileSync(0, "utf8");
    if (input.trim()) return analyze(root, input);
    const logs = dir && fs22.existsSync(dir) ? fs22.readdirSync(dir).filter((f) => /^verify-.*\.log$/.test(f)).sort() : [];
    requireInput(logs.length, "no task log, supply --log or stdin");
    return analyze(root, fs22.readFileSync(safePath(dir, logs.at(-1)), "utf8"));
  }
  requireInput(cmd === "hypothesis" && dir && /^[\w-][\w.-]*$/.test(taskId), "hypothesis requires task");
  const file = safePath(dir, "diagnose-ledger.json");
  fs22.mkdirSync(dir, { recursive: true, mode: 448 });
  const lock = file + ".lock";
  fs22.mkdirSync(lock);
  try {
    const hypotheses = fs22.existsSync(file) ? JSON.parse(fs22.readFileSync(file, "utf8")).hypotheses : [];
    if (action === "list") return { hypotheses };
    if (action === "add") {
      requireInput(opts.text?.trim(), "--text required");
      hypotheses.push({ taskId, id: randomUUID3(), text: scrub.text(opts.text), errorSig: scrub.text(opts.error ?? "diagnose"), status: "open" });
    } else if (action === "clear") hypotheses.length = 0;
    else {
      const row = hypotheses.find((h) => h.id === opts.id);
      requireInput(row && ["confirm", "reject"].includes(action) && opts.evidence?.trim(), "valid id and evidence required");
      row.status = action === "confirm" ? "confirmed" : "rejected";
      row.evidence = scrub.text(opts.evidence);
    }
    const tmp = file + "." + randomUUID3();
    fs22.writeFileSync(tmp, JSON.stringify({ hypotheses }), { mode: 384, flag: "wx" });
    fs22.renameSync(tmp, file);
    return { hypotheses };
  } finally {
    fs22.rmdirSync(lock);
  }
});
