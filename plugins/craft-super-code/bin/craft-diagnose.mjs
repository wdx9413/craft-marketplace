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
import fs5 from "node:fs";
import path7 from "node:path";
import { parseArgs } from "node:util";
import { execFileSync as execFileSync2 } from "node:child_process";

// ../craft-common/craft-common-base/dist/trace-link.js
import { createHash as createHash3 } from "node:crypto";
import path3 from "node:path";

// ../craft-common/craft-common-base/dist/task-signals.js
import { createHash as createHash2, randomUUID } from "node:crypto";
import fs from "node:fs";
import path2 from "node:path";
import { StringDecoder } from "node:string_decoder";
var valid = (value) => Number.isSafeInteger(value) && value >= 0;
var DAILY_SUMMARY_SCHEMA = "craft.trace.daily-summary.v1";
var MAX_SUMMARY_BYTES = 262144;
var MAX_STREAM_TRACE_BYTES = 32 * 1024 * 1024;
function read(file, limit2) {
  if (!path2.isAbsolute(file))
    throw new Error("Absolute path required");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit2)
    throw new Error("Unsupported file");
  return fs.readFileSync(file, "utf8");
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
  const summaryPath = path2.join(dir, `summary-${dayStr}.json`);
  const jsonlStat = fs.lstatSync(jsonlPath);
  const invalidate = () => {
    try {
      fs.rmSync(summaryPath, { force: true });
    } catch {
    }
  };
  let data;
  if (fs.existsSync(summaryPath)) {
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
    fs.writeFileSync(tmp, serialized, { encoding: "utf8", flag: "wx", mode: 384 });
    fs.renameSync(tmp, summaryPath);
  } catch {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
    }
  }
}
function taskHash(root, taskId, group) {
  const scope = group?.trim() ? ["group", group, taskId] : [path2.resolve(root), taskId];
  return createHash2("sha256").update(JSON.stringify(scope)).digest("hex").slice(0, 24);
}

// ../craft-common/craft-common-base/dist/trace-link.js
var opaque = (...values) => createHash3("sha256").update(JSON.stringify(values)).digest("hex");
var id = (value, size) => typeof value === "string" && value.length === size && /^[0-9a-f]+$/u.test(value);
function linkEvent(input, env, root, host, event) {
  const metrics = { ...input.metrics };
  const scope = root && opaque("scope", path3.resolve(root)).slice(0, 24);
  const session = input.sessionId || env.SC_SESSION_ID || host === "codex" && env.CODEX_THREAD_ID;
  const sessionKey = session && scope ? opaque("session", scope, host, session).slice(0, 24) : void 0;
  const mismatch = host === "codex" && env.CODEX_THREAD_ID && session !== env.CODEX_THREAD_ID;
  const conflict = Boolean(mismatch || input.sessionId && env.SC_SESSION_ID && input.sessionId !== env.SC_SESSION_ID);
  const explicit = input.taskId === null ? void 0 : input.taskId || env.SC_TASK_ID;
  const local2 = root && explicit ? taskHash(root, explicit) : void 0;
  const existing = metrics.task_hash;
  if (input.taskId === null || conflict)
    delete metrics.task_hash;
  else if (local2 && (!id(existing, 24) || existing === local2 || input.taskId))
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
import { createHash as createHash4, randomUUID as randomUUID2 } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path4 from "node:path";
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
  const rawPrimary = options.traceDir?.trim() || env.CRAFT_TRACE_DIR?.trim() || path4.join(env.CRAFT_DATA_DIR?.trim() || path4.join(os.homedir(), ".craft_data"), "runtime", "trace");
  const primaryDir = path4.resolve(/^~[\\/]/u.test(rawPrimary) ? path4.join(os.homedir(), rawPrimary.slice(2)) : rawPrimary);
  if (!options.repoRoot)
    return { primaryDir, fallbackDir: null };
  const repo = path4.resolve(options.repoRoot);
  const scope = createHash4("sha256").update(repo).digest("hex").slice(0, 12);
  const fallbackDir = path4.resolve(os.tmpdir(), "craft-data", "runtime", "trace", scope);
  const relative2 = path4.relative(repo, fallbackDir);
  const outside = path4.isAbsolute(relative2) || relative2.split(path4.sep)[0] === "..";
  return { primaryDir, fallbackDir: outside ? fallbackDir : null };
}
function formatDayUtc(date) {
  return date.toISOString().slice(0, 10);
}
function pruneOldTraces(dir, retentionDays = DEFAULT_TRACE_RETENTION_DAYS, nowMs = Date.now()) {
  const cutoffMs = nowMs - Math.max(1, retentionDays) * 864e5;
  let removed = 0;
  try {
    for (const name of fs2.readdirSync(dir)) {
      const m = /^(?:(?:events|trace)-(\d{4}-\d{2}-\d{2})\.jsonl|summary-(\d{4}-\d{2}-\d{2})\.json)$/u.exec(name);
      if (!m)
        continue;
      const dayStr = m[1] || m[2];
      const fileMs = Date.parse(`${dayStr}T00:00:00.000Z`);
      if (fileMs < cutoffMs) {
        fs2.rmSync(path4.join(dir, name), { force: true });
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
    const target = path4.join(dir, filename);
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
  const eventId = randomUUID2();
  const host = input.host ?? detectTraceHost(env);
  const event = {
    eventId,
    schema: CRAFT_TRACE_SCHEMA,
    at: now.toISOString(),
    plugin: input.plugin,
    cmd: input.cmd,
    host,
    repo: repoRoot ? path4.basename(path4.resolve(repoRoot)) : "(unknown)",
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
import fs4 from "node:fs";
import path6 from "node:path";

// shared/project-anchor.mjs
import { spawnSync } from "node:child_process";
import { createHash as createHash5 } from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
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
  const abs = path5.resolve(p || process.cwd());
  try {
    return fs3.realpathSync.native(abs);
  } catch {
    return abs;
  }
}
function sha(text, len = 8) {
  return createHash5("sha256").update(String(text)).digest("hex").slice(0, len);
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
  const preferred = options.dataDir || process.env.CRAFT_DATA_DIR || path5.join(options.homeDir || os2.homedir(), ".craft_data");
  if (options.deferCreate) {
    try {
      if (!fs3.lstatSync(preferred, { throwIfNoEntry: false })) {
        const parent = path5.dirname(preferred);
        fs3.accessSync(parent, fs3.constants.W_OK | fs3.constants.X_OK);
        return path5.join(fs3.realpathSync(parent), path5.basename(preferred));
      }
    } catch {
    }
  }
  if (isWritableDir(preferred)) return fs3.realpathSync(preferred);
  const fallback = path5.join(os2.tmpdir(), "craft-data");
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
  const commonDir = safeRealpath(path5.isAbsolute(commonRaw) ? commonRaw : path5.resolve(cwd, commonRaw));
  const toplevel = safeRealpath(topRaw);
  const primaryRoot = path5.basename(commonDir) === ".git" ? path5.dirname(commonDir) : toplevel;
  return { commonDir, toplevel, primaryRoot };
}
function isLegalWorkspaceDir(dir, homeDir = os2.homedir()) {
  const real = safeRealpath(dir);
  if (isBlacklistedPath(real, homeDir)) return false;
  const base = path5.basename(real).toLowerCase();
  if (CONTAINER_NAMES.has(base)) return false;
  if (!fs3.existsSync(real)) return false;
  if (WORKSPACE_MARKERS.some((m) => fs3.existsSync(path5.join(real, m)))) return true;
  let gitChildren = 0;
  try {
    for (const entry of fs3.readdirSync(real, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (fs3.existsSync(path5.join(real, entry.name, ".git"))) {
        gitChildren += 1;
        if (gitChildren >= 2) return true;
      }
    }
  } catch {
  }
  return false;
}
function liftFromWorktreesFolder(realPath) {
  const parts = realPath.split(path5.sep);
  const idx = parts.lastIndexOf(".worktrees");
  if (idx > 0) return parts.slice(0, idx).join(path5.sep) || path5.sep;
  return realPath;
}
function resolveProjectAnchor(cwd = process.cwd(), options = {}) {
  const homeDir = options.homeDir || os2.homedir();
  const dataRoot = resolveCraftDataRoot(options);
  const realCwd = safeRealpath(cwd);
  const slimDir = path5.join(dataRoot, "runtime", "slim");
  const ephemeralRoot = path5.join(dataRoot, "runtime", "ephemeral");
  const makeEphemeral = () => {
    const hash = sha(realCwd, 12);
    const dir = path5.join(ephemeralRoot, hash);
    return {
      kind: "ephemeral",
      slug: `ephemeral-${hash}`,
      name: path5.basename(realCwd) || "ephemeral",
      anchorPath: realCwd,
      primaryRoot: realCwd,
      worktreeRoot: realCwd,
      wtHash: hash,
      parentWorkspaceSlug: null,
      dataRoot,
      projectDir: dir,
      knowledgeDir: path5.join(dataRoot, "global", "knowledge"),
      envFile: path5.join(dir, "env.json"),
      projectMetaFile: path5.join(dir, "project.json"),
      worktreeDir: dir,
      worktreeTmpDir: path5.join(dir, "tmp"),
      codeIndexDb: path5.join(dir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  };
  if (isBlacklistedPath(realCwd, homeDir)) return makeEphemeral();
  const gitInfo = gitRevParse(realCwd);
  if (gitInfo) {
    if (isBlacklistedPath(gitInfo.primaryRoot, homeDir)) return makeEphemeral();
    const name = path5.basename(gitInfo.primaryRoot);
    const slug = `${slugName(name)}-${sha(gitInfo.commonDir, 8)}`;
    const wtHash = sha(gitInfo.toplevel, 12);
    const parentDir = path5.dirname(gitInfo.primaryRoot);
    const parentWorkspaceSlug = isLegalWorkspaceDir(parentDir, homeDir) ? `${slugName(path5.basename(parentDir))}-${sha(safeRealpath(parentDir), 8)}` : null;
    const projectDir = path5.join(dataRoot, "projects", slug);
    const worktreeDir = path5.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path5.join(projectDir, "knowledge"),
      envFile: path5.join(projectDir, "env.json"),
      projectMetaFile: path5.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path5.join(worktreeDir, "tmp"),
      codeIndexDb: path5.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  const candidateWs = liftFromWorktreesFolder(realCwd);
  if (isLegalWorkspaceDir(candidateWs, homeDir)) {
    const wsReal = safeRealpath(candidateWs);
    const name = path5.basename(wsReal);
    const slug = `${slugName(name)}-${sha(wsReal, 8)}`;
    const wtHash = sha(wsReal, 12);
    const projectDir = path5.join(dataRoot, "projects", slug);
    const worktreeDir = path5.join(projectDir, "worktrees", wtHash);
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
      knowledgeDir: path5.join(projectDir, "knowledge"),
      envFile: path5.join(projectDir, "env.json"),
      projectMetaFile: path5.join(projectDir, "project.json"),
      worktreeDir,
      worktreeTmpDir: path5.join(worktreeDir, "tmp"),
      codeIndexDb: path5.join(worktreeDir, "code-index.sqlite"),
      slimDir,
      ephemeralDir: ephemeralRoot
    };
  }
  return makeEphemeral();
}

// craft-super-code/scripts/lib/runtime-paths.mjs
function resolveRuntimeTmpDir(root = process.cwd(), options = {}) {
  const abs = path6.resolve(root || process.cwd());
  const { dataRoot, worktreeTmpDir } = resolveProjectAnchor(abs, options);
  let dir = dataRoot;
  for (const part of path6.relative(dataRoot, worktreeTmpDir).split(path6.sep)) {
    dir = path6.join(dir, part);
    if (fs4.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe runtime directory");
  }
  return worktreeTmpDir;
}
function findRuntimeFile(root, ...parts) {
  const primary = path6.join(resolveRuntimeTmpDir(root, { deferCreate: true }), ...parts);
  if (fs4.existsSync(primary)) return primary;
  const legacy = path6.join(path6.resolve(root || process.cwd()), ".craft", "tmp", ...parts);
  return fs4.existsSync(legacy) ? legacy : primary;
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
    root = fs5.realpathSync(values.root || root);
    const git3 = (...args) => execFileSync2("git", args, {
      cwd: root,
      encoding: "utf8",
      timeout: 3e4,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 16 * 1024 * 1024
    }).trimEnd();
    const resolveRef = (ref2) => git3("rev-parse", "--verify", "--end-of-options", ref2 + "^{commit}");
    result = await handler({ root, git: git3, resolveRef, args: positionals, opts: values });
    process.exitCode = result.code ?? 0;
    process.stdout.write((values.json ? JSON.stringify(result) : result.text ?? JSON.stringify(result, null, 2)) + "\n");
  } catch (error) {
    process.exitCode = error.exitCode ?? (error.code?.startsWith("ERR_PARSE_ARGS") ? 2 : 3);
    process.stderr.write(name + ": " + error.message + "\n");
  }
  if (name === "delivery" && result?.recorded === true && (result.runId || result.observation || result.decisionId)) return;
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
  const full = path7.resolve(root, file);
  const rel = path7.relative(root, full);
  requireInput(rel && !rel.startsWith("..") && !path7.isAbsolute(rel) && !rel.split(path7.sep).some((p) => p.toLowerCase() === ".git"), "unsafe path");
  let cursor = root;
  for (const part of rel.split(path7.sep)) {
    cursor = path7.join(cursor, part);
    requireInput(!fs5.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink(), "symlink not allowed");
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
async function probe(action, opts, dockerSocket = process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock") {
  const timeout = Number(opts["timeout-ms"] ?? 2e3);
  requireInput(Number.isInteger(timeout) && timeout >= 100 && timeout <= 5e3, "Expected 100\u20135000 ms");
  let target;
  if (action === "container") {
    requireInput(/^[a-f0-9]{12,64}$/u.test(opts.container), "Expected a container ID");
    target = { socketPath: dockerSocket, path: `/containers/${opts.container}/json` };
  } else {
    const port = Number(opts.port);
    requireInput(Number.isInteger(port) && port >= 1 && port <= 65535, "Expected a single local port");
    const path26 = opts.path ?? "/health";
    requireInput(["/health", "/healthz", "/ready", "/readyz", "/livez"].includes(path26), "Unsupported health endpoint");
    target = { host: "127.0.0.1", port };
    if (action === "http") target.path = path26;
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
          const valid2 = Number.isInteger(severityNumber) && severityNumber >= 1 && severityNumber <= 24;
          const severity = valid2 ? severityNumber : null;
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
        if (![traceId, spanId].every((id2) => typeof id2 === "string" && id2.trim()) || typeof timeUnixNano !== "string" || !/^\d{1,20}$/u.test(timeUnixNano) || !Number.isFinite(durationMs) || durationMs < 0) {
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
import { createHash as createHash6 } from "node:crypto";
function reference(...values) {
  return createHash6("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 24);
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
  if (![traceId, spanId].every((id2) => typeof id2 === "string" && id2.trim()) || ![startTimeUnixNano, endTimeUnixNano].every((n) => typeof n === "string" && /^\d{1,20}$/u.test(n))) return null;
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
import fs6 from "node:fs";
import { isUtf8 as isUtf82 } from "node:buffer";
import { spawnSync as spawnSync2 } from "node:child_process";
import { createHash as createHash7 } from "node:crypto";
var limit = 1024 * 1024;
var causes = /* @__PURE__ */ new Set(["timeout", "connection", "permission", "validation", "exception", "configuration", "inconsistency", "backlog", "retry", "dependency"]);
var fingerprint = (text) => createHash7("sha256").update(text).digest("hex").slice(0, 16);
function decode(data) {
  return isUtf82(data) ? { text: data.toString("utf8") } : { status: "invalid" };
}
function validRevision(value) {
  return value === void 0 || typeof value === "string" && value.length > 0 && value.trim() === value;
}
function read2(root, file) {
  if (file === void 0) {
    const result = spawnSync2(
      process.execPath,
      ["-e", "process.stdin.pipe(process.stdout)"],
      { stdio: ["inherit", "pipe", "ignore"], timeout: 3e3, maxBuffer: limit }
    );
    if (result.status !== 0) return { status: result.error?.code === "ENOBUFS" ? "truncated" : "failed" };
    return decode(result.stdout);
  }
  const target = safePath(root, file);
  requireInput(fs6.lstatSync(target, { throwIfNoEntry: false })?.isFile() !== false, "Expected a regular file");
  const fd = fs6.openSync(target, fs6.constants.O_RDONLY | fs6.constants.O_NOFOLLOW | fs6.constants.O_NONBLOCK);
  try {
    const data = Buffer.alloc(limit + 1);
    let size = 0;
    while (size <= limit) {
      const n = fs6.readSync(fd, data, size, data.length - size);
      if (!n) break;
      size += n;
    }
    return size > limit ? { status: "truncated" } : decode(data.subarray(0, size));
  } finally {
    fs6.closeSync(fd);
  }
}
function location(root, row, scrub2) {
  if (!Number.isSafeInteger(row.line) || row.line < 1 || typeof row.file !== "string" || !/^[\w-]+(?:\/[\w-]+)*\.(?:[mc]?[jt]sx?|java|go|py)$/u.test(row.file) || row.file.length > 180) return null;
  if (!fs6.existsSync(safePath(root, row.file))) return null;
  return `${scrub2.text(row.file)}:${row.line}`;
}
function sample(root, file, opts, scrub2) {
  const input = read2(root, file);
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
  const groups = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([key, count2]) => ({ ...JSON.parse(key), count: count2 }));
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
  if (!fs6.existsSync(safePath(root, "package.json"))) return { ...result, manifest: "missing" };
  const input = read2(root, "package.json");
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
      const evidence = opts.evidence && read2(root, opts.evidence);
      const report = spans(read2(root, opts.log), evidence, opts.logs && read2(root, opts.logs));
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
    for (const [id2, row] of rows) {
      const prior = previous.get(id2);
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
  constructor(rules2, token, isProtected, bypass) {
    this.token = token;
    this.isProtected = isProtected;
    this.bypass = bypass;
    const active = rules2.filter((rule) => rule.enabled !== false);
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
    let protectedIndex = 0;
    for (const match of matches) {
      if (match.start < end)
        continue;
      while (protectedIndex < protectedRanges.length && protectedRanges[protectedIndex][1] <= match.start)
        protectedIndex += 1;
      if (protectedIndex < protectedRanges.length && match.end > protectedRanges[protectedIndex][0])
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
import fs27 from "node:fs";
import path25 from "node:path";
import { randomUUID as randomUUID5 } from "node:crypto";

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
import fs7 from "node:fs";
import path8 from "node:path";
import { createHash as createHash8 } from "node:crypto";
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
function projectPolicy(root, options = {}, previous, probe2 = false) {
  const file = path8.join(root, ".super-code", "policy.json");
  const raw = fs7.existsSync(file) ? fs7.readFileSync(file, "utf8") : "{}";
  let policy, invalid = false;
  try {
    policy = JSON.parse(raw);
  } catch {
    if (!probe2) throw Error("Invalid JSON in .super-code/policy.json");
    invalid = true;
    policy = {};
  }
  const digest2 = createHash8("sha256").update(raw).digest("hex");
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
  const docs = {
    domain: "docs/domain",
    architecture: "docs/architecture",
    adr: fs7.existsSync(path8.join(root, "docs/adr")) ? "docs/adr" : "docs/decisions",
    contracts: "docs/contracts",
    requirements: "docs/requirements",
    testing: "docs/testing",
    runbooks: "docs/runbooks",
    data: "docs/data"
  };
  for (const key of Object.keys(docs)) if (Object.hasOwn(policy.docs ?? {}, key)) docs[key] = policy.docs[key];
  for (const dir of Object.values(docs)) {
    if (typeof dir !== "string" || !dir.trim() || path8.isAbsolute(dir) || dir.split(/[\\/]/).includes(".."))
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
  const git3 = {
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
    docs,
    docsLanguage,
    review,
    git: git3,
    verify,
    authoritative,
    digest: digest2,
    invalid,
    scope: "repository-diff",
    riskPolicy,
    testStrategy
  };
}

// craft-super-code/scripts/lib/source-baseline.mjs
import path10 from "node:path";
import fs9 from "node:fs";

// craft-super-code/scripts/lib/worktree-snapshot.mjs
import fs8 from "node:fs";
import path9 from "node:path";
import { createHash as createHash9, randomUUID as randomUUID3 } from "node:crypto";
import { execFileSync as execFileSync3 } from "node:child_process";

// craft-super-code/scripts/lib/repair-budget.mjs
import { createHash as createHash10 } from "node:crypto";

// craft-super-code/scripts/lib/report.mjs
import fs10 from "node:fs";

// craft-super-code/scripts/lib/progress.mjs
import fs19 from "node:fs";

// craft-super-code/scripts/lib/diff-fingerprint.mjs
import { spawnSync as spawnSync3 } from "node:child_process";
import { createHash as createHash11 } from "node:crypto";
import fs11 from "node:fs";
import path11 from "node:path";
var DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024;

// craft-super-code/scripts/lib/assertion-evidence.mjs
import fs13 from "node:fs";
import os3 from "node:os";
import path13 from "node:path";
import { fileURLToPath as fileURLToPath2, pathToFileURL } from "node:url";

// craft-super-code/scripts/test-quality-check.mjs
import fs12 from "node:fs";
import path12 from "node:path";
import { execFileSync as execFileSync4 } from "node:child_process";
import { parseArgs as parseArgs2 } from "node:util";
import { fileURLToPath } from "node:url";
var rules = [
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
    full = path12.join(full, part);
    if (fs12.lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("symlink not allowed");
  }
  return full;
}
var ignored = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/gu;
function maskCode(raw) {
  return raw.replace(ignored, (token) => token.startsWith("/") ? token.replace(/[^\r\n]/gu, (c) => " ".repeat(c.length)) : (token.startsWith("`") && token.includes("${") ? "x" : "0").repeat(token.length));
}
var normalize = (text) => text.replace(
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
var identifier2 = /[\p{L}$_]/u;
function dynamic(code) {
  return identifier2.test(code.replace(/\b(?:true|false|null|undefined|NaN|Infinity|0x[\da-f]+|\d+(?:e[+-]?\d+)?n?)\b|\b\w+(?=\s*:)/giu, ""));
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
  for (const match of body.matchAll(call)) {
    const first = argumentsAt(body, match.index + match[0].length - 1);
    if (!first) continue;
    let method = match[1].split(".").at(-1);
    let args = first.args;
    if (method === "expect") {
      const matcher = /^\s*\.\s*((?:not\.)?\w+)\s*\(/u.exec(body.slice(first.end, first.end + 128));
      if (matcher) {
        method = matcher[1];
        args = [args[0], ...argumentsAt(body, first.end + matcher[0].length - 1)?.args ?? []];
      }
    }
    const operands = args.slice(0, comparison.test(method) ? 2 : 1).map(([start, end]) => ({ code: body.slice(start, end), text: normalize(raw.slice(start, end)) }));
    rows.push({ offset: match.index, call: match[1], method, operands, rule: weakness(method, operands, literal, mocks) });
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
    const stat = fs12.statSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    const test = isTestFile(file);
    (test ? scanned : sources).push(file);
    bytes += stat.size;
    if (!stat.isFile() || stat.size > 1024 * 1024 || bytes > 16 * 1024 * 1024) {
      incomplete.push(file);
      continue;
    }
    const raw = fs12.readFileSync(full, "utf8");
    const body = maskCode(raw);
    const original = raw.split(/\r?\n/u);
    const emit = (line, rule) => {
      if (changed?.has(file) && !changed.get(file).has(line)) return;
      const severity = ["snapshot-only", "sleep-in-test"].includes(rule) ? "minor" : "major";
      findings.push({ file, line, rule, severity });
    };
    for (const [i, line] of body.split(/\r?\n/u).entries()) {
      if (test) {
        for (const [id2, re] of rules) if (re.test(line)) emit(i + 1, id2);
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
function main() {
  const { values } = parseArgs2({ options: {
    root: { type: "string" },
    base: { type: "string" },
    diff: { type: "string" },
    files: { type: "string" },
    strict: { type: "boolean" },
    json: { type: "boolean" },
    help: { type: "boolean", short: "h" }
  } });
  if (values.help) return console.log("test-quality-check.mjs [--root DIR] [--base REF | --diff FILE | --files a,b] [--strict] [--json]");
  const root = path12.resolve(values.root ?? ".");
  const files = values.files !== void 0 ? values.files.split(",").map((f) => f.trim()).filter(Boolean) : values.diff ? [...fs12.readFileSync(values.diff, "utf8").matchAll(/^\+\+\+ b\/(.+)$/gmu)].map((m) => m[1]) : execFileSync4("git", ["-C", root, "diff", "--name-only", "-z", "--end-of-options", values.base ?? "HEAD~1", "--"], { encoding: "utf8" }).split("\0");
  if (!files.length && values.files !== void 0) throw Error("--files requires a value");
  const report = { schema: "super-code.test-quality.v1", root, ...scanQuality(root, files) };
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const f of report.findings) console.log(`${f.severity.toUpperCase()} ${f.file}:${f.line} ${f.rule}`);
    console.log(`test-quality-check: ${report.findings.length} finding(s) \u2014 ${report.ok ? "PASS" : values.strict ? "FAIL" : "WARN"}`);
  }
  process.exitCode = values.strict && !report.ok ? 1 : 0;
}
if (process.argv[1] && path12.basename(process.argv[1]) === "test-quality-check.mjs" && path12.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error("test-quality-check: " + err.message);
    process.exitCode = 2;
  }
}

// craft-super-code/scripts/lib/assertion-evidence.mjs
var fileLimit = 32 * 1024 * 1024;
var executionLimit = 512 * 1024 * 1024;

// craft-super-code/scripts/gate-edit-check.mjs
import fs14 from "node:fs";
import path14 from "node:path";
import { spawnSync as spawnSync4 } from "node:child_process";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var UsageError = class extends Error {
};
function log(message) {
  try {
    process.stderr.write(`[super-code gate-edit-check] ${message}
`);
  } catch {
  }
}
function usage() {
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
function parseArgs3(argv) {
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
        if (!args.root) throw new UsageError("--root \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--base":
        args.base = argv[++i];
        if (!args.base) throw new UsageError("--base \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--patch":
        args.patch = argv[++i];
        if (!args.patch) throw new UsageError("--patch \u9700\u8981\u4E00\u4E2A\u503C");
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--fail-on": {
        args.failOn = argv[++i];
        if (!["high", "medium"].includes(args.failOn)) throw new UsageError("--fail-on \u5FC5\u987B\u662F high|medium");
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
        if (arg.startsWith("-")) throw new UsageError(`\u672A\u77E5\u9009\u9879: ${arg}`);
        throw new UsageError(`\u591A\u4F59\u53C2\u6570: ${arg}`);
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
function firstNumber(text) {
  const match = String(text).match(/-?\d+(?:\.\d+)?/);
  return match === null ? null : Number(match[0]);
}
function parseUnifiedDiff(text) {
  const lines = String(text).split(/\r?\n/);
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
      for (const text of removedLines) {
        if (keyRegex.test(text)) {
          const value = firstNumber(text);
          if (value !== null) oldValues.push(value);
        }
      }
      if (oldValues.length === 0) continue;
      for (const text of addedTexts) {
        if (!keyRegex.test(text)) continue;
        const value = firstNumber(text);
        if (value === null) continue;
        if (oldValues.some((old) => value < old)) {
          findings.push({
            file,
            line: added.find((entry) => entry.text === text)?.newNo ?? 0,
            rule,
            severity: "high",
            evidence: `\u9608\u503C\u4E0B\u964D\uFF1A- ${removedLines.find((t) => keyRegex.test(t) && firstNumber(t) !== null)?.trim().slice(0, 120)} \u2192 + ${text.trim().slice(0, 120)}`
          });
        }
      }
    }
    for (const hunk of parsed.hunks) {
      if (wholeFileDeleted) break;
      const hunkAdded = hunk.lines.filter((entry) => entry.type === "add").map((entry) => entry.text.trim());
      const hunkDeleted = hunk.lines.filter((entry) => entry.type === "del");
      const hunkAddedAssertions = hunkAdded.filter((text) => /\b(expect\(|assert\.)\b/.test(text) && !/^\s*(\/\/|#|\/\*)/.test(text)).length;
      const hunkDeletedAssertions = hunkDeleted.filter((entry) => /\b(expect\(|assert\.)\b/.test(entry.text)).length;
      for (const entry of hunkDeleted) {
        const assertion = /\b(expect\(|assert\.)\b/.test(entry.text);
        if (!assertion) continue;
        const commentedInAdd = hunkAdded.some(
          (text) => /^\s*(\/\/|#|\/\*)/.test(text) && text.includes(entry.text.trim().slice(0, 40)) && entry.text.trim().length > 3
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
    const patchPath = path14.isAbsolute(args.patch) ? args.patch : path14.resolve(root, args.patch);
    try {
      return fs14.readFileSync(patchPath, "utf8");
    } catch (err) {
      log(`\u65E0\u6CD5\u8BFB\u53D6 --patch \u6587\u4EF6: ${patchPath} (${err.message})`);
      process.exit(2);
    }
  }
  const probe2 = spawnSync4("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  });
  if (probe2.status !== 0 || String(probe2.stdout).trim() !== "true") {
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
function main2(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs3(argv);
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
  const root = path14.resolve(args.root);
  if (!fs14.existsSync(root) || !fs14.statSync(root).isDirectory()) {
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
var invokedDirectly = Boolean(process.argv[1]) && path14.resolve(process.argv[1]) === fileURLToPath3(import.meta.url) && path14.basename(process.argv[1]).includes("gate-edit-check");
if (invokedDirectly) {
  try {
    process.exitCode = main2();
  } catch (err) {
    if (err instanceof UsageError) {
      log(`${err.message}
`);
      log(usage());
      process.exitCode = 2;
    } else {
      log(`\u610F\u5916\u9519\u8BEF\uFF1A${err && err.stack ? err.stack : err}`);
      process.exitCode = 2;
    }
  }
}

// craft-super-code/scripts/lib/steering.mjs
import fs15 from "node:fs";
import path15 from "node:path";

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
function rawTokens(usage2) {
  return {
    input_tokens: count(usage2.input_tokens),
    output_tokens: count(usage2.output_tokens),
    cache_read_tokens: count(usage2.cache_read_tokens),
    cache_write_tokens: count(usage2.cache_write_tokens),
    reasoning_tokens: count(usage2.reasoning_tokens)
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
import { createHash as createHash12 } from "node:crypto";

// craft-usage/transcripts.ts
import { join as join2, relative, sep } from "node:path";

// craft-usage/antigravity-transcripts.ts
import { readdir as readdir2, readFile as readFile2, lstat as lstat2 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join3 } from "node:path";

// craft-usage/task.ts
import { createHash as createHash14 } from "node:crypto";

// craft-usage/pricing.ts
import { createHash as createHash13 } from "node:crypto";
import fs16 from "node:fs";
import os4 from "node:os";
import path16 from "node:path";

// craft-usage/price-history.ts
import { lstatSync, readFileSync as readFileSync2 } from "node:fs";

// craft-super-code/scripts/lib/outcomes.mjs
import path17 from "node:path";
import fs17 from "node:fs";

// craft-super-code/scripts/lib/delivery.mjs
import fs18 from "node:fs";
import path18 from "node:path";

// craft-context/verification-receipts.ts
import { createHash as createHash15 } from "node:crypto";
import { spawnSync as spawnSync5 } from "node:child_process";
import fs21 from "node:fs";
import path20 from "node:path";

// craft-context/fs-lock.ts
import fs20 from "node:fs";
import { randomUUID as randomUUID4 } from "node:crypto";
import path19 from "node:path";
var DEFAULT_LOCK_STALE_MS = 10 * 60 * 1e3;

// craft-context/verification-receipts.ts
var VERIFY_FRESHNESS_MS = 24 * 60 * 60 * 1e3;
var MAX_BYTES = 256 * 1024;

// craft-super-code/scripts/lib/document-impact.mjs
import fs22 from "node:fs";
import path21 from "node:path";
import { execFileSync as execFileSync5 } from "node:child_process";

// craft-super-code/scripts/lib/delivery-plan.mjs
import fs23 from "node:fs";

// craft-super-code/scripts/lib/lifecycle.mjs
import fs24 from "node:fs";
import path22 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
import { spawnSync as spawnSync6 } from "node:child_process";
import { createHash as createHash16 } from "node:crypto";
import fs26 from "node:fs";
import path24 from "node:path";

// craft-super-code/scripts/lib/context-settlement.mjs
import fs25 from "node:fs";
import { createRequire } from "node:module";
import path23 from "node:path";

// craft-super-code/scripts/lib/task-state.mjs
var TASK_STATE_SCHEMA = "super-code.task-state.v1";
var TASK_TTL_MS = 24 * 60 * 60 * 1e3;
function readJsonSafe(filePath) {
  if (!fs26.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs26.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function sanitizeTaskId(taskId) {
  const id2 = String(taskId ?? "");
  if (!/^[\w-][\w.-]{0,127}$/u.test(id2)) throw new Error("invalid task id");
  return id2;
}
function getCurrentBranch(root) {
  const res = spawnSync6("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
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
    cursor = path24.join(cursor, part);
    if (fs26.lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Unsafe task directory");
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
  const resolvedRoot = path24.resolve(root);
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? TASK_TTL_MS;
  const currentBranch = options.currentBranch !== void 0 ? options.currentBranch : getCurrentBranch(resolvedRoot);
  let task = null;
  let source = "none";
  let taskId = options.taskId ? sanitizeTaskId(options.taskId) : null;
  if (taskId) {
    task = readJsonSafe(path24.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path24.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
    if (task) source = "task";
  } else {
    const active = readJsonSafe(findRuntimeFile(resolvedRoot, "active-task.json"));
    if (active && typeof active.taskId === "string" && active.taskId.trim()) {
      taskId = sanitizeTaskId(active.taskId);
      task = readJsonSafe(path24.join(getTaskDir(resolvedRoot, taskId, { deferCreate: true }), "state.json")) || readJsonSafe(path24.join(resolvedRoot, ".craft", "tmp", "tasks", taskId, "state.json"));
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
      const rel = path25.relative(root, path25.resolve(root, name));
      if (rel.startsWith("..") || rel.includes("node_modules/") || !fs27.existsSync(path25.join(root, rel))) continue;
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
    lsp[lang] = process.env.PATH.split(path25.delimiter).some((dir2) => {
      try {
        fs27.accessSync(path25.resolve(dir2, spec.command), fs27.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  }
  const dir = resolveRuntimeTmpDir(root);
  let tmpBytes = 0;
  if (fs27.existsSync(dir)) for (const d of fs27.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (d.isFile()) tmpBytes += fs27.statSync(path25.join(d.parentPath, d.name)).size;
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
    if (opts.log) return analyze(root, fs27.readFileSync(path25.resolve(root, opts.log), "utf8"));
    const input = process.stdin.isTTY ? "" : fs27.readFileSync(0, "utf8");
    if (input.trim()) return analyze(root, input);
    const logs = dir && fs27.existsSync(dir) ? fs27.readdirSync(dir).filter((f) => /^verify-.*\.log$/.test(f)).sort() : [];
    requireInput(logs.length, "no task log, supply --log or stdin");
    return analyze(root, fs27.readFileSync(safePath(dir, logs.at(-1)), "utf8"));
  }
  requireInput(cmd === "hypothesis" && dir && /^[\w-][\w.-]*$/.test(taskId), "hypothesis requires task");
  const file = safePath(dir, "diagnose-ledger.json");
  fs27.mkdirSync(dir, { recursive: true, mode: 448 });
  const lock = file + ".lock";
  fs27.mkdirSync(lock);
  try {
    const hypotheses = fs27.existsSync(file) ? JSON.parse(fs27.readFileSync(file, "utf8")).hypotheses : [];
    if (action === "list") return { hypotheses };
    if (action === "add") {
      requireInput(opts.text?.trim(), "--text required");
      hypotheses.push({ taskId, id: randomUUID5(), text: scrub.text(opts.text), errorSig: scrub.text(opts.error ?? "diagnose"), status: "open" });
    } else if (action === "clear") hypotheses.length = 0;
    else {
      const row = hypotheses.find((h) => h.id === opts.id);
      requireInput(row && ["confirm", "reject"].includes(action) && opts.evidence?.trim(), "valid id and evidence required");
      row.status = action === "confirm" ? "confirmed" : "rejected";
      row.evidence = scrub.text(opts.evidence);
    }
    const tmp = file + "." + randomUUID5();
    fs27.writeFileSync(tmp, JSON.stringify({ hypotheses }), { mode: 384, flag: "wx" });
    fs27.renameSync(tmp, file);
    return { hypotheses };
  } finally {
    fs27.rmdirSync(lock);
  }
});
