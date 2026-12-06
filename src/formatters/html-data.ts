import type { LintResult, RuleDefinition, Severity } from "../types.js";
import type { ExtractResult, ExtractorDefinition, DashboardAdapter, FunctionTag, GapSeverity } from "../extractor-types.js";
import { basename } from "node:path";
import { FUNCTION_TAGS_EXTRACTOR_ID, GAP_SEVERITIES } from "../core/constants.js";

// === ReportData: typed bridge Node.js → Browser ===

export type ScoreCard = {
  label: string;
  value: number;
  total: number;
  pct: number;
  source: string;
};

// A score card for value out of total, its percent with one decimal; an empty total counts as fully clean
function scoreCard(label: string, value: number, total: number, source: string): ScoreCard {
  return { label, value, total, pct: total > 0 ? Math.round((value / total) * 1000) / 10 : 100, source };
}

export type GapItem = {
  action: string;
  file: string;
  issue: string;
  severity: GapSeverity;
  fixHint: string;
  reference: string;
};

type PromptBlock = {
  id: string;
  title: string;
  gapCount: number;
  prompt: string;
};
export type FindingGroup = {
  ruleId: string;
  category: string;
  description: string;
  count: number;
  isWarningOnly: boolean;
};

export type ReportData = {
  meta: ReportMeta;
  scores: ScoreCard[];
  findingsByRule: FindingGroup[];
  findingsByFile: FileFindings[];
  gaps: GapItem[];
  prompts: PromptBlock[];
  summary: ReportSummary;
};

type ReportMeta = { generatedAt: string; projectPath: string };

export type ReportSummary = {
  files: number;
  rules: number;
  findings: number;
  // Exported functions in files with the configured directive; the key stays, as the report's .json sibling is output
  actions: number;
  fixable: number;
  categories: number;
};

type FileFinding = {
  rule: string;
  category: string;
  severity: Severity;
  message: string;
  line: number;
};

export type FileFindings = {
  file: string;
  findings: FileFinding[];
  errorCount: number;
  warningCount: number;
};

// === Generic adapter evaluation — zero project-specific logic ===

// ExtractorDefinition erases the adapter to unknown; defineExtractor<T> typed it, so an object here is that adapter
function asDashboard(d: unknown): DashboardAdapter | undefined {
  if (!d || typeof d !== "object") return undefined;
  return d;
}

// The report reads an extractor's items through its dashboard, and the tag extractor's for the tag scores
export function reportReadsExtractor(ext: ExtractorDefinition): boolean {
  return asDashboard(ext.dashboard) !== undefined || ext.id === FUNCTION_TAGS_EXTRACTOR_ID;
}

// The project name a report shows and names its files after: the project folder, else "dlint"
export function projectDisplayName(projectPath: string): string {
  return basename(projectPath) || "dlint";
}

// A gap's issue type: its issue text before the "—"
export function gapIssueType(gap: Pick<GapItem, "issue">): string {
  return (gap.issue.split("—")[0] ?? "").trim();
}

function evaluateGaps(
  extractors: readonly ExtractorDefinition[],
  extractData: ExtractResult,
): GapItem[] {
  const gaps: GapItem[] = [];
  for (const ext of extractors) {
    const db = asDashboard(ext.dashboard);
    if (!db?.gaps) continue;
    const items = extractData.extractors[ext.id]?.items ?? [];
    for (const def of db.gaps) {
      for (const item of items) {
        if (!def.condition(item)) continue;
        const issue =
          typeof def.issue === "function" ? def.issue(item) : def.issue;
        const nv = db.nodeView;
        const name = nv
          ? nv.label(item)
          : String((typeof item === "object" && item !== null && "functionName" in item ? item.functionName : undefined) ?? ext.id);
        const file = nv ? basename(nv.filePath(item)) : "";
        gaps.push({
          action: name,
          file,
          issue,
          severity: def.severity,
          fixHint: def.fixHint,
          reference: "—",
        });
      }
    }
  }
  return gaps.sort((a, b) => GAP_SEVERITIES.indexOf(a.severity) - GAP_SEVERITIES.indexOf(b.severity));
}

// The score cards an extractor's dashboard defines, counted over that extractor's items
function evaluateScores(
  extractors: readonly ExtractorDefinition[],
  extractData: ExtractResult,
): ScoreCard[] {
  return extractors.flatMap((ext) => {
    const items = extractData.extractors[ext.id]?.items ?? [];
    return (asDashboard(ext.dashboard)?.scores ?? []).map((def) => scoreCard(def.label, def.count(items), def.total(items), def.source));
  });
}

function buildFindingsPerFile(
  lint: LintResult,
  ruleById: ReadonlyMap<string, RuleDefinition>,
): FileFindings[] {
  const byFile = new Map<string, FileFinding[]>();
  for (const d of lint.diagnostics) {
    const findings = byFile.get(d.file) ?? [];
    findings.push({
      rule: d.rule,
      category: ruleById.get(d.rule)?.meta.category ?? "quality",
      severity: d.severity,
      message: d.message,
      line: d.line,
    });
    byFile.set(d.file, findings);
  }
  return [...byFile.entries()]
    .map(([file, findings]) => ({
      file,
      findings,
      errorCount: findings.filter((f) => f.severity === "error").length,
      warningCount: findings.filter((f) => f.severity === "warning").length,
    }))
    .sort((a, b) => b.findings.length - a.findings.length);
}

// Per rule: its finding count and whether any finding is an error
type FindingTally = { count: number; hasError: boolean };

function buildFindings(
  lint: LintResult,
  ruleById: ReadonlyMap<string, RuleDefinition>,
): FindingGroup[] {
  const tallies = new Map<string, FindingTally>();
  for (const d of lint.diagnostics) {
    const tally = tallies.get(d.rule) ?? { count: 0, hasError: false };
    tallies.set(d.rule, { count: tally.count + 1, hasError: tally.hasError || d.severity === "error" });
  }
  return [...tallies.entries()]
    .map(([ruleId, { count, hasError }]) => ({
      ruleId,
      category: ruleById.get(ruleId)?.meta.category ?? "quality",
      description: ruleById.get(ruleId)?.meta.description ?? "",
      count,
      isWarningOnly: !hasError,
    }))
    .sort((a, b) => b.count - a.count);
}

function buildPrompts(gaps: readonly GapItem[]): PromptBlock[] {
  const prompts: PromptBlock[] = [];
  const byIssueType = new Map<string, GapItem[]>();
  for (const g of gaps) {
    const key = gapIssueType(g);
    let bucket = byIssueType.get(key);
    if (!bucket) {
      bucket = [];
      byIssueType.set(key, bucket);
    }
    bucket.push(g);
  }
  for (const [issueType, items] of byIssueType) {
    const list = items.map((g) => `- ${g.action} (${g.file})`).join("\n");
    prompts.push({
      id: issueType.toLowerCase().replace(/\s+/g, "-"),
      title: `Fix: ${issueType} (${items.length} items)`,
      gapCount: items.length,
      prompt: `Fix these ${items.length} issues — ${issueType}:\n\n${list}\n\nPattern: ${items[0]?.fixHint ?? ""}\nVerify each fix with: npx dlint --files <file>`,
    });
  }
  if (gaps.length > 0) {
    prompts.unshift({
      id: "fix-all",
      title: `Fix Everything (${gaps.length} issues)`,
      gapCount: gaps.length,
      prompt: `Complete remediation — ${gaps.length} issues.\n\n${prompts.map((p) => p.prompt).join("\n\n---\n\n")}`,
    });
  }
  return prompts;
}

// === Main entry ===

export function buildReportData(
  lint: LintResult,
  extract: ExtractResult,
  rules: readonly RuleDefinition[],
  projectPath: string,
  extractors: readonly ExtractorDefinition[],
): ReportData {
  const gaps = evaluateGaps(extractors, extract);

  const totalFiles = lint.fileCount;
  const ruleById = new Map(rules.map((r) => [r.id, r]));
  const findingsByFile = buildFindingsPerFile(lint, ruleById);

  // Scores count only errors — warnings (from config overrides) are advisory, not violations
  const errorDiagnostics = lint.diagnostics.filter(
    (d) => d.severity === "error",
  );
  const errorFiles = new Set(errorDiagnostics.map((d) => d.file));
  const cleanCount = totalFiles - errorFiles.size;

  const scores: ScoreCard[] = [];
  const categorySet = [...new Set(rules.map((r) => r.meta.category))];
  for (const cat of categorySet) {
    const catFiles = new Set<string>();
    for (const d of errorDiagnostics) {
      if (ruleById.get(d.rule)?.meta.category === cat) catFiles.add(d.file);
    }
    const label = cat.charAt(0).toUpperCase() + cat.slice(1);
    scores.push(scoreCard(label, totalFiles - catFiles.size, totalFiles, `Files without ${cat} errors`));
  }
  scores.push(scoreCard("Clean Files", cleanCount, totalFiles, "Files with zero errors"));
  scores.push(...evaluateScores(extractors, extract));
  // Items arrive as unknown[]; the tag scores read only each item's tags
  const hasTags = (item: unknown): item is Pick<FunctionTag, "tags"> =>
    typeof item === "object" && item !== null && "tags" in item &&
    Array.isArray(item.tags) && item.tags.every((tag: unknown) => typeof tag === "string");
  const tagItems = (extract.extractors[FUNCTION_TAGS_EXTRACTOR_ID]?.items ?? []).filter(hasTags);
  if (tagItems.length > 0) {
    const allTags = [...new Set(tagItems.flatMap((a) => a.tags))];
    for (const tag of allTags) {
      const count = tagItems.filter((a) => a.tags.includes(tag)).length;
      scores.push(scoreCard(`Tag: ${tag}`, count, tagItems.length, `Functions with '${tag}'`));
    }
  }
  const prompts = buildPrompts(gaps);

  return {
    meta: { generatedAt: new Date().toISOString(), projectPath },
    scores,
    findingsByRule: buildFindings(lint, ruleById),
    findingsByFile,
    gaps,
    prompts,
    summary: {
      files: lint.fileCount,
      rules: lint.ruleCount,
      findings: lint.diagnostics.length,
      actions: tagItems.length,
      fixable: lint.fixableCount,
      categories: categorySet.length,
    },
  };
}
