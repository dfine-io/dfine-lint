// Enforces React patterns that compile but misbehave: components defined inside render,
// unguarded setState in effects, and <button> without a type. Async effect callbacks are no-misused-promises'.
import ts from "typescript";
import { defineRule, isInConditionalBranch, isTypeFromPackage, resolveCallee, returnsReactElement, valueSymbolOf } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
// The same setter list as exhaustive-deps STABLE_SETTER_HOOKS: keep both in sync
const STATE_HOOKS = new Set(["useState", "useReducer", "useTransition", "useActionState"]);
// ===========================================================================

// React's component types: a prop typed with one mounts the component it is given (component={Inner})
const REACT_COMPONENT_TYPES = new Set(["ComponentType", "ElementType", "FunctionComponent", "FC", "ComponentClass", "JSXElementConstructor"]);

// A call of react's own function `name`; React.useEffect and import aliases included
function isReactCall(call: ts.CallExpression, checker: ts.TypeChecker, name: string): boolean {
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

// A variable and the property names read below it, through non-null assertions: props.user.id in [props.user.id]
type ReadPath = { readonly root: ts.Symbol; readonly names: readonly string[] };

function readPathOf(expr: ts.Expression, checker: ts.TypeChecker): ReadPath | undefined {
  const names: string[] = [];
  let target = expr;
  while (ts.isPropertyAccessExpression(target) || ts.isNonNullExpression(target) || ts.isParenthesizedExpression(target)) {
    if (ts.isPropertyAccessExpression(target)) names.unshift(target.name.text);
    target = target.expression;
  }
  const root = ts.isIdentifier(target) ? valueSymbolOf(target, checker) : undefined;
  return root ? { root, names } : undefined;
}

// The node reads a dependency: a whole read chain lies on a dependency's path, above or below it, so props.user.id
// syncs [props.user.id] and props.other does not
function readsDependency(node: ts.Node, deps: readonly ReadPath[], checker: ts.TypeChecker): boolean {
  const onPath = (read: ReadPath, dep: ReadPath): boolean =>
    read.root === dep.root && read.names.every((name, i) => i >= dep.names.length || dep.names[i] === name);
  // forEachChild stops at the first true; a property name is part of the chain it ends, never a read of its own
  const scan = (n: ts.Node): boolean => {
    if (!ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) return ts.forEachChild(n, scan) ?? false;
    let chain: ts.Expression = n;
    while ((ts.isPropertyAccessExpression(chain.parent) && chain.parent.expression === chain) || ts.isNonNullExpression(chain.parent) ||
      ts.isParenthesizedExpression(chain.parent)) chain = chain.parent;
    const read = readPathOf(chain, checker);
    return !!read && deps.some((dep) => onPath(read, dep));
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
  return ts.isCallExpression(fn.parent) && fn.parent.arguments.some((a) => a === fn) && isReactCall(fn.parent, checker, "useMemo");
}

// A name React may mount, by its written form: a tag (<Inner />), a prop's identifier value (component={Inner}) or
// the first argument of a call written createElement; a helper called as row() is none
function mountCandidate(n: ts.Node): ts.Identifier | undefined {
  if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ts.isIdentifier(n.tagName)) return n.tagName;
  if (ts.isJsxExpression(n) && n.expression && ts.isIdentifier(n.expression) && ts.isJsxAttribute(n.parent)) return n.expression;
  if (!ts.isCallExpression(n)) return undefined;
  const callee = n.expression;
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  const [first] = n.arguments;
  return name === "createElement" && first && ts.isIdentifier(first) ? first : undefined;
}

// The candidates a function holds by written name, read once per function with no checker query
function mountCandidates(scope: ts.Node, cache: Map<ts.Node, Map<string, ts.Identifier[]>>): Map<string, ts.Identifier[]> {
  const cached = cache.get(scope);
  if (cached) return cached;
  const candidates = new Map<string, ts.Identifier[]>();
  function scan(n: ts.Node): void {
    const candidate = mountCandidate(n);
    if (candidate) {
      const named = candidates.get(candidate.text);
      if (named) named.push(candidate);
      else candidates.set(candidate.text, [candidate]);
    }
    ts.forEachChild(n, scan);
  }
  scan(scope);
  cache.set(scope, candidates);
  return candidates;
}

function isReactComponentType(type: ts.Type, checker: ts.TypeChecker): boolean {
  const sym = type.aliasSymbol ?? type.getSymbol();
  return !!sym && REACT_COMPONENT_TYPES.has(sym.name) && isTypeFromPackage(type, checker, "react");
}

// React mounts the candidate: a tag always, a createElement argument when react's own createElement takes it, and a
// prop value when the prop is typed as a component type
function isReactMount(candidate: ts.Identifier, checker: ts.TypeChecker): boolean {
  const parent = candidate.parent;
  if (ts.isCallExpression(parent)) return isReactCall(parent, checker, "createElement");
  if (!ts.isJsxExpression(parent)) return true;
  const type = checker.getContextualType(candidate);
  const parts = type?.isUnion() && !type.aliasSymbol ? type.types : type ? [type] : [];
  return parts.some((t) => isReactComponentType(t, checker));
}

// The scope mounts the name with the same symbol; the written name prefilters, so the checker confirms only a
// candidate named like the function, and a shadowing Inner is no mount
function isMounted(name: ts.Identifier, scope: ts.Node, checker: ts.TypeChecker, cache: Map<ts.Node, Map<string, ts.Identifier[]>>): boolean {
  const candidates = mountCandidates(scope, cache).get(name.text);
  if (!candidates) return false;
  const symbol = checker.getSymbolAtLocation(name);
  return symbol !== undefined && candidates.some((c) => checker.getSymbolAtLocation(c) === symbol && isReactMount(c, checker));
}

// A guarded setState call: a safe constant argument, or one that reads a dependency
function isGuardedSetState(call: ts.CallExpression, deps: readonly ReadPath[], checker: ts.TypeChecker): boolean {
  const firstArg = call.arguments[0];
  if (!firstArg) return false;
  if (isSafeSetStateArg(firstArg)) return true;
  return deps.length > 0 && readsDependency(firstArg, deps, checker);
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
      // no-nested-component: a function mounted (<Inner />, component={Inner}) inside the render that defines it
      if (jsx && (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && !ctx.isSubCheckDisabled("nested-component")) {
        // Its name: a declaration's own, or what it is bound or assigned to (const Inner = () => <i />)
        const name = ts.getNameOfDeclaration(node);
        // The render it sits in: the nearest enclosing function that returns an element, unless useMemo keeps it; a
        // factory returning a component defines it once
        const parentFn = name && ts.isIdentifier(name) ? ts.findAncestor(node.parent, ts.isFunctionLike) : undefined;
        if (name && ts.isIdentifier(name) && parentFn && isMounted(name, parentFn, ctx.checker, mounted) &&
            !isMemoCallback(parentFn, ctx.checker) && returnsReactElement(parentFn, ctx.checker)) {
          ctx.reportAt(node, "Component defined inside render — extract to module scope to avoid re-mount on every render", { action: "extract-component", pattern: "const Inner = () => <JSX/>; // at module scope", reference: "https://react.dev/reference/rules" }, "nested-component");
        }
      }

      // setState-in-effect: an unguarded setter call that runs while the effect runs
      if (ts.isCallExpression(node) && node.arguments.length > 0 && isReactCall(node, ctx.checker, "useEffect")) {
        const [callback, depsArg] = node.arguments;
        if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) && ts.isBlock(callback.body)) {
          const body = callback.body;
          const isEmptyDeps = depsArg && ts.isArrayLiteralExpression(depsArg) && depsArg.elements.length === 0;

          // The dependency paths a setter may sync from, by symbol identity, never by name
          const deps = depsArg && ts.isArrayLiteralExpression(depsArg)
            ? depsArg.elements.flatMap((el) => readPathOf(el, ctx.checker) ?? [])
            : [];

          function checkSetState(n: ts.Node): void {
            // A setter in a nested function form, a returned cleanup, object methods and accessors too, runs later
            if (ts.isFunctionLike(n)) return;
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && isReactStateSetterCall(n, ctx.checker, stateHooks)) {
              if (!isEmptyDeps && !isGuardedSetState(n, deps, ctx.checker) && !isBehindCondition(n, body)) {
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
