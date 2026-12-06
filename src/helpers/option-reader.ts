import { inspect } from "node:util";

/** Checked readers for one rule's `ruleOptions` values, one per shape. Each returns the project's value when it
 *  has the reader's shape and the default when the key is unset (undefined or null). Any other value throws
 *  `ruleOptions["<rule>"].<key>: expected …`, which ends the run with a config error. A list or set reader also
 *  takes a Set or a single element, so `"openSync"` stands for `["openSync"]`. */
export type OptionReader = {
  number(key: string, fallback: number): number;
  string(key: string, fallback: string): string;
  strings(key: string, fallback: readonly string[]): readonly string[];
  stringSet(key: string, fallback: ReadonlySet<string>): ReadonlySet<string>;
  numberSet(key: string, fallback: ReadonlySet<number>): ReadonlySet<number>;
  /** Pairs such as route-boundary's allowed [from, to] routes; no single-element shorthand, `["a", "b"]` is ambiguous */
  stringPairs(key: string, fallback: readonly (readonly [string, string])[]): readonly (readonly [string, string])[];
  /** A map of names to string lists, such as effect-cleanup's setup to cleanup methods; each list takes one name too */
  stringLists(key: string, fallback: Readonly<Record<string, readonly string[]>>): Readonly<Record<string, readonly string[]>>;
};

const isUnset = (value: unknown): value is null | undefined => value === undefined || value === null;
const isString = (value: unknown): value is string => typeof value === "string";
// NaN and Infinity are no threshold a project can mean
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isStringPair = (value: unknown): value is readonly [string, string] =>
  Array.isArray(value) && value.length === 2 && value.every(isString);
// Only an object literal maps names to lists; a Map or a class instance has no own entries to read
const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** The readers for one rule's `ruleOptions[ruleId]`; the engine builds them once per rule and run */
export function createOptionReader(ruleId: string, options: Readonly<Record<string, unknown>>): OptionReader {
  const fail = (path: string, expected: string, value: unknown): never => {
    // inspect prints any value, a BigInt, a Set or a cyclic object included, where JSON.stringify throws
    throw new Error(`ruleOptions["${ruleId}"].${path}: expected ${expected}, got ${inspect(value, { breakLength: Infinity })}`);
  };
  // A list, a Set from a TS config, or one element standing for a one-element list
  const listOf = <T>(path: string, value: unknown, isElement: (item: unknown) => item is T, expected: string): T[] => {
    let items: unknown[] = [value];
    if (Array.isArray(value)) items = value;
    else if (value instanceof Set) items = [...value];
    return items.every(isElement) ? items : fail(path, expected, value);
  };
  // A collection reader checks and builds a set key once: the engine reuses the reader for every file of the run
  const once = <T>(read: (key: string, value: unknown) => T) => {
    const known = new Map<string, T>();
    return (key: string, fallback: T): T => {
      const value = options[key];
      if (isUnset(value)) return fallback;
      const cached = known.get(key);
      if (cached !== undefined) return cached;
      const built = read(key, value);
      known.set(key, built);
      return built;
    };
  };
  return {
    number: (key, fallback) => {
      const value = options[key];
      if (isUnset(value)) return fallback;
      return isNumber(value) ? value : fail(key, "a number", value);
    },
    string: (key, fallback) => {
      const value = options[key];
      if (isUnset(value)) return fallback;
      return isString(value) ? value : fail(key, "a string", value);
    },
    strings: once<readonly string[]>((key, value) => listOf(key, value, isString, "a list of strings")),
    stringSet: once<ReadonlySet<string>>((key, value) => new Set(listOf(key, value, isString, "a list of strings"))),
    numberSet: once<ReadonlySet<number>>((key, value) => new Set(listOf(key, value, isNumber, "a list of numbers"))),
    stringPairs: once<readonly (readonly [string, string])[]>((key, value) => {
      const items: unknown[] | undefined = Array.isArray(value) ? value : undefined;
      return items?.every(isStringPair) ? items : fail(key, "a list of [from, to] string pairs", value);
    }),
    stringLists: once<Readonly<Record<string, readonly string[]>>>((key, value) => {
      if (!isPlainObject(value)) return fail(key, "a map of names to string lists", value);
      const lists: Record<string, readonly string[]> = {};
      for (const [name, list] of Object.entries(value)) lists[name] = listOf(`${key}.${name}`, list, isString, "a string or a list of strings");
      return lists;
    }),
  };
}
