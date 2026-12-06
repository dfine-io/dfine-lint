// Flags functions, methods, accessors and constructors past complexity thresholds: cyclomatic, nesting depth,
// statement count, line count, parameter count and callback depth.
import ts from "typescript";
import { defineRule, functionComplexity, isFunctionNode } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const MAX_DEPTH = 4;
const MAX_COMPLEXITY = 15;
const MAX_STATEMENTS = 25;
const MAX_LINES = 150;
const MAX_PARAMS = 4;
const MAX_CALLBACKS = 3;
// ===========================================================================

function countLines(node: ts.Node, sf: ts.SourceFile): number {
  const startLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const endLine = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
  return endLine - startLine + 1;
}

function measureCallbackDepth(root: ts.Node): number {
  let maxDepth = 0;
  function walk(n: ts.Node, depth: number): void {
    const isCallback =
      (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isCallExpression(n.parent);
    const nextDepth = isCallback ? depth + 1 : depth;
    if (nextDepth > maxDepth) maxDepth = nextDepth;
    ts.forEachChild(n, (child) => walk(child, nextDepth));
  }
  ts.forEachChild(root, (child) => walk(child, 0));
  return maxDepth;
}

// A unit complexity is measured on: a function, an arrow, a method, an accessor or a constructor
function isComplexityUnit(node: ts.Node): node is ts.FunctionLikeDeclaration {
  return isFunctionNode(node) || ts.isAccessor(node) || ts.isConstructorDeclaration(node);
}

function getFunctionName(node: ts.FunctionLikeDeclaration): string {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isAccessor(node)) && node.name) {
    const name = ts.isComputedPropertyName(node.name) ? node.name.getText() : node.name.text;
    if (ts.isGetAccessorDeclaration(node)) return `get ${name}`;
    if (ts.isSetAccessorDeclaration(node)) return `set ${name}`;
    return name;
  }
  if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name))
    return node.parent.name.text;
  return "(anonymous)";
}

export default defineRule({
  meta: {
    category: "quality",
    description: "Function complexity: depth, cyclomatic, statements, lines, params, callbacks",
    subChecks: 6,
  },
  check(ctx) {
    const maxDepth = ctx.ruleOption.number("maxDepth", MAX_DEPTH);
    const maxComplexity = ctx.ruleOption.number("maxComplexity", MAX_COMPLEXITY);
    const maxStatements = ctx.ruleOption.number("maxStatements", MAX_STATEMENTS);
    const maxLines = ctx.ruleOption.number("maxLines", MAX_LINES);
    const maxParams = ctx.ruleOption.number("maxParams", MAX_PARAMS);
    const maxCallbacks = ctx.ruleOption.number("maxCallbacks", MAX_CALLBACKS);

    ctx.walk((node) => {
      if (!isComplexityUnit(node)) return;
      if (!node.body) return;
      const name = getFunctionName(node);

      const { depth, complexity } = functionComplexity(node);
      if (depth > maxDepth) {
        ctx.reportAt(node, `Reduce nesting in ${name} -- depth ${depth} exceeds max ${maxDepth}`, {
          action: "reduce-nesting",
          pattern: "Extract nested blocks to functions or use guard clauses",
        });
      }

      if (complexity > maxComplexity) {
        ctx.reportAt(node, `Reduce complexity of ${name} -- cyclomatic ${complexity} exceeds max ${maxComplexity}`, {
          action: "reduce-complexity",
          pattern: "Split into smaller functions or use lookup tables",
        });
      }

      if (ts.isBlock(node.body) && node.body.statements.length > maxStatements) {
        ctx.reportAt(node, `Extract logic from ${name} -- ${node.body.statements.length} statements exceed max ${maxStatements}`, {
          action: "extract-function",
          pattern: "Extract statement groups into named functions",
        });
      }

      const lines = countLines(node, ctx.sourceFile);
      if (lines > maxLines) {
        ctx.reportAt(node, `Split ${name} -- ${lines} lines exceed max ${maxLines}`, {
          action: "split-function",
          pattern: "Split into smaller, focused functions",
        });
      }

      if (node.parameters.length > maxParams) {
        ctx.reportAt(node, `Reduce parameters of ${name} -- ${node.parameters.length} params exceed max ${maxParams}`, {
          action: "reduce-params",
          pattern: "Use options object: fn({ a, b, c }: Options)",
        });
      }

      const callbackDepth = measureCallbackDepth(node);
      if (callbackDepth > maxCallbacks) {
        ctx.reportAt(node, `Extract callbacks from ${name} -- ${callbackDepth} levels exceed max ${maxCallbacks}`, {
          action: "reduce-callbacks",
          pattern: "Extract callbacks to named functions or use async/await",
        });
      }
    });
  },
});
