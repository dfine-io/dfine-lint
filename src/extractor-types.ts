import type ts from "typescript";
import type { GAP_SEVERITIES } from "./core/constants.js";

export type GapSeverity = (typeof GAP_SEVERITIES)[number];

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

// A call a function makes: the callee's name and the file it resolves to
export type CallTarget = { name: string; file: string };

export type FunctionConsumption = {
  name: string;
  filePath: string;
  line: number;
  callTargets: readonly CallTarget[];
  dbTables: readonly string[];
  bodyHash: string;
  tokenCount: number;
};

// Where a function sits: its name, file and line
type FunctionLocation = { name: string; file: string; line: number };

export type DuplicationCandidate = {
  funcA: FunctionLocation;
  funcB: FunctionLocation;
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

// One extractor's items over all files, and how many there are
type ExtractorOutput = { items: readonly unknown[]; count: number };

export type ExtractResult = {
  extractors: Record<string, ExtractorOutput>;
  fileCount: number;
  durationMs: number;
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

// A badge a node view shows beside an item
type NodeBadge = { text: string; type: string };

export type NodeViewConfig<T = unknown> = {
  label: (item: T) => string;
  group: (item: T) => string;
  color: (item: T) => string;
  badges: (item: T) => readonly NodeBadge[];
  detail: (item: T) => Record<string, string>;
  filePath: (item: T) => string;
};

export type DashboardAdapter<T = unknown> = {
  scores?: readonly ScoreDefinition<T>[];
  gaps?: readonly GapDefinition<T>[];
  nodeView?: NodeViewConfig<T>;
};
