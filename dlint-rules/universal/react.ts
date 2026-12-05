// Enforces React patterns that compile but misbehave: components defined inside render,
// unguarded setState in effects, async effect callbacks, and <button> without a type.
import ts from "typescript";
import { defineRule, isInConditionalBranch, resolveCallee, valueSymbolOf } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
// The same setter list as exhaustive-deps STABLE_SETTER_HOOKS: keep both in sync
const STATE_HOOKS = new Set(["useState", "useReducer", "useTransition", "useActionState"]);
// ===========================================================================

// A call of react's own hook `name`; React.useEffect and import aliases included
function isReactHook(call: ts.CallExpression, checker: ts.TypeChecker, name: string): boolean {
  const callee = resolveCallee(call, checker);
  return callee?.packageName === "react" && callee.name === name;
}

// TypeChecker: call is a React state setter from useState/useReducer destructuring at index 1
function isReactStateSetterCall(call: ts.CallExpression, checker: ts.TypeChecker, stateHooks: Set<string>): boolean {
  const sym = checker.getSymbolAtLocation(call.expression);
  if (!sym?.valueDeclaration) return false;
  const decl = sym.valueDeclaration;
  // Must be a BindingElement (destructured variable)
  if (!ts.isBindingElement(decl)) return false;
  const pattern = decl.parent;
  if (!ts.isArrayBindingPattern(pattern)) return false;
  // Must be at index 1 (the setter position: [state, setter])
  const index = pattern.elements.indexOf(decl);
  if (index !== 1) return false;
  // Parent must be a VariableDeclaration with a call initializer
  const varDecl = pattern.parent;
  if (!ts.isVariableDeclaration(varDecl) || !varDecl.initializer || !ts.isCallExpression(varDecl.initializer)) return false;
  // The call must be to useState/useReducer from react, React.useState and aliases included
  const callee = resolveCallee(varDecl.initializer, checker);
  return callee?.packageName === "react" && stateHooks.has(callee.name);
}

// Check if any identifier in the node resolves to one of the given symbols
function refsAnySymbol(node: ts.Node, symbols: Set<ts.Symbol>, checker: ts.TypeChecker): boolean {
  let found = false;
  function scan(n: ts.Node): void {
    if (found) return;
    if (ts.isIdentifier(n)) {
      const sym = valueSymbolOf(n, checker);
      if (sym && symbols.has(sym)) found = true;
    }
    ts.forEachChild(n, scan);
  }
  scan(node);
  return found;
}

// Check if setState arg is a safe constant (empty array, new expression, boolean/null literal)
function isSafeSetStateArg(arg: ts.Expression): boolean {
  if (ts.isArrayLiteralExpression(arg) && arg.elements.length === 0) return true;
  if (ts.isNewExpression(arg)) return true;
  return arg.kind === ts.SyntaxKind.FalseKeyword
    || arg.kind === ts.SyntaxKind.TrueKeyword
    || arg.kind === ts.SyntaxKind.NullKeyword;
}

// A function passed straight to a call (.map, .then, useMemo): a callback the call runs, not a render
function isCallArgument(fn: ts.Node): boolean {
  return ts.isCallExpression(fn.parent) && fn.parent.arguments.some((a) => a === fn);
}

// The name a function can be mounted by: a declaration's own, or the variable it is bound to (const Inner = () => <i />)
function mountNameOf(fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression): ts.Identifier | undefined {
  if (ts.isFunctionDeclaration(fn)) return fn.name;
  return ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? fn.parent.name : undefined;
}

// The scope mounts the symbol as a JSX tag (<Inner />); a render helper called as renderRow() never remounts
function isMountedIn(scope: ts.Node, symbol: ts.Symbol, checker: ts.TypeChecker): boolean {
  let found = false;
  function scan(n: ts.Node): void {
    if (found) return;
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName) && checker.getSymbolAtLocation(n.tagName) === symbol) {
      found = true;
      return;
    }
    ts.forEachChild(n, scan);
  }
  scan(scope);
  return found;
}

// JSX in parentheses or in a ternary branch (cond ? <A /> : <B />); a parenthesized number is none
function isJsxResult(expr: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(expr)) return isJsxResult(expr.expression);
  if (ts.isConditionalExpression(expr)) return isJsxResult(expr.whenTrue) || isJsxResult(expr.whenFalse);
  return ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr) || ts.isJsxFragment(expr);
}

// The body yields JSX: a returned element in a block, or an arrow's expression body
function returnsJsx(body: ts.ConciseBody): boolean {
  if (!ts.isBlock(body)) return isJsxResult(body);
  return body.statements.some((s) => ts.isReturnStatement(s) && s.expression !== undefined && isJsxResult(s.expression));
}

// Check if setState call is guarded (safe constant arg or arg references dependency symbols)
function isGuardedSetState(call: ts.CallExpression, depSymbols: Set<ts.Symbol>, checker: ts.TypeChecker): boolean {
  const firstArg = call.arguments[0];
  if (!firstArg) return false;
  if (isSafeSetStateArg(firstArg)) return true;
  return depSymbols.size > 0 && refsAnySymbol(firstArg, depSymbols, checker);
}

// A condition guards the setter: an if/ternary branch, the right side of &&, || or ??, or an earlier `if (...) return;`
function isBehindCondition(call: ts.CallExpression, body: ts.Block): boolean {
  if (isInConditionalBranch(call)) return true;
  const shortCircuit = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken];
  for (let child: ts.Node = call; child.parent !== body && !ts.isFunctionLike(child.parent); child = child.parent) {
    const parent = child.parent;
    if (ts.isBinaryExpression(parent) && parent.right === child && shortCircuit.includes(parent.operatorToken.kind)) return true;
  }
  const exits = (s: ts.Statement): boolean => ts.isReturnStatement(s) || (ts.isBlock(s) && s.statements.some(ts.isReturnStatement));
  return body.statements.some((s) => s.end <= call.getStart() && ts.isIfStatement(s) && exits(s.thenStatement));
}

function hasAbortGuard(
  body: ts.ConciseBody,
  checker: ts.TypeChecker
): boolean {
  let found = false;
  function scan(n: ts.Node): void {
    if (found) return;
    // new AbortController(): the lib's class, however it is spelled locally
    if (ts.isNewExpression(n)) {
      const ctor = resolveCallee(n, checker);
      if (ctor?.lib && ctor.name === "AbortController") { found = true; return; }
    }
    // Structural: let boolean variable (cleanup flag pattern — any name)
    if (
      ts.isVariableDeclaration(n) && n.initializer &&
      (n.initializer.kind === ts.SyntaxKind.TrueKeyword || n.initializer.kind === ts.SyntaxKind.FalseKeyword) &&
      ts.isVariableDeclarationList(n.parent) &&
      !(n.parent.flags & ts.NodeFlags.Const)
    ) {
      found = true; return;
    }
    ts.forEachChild(n, scan);
  }
  scan(body);
  return found;
}

export default defineRule({
  meta: {
    category: "quality",
    description: "React patterns: nested-component, setState-in-effect, race-condition, use-button-type",
    subChecks: 4,
  },
  check(ctx) {
    // Components exist only in JSX files; a nested `return (a + b)` in a .ts file is no component
    if (ctx.sourceFile.languageVariant !== ts.LanguageVariant.JSX) return;

    const stateHooks = ctx.options.stateHooks ? new Set(ctx.options.stateHooks as string[]) : STATE_HOOKS;

    ctx.walk((node) => {
      // no-nested-component: component defined inside render
      if ((ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.body && returnsJsx(node.body)) {
        const name = mountNameOf(node);
        const symbol = name && ctx.checker.getSymbolAtLocation(name);
        // The render it sits in: the nearest enclosing function or method, unless a call runs it (.map, useMemo)
        const parentFn = ts.findAncestor(node.parent, ts.isFunctionLike);
        if (symbol && parentFn && !isCallArgument(parentFn) && !ctx.isSubCheckDisabled("nested-component") && isMountedIn(parentFn, symbol, ctx.checker)) {
          ctx.reportAt(node, "Component defined inside render — extract to module scope to avoid re-mount on every render", { action: "extract-component", pattern: "const Inner = () => <JSX/>; // at module scope", reference: "https://react.dev/reference/rules" }, "nested-component");
        }
      }

      // useEffect checks: shared guard for setState-in-effect + race-condition
      if (ts.isCallExpression(node) && node.arguments.length > 0 && isReactHook(node, ctx.checker, "useEffect")) {
        const [callback, depsArg] = node.arguments;
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
          const isEmptyDeps = depsArg && ts.isArrayLiteralExpression(depsArg) && depsArg.elements.length === 0;

          // Collect dep symbols for prop-sync detection (symbol identity, not name strings)
          const depSymbols = new Set<ts.Symbol>();
          if (depsArg && ts.isArrayLiteralExpression(depsArg)) {
            for (const el of depsArg.elements) {
              // The root of a dependency path: props in [props.user.id]
              let target: ts.Expression = el;
              while (ts.isPropertyAccessExpression(target)) target = target.expression;
              if (ts.isIdentifier(target)) {
                const sym = ctx.checker.getSymbolAtLocation(target);
                if (sym) depSymbols.add(sym);
              }
            }
          }

          if (ts.isBlock(callback.body)) {
            const body = callback.body;
            function checkSetState(n: ts.Node): void {
              // A setter in a nested function form, object methods and accessors too, runs later
              if (ts.isFunctionLike(n)) return;
              if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && isReactStateSetterCall(n, ctx.checker, stateHooks)) {
                if (!isEmptyDeps && !isGuardedSetState(n, depSymbols, ctx.checker) && !isBehindCondition(n, body)) {
                  ctx.reportAt(n, `Guard ${n.expression.text}() in useEffect with condition or move to event handler`, { action: "guard-setState", pattern: "Add guard condition or move to event handler" });
                }
              }
              ts.forEachChild(n, checkSetState);
            }
            for (const stmt of callback.body.statements) {
              if (!ts.isReturnStatement(stmt)) checkSetState(stmt);
            }
          }

          // no-race-condition-setState: an async callback returns a promise, so a returned cleanup never runs
          if ((ts.getCombinedModifierFlags(callback) & ts.ModifierFlags.Async) !== 0 && !hasAbortGuard(callback.body, ctx.checker)) {
            ctx.reportAt(callback, "Run async work in an inner function and return its cleanup -- an async useEffect callback cannot return one", { action: "add-abort-controller", pattern: "useEffect(() => { const ctrl = new AbortController(); load(ctrl.signal); return () => ctrl.abort(); }, deps)" });
          }
        }
      } // close the useEffect checks

      // use-button-type: <button> without type attribute defaults to "submit"
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        ts.isIdentifier(node.tagName) && node.tagName.text === "button"
      ) {
        // A written type attribute, or a spread whose type declares a required `type` (an optional one may be absent)
        const hasType = node.attributes.properties.some((a) => {
          if (ts.isJsxAttribute(a)) return ts.isIdentifier(a.name) && a.name.text === "type";
          const prop = ctx.checker.getTypeAtLocation(a.expression).getProperty("type");
          return prop !== undefined && (prop.flags & ts.SymbolFlags.Optional) === 0;
        });
        if (!hasType) {
          ctx.reportAt(node, '<button> without type — defaults to "submit", add type="button"', { action: "add-button-type", pattern: "<button type=\"button\"> or <button type=\"submit\">" });
        }
      }
    });
  },
});
