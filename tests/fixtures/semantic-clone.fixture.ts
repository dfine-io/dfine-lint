// semantic-clone — type-equivalent signature + 80%+ body similarity across files, minus the pairs syntactic-clone reports.
// The counterparts live in semantic-clone.helper.ts; tests/dlint.config.ts sets minParams 0 so the
// zero-parameter pair reaches the signature check. The rule reports at the file's first statement (@4).
export function transform(x: number): number {
  const step1 = x + 1;
  const step2 = step1 * 2;
  const step3 = step2 - 3;
  return step3;
}

// POSITIVE: same signature, 85% of the body (a bigram set would score it 77% and miss it)
export function priceTotal(amount: number): number { // EXPECT: semantic-clone@4
  const net = amount * 2;
  const tax = net * 3;
  const fee = tax + 4;
  const ship = fee + 5;
  const sum = net + tax + fee + ship;
  const rounded = sum - 1;
  return rounded;
}

// NEGATIVE: a parameter that accepts anything (unknown) proves no shared contract
export function parseScaffold(input: unknown): string {
  const text = String(input);
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const upper = lower.toUpperCase();
  const parts = upper.split(",");
  const first = parts[0] ?? "";
  return first;
}

// POSITIVE: an identical twin under 10 statements; syntactic-clone skips blocks that short, so semantic-clone keeps it
export function joinTags(tags: string[]): string { // EXPECT: semantic-clone@4
  const cleaned = tags.map((t) => t.trim());
  const kept = cleaned.filter((t) => t.length > 0);
  const unique = [...new Set(kept)];
  const sorted = unique.sort();
  return sorted.join(", ");
}

// A later method named like joinTags keeps its own body: joinTags above still pairs with mergeTags
export class TagTools {
  joinTags(tags: string[]): number {
    let n = 0;
    for (const t of tags) n += t.length;
    const half = n / 2;
    const rounded = Math.round(half);
    const doubled = rounded * 2;
    return doubled;
  }
}

// POSITIVE: an identical twin of 10+ statements on another receiver type; syntactic-clone drops it, so semantic-clone keeps it
type OrderStore = { read(id: number): number };
export function sumOrders(store: OrderStore): number { // EXPECT: semantic-clone@4
  const a = store.read(1);
  const b = store.read(2);
  const c = store.read(3);
  const d = store.read(4);
  const e = store.read(5);
  const f = a + b;
  const g = c + d;
  const h = f + g + e;
  const i = h * 2;
  return i - 1;
}

// NEGATIVE: the same kind of twin on a shared receiver type (Map) is syntactic-clone's pair
export function tallyOrders(counts: Map<string, number>): number {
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

// POSITIVE: zero parameters pair; the repeats put it at 90% (a set says 100%, which syntactic-clone
// would claim, while its own measure sees 90%: one measure for both rules leaves no gap)
export function startJob(): string { // EXPECT: semantic-clone@4
  const id = "job";
  const stamp = id + "-1";
  const full = stamp + "-x";
  const tagged = full + "!";
  const marked = tagged + "#";
  const done = marked + "?";
  return done;
}
