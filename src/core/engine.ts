import { join } from "node:path";
import { buildProgram } from "./program.js";
import type { BuiltProgram } from "./program.js";
import { buildReferenceIndex } from "./reference-index.js";
import { collectFiles } from "./scanner.js";
import { createOptionReader } from "../helpers/option-reader.js";
import type {
  CliOptions,
  LintResult,
  Diagnostic,
  RuleContext,
  RuleDefinition,
  DlintConfig,
  LintTimings,
  ReferenceIndex,
} from "../types.js";
import type { SeverityPolicy } from "../config/severity.js";

// A ReferenceIndex that runs `build` on its first read, so a run whose rules never read it never pays the walk
function lazyReferenceIndex(build: () => ReferenceIndex): ReferenceIndex {
  let index: ReferenceIndex | undefined;
  const read = (): ReferenceIndex => (index ??= build());
  return {
    get size() { return read().size; },
    get: (key) => read().get(key),
    has: (key) => read().has(key),
    forEach: (callback, thisArg) => read().forEach(callback, thisArg),
    entries: () => read().entries(),
    keys: () => read().keys(),
    values: () => read().values(),
    [Symbol.iterator]: () => read()[Symbol.iterator](),
  };
}

export function lint(
  opts: CliOptions,
  allRules: readonly RuleDefinition[],
  config: DlintConfig,
  severity: SeverityPolicy,
  // A run that extracts as well passes the program it built, so it is built once
  sharedProgram?: BuiltProgram,
): LintResult {
  const start = performance.now();
  const diagnostics: Diagnostic[] = [];
  const ruleMs = new Map<string, number>();
  const files = collectFiles(opts, config);
  const filesAt = performance.now();

  const { program, buildMs } = sharedProgram ?? buildProgram(opts.path, config.tsconfig);
  const checker = program.getTypeChecker();
  const programAt = performance.now();
  // A shared build ran before this call, and its time still counts, so the total compares with a lint-only run
  const sharedBuildMs = sharedProgram?.buildMs ?? 0;
  // The checker works lazily; under --benchmark it checks the files up front, so no rule carries that cost
  if (opts.benchmark) {
    for (const relPath of files) {
      const sf = program.getSourceFile(join(opts.path, relPath));
      if (sf) program.getSemanticDiagnostics(sf);
    }
  }
  const typesAt = performance.now();
  // The index walks every identifier of the project, so it is built when the first rule reads it
  let referencesMs = 0;
  const referenceIndex = lazyReferenceIndex(() => {
    const from = performance.now();
    const index = buildReferenceIndex(program, checker);
    referencesMs = performance.now() - from;
    return index;
  });
  const referencesDir = config.referencesDir ?? ".dlint/references";

  const selected =
    opts.rules.length > 0
      ? allRules.filter((r) => opts.rules.includes(r.id))
      : allRules;
  // Each rule's options and their checked readers, built once per run instead of once per file
  const rules = selected.map((rule) => {
    const options = config.ruleOptions?.[rule.id] ?? {};
    return { rule, options, ruleOption: createOptionReader(rule.id, options) };
  });

  let fileCount = 0;
  for (const relPath of files) {
    const absPath = join(opts.path, relPath);
    const sourceFile = program.getSourceFile(absPath);
    if (!sourceFile) continue;
    fileCount++;

    for (const { rule, options, ruleOption } of rules) {
      if (!severity.runsIn(rule, relPath)) continue;
      const ruleSeverity = severity.of(rule, undefined, relPath);
      // Rules may ask per node, so each sub-check is resolved once per file
      const subCheckOff = new Map<string, boolean>();
      const context = {
        program,
        checker,
        referenceIndex,
        sourceFile,
        projectRoot: opts.path,
        referencesDir,
        report: (diag) => {
          const level = diag.subCheck === undefined ? ruleSeverity : severity.of(rule, diag.subCheck, relPath);
          if (level !== "off") diagnostics.push({ ...diag, file: relPath, severity: level });
        },
        isSubCheckDisabled: (id: string) => {
          let off = subCheckOff.get(id);
          if (off === undefined) subCheckOff.set(id, (off = severity.of(rule, id, relPath) === "off"));
          return off;
        },
        options,
        ruleOption,
      } satisfies RuleContext;
      const ruleStart = performance.now();
      const referencesBefore = referencesMs;
      rule.check(context);
      // A lazy index build counts as the references phase, not as the rule that read the index first
      ruleMs.set(rule.id, (ruleMs.get(rule.id) ?? 0) + performance.now() - ruleStart - (referencesMs - referencesBefore));
    }

  }
  const endAt = performance.now();
  const ms = (from: number, to: number): number => Math.round(to - from);
  const timings = {
    phases: { files: ms(start, filesAt), program: Math.round(buildMs), types: ms(programAt, typesAt), references: Math.round(referencesMs), rules: Math.round(endAt - typesAt - referencesMs), cache: 0 },
    rules: [...ruleMs].map(([ruleId, total]) => ({ ruleId, ms: Math.round(total) })).sort((a, b) => b.ms - a.ms),
  } satisfies LintTimings;

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const checkCount = selected.reduce((sum, r) => sum + (r.meta.subChecks ?? 1), 0);
  const fixableCount = diagnostics.filter((d) => !!d.advisory?.fix).length;
  return {
    diagnostics,
    fileCount,
    ruleCount: selected.length,
    checkCount,
    errorCount,
    warningCount: diagnostics.length - errorCount,
    durationMs: Math.round(endAt - start + sharedBuildMs),
    fixableCount,
    ...(opts.benchmark ? { timings } : {}),
  };
}
