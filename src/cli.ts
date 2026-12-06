#!/usr/bin/env node
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseArgs } from "node:util";
import { resolve, join, dirname } from "node:path";
import { formatTable } from "./formatters/table.js";
import { formatJson } from "./formatters/json.js";
import { formatCompact } from "./formatters/compact.js";
import type { CliOptions, LintResult } from "./types.js";

// Any uncaught error (a malformed tsconfig surfaced by program creation, a rule that throws, etc.)
// becomes a one-line `dlint:` message with the config-error exit code — never a raw stack trace.
// The explicit try/catch blocks below still handle known usage/config errors first with tailored text.
function die(err: unknown): never {
  process.stderr.write(`dlint: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
}
process.on("uncaughtException", die);
process.on("unhandledRejection", die);

// process.exit drops what a pipe has not taken yet, so a branch that exits awaits its output first
function writeStdout(text: string): Promise<void> {
  return new Promise((done, fail) => process.stdout.write(text, (err) => (err ? fail(err) : done())));
}

// ============================================================================
// dlint init — scaffold .dlint/rules + dlint.config.ts
// ============================================================================

if (process.argv[2] === "init") {
  const projectPath = process.cwd();

  // Universal rules load from the package at runtime — only project-specific rules live in .dlint/rules.
  mkdirSync(join(projectPath, ".dlint", "rules"), { recursive: true });

  const configPath = join(projectPath, "dlint.config.ts");
  if (!existsSync(configPath)) {
    writeFileSync(
      configPath,
      `import type { DlintConfig } from "@dfine-io-gmbh/dlint";

export default {
  rulesDir: ".dlint/rules",
  severity: "error",
  include: ["**/*.ts", "**/*.tsx"],
  exclude: ["node_modules", ".next", "build"],
  tsconfig: "./tsconfig.json",
} satisfies DlintConfig;
`,
    );
    console.log("dlint: created dlint.config.ts");
  }

  // Project rules are loaded through jiti, which strips types — without this a type error in a rule
  // becomes a silent wrong value instead of a failure.
  const rulesTsconfigPath = join(projectPath, ".dlint", "tsconfig.json");
  if (!existsSync(rulesTsconfigPath)) {
    writeFileSync(
      rulesTsconfigPath,
      `// Type-checks the project rules. Run: npx tsc -p .dlint/tsconfig.json
{
  "extends": "@dfine-io-gmbh/dlint/tsconfig.rules.json",
  "include": ["rules/**/*.ts"]
}
`,
    );
    console.log("dlint: created .dlint/tsconfig.json");
  }

  console.log(
    "dlint: ready — universal rules load from the package; add project rules in .dlint/rules/",
  );
  console.log("dlint: type-check them with `npx tsc -p .dlint/tsconfig.json`");
  process.exit(0);
}

function printUsage(): void {
  process.stdout
    .write(`dlint — semantic TypeScript linter on the TS Compiler API

Usage:
  dlint [options]               Lint (default: full project scan)
  dlint init                    Scaffold .dlint/rules + dlint.config.ts
  dlint --help, -h              Show this help

Scan modes (default: full project):
  --files <path...>             Lint specific files or directories
  --changed                     Uncommitted + untracked files
  --commit                      Last commit + uncommitted changes
  --branch                      All changes vs base branch (config.baseBranch, default origin/main)

Config & target:
  --config <file>               Load this config; rulesDir + tsconfig resolve from its directory,
                                so one rule set lints app + workers + packages from any cwd
  --path <dir>                  Project root, loads <dir>/dlint.config.ts if present
                                (default: the --config file's directory, else cwd)
  --rules <id...>               Only run these rule ids

Output:
  --format <fmt>                json (default) | table | compact | html
  --benchmark                   Total, phase and per-rule timing (stderr; json: "timings" field)
  --file-threshold <n>          Write the report to a temp file when findings >= n (default 300)
  --no-error                    Exit 0 even when errors are found

Autofix:
  --fix                         Apply available autofixes
  --dry-run                     With --fix: count the fixes per file, write nothing

Analysis:
  --extract                     Output extractor data as JSON (no linting)
  --list-rules                  Output loaded rules as JSON: id + description (no linting)

Exit codes: 0 = no errors · 1 = errors found · 2 = usage/config error or unknown file set
`);
}

if (
  process.argv.includes("--help") ||
  process.argv.includes("-h") ||
  process.argv[2] === "help"
) {
  printUsage();
  process.exit(0);
}

// These modules load typescript, so init and --help above answer without it
const [{ lint }, { loadConfig, loadExtractors, loadRules }, { OUTPUT_FORMATS }, { buildProgram }] = await Promise.all([
  import("./core/engine.js"),
  import("./config/loader.js"),
  import("./core/constants.js"),
  import("./core/program.js"),
]);

// Collect all non-flag args after a --flag until the next --flag
function collectValues(argv: readonly string[], flag: string): string[] {
  const values: string[] = [];
  let collecting = false;
  for (const arg of argv) {
    if (arg === flag) {
      collecting = true;
      continue;
    }
    if (arg.startsWith("--")) {
      collecting = false;
      continue;
    }
    if (collecting) values.push(arg);
  }
  return values;
}

// Pre-collect --rules and --files as space-separated values
const rulesArg = collectValues(process.argv, "--rules");
const filesArg = collectValues(process.argv, "--files");

const { values } = (() => {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        path: { type: "string" },
        rules: { type: "string", multiple: true, default: [] },
        files: { type: "string", multiple: true, default: [] },
        config: { type: "string" },
        changed: { type: "boolean", default: false },
        commit: { type: "boolean", default: false },
        branch: { type: "boolean", default: false },
        format: { type: "string", default: "json" },
        "no-error": { type: "boolean", default: false },
        benchmark: { type: "boolean", default: false },
        "file-threshold": { type: "string", default: "300" },
        fix: { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        extract: { type: "boolean", default: false },
        "list-rules": { type: "boolean", default: false },
      },
    });
  } catch (err) {
    process.stderr.write(`dlint: ${(err instanceof Error ? err.message : String(err)).split("\n")[0]}\n\n`);
    printUsage();
    process.exit(2);
  }
})();

// --config <file>: paths (rulesDir, tsconfig) resolve relative to the config's directory, not the
// cwd — so the same config runs from anywhere. --path, as `--path x` or `--path=x`, still wins as the base.
const configFile = values.config ? resolve(values.config) : undefined;

let resolvedPath = process.cwd();
if (values.path !== undefined) resolvedPath = resolve(values.path);
else if (configFile) resolvedPath = dirname(configFile);

const isOutputFormat = (value: string): value is CliOptions["format"] => OUTPUT_FORMATS.some((f) => f === value);
const format = values.format;
if (!isOutputFormat(format)) {
  console.error(`Error: Invalid format "${format}".\nUsage: --format <${OUTPUT_FORMATS.join("|")}>`);
  process.exit(2);
}

const opts = {
  path: resolvedPath,
  configPath: configFile,
  rules: rulesArg.length > 0 ? rulesArg : values.rules,
  files: filesArg.length > 0 ? filesArg : values.files,
  changed: values.changed,
  commit: values.commit,
  branch: values.branch,
  format,
  noError: values["no-error"],
  benchmark: values.benchmark,
  fileThreshold: Number(values["file-threshold"]),
  fix: values.fix,
  dryRun: values["dry-run"],
  extract: values.extract,
  listRules: values["list-rules"],
} satisfies CliOptions;

const { config, rules, skippedRules, disabledRules, severity } = await (async () => {
  try {
    const config = await loadConfig(opts.path, opts.configPath);
    const { rules, skipped, disabled, severity } = await loadRules(opts.path, config);
    return { config, rules, skippedRules: skipped, disabledRules: disabled, severity };
  } catch (err) {
    die(err);
  }
})();

// A broken rule never fails the run; report it on stderr so stdout stays a clean report/JSON.
for (const s of skippedRules) {
  process.stderr.write(`dlint: skipped rule ${s.file}: ${s.reason}\n`);
}

// Rule inventory as JSON. Emitted before any file scan or Program build, so no tsconfig is needed.
if (opts.listRules) {
  const list = rules
    .map((r) => ({ id: r.id, description: r.meta.description }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  await writeStdout(JSON.stringify(list, null, 2) + "\n");
  process.exit(0);
}

// Validate rule IDs
if (opts.rules.length > 0) {
  const ruleIds = new Set(rules.map((r) => r.id));
  const off = opts.rules.filter((r) => disabledRules.includes(r));
  const unknown = opts.rules.filter((r) => !ruleIds.has(r) && !disabledRules.includes(r));
  if (off.length > 0) {
    console.error(
      `Error: Rule(s) turned off in config: ${off.join(", ")}.\nEnable them via "groups" or "overrides" in dlint.config.ts.`,
    );
  }
  if (unknown.length > 0) {
    console.error(
      `Error: Unknown rule(s): ${unknown.join(", ")}.\nAvailable: ${[...ruleIds].sort().join(", ")}`,
    );
  }
  if (off.length > 0 || unknown.length > 0) process.exit(2);
}

// A run fails on an error finding, unless --no-error
function failsRun(result: LintResult): boolean {
  return !opts.noError && result.errorCount > 0;
}

// --benchmark outside json: total, phases and every rule on stderr, so stdout stays the report
function writeTimings(result: LintResult): void {
  const t = result.timings;
  if (!t) return;
  const phases = Object.entries(t.phases).map(([name, ms]) => `${name} ${ms}ms`).join(" · ");
  const rules = t.rules.map((r) => `  ${r.ruleId.padEnd(32)} ${String(r.ms).padStart(6)}ms\n`).join("");
  process.stderr.write(`dlint timing: total ${result.durationMs}ms (${phases})\n${rules}`);
}

if (opts.format === "html") {
  if (opts.fix) throw new Error("--fix cannot be combined with --format html: run --fix first, then render the report");
  const [extractors, { extract }, { formatHtml }, { reportReadsExtractor, projectDisplayName }] = await Promise.all([
    loadExtractors(opts.path, config),
    import("./core/extractor.js"),
    import("./formatters/html.js"),
    import("./formatters/html-data.js"),
  ]);
  // An extractor whose items no report section reads is not run
  const reportExtractors = extractors.filter(reportReadsExtractor);
  // One program serves the extractors and the rules, as building it is the run's largest fixed cost
  const builtProgram = buildProgram(opts.path, config.tsconfig);
  const extractResult = extract(opts, reportExtractors, config, builtProgram);
  const lintResult = lint(opts, rules, config, severity, builtProgram);
  const { html, data } = formatHtml(lintResult, extractResult, rules, opts.path, reportExtractors);
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, "0");
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const yy = String(now.getFullYear()).slice(2);
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  const baseName = `${dd}${mm}${yy}_${hh}h${min}_${projectDisplayName(opts.path)}_dlint-report`;
  const reportDir = join(opts.path, ".dlint", "report");
  mkdirSync(reportDir, { recursive: true });
  writeFileSync(join(reportDir, `${baseName}.html`), html);
  writeFileSync(
    join(reportDir, `${baseName}.json`),
    JSON.stringify(data, null, 2),
  );
  // extract ran on the shared program, so its line holds the extractors' own time
  if (opts.benchmark) process.stderr.write(`dlint timing: extract ${extractResult.durationMs}ms\n`);
  writeTimings(lintResult);
  await writeStdout(`dlint: report generated → .dlint/report/${baseName}.html\n`);
  process.exit(failsRun(lintResult) ? 1 : 0);
}

if (opts.extract) {
  const [extractors, { extract }] = await Promise.all([loadExtractors(opts.path, config), import("./core/extractor.js")]);
  const extractResult = extract(opts, extractors, config);
  await writeStdout(JSON.stringify(extractResult, null, 2) + "\n");
  process.exit(0);
}

const builtProgram = buildProgram(opts.path, config.tsconfig);
let result = lint(opts, rules, config, severity, builtProgram);

if (opts.fix && result.fixableCount > 0) {
  const { applyFixes } = await import("./core/fixer.js");
  const fixResults = applyFixes(result.diagnostics, opts.path, opts.dryRun);
  const totalApplied = fixResults.reduce((s, r) => s + r.applied, 0);
  const totalSkipped = fixResults.reduce((s, r) => s + r.skipped, 0);
  const verb = opts.dryRun ? "would fix" : "fixed";
  // stderr keeps stdout a clean report (valid JSON with --format json)
  process.stderr.write(
    `dlint --fix: ${verb} ${totalApplied} issues in ${fixResults.length} files` +
      `${totalSkipped > 0 ? ` (${totalSkipped} skipped — overlap)` : ""}\n`,
  );
  if (opts.dryRun) {
    for (const r of fixResults) {
      process.stderr.write(`  ${r.file}: ${r.applied} fixes\n`);
    }
  } else if (totalApplied > 0) {
    // Report what is left after the fixes: lint again, parsing only the rewritten files, a symlink's target too
    const rewrittenFiles = new Set(
      fixResults.filter((r) => r.applied > 0).flatMap((r) => [resolve(opts.path, r.file), realpathSync(resolve(opts.path, r.file))]),
    );
    const beforeFixes = { program: builtProgram.program, rewrittenFiles };
    result = lint(opts, rules, config, severity, buildProgram(opts.path, config.tsconfig, beforeFixes));
  }
}
if (skippedRules.length > 0) result.skippedRules = skippedRules;
if (opts.format !== "json") writeTimings(result);

const fmt = { table: formatTable, json: formatJson, compact: formatCompact };
const output = fmt[opts.format](result, opts);
const totalDiagnostics = result.errorCount + result.warningCount;

if (opts.fileThreshold > 0 && totalDiagnostics >= opts.fileThreshold) {
  // A fresh private directory: no predictable name another user could plant first
  const filePath = join(mkdtempSync(join(tmpdir(), "dlint-")), `report.${opts.format === "json" ? "json" : "txt"}`);
  writeFileSync(filePath, output);
  process.stdout.write(
    `dlint: ${result.errorCount} errors, ${result.warningCount} warnings ` +
      `(${result.fileCount} files, ${result.ruleCount} rules, ${result.checkCount} checks) ` +
      `→ ${filePath}\n`,
  );
} else {
  process.stdout.write(output);
}

// Non-invasive upgrade nudge (stderr, human formats only): the opinionated rules ship off, so a
// config that never sets `groups` silently runs fewer rules. Stays silent once the user opts in.
if (
  (opts.format === "compact" || opts.format === "table") &&
  !config.groups?.length
) {
  process.stderr.write(
    `dlint: 'opinionated' rules are off by default - enable them with ` +
      `groups: [{ id: "opinionated", severity: "error" }] (see README)\n`,
  );
}

// An exit code instead of process.exit, so a pipe still receives the whole report
if (failsRun(result)) process.exitCode = 1;
