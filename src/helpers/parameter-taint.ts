import ts from "typescript";

/** True when an expression carries a function parameter's value: the parameter itself, a local variable it
 *  initializes, a property or element of either, a template or `+` that includes one, or any of these behind
 *  parentheses, `as` or `!`. A variable initialized from itself ends the walk instead of looping. */
export function tracesToParameter(node: ts.Node, checker: ts.TypeChecker, seen: Set<ts.Declaration> = new Set()): boolean {
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!decl || seen.has(decl)) return false;
    if (ts.isParameter(decl)) return true;
    if (!ts.isVariableDeclaration(decl) || !decl.initializer) return false;
    seen.add(decl);
    return tracesToParameter(decl.initializer, checker, seen);
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((s) => tracesToParameter(s.expression, checker, seen));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return tracesToParameter(node.left, checker, seen) || tracesToParameter(node.right, checker, seen);
  }
  if (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) || ts.isNonNullExpression(node)
  ) {
    return tracesToParameter(node.expression, checker, seen);
  }
  return false;
}
