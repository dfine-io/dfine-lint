import ts from "typescript";

/** True for a function declaration or expression, an arrow or a method, never an accessor or constructor: the units complexity is measured on */
export function isFunctionNode(
  node: ts.Node,
): node is ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node)
  );
}

// A statement that nests the code below it one level deeper
function isControlFlow(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    ts.isSwitchStatement(node) ||
    ts.isTryStatement(node)
  );
}

// A node that adds a path through a function: if, ternary, switch, a loop or catch
export function isBranch(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isConditionalExpression(node) ||
    ts.isSwitchStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node) ||
    ts.isCatchClause(node)
  );
}

// Nesting depth and cyclomatic complexity of one function body
type FunctionComplexity = { readonly depth: number; readonly complexity: number };

/** Nesting depth and cyclomatic complexity of a function's own body: a nested function counts on its own, `&&` and `||` add a path */
export function functionComplexity(root: ts.Node): FunctionComplexity {
  let maxDepth = 0;
  let complexity = 1;
  function walk(n: ts.Node, depth: number): void {
    // Every nested function form counts on its own, getters and constructors too; the walk starts below root
    if (ts.isFunctionLike(n)) return;
    if (isBranch(n)) complexity++;
    if (
      ts.isBinaryExpression(n) &&
      (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      complexity++;
    const nextDepth = isControlFlow(n) ? depth + 1 : depth;
    if (nextDepth > maxDepth) maxDepth = nextDepth;
    ts.forEachChild(n, (child) => walk(child, nextDepth));
  }
  ts.forEachChild(root, (child) => walk(child, 0));
  return { depth: maxDepth, complexity };
}
