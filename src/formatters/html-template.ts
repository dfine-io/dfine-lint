// html-template.ts — Obsidian v2 Template with {{}} injection system
// Pre-renders all HTML server-side. Client JS handles only UI interactions (tabs, search, toggle, copy).

import { basename } from "node:path";
import {
  gapIssueType,
  projectDisplayName,
  type ReportData,
  type ReportSummary,
  type FileFindings,
  type FindingGroup,
  type GapItem,
  type ScoreCard,
} from "./html-data.js";
import type { GapSeverity } from "../extractor-types.js";
import type { RuleCategory } from "../types.js";
import { GAP_SEVERITIES } from "../core/constants.js";
import { esc } from "./esc.js";

const GAP_COLORS = {
  critical: "var(--red)",
  high: "var(--amber)",
  medium: "var(--cyan)",
  low: "var(--dim)",
} as const satisfies Record<GapSeverity, string>;

// === Template injection ===

// One pass over the template: an inserted section is never scanned again, and a replacer function expands no $ pattern
function inject(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (placeholder: string, key: string) => vars[key] ?? placeholder);
}

// === Entry point ===

export function generateTemplate(data: ReportData): string {
  const analyzed = analyzeRules(data.findingsByRule, data.findingsByFile);
  const clones = cloneFindings(data.findingsByFile);
  const severityGroups = gapsBySeverity(data.gaps);
  return inject(TEMPLATE, {
    META_PROJECT: esc(projectDisplayName(data.meta.projectPath)),
    META_FILES: String(data.summary.files),
    META_RULES: String(data.summary.rules),
    META_FINDINGS: String(data.summary.findings),
    META_FIXABLE: String(data.summary.fixable),
    META_DATE: data.meta.generatedAt.slice(0, 10),
    SCORE_CARDS: renderScoreCards(data.scores),
    SUB_STATS: renderSubStats(data.summary),
    FINDINGS_TABLE: renderFindingsTable(data.findingsByRule, data.summary.findings),
    CATEGORY_TABLE: renderCategoryTable(data.findingsByRule, data.summary.findings),
    TOP_FILES: renderTopFiles(data.findingsByFile),
    GAP_SUMMARY: renderGapSummary(severityGroups),
    RULE_COUNT: String(data.findingsByRule.length),
    RULE_CHIPS: renderFilterChips(data.findingsByRule),
    RULE_GROUPS: renderRuleGroups(data.findingsByFile, analyzed),
    DUPLICATION_COUNT: String(clones.length),
    DUPLICATION_CONTENT: renderDuplication(clones),
    GAP_COUNT: String(data.gaps.length),
    GAP_TABLE: renderGapTable(data.gaps),
    SEVERITY_PROMPTS: renderSeverityPrompts(severityGroups),
    // The prompts tab shows one fix-all prompt, one per rule and one per severity that has gaps
    PROMPT_COUNT: String(1 + analyzed.length + severityGroups.length),
    FIX_ALL_PROMPT: renderFixAllPrompt(data, analyzed),
    PER_RULE_PROMPTS: renderPerRulePrompts(analyzed),
    PER_SEVERITY_PROMPTS: renderPerSeverityPrompts(severityGroups),
  });
}

// === Render functions ===

function renderScoreCards(scores: readonly ScoreCard[]): string {
  return scores
    .map((s) => {
      let color = "var(--red)";
      if (s.pct >= 80) color = "var(--green)";
      else if (s.pct >= 50) color = "var(--amber)";
      // A card without a total shows its raw count, as a percent of nothing means nothing
      const hasTotal = s.total > 0;
      const value = hasTotal ? `${s.pct}<span class="unit">%</span>` : `${s.value}<span class="unit"> items</span>`;
      const barWidth = hasTotal ? s.pct : Math.max(0, 100 - s.value);
      const counted = hasTotal ? `${s.value}/${s.total}` : `${s.value}`;
      return (
        `<div class="card"><div class="label">${esc(s.label)}</div>` +
        `<div class="value" style="color:${color}">${value}</div>` +
        `<div class="bar"><div class="bar-fill" style="width:${barWidth}%;background:${color}"></div></div>` +
        `<div class="source">${counted} — ${esc(s.source)}</div></div>`
      );
    })
    .join("");
}

function renderSubStats(s: ReportSummary): string {
  const items = [
    { num: s.files, lbl: "Files" },
    { num: s.rules, lbl: "Rules" },
    { num: s.findings, lbl: "Findings" },
    { num: s.actions, lbl: "Functions" },
    { num: s.fixable, lbl: "Fixable" },
    { num: s.categories, lbl: "Categories" },
  ];
  return items
    .map(
      (i) =>
        `<div class="sub-stat"><div class="num">${i.num}</div><div class="lbl">${i.lbl}</div></div>`,
    )
    .join("");
}

function renderFindingsTable(groups: readonly FindingGroup[], total: number): string {
  const maxCount = Math.max(...groups.map((g) => g.count));
  const rows = groups
    .map((g) => {
      const barWidth = Math.round((g.count / maxCount) * 66);
      const warnBadge = g.isWarningOnly
        ? ' <span class="sev sev-l">warning</span>'
        : "";
      return (
        `<tr><td>${esc(g.ruleId)}${warnBadge}</td><td><span class="cat cat-${esc(g.category)}">${esc(g.category)}</span></td>` +
        `<td style="text-align:right">${g.count}</td>` +
        `<td><span class="inline-bar" style="width:${barWidth}px;background:var(--${catColor(g.category)})"></span></td></tr>`
      );
    })
    .join("");
  return (
    `<table><thead><tr><th>Rule</th><th>Category</th><th style="text-align:right">Count</th><th style="width:80px">Dist</th></tr></thead>` +
    `<tbody>${rows}</tbody><tfoot><tr><td>Total</td><td></td><td style="text-align:right">${total}</td><td></td></tr></tfoot></table>`
  );
}

// Findings per category, in the order the categories first appear
function countByCategory(groups: readonly FindingGroup[]): Map<string, number> {
  const cats = new Map<string, number>();
  for (const g of groups)
    cats.set(g.category, (cats.get(g.category) ?? 0) + g.count);
  return cats;
}

function renderCategoryTable(groups: readonly FindingGroup[], total: number): string {
  const rows = [...countByCategory(groups).entries()]
    .sort((a, b) => b[1] - a[1])
    .map(
      ([cat, count]) =>
        `<tr><td style="color:var(--${catColor(cat)})">${esc(cat)}</td><td style="text-align:right">${count}</td><td style="text-align:right">${((count / total) * 100).toFixed(1)}%</td></tr>`,
    )
    .join("");
  return `<table><thead><tr><th>Category</th><th style="text-align:right">Findings</th><th style="text-align:right">%</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderTopFiles(files: readonly FileFindings[]): string {
  const rows = files
    .slice(0, 5)
    .map(
      (f) =>
        `<tr><td style="color:var(--cyan)">${esc(basename(f.file))}</td><td style="text-align:right">${f.findings.length}</td></tr>`,
    )
    .join("");
  return `<table><thead><tr><th>File</th><th style="text-align:right">#</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// One card per severity, an empty one included
function renderGapSummary(groups: readonly SeverityGroup[]): string {
  return GAP_SEVERITIES
    .map((s) => {
      const count = groups.find((g) => g.sev === s)?.items.length ?? 0;
      return `<div class="gap-card"><div class="num" style="color:${GAP_COLORS[s]}">${count}</div><div class="lbl">${s}</div></div>`;
    })
    .join("");
}

function renderFilterChips(groups: readonly FindingGroup[]): string {
  return [...countByCategory(groups).entries()]
    .map(
      ([cat, count]) =>
        `<div class="chip chip-${esc(cat)} active" data-category="${esc(cat)}" onclick="this.classList.toggle('active');filterRules()">${esc(cat)} <span style="opacity:0.5">${count}</span></div>`,
    )
    .join("");
}

// One finding of a rule in a file, as the rule groups list it
type Violation = { line: number; message: string };

function renderRuleGroups(
  byFile: readonly FileFindings[],
  analyzed: readonly AnalyzedRule[],
): string {
  // Build: rule → {category, files: {route → {file → violations[]}}}
  const ruleFileMap = new Map<string, Map<string, Map<string, Violation[]>>>();
  for (const ff of byFile) {
    const route = extractRoute(ff.file);
    for (const f of ff.findings) {
      let routeMap = ruleFileMap.get(f.rule);
      if (!routeMap) {
        routeMap = new Map();
        ruleFileMap.set(f.rule, routeMap);
      }
      let fileMap = routeMap.get(route);
      if (!fileMap) {
        fileMap = new Map();
        routeMap.set(route, fileMap);
      }
      const violations = fileMap.get(ff.file) ?? [];
      violations.push({ line: f.line, message: f.message });
      fileMap.set(ff.file, violations);
    }
  }

  return analyzed
    .map(({ group: rule, analysis, prompt }) => {
      const routeMap = ruleFileMap.get(rule.ruleId);
      let routeHtml = "";
      if (routeMap) {
        for (const [route, fileMap] of [...routeMap.entries()].sort(
          (a, b) => b[1].size - a[1].size,
        )) {
          const routeCount = [...fileMap.values()].reduce(
            (s, v) => s + v.length,
            0,
          );
          let filesHtml = "";
          for (const [filePath, violations] of [...fileMap.entries()].sort(
            (a, b) => b[1].length - a[1].length,
          )) {
            const fileName = basename(filePath);
            const violationsHtml = violations
              .sort((a, b) => a.line - b.line)
              .map(
                (v) =>
                  `<div class="violation"><span class="ln">L${v.line}</span> <span class="msg">${esc(v.message)}</span></div>`,
              )
              .join("");
            filesHtml += `<div class="file-entry"><div class="file-name">${esc(fileName)} <span style="color:var(--dim)">(${violations.length})</span></div>${violationsHtml}</div>`;
          }
          routeHtml += `<div class="route-group"><div class="route-header" onclick="toggleRoute(this)">▼ ${esc(route)} — ${routeCount} findings · ${fileMap.size} files</div><div class="route-files">${filesHtml}</div></div>`;
        }
      }

      const warnBadge = rule.isWarningOnly
        ? '<span class="sev sev-l" style="margin-left:6px">warning</span>'
        : "";
      return (
        `<div class="rule-group" data-category="${esc(rule.category)}">` +
        `<div class="rule-header" onclick="toggleRule(this)"><span class="arrow">▶</span>` +
        `<span class="name">${esc(rule.ruleId)}</span>` +
        `<span class="count">${rule.count} findings · ${analysis.fileCount} files</span>${warnBadge}` +
        `<span class="cat cat-${esc(rule.category)}">${esc(rule.category)}</span></div>` +
        `<div class="rule-body">${routeHtml}` +
        `<div class="prompt-block"><button class="copy-btn" onclick="copyPrompt(this)">Copy</button>${esc(prompt)}</div>` +
        `</div></div>`
      );
    })
    .join("");
}

const CLONE_RULES = new Set(["semantic-clone", "syntactic-clone"]);

type CloneFinding = { file: string; line: number; message: string; rule: string };

// The findings of the two clone rules, for the duplication tab and its badge
function cloneFindings(byFile: readonly FileFindings[]): CloneFinding[] {
  return byFile.flatMap((ff) =>
    ff.findings
      .filter((f) => CLONE_RULES.has(f.rule))
      .map((f) => ({ file: ff.file, line: f.line, message: f.message, rule: f.rule })),
  );
}

function renderDuplication(findings: readonly CloneFinding[]): string {
  if (findings.length === 0)
    return `<div style="padding:40px;text-align:center;color:var(--green)">No code duplication detected.</div>`;
  const byRule = new Map<string, CloneFinding[]>();
  for (const f of findings) {
    const g = byRule.get(f.rule) ?? [];
    g.push(f);
    byRule.set(f.rule, g);
  }
  let html = `<p style="color:var(--dim);margin-bottom:14px;font-size:12px;line-height:1.7">Code duplication — semantic-clone and syntactic-clone rule findings.</p>`;
  for (const [ruleId, items] of byRule) {
    html += `<div class="section-title">${esc(ruleId)} (${items.length})</div>`;
    for (const f of items) {
      const fileName = basename(f.file);
      html +=
        `<div class="rule-group" style="margin-bottom:6px">` +
        `<div class="rule-header" onclick="toggleRule(this)"><span class="arrow">▶</span>` +
        `<span class="name">${esc(fileName)}:${f.line}</span>` +
        `<span class="cat cat-architecture">architecture</span></div>` +
        `<div class="rule-body"><div class="violation" style="font-size:11px;color:var(--text);padding:6px 0">${esc(f.message)}</div></div></div>`;
    }
  }
  return html;
}

function renderGapTable(gaps: readonly GapItem[]): string {
  if (gaps.length === 0)
    return `<div style="padding:40px;text-align:center;color:var(--green)">No gaps detected — all constraints satisfied.</div>`;
  const sevClass = {
    critical: "sev-c",
    high: "sev-h",
    medium: "sev-m",
    low: "sev-l",
  } as const satisfies Record<GapSeverity, string>;
  const rows = gaps
    .map(
      (g) =>
        `<tr><td>${esc(g.file)}</td><td>${esc(g.action)}</td><td><span class="sev ${sevClass[g.severity]}">${g.severity}</span></td>` +
        `<td>${esc(g.issue)}</td><td style="font-size:10px">${esc(g.fixHint)}</td></tr>`,
    )
    .join("");
  return `<table><thead><tr><th>File</th><th>Action</th><th>Severity</th><th>Issue</th><th>Fix Hint</th></tr></thead><tbody>${rows}</tbody></table>`;
}

type SeverityGroup = { sev: GapSeverity; items: GapItem[]; files: string[] };

// Gaps per severity, most urgent first, with the files each touches; a severity without gaps is left out
function gapsBySeverity(gaps: readonly GapItem[]): SeverityGroup[] {
  return GAP_SEVERITIES.map((sev) => {
    const items = gaps.filter((g) => g.severity === sev);
    return { sev, items, files: [...new Set(items.map((g) => g.file))] };
  }).filter((group) => group.items.length > 0);
}

// One severity's prompt: a count header, the body lines, and the command that verifies the files
function severityPrompt({ sev, items, files }: SeverityGroup, body: readonly string[]): string {
  return [
    `[${sev.toUpperCase()}] ${items.length} findings across ${files.length} files`,
    "",
    ...body,
    "",
    `Verify: npx dlint --files ${files.map(shellArg).join(" ")}`,
  ].join("\n");
}

function renderSeverityPrompts(groups: readonly SeverityGroup[]): string {
  return groups
    .map((group) => {
      const { sev, items } = group;
      const ruleBreakdown = new Map<string, number>();
      for (const g of items) {
        const issue = gapIssueType(g);
        ruleBreakdown.set(issue, (ruleBreakdown.get(issue) ?? 0) + 1);
      }
      const breakdown = ruleBreakdown.size > 1
        ? ["Issue breakdown:", ...[...ruleBreakdown.entries()].sort((a, b) => b[1] - a[1]).map(([issue, ct]) => `  - ${issue} (${ct})`), ""]
        : [];
      const promptText = severityPrompt(group, [
        ...breakdown,
        "Affected files with fix hints:",
        ...items.map((g) => `  - ${g.file}: ${g.fixHint}`),
      ]);
      return (
        `<div class="rule-group"><div class="rule-header" onclick="toggleRule(this)"><span class="arrow">▶</span><span class="name" style="color:${GAP_COLORS[sev]}">${sev} — ${items.length} findings</span></div>` +
        `<div class="rule-body"><div class="prompt-block" style="border-left-color:${GAP_COLORS[sev]}"><button class="copy-btn" onclick="copyPrompt(this)">Copy</button>${esc(promptText)}</div></div></div>`
      );
    })
    .join("");
}

function renderFixAllPrompt(data: ReportData, analyzed: readonly AnalyzedRule[]): string {
  // findingsByFile holds one entry per file
  const fileCount = data.findingsByFile.length;
  const lines: string[] = [];
  lines.push(
    `Complete remediation of ${data.summary.findings} dlint findings across ${data.summary.files} files.`,
  );
  lines.push("");
  lines.push(`Priority: ${GAP_SEVERITIES.map((s) => s.toUpperCase()).join(" -> ")}`);
  lines.push("");
  lines.push("Rule breakdown:");
  for (const { group: g, analysis } of analyzed) {
    const subSummary =
      analysis.subChecks.length > 1
        ? " (" +
          analysis.subChecks
            .slice(0, 3)
            .map((s) => `${s.pattern}: ${s.count}`)
            .join(", ") +
          ")"
        : "";
    lines.push(`  - ${g.ruleId} (${g.count}) [${g.category}]${subSummary}`);
  }
  lines.push("");
  const topFiles = data.findingsByFile.slice(0, 10);
  lines.push(`Top files by finding count (${topFiles.length} of ${fileCount}):`);
  for (const f of topFiles) {
    lines.push(`  - ${basename(f.file)} (${f.findings.length})`);
  }
  lines.push("");
  lines.push(`Verify per batch: npx dlint --files [changed-files]`);
  lines.push(`Full scan: npx dlint`);
  return `<div class="prompt-block"><button class="copy-btn" onclick="copyPrompt(this)">Copy</button>${esc(lines.join("\n"))}</div>`;
}

function renderPerRulePrompts(analyzed: readonly AnalyzedRule[]): string {
  return analyzed
    .map(({ group: g, prompt }) =>
      `<div class="prompt-block" style="border-left-color:var(--${catColor(g.category)})"><button class="copy-btn" onclick="copyPrompt(this)">Copy</button>${esc(prompt)}</div>`)
    .join("");
}

function renderPerSeverityPrompts(groups: readonly SeverityGroup[]): string {
  if (groups.length === 0)
    return `<div style="padding:20px;text-align:center;color:var(--dim)">No severity-based prompts — no gaps detected.</div>`;
  return groups
    .map((group) => {
      const promptText = severityPrompt(group, group.items.map((g) => `- ${g.action} (${g.file}): ${g.fixHint}`));
      return `<div class="prompt-block" style="border-left-color:${GAP_COLORS[group.sev]}"><button class="copy-btn" onclick="copyPrompt(this)">Copy</button>${esc(promptText)}</div>`;
    })
    .join("");
}

// === Helpers ===

// A project rule loads without type checks, so its category may be one this map lacks, "constructor" included
const CATEGORY_COLORS: ReadonlyMap<string, string> = new Map(Object.entries({
  quality: "blue",
  security: "red",
  architecture: "amber",
  performance: "cyan",
} satisfies Record<RuleCategory, string>));

function catColor(category: string): string {
  return CATEGORY_COLORS.get(category) ?? "dim";
}

// A linted path as one POSIX shell word, so a copied command never splits or runs a space, $ or quote in it
function shellArg(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

function extractRoute(filePath: string): string {
  const parts = filePath.split("/");
  // The last three directories, fewer where the path is shorter
  return parts.slice(0, -1).slice(-3).join("/") || "root";
}

// === Rich Prompt System ===

// What a rule's findings add to its FindingGroup: files, message patterns and the files with the most findings
type RuleAnalysis = {
  fileCount: number;
  subChecks: SubCheckCount[];
  topFiles: FileFindingCount[];
};

// How often one message pattern of a rule occurs
type SubCheckCount = { pattern: string; count: number };
// How many findings of a rule one file holds
type FileFindingCount = { path: string; count: number };

type AnalyzedRule = { group: FindingGroup; analysis: RuleAnalysis; prompt: string };
// Per rule: how often each message pattern fires, and in which files
type RuleTally = { messageCounts: Map<string, number>; fileCounts: Map<string, number> };

// Each rule's analysis and prompt, from one pass over all findings; three report sections read them
function analyzeRules(groups: readonly FindingGroup[], byFile: readonly FileFindings[]): AnalyzedRule[] {
  const tallies = new Map<string, RuleTally>();
  for (const ff of byFile) {
    for (const f of ff.findings) {
      let tally = tallies.get(f.rule);
      if (!tally) tallies.set(f.rule, (tally = { messageCounts: new Map(), fileCounts: new Map() }));
      const pattern = ((f.message.split(" — ")[0] ?? "").split(" → ")[0] ?? "").trim();
      tally.messageCounts.set(pattern, (tally.messageCounts.get(pattern) ?? 0) + 1);
      tally.fileCounts.set(ff.file, (tally.fileCounts.get(ff.file) ?? 0) + 1);
    }
  }
  return groups.map((group) => {
    const analysis = analyzeRule(tallies.get(group.ruleId) ?? { messageCounts: new Map(), fileCounts: new Map() });
    return { group, analysis, prompt: buildRichPrompt(group, analysis) };
  });
}

function analyzeRule({ messageCounts, fileCounts }: RuleTally): RuleAnalysis {
  const subChecks = [...messageCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([pattern, ct]) => ({ pattern, count: ct }));
  const topFiles = [...fileCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([path, ct]) => ({ path, count: ct }));
  return { fileCount: fileCounts.size, subChecks, topFiles };
}

function buildRichPrompt(group: FindingGroup, analysis: RuleAnalysis): string {
  const shownSubChecks = analysis.subChecks.slice(0, 8);
  const hiddenSubChecks = analysis.subChecks.length - shownSubChecks.length;
  const subCheckBreakdown =
    analysis.subChecks.length > 1
      ? "Violation breakdown:\n" +
        shownSubChecks.map((sc) => `  - ${sc.pattern} (${sc.count})`).join("\n") +
        (hiddenSubChecks > 0 ? `\n  - ... +${hiddenSubChecks} more patterns` : "") +
        "\n"
      : "";
  const topFilesStr = analysis.topFiles
    .map((f) => `  - ${basename(f.path)} (${f.count})`)
    .join("\n");
  const cmdFiles = analysis.topFiles.map((f) => shellArg(f.path)).join(" ");
  return [
    `[${group.ruleId}] ${group.count} findings across ${analysis.fileCount} files`,
    `Category: ${group.category} — ${group.description}`,
    "",
    subCheckBreakdown,
    `Top-impact files (${analysis.topFiles.length} of ${analysis.fileCount}):`,
    topFilesStr,
    "",
    `Verify: npx dlint --files ${cmdFiles}`,
  ].join("\n");
}

// === Obsidian v2 Template ===

const TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>dlint — {{META_PROJECT}}</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
:root{--bg:#0a0a12;--surface:#10101c;--surface2:#161628;--border:#1e1e38;--text:#c8c8d8;--dim:#555570;--bright:#eeeef6;--green:#22c55e;--amber:#f59e0b;--red:#ef4444;--blue:#6366f1;--cyan:#06b6d4}
html,body{background:var(--bg);color:var(--text);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.6;height:100%;overflow:hidden}
body::after{content:'';position:fixed;inset:0;pointer-events:none;z-index:9999;background:repeating-linear-gradient(0deg,transparent,transparent 2px,rgba(0,0,0,0.03) 2px,rgba(0,0,0,0.03) 4px)}
.shell{display:flex;flex-direction:column;height:100vh}
.header{padding:12px 24px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:16px;background:var(--surface)}
.header h1{font-size:15px;color:var(--green);letter-spacing:2px;text-transform:uppercase}
.header .meta{margin-left:auto;color:var(--dim);font-size:11px}
.header .dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:6px;background:var(--green);box-shadow:0 0 12px rgba(34,197,94,0.3)}
.tabs{display:flex;border-bottom:1px solid var(--border);background:var(--surface);padding:0 24px}
.tab{padding:9px 18px;cursor:pointer;color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:1px;border-bottom:2px solid transparent;transition:all .15s}
.tab:hover{color:var(--text)}.tab.active{color:var(--green);border-bottom-color:var(--green)}
.tab .badge{display:inline-block;background:var(--surface2);border:1px solid var(--border);border-radius:3px;padding:1px 6px;font-size:10px;margin-left:4px;color:var(--dim)}
.tab.active .badge{border-color:var(--green);color:var(--green)}
.content{flex:1;overflow-y:auto;padding:20px 24px}
.content::-webkit-scrollbar{width:6px}.content::-webkit-scrollbar-track{background:var(--bg)}.content::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
.panel{display:none}.panel.active{display:block}
.toolbar{display:flex;align-items:center;gap:12px;margin-bottom:16px;padding:10px 14px;background:var(--surface);border:1px solid var(--border);border-radius:4px;flex-wrap:wrap}
.search-input{background:var(--bg);border:1px solid var(--border);color:var(--text);padding:6px 12px;border-radius:3px;font-family:inherit;font-size:12px;width:220px;outline:none}
.search-input:focus{border-color:var(--green)}.search-input::placeholder{color:var(--dim)}
.filter-chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{padding:4px 10px;border:1px solid var(--border);border-radius:3px;font-size:10px;cursor:pointer;text-transform:uppercase;letter-spacing:1px;color:var(--dim);transition:all .15s;user-select:none}
.chip:hover{border-color:var(--text);color:var(--text)}
.chip.active{border-color:var(--green);color:var(--green);background:rgba(34,197,94,0.08)}
.chip-quality.active{border-color:var(--blue);color:var(--blue);background:rgba(99,102,241,0.08)}
.chip-security.active{border-color:var(--red);color:var(--red);background:rgba(239,68,68,0.08)}
.chip-architecture.active{border-color:var(--amber);color:var(--amber);background:rgba(245,158,11,0.08)}
.chip-performance.active{border-color:var(--cyan);color:var(--cyan);background:rgba(6,182,212,0.08)}
.showing{font-size:10px;color:var(--dim);margin-left:auto}
.card-row{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:16px}
.sub-stats{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin-bottom:16px}
.sub-stat{background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:10px;text-align:center}
.sub-stat .num{font-size:18px;font-weight:700;color:var(--bright)}.sub-stat .lbl{font-size:9px;text-transform:uppercase;letter-spacing:1.5px;color:var(--dim);margin-top:2px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:16px;position:relative;overflow:hidden}
.card::before{content:'';position:absolute;top:0;left:0;right:0;height:2px}
.card:nth-child(1)::before{background:var(--green)}.card:nth-child(2)::before{background:var(--cyan)}.card:nth-child(3)::before{background:var(--amber)}.card:nth-child(4)::before{background:var(--blue)}
.card .label{font-size:9px;text-transform:uppercase;letter-spacing:2px;color:var(--dim);margin-bottom:4px}
.card .value{font-size:28px;font-weight:700;color:var(--bright)}.card .value .unit{font-size:12px;color:var(--dim);font-weight:400}
.card .bar{height:3px;background:var(--surface2);border-radius:2px;margin-top:8px;overflow:hidden}
.card .bar-fill{height:100%;border-radius:2px}
.card .source{font-size:9px;color:var(--dim);margin-top:6px}
.two-col{display:grid;grid-template-columns:2fr 1fr;gap:16px}
table{width:100%;border-collapse:collapse}
th{text-align:left;padding:6px 10px;font-size:9px;text-transform:uppercase;letter-spacing:1.5px;color:var(--dim);border-bottom:1px solid var(--border);font-weight:400}
td{padding:6px 10px;border-bottom:1px solid var(--border);font-size:11px}
tr:hover td{background:rgba(255,255,255,0.02)}
tfoot td{font-weight:700;color:var(--bright);border-top:2px solid var(--border);border-bottom:none;padding:8px 10px}
.section-title{font-size:11px;color:var(--bright);text-transform:uppercase;letter-spacing:2px;margin:16px 0 8px;padding-bottom:6px;border-bottom:1px solid var(--border)}
.sev{display:inline-block;padding:2px 6px;border-radius:2px;font-size:9px;text-transform:uppercase;letter-spacing:1px;font-weight:700}
.sev-c{background:rgba(239,68,68,0.15);color:var(--red);border:1px solid rgba(239,68,68,0.3)}
.sev-h{background:rgba(245,158,11,0.15);color:var(--amber);border:1px solid rgba(245,158,11,0.3)}
.sev-m{background:rgba(6,182,212,0.15);color:var(--cyan);border:1px solid rgba(6,182,212,0.3)}
.sev-l{background:rgba(85,85,112,0.15);color:var(--dim);border:1px solid rgba(85,85,112,0.3)}
.cat{display:inline-block;padding:2px 6px;border-radius:2px;font-size:9px;letter-spacing:1px;border:1px solid var(--border);color:var(--dim)}
.cat-quality{border-color:var(--blue);color:var(--blue)}.cat-security{border-color:var(--red);color:var(--red)}
.cat-architecture{border-color:var(--amber);color:var(--amber)}.cat-performance{border-color:var(--cyan);color:var(--cyan)}
.gap-row{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.gap-card{background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:12px;text-align:center}
.gap-card .num{font-size:24px;font-weight:700}.gap-card .lbl{font-size:9px;text-transform:uppercase;letter-spacing:2px;color:var(--dim);margin-top:2px}
.inline-bar{display:inline-block;height:8px;border-radius:1px;vertical-align:middle;margin-left:6px}
.rule-group{background:var(--surface);border:1px solid var(--border);border-radius:4px;margin-bottom:6px;overflow:hidden}
.rule-header{padding:10px 14px;cursor:pointer;display:flex;align-items:center;gap:10px;transition:background .15s;font-size:12px}
.rule-header:hover{background:var(--surface2)}
.rule-header .arrow{color:var(--dim);font-size:10px;transition:transform .2s;width:12px}.rule-header.open .arrow{transform:rotate(90deg)}
.rule-header .name{font-weight:700;color:var(--bright)}.rule-header .count{color:var(--green);font-size:10px}
.rule-body{display:none;padding:0 14px 14px;border-top:1px solid var(--border)}.rule-body.open{display:block}
.route-group{margin:4px 0 4px 14px;border-left:1px solid var(--border);padding-left:12px}
.route-header{font-size:10px;color:var(--amber);margin-bottom:4px;cursor:pointer;padding:2px 0}.route-header:hover{color:var(--bright)}
.file-entry{margin:3px 0 3px 4px}.file-name{color:var(--cyan);font-size:10px}
.violation{margin:1px 0 1px 12px;font-size:10px;color:var(--dim)}.violation .ln{color:var(--green)}.violation .msg{color:var(--text)}
.prompt-block{background:var(--bg);border:1px solid var(--border);border-left:3px solid var(--green);border-radius:0 4px 4px 0;padding:10px 14px;margin:8px 0;font-size:10px;color:var(--dim);white-space:pre-wrap;position:relative;line-height:1.6}
.prompt-block .copy-btn{position:absolute;top:6px;right:6px;background:var(--surface2);border:1px solid var(--border);color:var(--dim);padding:3px 8px;border-radius:2px;font-family:inherit;font-size:9px;cursor:pointer;text-transform:uppercase;letter-spacing:1px}
.prompt-block .copy-btn:hover{border-color:var(--green);color:var(--green)}
.prompt-section{margin-bottom:16px}
.prompt-section h3{font-size:11px;color:var(--bright);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px}
@media(max-width:900px){.card-row{grid-template-columns:repeat(2,1fr)}.two-col{grid-template-columns:1fr}.sub-stats{grid-template-columns:repeat(3,1fr)}}
</style>
</head>
<body>
<div class="shell">
  <div class="header"><span class="dot"></span><h1>dlint report</h1><span class="meta">{{META_PROJECT}} · {{META_FILES}} files · {{META_RULES}} rules · {{META_FINDINGS}} findings · {{META_FIXABLE}} fixable · {{META_DATE}}</span></div>
  <div class="tabs">
    <div class="tab active" data-tab="dashboard">Dashboard</div>
    <div class="tab" data-tab="rulegraph">Rule Graph <span class="badge">{{RULE_COUNT}}</span></div>
    <div class="tab" data-tab="duplication">Code Duplication <span class="badge">{{DUPLICATION_COUNT}}</span></div>
    <div class="tab" data-tab="gaps">Gaps <span class="badge">{{GAP_COUNT}}</span></div>
    <div class="tab" data-tab="prompts">Prompts <span class="badge">{{PROMPT_COUNT}}</span></div>
  </div>
  <div class="content">
    <div class="panel active" id="dashboard">
      <div class="card-row">{{SCORE_CARDS}}</div>
      <div class="sub-stats">{{SUB_STATS}}</div>
      <div class="two-col">
        <div><div class="section-title">Findings by Rule</div>{{FINDINGS_TABLE}}</div>
        <div>
          <div class="section-title">Gap Summary</div><div class="gap-row">{{GAP_SUMMARY}}</div>
          <div class="section-title">By Category</div>{{CATEGORY_TABLE}}
          <div class="section-title">Top Files</div>{{TOP_FILES}}
        </div>
      </div>
    </div>
    <div class="panel" id="rulegraph">
      <div class="toolbar">
        <input class="search-input" type="text" placeholder="Search rules, files, messages..." oninput="searchRules(this.value)">
        <div class="filter-chips">{{RULE_CHIPS}}</div>
        <span class="showing" id="rule-showing"></span>
      </div>
      {{RULE_GROUPS}}
    </div>
    <div class="panel" id="duplication">{{DUPLICATION_CONTENT}}</div>
    <div class="panel" id="gaps">
      {{GAP_TABLE}}
      <div class="section-title" style="margin-top:20px">Severity Prompts</div>
      {{SEVERITY_PROMPTS}}
    </div>
    <div class="panel" id="prompts">
      <div class="prompt-section"><h3>Fix Everything — {{META_FINDINGS}} findings</h3>{{FIX_ALL_PROMPT}}</div>
      <div class="prompt-section"><h3>Per Rule</h3>{{PER_RULE_PROMPTS}}</div>
      <div class="prompt-section"><h3>Per Severity</h3>{{PER_SEVERITY_PROMPTS}}</div>
    </div>
  </div>
</div>
<script>
document.querySelectorAll('.tab').forEach(function(t){t.addEventListener('click',function(){document.querySelectorAll('.tab').forEach(function(x){x.classList.remove('active')});document.querySelectorAll('.panel').forEach(function(x){x.classList.remove('active')});t.classList.add('active');document.getElementById(t.dataset.tab).classList.add('active')})});
function toggleRule(el){el.classList.toggle('open');el.nextElementSibling.classList.toggle('open')}
function toggleRoute(el){var f=el.nextElementSibling;if(f)f.style.display=f.style.display==='none'?'block':'none'}
function copyPrompt(btn){var text=btn.parentElement.textContent.replace('Copy','').trim();navigator.clipboard.writeText(text);btn.textContent='Copied!';setTimeout(function(){btn.textContent='Copy'},1500)}
var ruleQuery='';
function searchRules(q){ruleQuery=q.toLowerCase();filterRules()}
function filterRules(){var active=[];document.querySelectorAll('.chip.active').forEach(function(c){active.push(c.getAttribute('data-category'))});document.querySelectorAll('.rule-group[data-category]').forEach(function(g){var show=active.indexOf(g.getAttribute('data-category'))>=0&&(!ruleQuery||g.textContent.toLowerCase().indexOf(ruleQuery)>=0);g.style.display=show?'':'none'});updateShowing()}
function updateShowing(){var all=document.querySelectorAll('.rule-group[data-category]');var visible=0;all.forEach(function(g){if(g.style.display!=='none')visible++});var el=document.getElementById('rule-showing');if(el)el.textContent='Showing '+visible+' of '+all.length+' rules'}
updateShowing();
</script>
</body>
</html>`;
