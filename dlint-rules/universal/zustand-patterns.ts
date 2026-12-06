// Three sub-checks for Zustand store patterns:
// 1. useShallow with single-field object — unnecessary overhead, use direct selector.
// 2. Store read inside useEffect with empty deps — stale value risk, use props instead.
// 3. Multi-field store selector without useShallow — per-field subscription churn.
import ts from "typescript";
import { defineRule, isTypeFromPackage, resolveCallee } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const MULTI_FIELD_MIN = 2;
// ===========================================================================

// A store zustand declares with a callable getState; a Redux store has getState too, so the package decides
function isZustandStoreType(
  identifier: ts.Identifier,
  checker: ts.TypeChecker
): boolean {
  const type = checker.getTypeAtLocation(identifier);
  const getStateProp = type.getProperty("getState");
  if (!getStateProp) return false;
  const gsType = checker.getTypeOfSymbol(getStateProp);
  return gsType.getCallSignatures().length > 0 && isTypeFromPackage(type, checker, "zustand");
}

// What a selector returns: the object of (s) => ({ a: s.a }) without its parentheses
function selectorResult(selector: ts.ArrowFunction | ts.FunctionExpression): ts.Node {
  return ts.isParenthesizedExpression(selector.body) ? selector.body.expression : selector.body;
}

export default defineRule({
  meta: {
    category: "quality",
    description: "Zustand useShallow, store-in-effect, and multi-field-selector patterns",
    subChecks: 3,
  },
  check(ctx) {
    const multiFieldMin = ctx.ruleOption.number("multiFieldMin", MULTI_FIELD_MIN);

    ctx.walk((node) => {
      // All three sub-checks judge a call
      if (!ts.isCallExpression(node)) return;
      const callee = resolveCallee(node, ctx.checker);

      // Sub-check 1: useShallow with single-field selector
      if (callee?.packageName === "zustand" && callee.name === "useShallow") {
        const [arg] = node.arguments;
        if (arg && (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) {
          const obj = selectorResult(arg);
          if (ts.isObjectLiteralExpression(obj) && obj.properties.length === 1) {
            ctx.reportAt(
              node,
              "useShallow with single field — use direct selector instead",
              {
                action: "simplify-selector",
                pattern:
                  "const value = useStore((s) => s.field) — no useShallow needed",
              }
            );
          }
        }
      }

      // Sub-check 2: Store selector inside useEffect with empty/stable deps
      if (callee?.packageName === "react" && callee.name === "useEffect") {
        const [effectBody, depsArg] = node.arguments;
        if (
          depsArg &&
          ts.isArrayLiteralExpression(depsArg) &&
          depsArg.elements.length === 0 &&
          effectBody
        ) {
          if (
            ts.isArrowFunction(effectBody) ||
            ts.isFunctionExpression(effectBody)
          ) {
            // AST-based store READ detection (exclude writes/setters); forEachChild stops at the first true
            const findStoreRead = (n: ts.Node): boolean => {
              // useXxxStore.getState().xxx — only flag reads, not set/cleanup/reset calls
              if (
                ts.isPropertyAccessExpression(n) &&
                n.name.text === "getState" &&
                ts.isIdentifier(n.expression) &&
                isZustandStoreType(n.expression, ctx.checker)
              ) {
                // useXxxStore.getState().actionName() is a write/action, not a read
                const access = n.parent;
                return !(ts.isCallExpression(access) && ts.isPropertyAccessExpression(access.parent) && ts.isCallExpression(access.parent.parent));
              }
              // useXxxStore(selector) — direct hook call reads state
              if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && isZustandStoreType(n.expression, ctx.checker)) return true;
              return ts.forEachChild(n, findStoreRead) ?? false;
            };
            if (findStoreRead(effectBody.body)) {
              ctx.reportAt(
                node,
                "Store read in once-run useEffect — pass as prop instead",
                {
                  action: "pass-as-prop",
                  pattern:
                    "Pass store value as component prop — effects with [] deps won't re-run on store changes",
                }
              );
            }
          }
        }
      }

      // Sub-check 3: Multi-field store selector without useShallow; the store type query runs last
      const [selector] = node.arguments;
      if (
        selector &&
        (ts.isArrowFunction(selector) || ts.isFunctionExpression(selector)) &&
        ts.isIdentifier(node.expression) &&
        !ctx.isSubCheckDisabled("multi-field-selector-without-shallow")
      ) {
        const inner = selectorResult(selector);
        if (
          ts.isObjectLiteralExpression(inner) &&
          inner.properties.length >= multiFieldMin &&
          isZustandStoreType(node.expression, ctx.checker)
        ) {
          ctx.reportAt(
            node.expression,
            `Multi-field store selector without useShallow — wraps ${inner.properties.length} fields causing per-field re-renders`,
            {
              action: "wrap-with-useshallow",
              pattern:
                "Wrap the selector with useShallow to prevent per-field re-renders - useStore(useShallow((s) => ({ a: s.a, b: s.b })))",
            },
            "multi-field-selector-without-shallow",
          );
        }
      }
    });
  },
});
