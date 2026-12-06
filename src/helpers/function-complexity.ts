import ts from "typescript";

/** True for a function declaration or expression, an arrow or a method, never an accessor or constructor */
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

// A statement that picks a path or repeats one: if, switch or a loop
function isChoiceOrLoop(node: ts.Node): boolean {
  return (
    ts.isIfStatement(node) ||
    ts.isSwitchStatement(node) ||
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  );
}

// A statement that nests the code below it one level deeper
function isControlFlow(node: ts.Node): boolean {
  return isChoiceOrLoop(node) || ts.isTryStatement(node);
}

// A node that adds a path through a function: if, ternary, switch, a loop or catch
function isBranch(node: ts.Node): boolean {
  return isChoiceOrLoop(node) || ts.isConditionalExpression(node) || ts.isCatchClause(node);
}

/** The measures of one function's own body, as functionComplexity takes them */
export type FunctionComplexity = {
  readonly depth: number;
  readonly complexity: number;
  readonly branches: number;
  readonly cognitive: number;
  readonly nestedFunctions: number;
  readonly lines: number;
};

/** Measures a function's own body, where a nested function counts on its own: nesting depth (an else-if stays on its
 *  chain's level), cyclomatic complexity (`&&` and `||` add a path), branches, a cognitive score that weighs each
 *  branch by its depth plus one, the nested functions it defines, and its lines */
export function functionComplexity(root: ts.Node): FunctionComplexity {
  let depth = 0;
  let branches = 0;
  let logical = 0;
  let cognitive = 0;
  let nestedFunctions = 0;
  function walk(n: ts.Node, level: number): void {
    // Every nested function form counts on its own, getters and constructors too; the walk starts below root
    if (ts.isFunctionLike(n)) {
      if (isFunctionNode(n)) nestedFunctions++;
      return;
    }
    if (isBranch(n)) {
      branches++;
      cognitive += level + 1;
    }
    if (
      ts.isBinaryExpression(n) &&
      (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      logical++;
    const isElseIf = ts.isIfStatement(n) && ts.isIfStatement(n.parent) && n.parent.elseStatement === n;
    const next = isControlFlow(n) && !isElseIf ? level + 1 : level;
    if (next > depth) depth = next;
    ts.forEachChild(n, (child) => walk(child, next));
  }
  ts.forEachChild(root, (child) => walk(child, 0));
  const sf = root.getSourceFile();
  const lines = sf.getLineAndCharacterOfPosition(root.getEnd()).line - sf.getLineAndCharacterOfPosition(root.getStart(sf)).line + 1;
  return { depth, complexity: 1 + branches + logical, branches, cognitive, nestedFunctions, lines };
}
