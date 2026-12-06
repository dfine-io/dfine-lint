import ts from "typescript";
import { resolveCallee } from "./detection.js";
import { createNodeCache } from "./node-cache.js";

const taintCache = createNodeCache<ts.TypeChecker, ts.Node, boolean>();

/** True when an expression carries a function parameter's value: the parameter itself or a name destructured
 *  from it, a local variable it initializes, a property or element of either, a template or `+` that includes one,
 *  either branch of `?:`, `??` or `||`, or any of these behind parentheses, `as`, `<T>`, `satisfies`, `!` or
 *  `await`. A TS lib call or `new` that converts the whole value passes it on through an argument or a method's
 *  receiver, such as `String(x)`, `new URL(x)` or `x.trim()`; inside a template or `+` any call ends the trace,
 *  through a local too. A project function ends it, and a variable's later assignments are never read. Answered
 *  once per node. */
export function tracesToParameter(node: ts.Node, checker: ts.TypeChecker): boolean {
  return taintCache(checker, node, () => carriesParameter(node, checker, {}, "whole")) ?? false;
}

// "part" inside a template or `+`, where the expression is only part of the value
type TraceMode = "whole" | "part";
const FALLBACK_OPERATORS = new Set<ts.SyntaxKind>([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);
// What each variable the walk entered carries, per mode, each map made on first use; an entry is false while
// the walk is inside it, so a self-referencing initializer ends there
type Visits = Partial<Record<TraceMode, Map<ts.Declaration, boolean>>>;

function carriesParameter(node: ts.Node, checker: ts.TypeChecker, visits: Visits, mode: TraceMode): boolean {
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!decl) return false;
    // A destructured name answers for what its pattern unpacks: function f({ url }) or const { url } = opts
    const root = ts.isBindingElement(decl) ? ts.walkUpBindingElementsAndPatterns(decl) : decl;
    if (ts.isParameter(root)) return true;
    if (!ts.isVariableDeclaration(root) || !root.initializer) return false;
    const entered = (visits[mode] ??= new Map());
    const known = entered.get(root);
    if (known !== undefined) return known;
    entered.set(root, false);
    const carries = carriesParameter(root.initializer, checker, visits, mode);
    entered.set(root, carries);
    return carries;
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((s) => carriesParameter(s.expression, checker, visits, "part"));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return carriesParameter(node.left, checker, visits, "part") || carriesParameter(node.right, checker, visits, "part");
  }
  // Either branch of a ternary, `??` or `||` may become the value
  if (ts.isConditionalExpression(node)) {
    return carriesParameter(node.whenTrue, checker, visits, mode) || carriesParameter(node.whenFalse, checker, visits, mode);
  }
  if (ts.isBinaryExpression(node) && FALLBACK_OPERATORS.has(node.operatorToken.kind)) {
    return carriesParameter(node.left, checker, visits, mode) || carriesParameter(node.right, checker, visits, mode);
  }
  if (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
  ) {
    return carriesParameter(node.expression, checker, visits, mode);
  }
  // A lib conversion of the whole value keeps it input, through an argument or a method's receiver; the input is
  // traced first, so the callee is resolved only for a call that takes a parameter
  if (mode === "whole" && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
    const receiver = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? [node.expression.expression] : [];
    return [...receiver, ...(node.arguments ?? [])].some((input) => carriesParameter(input, checker, visits, "whole")) &&
      !!resolveCallee(node, checker)?.lib;
  }
  return false;
}
