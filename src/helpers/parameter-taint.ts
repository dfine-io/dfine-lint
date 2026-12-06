import ts from "typescript";
import { resolveCallee, type ResolvedCallee } from "./detection.js";
import { createNodeCache } from "./node-cache.js";

const taintCache = createNodeCache<ts.TypeChecker, ts.Node, boolean>();
// Node helpers that rebuild the value they get, every url one included, so path.join(base, p) still carries p;
// path.basename strips the directories a traversal needs, so it ends the trace like any other call
const NODE_PASS_THROUGH: ReadonlyMap<string, ReadonlySet<string> | "all"> = new Map<string, ReadonlySet<string> | "all">([
  ["path", new Set(["join", "resolve", "normalize"])],
  ["url", "all"],
]);

// A call into one of those Node helpers, by the module its declaration sits in and its declared name
function isNodePassThrough(callee: ResolvedCallee): boolean {
  const names = callee.moduleName === undefined ? undefined : NODE_PASS_THROUGH.get(callee.moduleName);
  return names === "all" || (names?.has(callee.name) ?? false);
}

// A parameter, or a name destructured from one
function isParameterSource(decl: ts.Declaration): boolean {
  return ts.isParameter(ts.isBindingElement(decl) ? ts.walkUpBindingElementsAndPatterns(decl) : decl);
}

// What a call is handed: its method's receiver, its arguments, and the elements of an array literal argument
function callInputs(call: ts.CallExpression | ts.NewExpression): readonly ts.Expression[] {
  const receiver = ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) ? [call.expression.expression] : [];
  return [...receiver, ...(call.arguments ?? [])].flatMap((input) => (ts.isArrayLiteralExpression(input) ? [...input.elements] : [input]));
}

// The TS lib call an inline callback is handed to, when root is that callback's parameter: items.map((item) => ...)
// runs the callback on what items holds, while a project or package call stays unknown; only a function expression
// can be a call's argument
function libCallOfCallback(root: ts.Node, checker: ts.TypeChecker): ts.CallExpression | ts.NewExpression | undefined {
  if (!ts.isParameter(root)) return undefined;
  const fn = root.parent;
  const call = fn.parent;
  if (!ts.isCallOrNewExpression(call) || !call.arguments?.some((arg) => arg === fn)) return undefined;
  return resolveCallee(call, checker)?.lib ? call : undefined;
}

/** True when an expression carries a function parameter's value: the parameter itself or a name destructured
 *  from it, a local variable it initializes, a property or element of either, a template or `+` that includes one,
 *  either branch of `?:`, `??` or `||`, or any of these behind parentheses, `as`, `<T>`, `satisfies`, `!` or
 *  `await`. A TS lib call or `new`, Node's `path.join`, `path.resolve` or `path.normalize`, or a call into Node's
 *  `url` module, that converts the whole value passes it on through an argument, an element of an array literal
 *  argument, or a method's receiver, such as `String(x)`, `new URL(x)`, `x.trim()`, `[x].join()` or
 *  `path.join(dir, x)`; inside a template or `+` any call ends the trace, through a local too. Every other call
 *  ends it, `path.basename`, a project function or a package, and a variable's later assignments are never read.
 *  The parameter of an inline callback handed to a TS lib call carries what that call is handed, so `item` in
 *  `items.map((item) => ...)` carries what `items` does; a project or package callback's parameter stays input.
 *  Answered once per node. */
export function tracesToParameter(node: ts.Node, checker: ts.TypeChecker): boolean {
  return taintCache(checker, node, () => tracesToSource(node, checker, isParameterSource));
}

/** True when an expression carries the value of a declaration `isSource` accepts, traced the way
 *  `tracesToParameter` traces a parameter; not cached, since the answer depends on `isSource` */
export function tracesToSource(node: ts.Node, checker: ts.TypeChecker, isSource: (decl: ts.Declaration) => boolean): boolean {
  return carriesSource(node, checker, isSource, {}, "whole");
}

// "part" inside a template or `+`, where the expression is only part of the value
type TraceMode = "whole" | "part";
const FALLBACK_OPERATORS = new Set<ts.SyntaxKind>([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);
// What each variable and each lib call with a callback the walk entered carries, per mode, each map made on first use
type Visits = Partial<Record<TraceMode, Map<ts.Node, boolean>>>;

// One answer per key and mode in one walk; the entry is false while the walk is inside it, so a self-referencing
// initializer ends there
function remember(visits: Visits, key: ts.Node, mode: TraceMode, answer: () => boolean): boolean {
  const entered = (visits[mode] ??= new Map());
  const known = entered.get(key);
  if (known !== undefined) return known;
  entered.set(key, false);
  const result = answer();
  entered.set(key, result);
  return result;
}

function carriesSource(
  node: ts.Node, checker: ts.TypeChecker, isSource: (decl: ts.Declaration) => boolean, visits: Visits, mode: TraceMode,
): boolean {
  const carries = (n: ts.Node, m: TraceMode): boolean => carriesSource(n, checker, isSource, visits, m);
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!decl) return false;
    // A destructured name answers for what its pattern unpacks: const { url } = opts, or ({ path }) => ...
    const root = ts.isBindingElement(decl) ? ts.walkUpBindingElementsAndPatterns(decl) : decl;
    // A lib call's callback parameter carries what the call is handed, never input of its own; it gets that value
    // whole, even where a template or `+` reads the parameter
    const libCall = libCallOfCallback(root, checker);
    if (libCall) return remember(visits, libCall, "whole", () => callInputs(libCall).some((input) => carries(input, "whole")));
    if (isSource(decl)) return true;
    if (!ts.isVariableDeclaration(root) || !root.initializer) return false;
    const initializer = root.initializer;
    return remember(visits, root, mode, () => carries(initializer, mode));
  }
  if (ts.isTemplateExpression(node)) return node.templateSpans.some((s) => carries(s.expression, "part"));
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return carries(node.left, "part") || carries(node.right, "part");
  }
  // Either branch of a ternary, `??` or `||` may become the value
  if (ts.isConditionalExpression(node)) return carries(node.whenTrue, mode) || carries(node.whenFalse, mode);
  if (ts.isBinaryExpression(node) && FALLBACK_OPERATORS.has(node.operatorToken.kind)) {
    return carries(node.left, mode) || carries(node.right, mode);
  }
  if (
    ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isAwaitExpression(node)
  ) {
    return carries(node.expression, mode);
  }
  // A lib or Node path/url conversion of the whole value keeps it input, through an argument, an array literal's
  // element or a method's receiver; the input is traced first, so the callee is resolved only for a call that takes one
  if (mode === "whole" && ts.isCallOrNewExpression(node)) {
    if (!callInputs(node).some((input) => carries(input, "whole"))) return false;
    const callee = resolveCallee(node, checker);
    return !!callee && (callee.lib || isNodePassThrough(callee));
  }
  return false;
}
