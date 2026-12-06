import type { LintResult, RuleDefinition, CliOptions } from "../types.js";
import type { ExtractResult, ExtractorDefinition } from "../extractor-types.js";
import { buildReportData } from "./html-data.js";
import { generateTemplate } from "./html-template.js";
import type { ReportData } from "./html-data.js";

// The rendered page and the data it was built from, written as the .html and .json pair
type HtmlReport = { html: string; data: ReportData };

export function formatHtml(
  lint: LintResult,
  extract: ExtractResult,
  rules: readonly RuleDefinition[],
  opts: CliOptions,
  extractors?: readonly ExtractorDefinition[]
): HtmlReport {
  const data = buildReportData(lint, extract, rules, opts.path, extractors);
  return { html: generateTemplate(data), data };
}
