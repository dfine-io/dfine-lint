// Flags useState anti-patterns that must be encoded as discriminated unions.
// 4 sub-checks, all structural: boolean-with-coupled-ref (setter + ref.current co-written
// in same callback body), multiple-nullable-state, status-plus-nullable (both setters co-written), state-cluster-count.
// TypeChecker + Symbol-Resolution only, no name regexes.
import ts from "typescript";
import {
  defineRule,
  isLibDeclaration,
  isNullableType,
  isWriteTarget,
  resolveCallee,
} from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================

const STATE_CLUSTER_THRESHOLD = 5;

// ===========================================================================

type HookKind = "useState" | "useReducer" | "useRef";

type HookDecl = {
  hookName: HookKind;
  stateType: ts.Type;
  stateName: string;
  node: ts.CallExpression;
  varDecl: ts.VariableDeclaration;
};

function matchHookKind(
  call: ts.CallExpression,
  checker: ts.TypeChecker,
): HookKind | null {
  const callee = resolveCallee(call, checker);
  if (callee?.packageName !== "react") return null;
  const name = callee.name;
  if (name === "useState" || name === "useReducer" || name === "useRef") return name;
  return null;
}

// A function nested in body runs on its own schedule, so the body's own scans skip it
function isNestedFunction(n: ts.Node, body: ts.Node | undefined): boolean {
  return n !== body && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n));
}

function collectHookDecls(
  fn: ts.FunctionLikeDeclaration,
  checker: ts.TypeChecker,
): HookDecl[] {
  const results: HookDecl[] = [];
  function scan(n: ts.Node): void {
    if (isNestedFunction(n, fn.body)) return;
    if (
      ts.isVariableDeclaration(n) &&
      n.initializer &&
      ts.isCallExpression(n.initializer)
    ) {
      const hookName = matchHookKind(n.initializer, checker);
      if (hookName) {
        if (ts.isArrayBindingPattern(n.name)) {
          const el = n.name.elements[0];
          if (el && ts.isBindingElement(el) && ts.isIdentifier(el.name)) {
            results.push({
              hookName,
              stateType: checker.getTypeAtLocation(el.name),
              stateName: el.name.text,
              node: n.initializer,
              varDecl: n,
            });
          }
        } else if (ts.isIdentifier(n.name)) {
          results.push({
            hookName,
            stateType: checker.getTypeAtLocation(n.name),
            stateName: n.name.text,
            node: n.initializer,
            varDecl: n,
          });
        }
      }
    }
    ts.forEachChild(n, scan);
  }
  if (fn.body) scan(fn.body);
  return results;
}

function getSetterSymbol(
  decl: HookDecl,
  checker: ts.TypeChecker,
): ts.Symbol | null {
  if (!ts.isArrayBindingPattern(decl.varDecl.name)) return null;
  const setterEl = decl.varDecl.name.elements[1];
  if (
    !setterEl ||
    !ts.isBindingElement(setterEl) ||
    !ts.isIdentifier(setterEl.name)
  )
    return null;
  return checker.getSymbolAtLocation(setterEl.name) ?? null;
}

function getRefSymbol(
  decl: HookDecl,
  checker: ts.TypeChecker,
): ts.Symbol | null {
  if (!ts.isIdentifier(decl.varDecl.name)) return null;
  return checker.getSymbolAtLocation(decl.varDecl.name) ?? null;
}

function isBooleanType(type: ts.Type): boolean {
  return (type.flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) !== 0;
}

function isDomRef(refDecl: HookDecl): boolean {
  if (refDecl.stateType.isUnion()) {
    return refDecl.stateType.types.some(
      (t) => t.symbol && isLibDeclaration(t.symbol),
    );
  }
  return refDecl.stateType.symbol
    ? isLibDeclaration(refDecl.stateType.symbol)
    : false;
}

function isLiteralStringUnion(type: ts.Type): boolean {
  if (!type.isUnion()) return false;
  return type.types.every((t) => t.isStringLiteral());
}

function hasObjectMember(type: ts.Type): boolean {
  if (!type.isUnion()) return false;
  return type.types.some((t) => Boolean(t.flags & ts.TypeFlags.Object));
}

// True when `hit` holds for a node of body outside its nested functions; forEachChild stops at the first true
function someInOwnBody(body: ts.Node, hit: (n: ts.Node) => boolean): boolean {
  const scan = (n: ts.Node): boolean => !isNestedFunction(n, body) && (hit(n) || (ts.forEachChild(n, scan) ?? false));
  return scan(body);
}

function calledSetterInBody(
  body: ts.Node,
  setters: ReadonlySet<ts.Symbol>,
  checker: ts.TypeChecker,
): boolean {
  return someInOwnBody(body, (n) => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return false;
    const sym = checker.getSymbolAtLocation(n.expression);
    return !!sym && setters.has(sym);
  });
}

function wroteRefCurrentInBody(
  body: ts.Node,
  refs: ReadonlySet<ts.Symbol>,
  checker: ts.TypeChecker,
): boolean {
  return someInOwnBody(body, (n) => {
    if (!ts.isPropertyAccessExpression(n) || n.name.text !== "current" || !ts.isIdentifier(n.expression) || !isWriteTarget(n)) return false;
    const sym = checker.getSymbolAtLocation(n.expression);
    return !!sym && refs.has(sym);
  });
}

// Some callback or nested function writes both sides in one body: the test decides what both sides are
function hasCoupledCallback(
  fnBody: ts.Node,
  writesBoth: (body: ts.Block) => boolean,
): boolean {
  const walk = (n: ts.Node): boolean => {
    const own = (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n)) && n.body && ts.isBlock(n.body) ? n.body : undefined;
    return (own !== undefined && writesBoth(own)) || (ts.forEachChild(n, walk) ?? false);
  };
  return walk(fnBody);
}

export default defineRule({
  meta: {
    category: "quality",
    description:
      "useState anti-patterns that must be discriminated unions: bool+ref, multi-nullable, status+nullable, >=5 useState",
    subChecks: 4,
  },
  check(ctx) {
    const stateClusterThreshold = ctx.ruleOption.number("stateClusterThreshold", STATE_CLUSTER_THRESHOLD);

    ctx.walk((node) => {
      if (
        !ts.isFunctionDeclaration(node) &&
        !ts.isArrowFunction(node) &&
        !ts.isFunctionExpression(node)
      )
        return;

      const decls = collectHookDecls(node, ctx.checker);
      if (decls.length === 0) return;

      const states = decls.filter((d) => d.hookName === "useState");
      const refs = decls.filter((d) => d.hookName === "useRef");

      if (!ctx.isSubCheckDisabled("boolean-with-coupled-ref")) {
        const boolStates = states.filter((d) => isBooleanType(d.stateType));
        const nonDomRefs = refs.filter((r) => !isDomRef(r));
        if (boolStates.length > 0 && nonDomRefs.length > 0) {
          const setterSymbols = new Set<ts.Symbol>();
          for (const bs of boolStates) {
            const s = getSetterSymbol(bs, ctx.checker);
            if (s) setterSymbols.add(s);
          }
          const refSymbols = new Set<ts.Symbol>();
          for (const r of nonDomRefs) {
            const s = getRefSymbol(r, ctx.checker);
            if (s) refSymbols.add(s);
          }
          if (
            setterSymbols.size > 0 &&
            refSymbols.size > 0 &&
            node.body &&
            hasCoupledCallback(
              node.body,
              (body) =>
                calledSetterInBody(body, setterSymbols, ctx.checker) &&
                wroteRefCurrentInBody(body, refSymbols, ctx.checker),
            )
          ) {
            const first = boolStates[0];
            if (first) {
              ctx.reportAt(
                first.node,
                `useState<boolean> '${first.stateName}' + useRef are co-written in same callback -- fold into discriminated union`,
                {
                  action: "use-discriminated-union",
                  pattern:
                    "type State = {phase:'idle'} | {phase:'loading'; id} | {phase:'loaded'; id; data}",
                },
                "boolean-with-coupled-ref",
              );
            }
          }
        }
      }

      if (!ctx.isSubCheckDisabled("multiple-nullable-state")) {
        const nullables = states.filter((d) => isNullableType(d.stateType));
        if (nullables.length >= 2) {
          const first = nullables[0];
          if (first) {
            ctx.reportAt(
              first.node,
              `${nullables.length} nullable useState<T|null> in same scope -- unify into discriminated union`,
              {
                action: "unify-nullable-states",
                pattern:
                  "single useState<{phase:'idle'} | {phase:'loaded'; ...fields}>",
              },
              "multiple-nullable-state",
            );
          }
        }
      }

      if (!ctx.isSubCheckDisabled("status-plus-nullable")) {
        const statusStates = states.filter((d) =>
          isLiteralStringUnion(d.stateType),
        );
        const nullableObjects = states.filter(
          (d) => isNullableType(d.stateType) && hasObjectMember(d.stateType),
        );
        const dataSetters = new Set(
          nullableObjects.flatMap((d) => getSetterSymbol(d, ctx.checker) ?? []),
        );
        if (statusStates.length > 0 && dataSetters.size > 0 && node.body) {
          const fnBody = node.body;
          for (const s of statusStates) {
            // A union that only steers the view (a tab) is never written together with the data
            const statusSetter = getSetterSymbol(s, ctx.checker);
            const coupled = statusSetter && hasCoupledCallback(
              fnBody,
              (body) =>
                calledSetterInBody(body, new Set([statusSetter]), ctx.checker) &&
                calledSetterInBody(body, dataSetters, ctx.checker),
            );
            if (!coupled) continue;
            ctx.reportAt(
              s.node,
              `Status union '${s.stateName}' + nullable data state -- fold data into union variants`,
              {
                action: "fold-into-union",
                pattern:
                  "type State = {status:'idle'} | {status:'loaded'; data: T}",
              },
              "status-plus-nullable",
            );
          }
        }
      }

      if (!ctx.isSubCheckDisabled("state-cluster-count")) {
        if (states.length >= stateClusterThreshold) {
          const first = states[0];
          if (first) {
            ctx.reportAt(
              first.node,
              `${states.length} useState calls in one function -- consider useReducer with discriminated state`,
              {
                action: "use-reducer",
                pattern:
                  "Use useReducer with discriminated state union instead",
                reference: "https://react.dev/reference/react/useReducer",
              },
              "state-cluster-count",
            );
          }
        }
      }
    });
  },
});
