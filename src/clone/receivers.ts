import ts from "typescript";

// Symbols of the types a node calls methods on: `db` in db.select(), `store` in store.read()
function receiverSymbols(node: ts.Node, checker: ts.TypeChecker): Set<ts.Symbol> {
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
}

/** True when two code blocks call methods on a common receiver type, or either calls none: clones within one domain */
export function sharesReceiverTypes(a: ts.Node, b: ts.Node, checker: ts.TypeChecker): boolean {
  const symsA = receiverSymbols(a, checker);
  const symsB = receiverSymbols(b, checker);
  if (symsA.size === 0 || symsB.size === 0) return true;
  for (const s of symsA) if (symsB.has(s)) return true;
  return false;
}
