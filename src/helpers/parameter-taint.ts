import ts from "typescript";
import { resolveCallee } from "./detection.js";

/** True when an expression carries a function parameter's value: the parameter itself or a name destructured
 *  from it, a local variable it initializes, a property or element of either, a template or `+` that includes
 *  one, or any of these behind parentheses, `as`, `<T>`, `satisfies`, `!` or `await`. A TS lib call or `new`
 *  that converts the whole value, such as `String(x)` or `new URL(x)`, passes it on, through a local variable
 *  or another conversion too; inside a template or `+` any call ends the trace. */
export function tracesToParameter(node: ts.Node, checker: ts.TypeChecker): boolean {
  return carriesParameter(node, checker, { whole: new Map(), part: new Map() }, true);
}

// What each variable the walk entered carries, per mode; an entry is false while the walk is inside it,
// so a self-referencing initializer ends there
type Visits = { readonly whole: Map<ts.Declaration, boolean>; readonly part: Map<ts.Declaration, boolean> };

// `whole` is false inside a template or `+`, where the expression is only part of the value
function carriesParameter(node: ts.Node, checker: ts.TypeChecker, visits: Visits, whole: boolean): boolean {
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!decl) return false;
    // A destructured name answers for what its pattern unpacks: function f({ url }) or const { url } = opts
    const root = ts.isBindingElement(decl) ? ts.walkUpBindingElementsAndPatterns(decl) : decl;
    if (ts.isParameter(root)) return true;
    if (!ts.isVariableDeclaration(root) || !root.initializer) return false;
    const entered = whole ? visits.whole : visits.part;
    const known = entered.get(root);
    if (known !== undefined) return known;
    entered.set(root, false);
    const carries = carriesParameter(root.initializer, checker, visits, whole);
    entered.set(root, carries);
    return carries;
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((s) => carriesParameter(s.expression, checker, visits, false));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return carriesParameter(node.left, checker, visits, false) || carriesParameter(node.right, checker, visits, false);
  }
  if (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
  ) {
    return carriesParameter(node.expression, checker, visits, whole);
  }
  // A lib conversion of the whole value keeps it input; the arguments are traced first, so the callee is
  // resolved only for a call that takes a parameter
  if (whole && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
    return (node.arguments ?? []).some((arg) => carriesParameter(arg, checker, visits, true)) && !!resolveCallee(node, checker)?.lib;
  }
  return false;
}
