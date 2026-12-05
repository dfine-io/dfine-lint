// Enforces React patterns that compile but misbehave: components defined inside render,
// unguarded setState in effects, and <button> without a type. Async effect callbacks are no-misused-promises'.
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
function isReactStateSetterCall(call: ts.CallExpression, checker: ts.TypeChecker, stateHooks: ReadonlySet<string>): boolean {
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
function refsAnySymbol(node: ts.Node, symbols: ReadonlySet<ts.Symbol>, checker: ts.TypeChecker): boolean {
  // An identifier has no children; forEachChild stops at the first true
  const scan = (n: ts.Node): boolean => {
    if (!ts.isIdentifier(n)) return ts.forEachChild(n, scan) ?? false;
    const sym = valueSymbolOf(n, checker);
    return !!sym && symbols.has(sym);
  };
  return scan(node);
}

// Check if setState arg is a safe constant (empty array, new expression, boolean/null literal)
function isSafeSetStateArg(arg: ts.Expression): boolean {
  if (ts.isArrayLiteralExpression(arg) && arg.elements.length === 0) return true;
  if (ts.isNewExpression(arg)) return true;
  return arg.kind === ts.SyntaxKind.FalseKeyword
    || arg.kind === ts.SyntaxKind.TrueKeyword
    || arg.kind === ts.SyntaxKind.NullKeyword;
}

// A callback useMemo runs once per dependency change: what it defines keeps its identity across renders
function isMemoCallback(fn: ts.Node, checker: ts.TypeChecker): boolean {
  return ts.isCallExpression(fn.parent) && fn.parent.arguments.some((a) => a === fn) && isReactHook(fn.parent, checker, "useMemo");
}

// The tags a function mounts (<Inner />) by their written name, read once per function; a helper called as row() is none
function mountedTags(scope: ts.Node, cache: Map<ts.Node, Map<string, ts.Identifier[]>>): Map<string, ts.Identifier[]> {
  const cached = cache.get(scope);
  if (cached) return cached;
  const tags = new Map<string, ts.Identifier[]>();
  function scan(n: ts.Node): void {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName)) {
      const named = tags.get(n.tagName.text);
      if (named) named.push(n.tagName);
      else tags.set(n.tagName.text, [n.tagName]);
    }
    ts.forEachChild(n, scan);
  }
  scan(scope);
  cache.set(scope, tags);
  return tags;
}

// The scope mounts the name as a tag of the same symbol; the written name only prefilters, a shadowing Inner is no mount
function isMounted(name: ts.Identifier, scope: ts.Node, checker: ts.TypeChecker, cache: Map<ts.Node, Map<string, ts.Identifier[]>>): boolean {
  const tags = mountedTags(scope, cache).get(name.text);
  if (!tags) return false;
  const symbol = checker.getSymbolAtLocation(name);
  return symbol !== undefined && tags.some((tag) => checker.getSymbolAtLocation(tag) === symbol);
}

// Check if setState call is guarded (safe constant arg or arg references dependency symbols)
function isGuardedSetState(call: ts.CallExpression, depSymbols: ReadonlySet<ts.Symbol>, checker: ts.TypeChecker): boolean {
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

export default defineRule({
  meta: {
    category: "quality",
    description: "React patterns: nested-component, setState-in-effect, use-button-type",
    subChecks: 3,
  },
  check(ctx) {
    // JSX parses only in JSX files; hooks and their effects live in .ts files as well
    const jsx = ctx.sourceFile.languageVariant === ts.LanguageVariant.JSX;
    const stateHooks = ctx.ruleOption.stringSet("stateHooks", STATE_HOOKS);
    const mounted = new Map<ts.Node, Map<string, ts.Identifier[]>>();

    ctx.walk((node) => {
      // no-nested-component: a function mounted as a JSX tag (<Inner />) inside the function that defines it
      if (jsx && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !ctx.isSubCheckDisabled("nested-component")) {
        // Its name: a declaration's own, or what it is bound or assigned to (const Inner = () => <i />)
        const name = ts.getNameOfDeclaration(node);
        // The render it sits in: the nearest enclosing function or method, unless useMemo keeps it
        const parentFn = name && ts.isIdentifier(name) ? ts.findAncestor(node.parent, ts.isFunctionLike) : undefined;
        if (name && ts.isIdentifier(name) && parentFn && isMounted(name, parentFn, ctx.checker, mounted) && !isMemoCallback(parentFn, ctx.checker)) {
          ctx.reportAt(node, "Component defined inside render — extract to module scope to avoid re-mount on every render", { action: "extract-component", pattern: "const Inner = () => <JSX/>; // at module scope", reference: "https://react.dev/reference/rules" }, "nested-component");
        }
      }

      // setState-in-effect: an unguarded setter call that runs while the effect runs
      if (ts.isCallExpression(node) && node.arguments.length > 0 && isReactHook(node, ctx.checker, "useEffect")) {
        const [callback, depsArg] = node.arguments;
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && ts.isBlock(callback.body)) {
          const body = callback.body;
          const isEmptyDeps = depsArg && ts.isArrayLiteralExpression(depsArg) && depsArg.elements.length === 0;

          // Collect dep symbols for prop-sync detection (symbol identity, not name strings)
          const depSymbols = new Set<ts.Symbol>();
          if (depsArg && ts.isArrayLiteralExpression(depsArg)) {
            for (const el of depsArg.elements) {
              // The root of a dependency path: props in [props.user.id], config in [config!.v] (as exhaustive-deps)
              let target: ts.Expression = el;
              while (ts.isPropertyAccessExpression(target) || ts.isNonNullExpression(target)) target = target.expression;
              if (ts.isIdentifier(target)) {
                const sym = ctx.checker.getSymbolAtLocation(target);
                if (sym) depSymbols.add(sym);
              }
            }
          }

          function checkSetState(n: ts.Node): void {
            // A setter in a nested function form, a returned cleanup, object methods and accessors too, runs later
            if (ts.isFunctionLike(n)) return;
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && isReactStateSetterCall(n, ctx.checker, stateHooks)) {
              if (!isEmptyDeps && !isGuardedSetState(n, depSymbols, ctx.checker) && !isBehindCondition(n, body)) {
                ctx.reportAt(n, `Guard ${n.expression.text}() in useEffect with condition or move to event handler`, { action: "guard-setState", pattern: "Add guard condition or move to event handler" });
              }
            }
            ts.forEachChild(n, checkSetState);
          }
          checkSetState(body);
        }
      }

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
