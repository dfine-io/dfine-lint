import ts from "typescript";
import { defineExtractor } from "../helpers/define-extractor.js";
import { functionComplexity, isBranch } from "../helpers/function-complexity.js";
import { getExportedFunctions } from "../core/program.js";
import type { ExportedFunction } from "../core/program.js";
import type { ComplexityMetrics } from "../extractor-types.js";

function analyzeFunction(
  node: ExportedFunction["func"], sf: ts.SourceFile
): Omit<ComplexityMetrics, "functionName" | "filePath"> {
  let cognitiveComplexity = 0;
  let maxNestingDepth = 0;
  let branchCount = 0;
  let helperFunctionCount = 0;

  function walk(n: ts.Node, depth: number): void {
    const branch = isBranch(n);
    if (branch) {
      branchCount++;
      cognitiveComplexity += depth + 1;
      if (depth + 1 > maxNestingDepth) maxNestingDepth = depth + 1;
    }
    const isNestedFn = (ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) ||
      ts.isFunctionExpression(n)) && n !== node;
    if (isNestedFn) helperFunctionCount++;
    const childDepth = branch ? depth + 1 : depth;
    ts.forEachChild(n, (child) => walk(child, childDepth));
  }
  walk(node, 0);

  const startLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const endLine = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;

  return {
    lineStart: startLine,
    lineCount: endLine - startLine + 1,
    cyclomaticComplexity: functionComplexity(node).complexity,
    cognitiveComplexity,
    maxNestingDepth,
    parameterCount: node.parameters.length,
    helperFunctionCount,
    branchCount,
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
