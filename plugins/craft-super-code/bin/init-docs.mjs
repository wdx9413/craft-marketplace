#!/usr/bin/env node

// craft-super-code/scripts/init-docs.mjs
import fs from "node:fs";
import path from "node:path";
var UsageError = class extends Error {
};
function usage() {
  return `init-docs.mjs \u2014 scaffold the durable documentation tree

Usage:
  node scripts/init-docs.mjs [options]

Options:
  --root DIR   Project root (default: current working directory)
  --lang LANG  Document language (default: policy.docs.language / SC_DOCS_LANGUAGE / zh-CN)
  --dry-run    Print what would be created; write nothing
  --force      Overwrite existing CONTEXT.md / CONSTRAINTS.md / docs/README.md
  --json       Machine-readable output
  --help       Show this help and exit 0

Creates:
  docs/domain, docs/data, docs/architecture, docs/adr, docs/runbooks
  CONTEXT.md, CONSTRAINTS.md, docs/README.md (only when missing)

Never creates generated or synthesis artifacts (physical ERD, aggregates,
logical ER...). Those have owners and generators; empty files would be lies.

Exit codes: 0 created or dry-run, 1 refused, 2 usage/IO error.`;
}
function parseArgs(argv) {
  const args = { root: process.cwd(), lang: null, dryRun: false, force: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--root":
        args.root = argv[++i];
        if (!args.root) throw new UsageError("--root requires a value");
        break;
      case "--lang":
        args.lang = argv[++i];
        if (!args.lang) throw new UsageError("--lang requires a value");
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--force":
        args.force = true;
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
function readPolicy(root) {
  const p = path.join(root, ".super-code", "policy.json");
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
function resolvePaths(root, cliLang = null) {
  const policy = readPolicy(root);
  const docs = policy && policy.docs ? policy.docs : {};
  const language = String(cliLang || process.env.SC_DOCS_LANGUAGE || docs.language || "zh-CN").trim() || "zh-CN";
  return {
    language,
    glossary: docs.glossary || "CONTEXT.md",
    domain: docs.domain || "docs/domain",
    data: docs.data || "docs/data",
    architecture: docs.architecture || "docs/architecture",
    adr: docs.adr || "docs/adr",
    runbooks: "docs/runbooks",
    docsIndex: "docs/README.md"
  };
}
function isEnglish(language) {
  return /^en(?:$|[-_])/iu.test(String(language || ""));
}
function contextTemplate(language = "zh-CN") {
  if (isEnglish(language)) {
    return [
      "# Glossary",
      "",
      "Status: current",
      "Last verified: " + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      "Owner: @unassigned",
      "",
      '> One term per section. Keep domain meaning only; omit implementation details. State "not X" when ambiguous.',
      "> Replace Owner with a real owner and update Last verified once filled.",
      "",
      "## <Term>",
      "<One-sentence definition.>",
      ""
    ].join("\n");
  }
  return [
    "# \u672F\u8BED\u8868",
    "",
    "Status: current",
    "Last verified: " + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    "Owner: @unassigned",
    "",
    "> \u4E00\u4E2A\u672F\u8BED\u4E00\u6761\u3002\u53EA\u653E\u542B\u4E49\uFF0C\u4E0D\u653E\u5B9E\u73B0\u3002\u6709\u6B67\u4E49\u65F6\u5199\u300C\u4E0D\u662F X\u300D\u3002",
    "> \u586B\u5B8C\u540E\u628A Owner \u6539\u6210\u5177\u4F53\u7684\u4EBA\uFF0C\u5E76\u66F4\u65B0 Last verified\u3002",
    "",
    "## <\u672F\u8BED>",
    "<\u4E00\u53E5\u8BDD\u5B9A\u4E49\u3002>",
    ""
  ].join("\n");
}
function constraintsTemplate(language = "zh-CN") {
  if (isEnglish(language)) {
    return [
      "# Constraints",
      "",
      "Status: current",
      "Last verified: " + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      "Owner: @unassigned",
      "",
      "## Floor (always enforced, no config required)",
      "- No new `@ts-ignore` / `eslint-disable` / `# noqa`",
      '- No unimplemented stubs (`throw new Error("Not implemented")`, empty `catch`)',
      "- Do not delete or skip tests without stating why in the commit message",
      "- Never commit secrets",
      "- Never weaken this file to make a change pass",
      "",
      "## Measured Checks",
      "| Dimension | Rule | Command | When |",
      "| --- | --- | --- | --- |",
      "| Types | Zero type errors | <!-- TODO --> | On edit |",
      "| Lint | Zero errors | <!-- TODO --> | On edit |",
      "| Coverage | Incremental line & branch thresholds | <!-- TODO --> | Before delivery, CI |",
      "| Docs | Derived docs match schema | `node <plugin>/scripts/generate-docs.mjs --root . --check` | Before delivery, CI |",
      "",
      "## Exceptions",
      "| ID | Rule | Path | Reason | Owner | Expires |",
      "| --- | --- | --- | --- | --- | --- |",
      ""
    ].join("\n");
  }
  return [
    "# \u7EA6\u675F",
    "",
    "Status: current",
    "Last verified: " + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
    "Owner: @unassigned",
    "",
    "## \u5730\u677F\uFF08\u6C38\u8FDC\u751F\u6548\uFF0C\u65E0\u9700\u914D\u7F6E\uFF09",
    "- \u4E0D\u65B0\u589E `@ts-ignore` / `eslint-disable` / `# noqa`",
    '- \u4E0D\u7559\u672A\u5B9E\u73B0 stub\uFF08`throw new Error("Not implemented")`\u3001\u7A7A `catch`\uFF09',
    "- \u4E0D\u5220\u9664\u6216\u8DF3\u8FC7\u6D4B\u8BD5\u800C\u4E0D\u5728 commit message \u8BF4\u660E",
    "- \u4E0D\u63D0\u4EA4 secret",
    "- \u4E0D\u5F97\u4E3A\u4E86\u8BA9\u6539\u52A8\u901A\u8FC7\u800C\u653E\u5BBD\u672C\u6587\u4EF6",
    "",
    "## \u6709\u6570\u5B57\u7684\u6267\u884C\u9879",
    "| \u7EF4\u5EA6 | \u89C4\u5219 | \u68C0\u67E5\u547D\u4EE4 | \u8FD0\u884C\u65F6\u673A |",
    "| --- | --- | --- | --- |",
    "| \u7C7B\u578B | \u96F6\u7C7B\u578B\u9519\u8BEF | <!-- TODO --> | \u6BCF\u6B21\u7F16\u8F91 |",
    "| Lint | \u96F6 error | <!-- TODO --> | \u6BCF\u6B21\u7F16\u8F91 |",
    "| \u8986\u76D6\u7387 | \u589E\u91CF\u884C\u4E0E\u5206\u652F\u6309\u98CE\u9669\u5206\u7EA7\u5206\u522B\u6838\u7B97\uFF0C\u9075\u5B88\u9879\u76EE\u548C CI \u4E0B\u9650 | <!-- TODO --> | \u4EFB\u52A1\u7ED3\u675F\u3001CI |",
    "| \u6587\u6863 | \u6D3E\u751F\u4EF6\u4E0E schema \u4E00\u81F4 | `node <plugin>/scripts/generate-docs.mjs --root . --check` | \u4EFB\u52A1\u7ED3\u675F\u3001CI |",
    "",
    "## \u89C2\u5BDF\u4E2D\uFF0C\u5C1A\u672A\u5F3A\u5236\u6267\u884C",
    "| \u6307\u6807 | \u4ECA\u5929 | \u65B9\u5411 |",
    "| --- | --- | --- |",
    "",
    "## \u4F8B\u5916",
    "| ID | \u89C4\u5219 | \u8DEF\u5F84 | \u539F\u56E0 | Owner | \u5230\u671F |",
    "| --- | --- | --- | --- | --- | --- |",
    ""
  ].join("\n");
}
function docsIndexTemplate(paths) {
  if (isEnglish(paths.language)) {
    return [
      "# Documentation Index",
      "",
      "Store **durable assets** here. Ephemeral task working docs belong in `.tmp/craft/<effort>/`.",
      "",
      "| Directory | Contents | Maintainer |",
      "| --- | --- | --- |",
      `| \`${paths.domain}/\` | Aggregates, domain events, state machines | Drafted with model, confirmed by owner |`,
      `| \`${paths.data}/\` | Logical ER, generated physical ERD, data dictionary, migration plans | Model + \`generate-docs\` |`,
      `| \`${paths.architecture}/\` | C4 context/container, context map | Architecture owner |`,
      `| \`${paths.adr}/\` | Architecture Decision Records (append-only) | Decision owner |`,
      `| \`${paths.runbooks}/\` | Rollout, rollback, incident playbooks | Service owner |`,
      "",
      "## Entry Files",
      "",
      `- \`${paths.glossary}\` \u2014 Glossary`,
      "- `CONSTRAINTS.md` \u2014 Floor constraints & checks",
      "",
      "## Generated Artifacts",
      "",
      "- `physical-er.md` and the generated section of `data-dictionary.md` are produced by `scripts/generate-docs.mjs`; **do not hand-edit**.",
      ""
    ].join("\n");
  }
  return [
    "# \u6587\u6863\u7D22\u5F15",
    "",
    "\u672C\u76EE\u5F55\u653E**\u957F\u671F\u8D44\u4EA7**\uFF08\u53EF\u88AB\u5F15\u7528\u7684\u4E8B\u5B9E\uFF09\u3002\u5355\u6B21\u9700\u6C42\u7684\u5DE5\u4F5C\u6587\u6863\u653E `.tmp/craft/<effort>/`\uFF0C\u4E0D\u8981\u653E\u8FD9\u91CC\u3002",
    "",
    "| \u76EE\u5F55 | \u653E\u4EC0\u4E48 | \u8C01\u7EF4\u62A4 |",
    "| --- | --- | --- |",
    `| \`${paths.domain}/\` | \u805A\u5408\u76EE\u5F55\u3001\u9886\u57DF\u4E8B\u4EF6\u3001\u72B6\u6001\u673A | \`sc-model\` \u8D77\u8349\uFF0C\u4EBA\u786E\u8BA4 |`,
    `| \`${paths.data}/\` | \u903B\u8F91 ER\u3001\u7269\u7406 ERD\uFF08\u751F\u6210\uFF09\u3001\u6570\u636E\u5B57\u5178\uFF08\u6DF7\u5408\uFF09\u3001\u8FC1\u79FB\u8BA1\u5212 | \`sc-model\` + \`generate-docs\` |`,
    `| \`${paths.architecture}/\` | C4 context/container\u3001\u4E0A\u4E0B\u6587\u753B\u5E03 | \`sc-model\` \u8D77\u8349\uFF0C\u67B6\u6784\u8D1F\u8D23\u4EBA\u786E\u8BA4 |`,
    `| \`${paths.adr}/\` | \u67B6\u6784\u51B3\u7B56\u8BB0\u5F55\uFF08Nygard\uFF0Cappend-only\uFF09 | \u4EBA\u62CD\u677F |`,
    `| \`${paths.runbooks}/\` | \u4E0A\u7EBF\u3001\u56DE\u6EDA\u3001\u6545\u969C\u5904\u7406 | \u4EBA\u7EF4\u62A4 |`,
    "",
    "## \u5165\u53E3\u6587\u4EF6",
    "",
    `- \`${paths.glossary}\` \u2014 \u672F\u8BED\u8868\uFF08\u6240\u6709 skill \u4ECE\u8FD9\u91CC\u8BFB\u672F\u8BED\uFF09`,
    "- `CONSTRAINTS.md` \u2014 \u5E95\u7EBF\u7EA6\u675F\u4E0E\u6267\u884C\u9879",
    "",
    "## \u751F\u6210\u7269",
    "",
    "- `physical-er.md`\u3001`data-dictionary.md` \u7684\u7ED3\u6784\u533A\u5757\u7531 `scripts/generate-docs.mjs` \u751F\u6210\uFF0C**\u4E0D\u8981\u624B\u5199**\u3002",
    "- \u6539 schema \u540E\u8DD1 `generate-docs --check`\uFF0Cdiff \u5373\u5931\u8D25\u3002",
    ""
  ].join("\n");
}
function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`init-docs: ${err.message}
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
    console.error(`init-docs: project root not found: ${root}`);
    process.exit(2);
  }
  const paths = resolvePaths(root, options.lang);
  const directories = [paths.domain, paths.data, paths.architecture, paths.adr, paths.runbooks];
  const files = [
    { path: paths.glossary, content: contextTemplate(paths.language) },
    { path: "CONSTRAINTS.md", content: constraintsTemplate(paths.language) },
    { path: paths.docsIndex, content: docsIndexTemplate(paths) }
  ];
  const created = [];
  const skipped = [];
  for (const dir of directories) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) {
      if (!options.dryRun) fs.mkdirSync(abs, { recursive: true });
      created.push(dir + "/");
    } else {
      skipped.push(dir + "/");
    }
  }
  for (const file of files) {
    const abs = path.join(root, file.path);
    if (fs.existsSync(abs) && !options.force) {
      skipped.push(file.path);
      continue;
    }
    if (!options.dryRun) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, file.content);
    }
    created.push(file.path);
  }
  const payload = { ok: true, root, dryRun: options.dryRun, created, skipped };
  if (options.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`init-docs: ${root}${options.dryRun ? " (dry-run, nothing written)" : ""}`);
    for (const item of created) console.log(`  create  ${item}`);
    for (const item of skipped) console.log(`  exists  ${item}`);
    console.log("\nNext: fill CONTEXT.md and CONSTRAINTS.md, then run sc-model or generate-docs.");
  }
}
try {
  main();
} catch (err) {
  console.error(`init-docs: unexpected error: ${err && err.stack ? err.stack : err}`);
  process.exit(2);
}
