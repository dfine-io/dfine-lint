// Ensures React.cache() wrapped functions have at least 2 callers.
// Single-caller cache provides no deduplication benefit — adds complexity without value.
import ts from "typescript";
import { defineRule, isProjectSourceFile, resolveCallee } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const MIN_CALLERS = 2;
// ===========================================================================

type CallerKey = ts.Declaration | string;

const callerCountsCache = new WeakMap<ts.Program, Map<CallerKey, number>>();

// A symbol's original declaration keys its calls, one node per program; callers pass alias-resolved symbols
function symbolKey(sym: ts.Symbol, fallbackName: string): CallerKey {
  return sym.declarations?.[0] ?? fallbackName;
}

function buildCallerCounts(
  program: ts.Program,
  checker: ts.TypeChecker
): Map<CallerKey, number> {
  const counts = new Map<CallerKey, number>();
  for (const sf of program.getSourceFiles()) {
    if (!isProjectSourceFile(sf)) continue;
    function visit(node: ts.Node): void {
      // A call through a namespace import (q.getUser()) counts like a direct one
      const callee = ts.isCallExpression(node) ? resolveCallee(node, checker) : undefined;
      if (callee) {
        const key = symbolKey(callee.symbol, callee.name);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  return counts;
}

// Counted on the first cache() wrapper of a run, so a project without one never resolves every call
function callerCountsOf(program: ts.Program, checker: ts.TypeChecker): Map<CallerKey, number> {
  let counts = callerCountsCache.get(program);
  if (!counts) callerCountsCache.set(program, (counts = buildCallerCounts(program, checker)));
  return counts;
}

export default defineRule({
  meta: {
    category: "performance",
    description: "React.cache caller count >= 2",
  },
  check(ctx) {
    const minCallers = ctx.ruleOption.number("minCallers", MIN_CALLERS);

    ctx.walk((node) => {
      if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer || !ts.isCallExpression(node.initializer)) return;
      const wrapper = resolveCallee(node.initializer, ctx.checker);
      if (wrapper?.packageName === "react" && wrapper.name === "cache") {
        const fnName = node.name.text;
        const sym = ctx.checker.getSymbolAtLocation(node.name);
        if (!sym) return;
        const key = symbolKey(sym, fnName);
        const count = callerCountsOf(ctx.program, ctx.checker).get(key) ?? 0;
        if (count < minCallers) {
          ctx.reportAt(
            node.name,
            `Remove cache() from ${fnName} -- only ${count} caller(s), need >=${minCallers} for dedup`,
            {
              action: "remove-cache",
              pattern: "Remove cache() wrapper - single-caller functions get no deduplication benefit",
            }
          );
        }
      }
    });
  },
});
