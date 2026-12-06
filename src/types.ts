import type ts from "typescript";
import type { OptionReader } from "./helpers/option-reader.js";
import type { GAP_SEVERITIES, OUTPUT_FORMATS } from "./core/constants.js";

export type Severity = "error" | "warning";

export type GapSeverity = (typeof GAP_SEVERITIES)[number];
type DeclarationKind = "enum" | "interface" | "type-alias" | "constant" | "function";

export type TextChange = {
  readonly start: number;
  readonly length: number;
  readonly newText: string;
};

export type Advisory = {
  action: string;
  pattern: string;
  reference?: string;
  fix?: TextChange | readonly TextChange[];
};

export type Diagnostic = {
  rule: string;
  severity: Severity;
  file: string;
  line: number;
  column: number;
  message: string;
  advisory?: Advisory;
  /** The sub-check that found it; its `ruleId:subCheckId` settings then decide the severity */
  subCheck?: string;
};

/** Map of absolute file path -> set of exported names referenced from other files */
export type ReferenceIndex = ReadonlyMap<string, ReadonlySet<string>>;

export type RuleContext = {
  program: ts.Program;
  checker: ts.TypeChecker;
  referenceIndex: ReferenceIndex;
  sourceFile: ts.SourceFile;
  /** Absolute project root (--path or the config's directory); program.getCurrentDirectory() is the cwd instead */
  projectRoot: string;
  /** Base directory for advisory reference files. Rules can override with absolute paths. */
  referencesDir: string;
  report: (diag: Omit<Diagnostic, "file">) => void;
  /** Whether a sub-check is off in this file (its `ruleId:subCheckId` settings, else the rule's) */
  isSubCheckDisabled: (subCheckId: string) => boolean;
  /** Raw, unchecked `ruleOptions[ruleId]` values; read them through `ruleOption`, which checks each value's shape */
  options: Record<string, unknown>;
  ruleOption: OptionReader;
};

export type RuleCategory = "security" | "performance" | "quality" | "architecture";

export type RuleMeta = {
  severity?: Severity;
  category: RuleCategory;
  description: string;
  /** Number of sub-checks in this rule. Defaults to 1 for standalone rules. */
  subChecks?: number;
};

export type RuleDefinition = {
  id: string;
  meta: RuleMeta;
  severity: Severity;
  nodeTypes: ts.SyntaxKind[];
  check: (context: RuleContext) => void;
};

export type EnhancedRuleContext = RuleContext & {
  walk: (callback: (node: ts.Node) => void) => void;
  /** Report at a node; pass the sub-check id so its `ruleId:subCheckId` settings decide the severity */
  reportAt: (node: ts.Node, message: string, advisory?: Advisory, subCheck?: string) => void;
  createFix: (node: ts.Node, newText: string) => TextChange;
  insertBefore: (node: ts.Node, text: string) => TextChange;
  insertAfter: (node: ts.Node, text: string) => TextChange;
  deleteNode: (node: ts.Node) => TextChange;
};

export type DefineRuleOptions = {
  meta: RuleMeta;
  /** SyntaxKind(s) this rule cares about. Empty = visit all nodes (universal). */
  nodeTypes?: ts.SyntaxKind[];
  check: (ctx: EnhancedRuleContext) => void;
};

export type LintResult = {
  diagnostics: Diagnostic[];
  fileCount: number;
  ruleCount: number;
  /** Total sub-checks across all rules (rules with subChecks > 1 count each sub-check) */
  checkCount: number;
  errorCount: number;
  warningCount: number;
  durationMs: number;
  fixableCount: number;
  /** Rule files that failed to load and were skipped; the run continues without them. */
  skippedRules?: SkippedRule[];
  /** Present with --benchmark: duration per phase and per rule */
  timings?: LintTimings;
};

/** Run time per phase and per rule, slowest rule first; `types` is the checker work --benchmark does up front */
export type LintTimings = {
  phases: { files: number; program: number; types: number; references: number; rules: number; /** @deprecated always 0 since dlint writes no build info; removed in 2.0 */ cache: number };
  rules: { ruleId: string; ms: number }[];
};

export type SkippedRule = {
  /** Rule file that could not be loaded, e.g. "my-rule.ts". */
  file: string;
  /** Why it was skipped, e.g. "missing meta.description". */
  reason: string;
};

export type CliOptions = {
  path: string;
  /** Explicit config file (--config); when set, config-relative paths resolve from its directory. */
  configPath?: string;
  rules: string[];
  files: string[];
  changed: boolean;
  commit: boolean;
  branch: boolean;
  format: (typeof OUTPUT_FORMATS)[number];
  noError: boolean;
  benchmark: boolean;
  fileThreshold: number;
  fix: boolean;
  dryRun: boolean;
  extract: boolean;
  /** --list-rules: emit the loaded rule set as JSON (id + description), no linting. */
  listRules: boolean;
};

export type RuleOverride = {
  ruleId: string;
  severity: Severity | "off";
  /** Path substrings: the override applies to files whose project-relative path contains one. If omitted, globally. */
  files?: string[];
};

export type RuleGroup = {
  /** Group id; a user entry with the same id overrides the built-in group's severity. */
  id: string;
  /** Severity applied to every member, a sub-check member included. "off" disables the member. */
  severity: Severity | "off";
  /** Member ids, a rule id or "ruleId:subCheckId"; optional for an entry that only re-sets a built-in severity. */
  rules?: string[];
};

export type DlintConfig = {
  /** Load the package's bundled universal rules. Defaults to true. */
  bundledRules?: boolean;
  /** Project-specific rules dir; additive, overrides a bundled rule with the same id. */
  rulesDir?: string;
  /** Default severity for all rules. Defaults to "error". */
  severity?: Severity;
  /** Override severity for specific rules by id (e.g. "r34") or filename. */
  overrides?: RuleOverride[];
  /** Named rule groups toggled with one severity; an entry with a built-in id re-sets that group's severity. */
  groups?: RuleGroup[];
  /** Per-rule tunable values by rule id, e.g. `{ "route-boundary": { appDir: "src/app" } }`, read via `ctx.ruleOption` */
  ruleOptions?: Record<string, Record<string, unknown>>;
  include?: string[];
  exclude?: string[];
  tsconfig?: string;
  /** Max file size in bytes. Files larger are skipped. Defaults to 500000. */
  maxFileSize?: number;
  /** Default directory for advisory reference files. Defaults to ".dlint/references". Rule overrides with absolute/custom paths take precedence. */
  referencesDir?: string;
  /** Directory for extractor definitions. Defaults to ".dlint/extractors". */
  extractorsDir?: string;
  /** Base branch for --branch diff comparison. Defaults to "origin/main". */
  baseBranch?: string;
  /** Pattern strings to tag in directive-gated functions. Plain string = exact call match, ^regex$ = pattern. */
  tags?: string[];
  /** File-level directive string that gates tag extraction (e.g. "use server", "use strict"). */
  directive?: string;
};

export type TypeDeclarationMember = {
  name: string;
  type: string;
  value?: string;
};

export type TypeDeclaration = {
  kind: DeclarationKind;
  name: string;
  filePath: string;
  line: number;
  isExported: boolean;
  members: readonly TypeDeclarationMember[];
  /** Return type string — only for kind: function */
  returnType?: string;
};

export type ExtractorContext = {
  program: ts.Program;
  checker: ts.TypeChecker;
  sourceFile: ts.SourceFile;
  tags: readonly string[];
  directive: string;
};

export type ExtractorDefinition = {
  id: string;
  name: string;
  extract: (ctx: ExtractorContext) => unknown[];
  /** Opaque at collection level — typed via defineExtractor<T> at authoring level */
  dashboard?: unknown;
};

export type FunctionConsumption = {
  name: string;
  filePath: string;
  line: number;
  callTargets: readonly { name: string; file: string }[];
  dbTables: readonly string[];
  bodyHash: string;
  tokenCount: number;
};

export type DuplicationCandidate = {
  funcA: { name: string; file: string; line: number };
  funcB: { name: string; file: string; line: number };
  score: number;
  sharedCalls: readonly string[];
  sharedTables: readonly string[];
  hashMatch: boolean;
};

export type DeadExport = {
  name: string;
  file: string;
  line: number;
  tokenCount: number;
};

export type FunctionTag = {
  functionName: string;
  filePath: string;
  tags: readonly string[];
  returnType: string;
  callsExports: readonly string[];
};

export type ExtractResult = {
  extractors: Record<string, { items: readonly unknown[]; count: number }>;
  fileCount: number;
  durationMs: number;
};

export type ComplexityMetrics = {
  functionName: string;
  filePath: string;
  lineStart: number;
  lineCount: number;
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maxNestingDepth: number;
  parameterCount: number;
  helperFunctionCount: number;
  branchCount: number;
};

export type ScoreDefinition<T = unknown> = {
  label: string;
  count: (items: readonly T[]) => number;
  total: (items: readonly T[]) => number;
  source: string;
};

export type GapDefinition<T = unknown> = {
  condition: (item: T) => boolean;
  severity: GapSeverity;
  issue: string | ((item: T) => string);
  fixHint: string;
};

export type NodeViewConfig<T = unknown> = {
  label: (item: T) => string;
  group: (item: T) => string;
  color: (item: T) => string;
  badges: (item: T) => readonly { text: string; type: string }[];
  detail: (item: T) => Record<string, string>;
  filePath: (item: T) => string;
};

export type DashboardAdapter<T = unknown> = {
  scores?: readonly ScoreDefinition<T>[];
  gaps?: readonly GapDefinition<T>[];
  nodeView?: NodeViewConfig<T>;
};
