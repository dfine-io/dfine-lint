import ts from "typescript";
import { defineExtractor } from "../helpers/define-extractor.js";
import { functionComplexity } from "../helpers/function-complexity.js";
import { getExportedFunctions } from "../core/program.js";
import type { ExportedFunction } from "../core/program.js";
import type { ComplexityMetrics } from "../extractor-types.js";

// One walk measures the function's own body, as the complexity rule measures it
function analyzeFunction(
  node: ExportedFunction["func"], sf: ts.SourceFile
): Omit<ComplexityMetrics, "functionName" | "filePath"> {
  const { depth, complexity, branches, cognitive, nestedFunctions, lines } = functionComplexity(node);
  return {
    lineStart: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
    lineCount: lines,
    cyclomaticComplexity: complexity,
    cognitiveComplexity: cognitive,
    maxNestingDepth: depth,
    parameterCount: node.parameters.length,
    helperFunctionCount: nestedFunctions,
    branchCount: branches,
  };
}

export default defineExtractor<ComplexityMetrics>({
  id: "complexity-analysis",
  name: "Function Complexity Analyzer",
  extract(ctx) {
    const results: ComplexityMetrics[] = [];
    const exports = getExportedFunctions(ctx.sourceFile, ctx.checker);
    for (const fn of exports) {
      if (!fn.body) continue;
      results.push({
        functionName: fn.name.text,
        filePath: ctx.sourceFile.fileName,
        ...analyzeFunction(fn.func, ctx.sourceFile),
      });
    }
    return results;
  },
});
