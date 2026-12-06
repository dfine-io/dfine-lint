// Counterparts for semantic-clone.fixture.ts: each body shares 85% or more of its tokens with its twin.
export function priceGross(amount: number): number {
  const net = amount * 2;
  const tax = net * 3;
  const fee = tax + 4;
  const ship = fee + 5;
  const sum = net + tax + fee + ship;
  return sum - 1;
}

export function readScaffold(input: unknown): string {
  const text = String(input);
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  const upper = lower.toUpperCase();
  const parts = upper.split(";");
  return parts[0] ?? "";
}

export function mergeTags(tags: string[]): string {
  const cleaned = tags.map((t) => t.trim());
  const kept = cleaned.filter((t) => t.length > 0);
  const unique = [...new Set(kept)];
  const sorted = unique.sort();
  return sorted.join(", ");
}

type InvoiceStore = { read(id: number): number };
export function sumInvoices(store: InvoiceStore): number {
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

export function tallyInvoices(counts: Map<string, number>): number {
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

export function stopJob(): string {
  const id = "job";
  const stamp = id + "-1";
  const full = stamp + "-x";
  const tagged = full + "!";
  const marked = tagged + "#";
  return marked + "?";
}
