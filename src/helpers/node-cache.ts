// One answer per owner (a checker, a program or a file) and node, or symbol, so a pure compiler query runs once;
// each answer sits in a box, so an undefined one is kept too and the answer keeps compute's own type
type CachedAnswer<V> = { readonly value: V };

export function createNodeCache<O extends object, N extends object, V>(): (owner: O, node: N, compute: () => V) => V {
  const caches = new WeakMap<O, WeakMap<N, CachedAnswer<V>>>();
  return (owner, node, compute) => {
    let cache = caches.get(owner);
    if (!cache) caches.set(owner, (cache = new WeakMap()));
    const known = cache.get(node);
    if (known) return known.value;
    const value = compute();
    cache.set(node, { value });
    return value;
  };
}
