import ts from "typescript";

/** True when an expression carries a function parameter's value: the parameter itself or a name destructured
 *  from it, a local variable it initializes, a property or element of either, a template or `+` that includes
 *  one, or any of these behind parentheses, `as`, `<T>`, `satisfies`, `!` or `await`. A call ends the trace. */
export function tracesToParameter(node: ts.Node, checker: ts.TypeChecker): boolean {
  return carriesParameter(node, checker, new Set());
}

// `seen` holds the variables this walk entered, so a self-referencing initializer ends it
function carriesParameter(node: ts.Node, checker: ts.TypeChecker, seen: Set<ts.Declaration>): boolean {
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!decl) return false;
    // A destructured name answers for what its pattern unpacks: function f({ url }) or const { url } = opts
    let root: ts.Declaration = decl;
    while (ts.isBindingElement(root)) root = root.parent.parent;
    if (seen.has(root)) return false;
    if (ts.isParameter(root)) return true;
    if (!ts.isVariableDeclaration(root) || !root.initializer) return false;
    seen.add(root);
    return carriesParameter(root.initializer, checker, seen);
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((s) => carriesParameter(s.expression, checker, seen));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return carriesParameter(node.left, checker, seen) || carriesParameter(node.right, checker, seen);
  }
  if (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
  ) {
    return carriesParameter(node.expression, checker, seen);
  }
  return false;
}
