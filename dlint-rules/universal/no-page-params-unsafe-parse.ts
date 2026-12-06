// Blocks a throwing Zod parse of Next.js page params: invalid URL input must reach notFound(), not a 500.
// Zod and lib calls resolve through resolveCallee; the params origin follows symbols, templates, `+`, `?:`, `??`
// and `||`, and a lib call or new that takes it, like Promise.all([params]), Number(params.id) or params.id.trim().
import ts from "typescript";
import { defineRule, resolveCallee } from "@dfine-io-gmbh/dlint";

const THROWING_PARSE_NAMES = new Set(["parse", "parseAsync"]);
const FALLBACK_OPERATORS = new Set<ts.SyntaxKind>([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

function isNextJsPageFunction(fn: ts.FunctionLikeDeclaration, checker: ts.TypeChecker): boolean {
  if (fn.parameters.length === 0) return false;
  const propsParam = fn.parameters[0];
  if (!propsParam) return false;
  const propsType = checker.getTypeAtLocation(propsParam);
  return !!propsType.getProperty("params") || !!propsType.getProperty("searchParams");
}

function collectPageParamSymbols(
  propsParam: ts.ParameterDeclaration,
  checker: ts.TypeChecker,
): Set<ts.Symbol> {
  const symbols = new Set<ts.Symbol>();
  if (!ts.isObjectBindingPattern(propsParam.name)) return symbols;
  for (const element of propsParam.name.elements) {
    if (!ts.isIdentifier(element.name)) continue;
    const propName =
      element.propertyName && ts.isIdentifier(element.propertyName)
        ? element.propertyName.text
        : element.name.text;
    if (propName !== "params" && propName !== "searchParams") continue;
    const sym = checker.getSymbolAtLocation(element.name);
    if (sym) symbols.add(sym);
  }
  return symbols;
}

// The input a throwing zod parse reads: schema.parse(x) reads x, the exported z.parse(schema, x) reads its 2nd argument
function throwingParseInput(node: ts.CallExpression, checker: ts.TypeChecker): ts.Expression | undefined {
  const callee = resolveCallee(node, checker);
  if (callee?.packageName !== "zod" || !THROWING_PARSE_NAMES.has(callee.name)) return undefined;
  return callee.symbol.flags & ts.SymbolFlags.Variable ? node.arguments[1] : node.arguments[0];
}

function unwrapExpression(node: ts.Node): ts.Node {
  let current: ts.Node = node;
  while (true) {
    if (ts.isPropertyAccessExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isElementAccessExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAwaitExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isNonNullExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current) || ts.isSatisfiesExpression(current)) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

// "part" inside a template or `+`, where the expression is only part of the value and a call ends the trace
type TraceMode = "whole" | "part";
// What each symbol the walk entered carries, per mode, each map made on first use; an entry is false while
// the walk is inside it, so a self-referencing initializer ends there
type Visits = Partial<Record<TraceMode, Map<ts.Symbol, boolean>>>;

function expressionOriginatesFromParams(
  expr: ts.Expression,
  checker: ts.TypeChecker,
  paramSymbols: ReadonlySet<ts.Symbol>,
  visits: Visits,
  mode: TraceMode,
): boolean {
  const unwrapped = unwrapExpression(expr);
  const originates = (e: ts.Expression, m: TraceMode): boolean => expressionOriginatesFromParams(e, checker, paramSymbols, visits, m);
  if (ts.isTemplateExpression(unwrapped)) return unwrapped.templateSpans.some((s) => originates(s.expression, "part"));
  if (ts.isBinaryExpression(unwrapped) && unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return originates(unwrapped.left, "part") || originates(unwrapped.right, "part");
  }
  // Either branch of a ternary, `??` or `||` may become the value
  if (ts.isConditionalExpression(unwrapped)) return originates(unwrapped.whenTrue, mode) || originates(unwrapped.whenFalse, mode);
  if (ts.isBinaryExpression(unwrapped) && FALLBACK_OPERATORS.has(unwrapped.operatorToken.kind)) {
    return originates(unwrapped.left, mode) || originates(unwrapped.right, mode);
  }
  // A TS lib call or new passes a page param on through an argument or a method's receiver: Promise.all([params]),
  // Number(params.id), params.id.trim(); the input is checked first, so the callee is resolved only when one carries a param
  if (mode === "whole" && (ts.isCallExpression(unwrapped) || ts.isNewExpression(unwrapped))) {
    const receiver = ts.isCallExpression(unwrapped) && ts.isPropertyAccessExpression(unwrapped.expression) ? [unwrapped.expression.expression] : [];
    const carriesParam = (input: ts.Expression): boolean =>
      ts.isArrayLiteralExpression(input) ? input.elements.some((element) => originates(element, "whole")) : originates(input, "whole");
    return [...receiver, ...(unwrapped.arguments ?? [])].some(carriesParam) && !!resolveCallee(unwrapped, checker)?.lib;
  }
  if (!ts.isIdentifier(unwrapped)) return false;
  const sym = checker.getSymbolAtLocation(unwrapped);
  if (!sym) return false;
  if (paramSymbols.has(sym)) return true;
  const initializer = initializerOf(sym);
  if (!initializer) return false;
  const entered = (visits[mode] ??= new Map());
  const known = entered.get(sym);
  if (known !== undefined) return known;
  entered.set(sym, false);
  const carries = originates(initializer, mode);
  entered.set(sym, carries);
  return carries;
}

// What a local's value comes from: const x = init, or the init a pattern like const { id } = init unpacks;
// a callback parameter's pattern has none, so the climb stops there
function initializerOf(sym: ts.Symbol): ts.Expression | undefined {
  const decl = sym.valueDeclaration;
  const root = decl && ts.isBindingElement(decl) ? ts.walkUpBindingElementsAndPatterns(decl) : decl;
  return root && ts.isVariableDeclaration(root) ? root.initializer : undefined;
}

export default defineRule({
  meta: {
    category: "security",
    description: "No Schema.parse() on Next.js Page params -- use a safe-parse-or-notFound helper",
  },
  check(ctx) {
    const { sourceFile, checker } = ctx;
    for (const stmt of sourceFile.statements) {
      if (!ts.isFunctionDeclaration(stmt) || !stmt.body) continue;
      const isDefaultExport = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (!isDefaultExport) continue;
      if (!isNextJsPageFunction(stmt, checker)) continue;
      const propsParam = stmt.parameters[0];
      if (!propsParam) continue;
      const paramSymbols = collectPageParamSymbols(propsParam, checker);
      if (paramSymbols.size === 0) continue;

      function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
          const arg = throwingParseInput(node, checker);
          if (arg && expressionOriginatesFromParams(arg, checker, paramSymbols, {}, "whole")) {
            ctx.reportAt(
              node,
              "Use a safe-parse helper that returns notFound() instead of Schema.parse() on page params -- .parse() crashes the page on invalid URL input",
              {
                action: "use-safe-parse-or-not-found",
                pattern:
                  "Use safeParse then notFound() on failure",
              },
            );
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(stmt.body);
    }
  },
});
