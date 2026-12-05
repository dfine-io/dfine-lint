// One answer per owner (a checker, a program or a file) and node, so a pure compiler query runs once per node;
// an undefined answer is kept as null, so it is not asked again
export function createNodeCache<O extends object, N extends object, V>(): (owner: O, node: N, compute: () => V | undefined) => V | undefined {
  const caches = new WeakMap<O, WeakMap<N, V | null>>();
  return (owner, node, compute) => {
    let cache = caches.get(owner);
    if (!cache) caches.set(owner, (cache = new WeakMap()));
    const known = cache.get(node);
    if (known !== undefined) return known ?? undefined;
    const value = compute();
    cache.set(node, value ?? null);
    return value;
  };
}
