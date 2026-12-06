import ts from "typescript";
import { createNodeCache } from "../helpers/node-cache.js";

// Per checker, since a node outlives a program rebuild and its symbols do not
const receiverCache = createNodeCache<ts.TypeChecker, ts.Node, ReadonlySet<ts.Symbol>>();

// Symbols of the types a node calls methods on: `db` in db.select(), `store` in store.read(); read once per node,
// as a block meets every clone partner it has
function receiverSymbols(node: ts.Node, checker: ts.TypeChecker): ReadonlySet<ts.Symbol> {
  return receiverCache(checker, node, () => {
    const symbols = new Set<ts.Symbol>();
    function scan(n: ts.Node): void {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const sym = checker.getTypeAtLocation(n.expression.expression).getSymbol();
        if (sym) symbols.add(sym);
      }
      ts.forEachChild(n, scan);
    }
    scan(node);
    return symbols;
  }) ?? new Set();
}

/** True when two code blocks call methods on a common receiver type, or either calls none: clones within one domain */
export function sharesReceiverTypes(a: ts.Node, b: ts.Node, checker: ts.TypeChecker): boolean {
  const symsA = receiverSymbols(a, checker);
  const symsB = receiverSymbols(b, checker);
  if (symsA.size === 0 || symsB.size === 0) return true;
  for (const s of symsA) if (symsB.has(s)) return true;
  return false;
}
