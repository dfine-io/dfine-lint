export function tallyInvoices(counts: Map<string, number>): number { // EXPECT: semantic-clone
  const a = counts.get("a") ?? 0;
  const b = counts.get("b") ?? 0;
  const c = counts.get("c") ?? 0;
  const d = counts.get("d") ?? 0;
  const e = counts.get("e") ?? 0;
  const f = a + b;
  const g = c + d;
  const h = f + g + e;
  const i = h * 2;
  return i - 1;
}
