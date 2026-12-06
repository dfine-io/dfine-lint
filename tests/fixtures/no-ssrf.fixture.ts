"use server";
// no-ssrf — fetch() with a parameter-derived URL in an exported Server Action.

// POSITIVE: URL derived from a function parameter
export async function proxy(url: string) {
  return fetch(url); // EXPECT: no-ssrf
}

// POSITIVE: parameter flowed through a local variable
export async function proxyIndirect(target: string) {
  const endpoint = target;
  return fetch(endpoint); // EXPECT: no-ssrf
}

// NEGATIVE: static literal URL
export async function fixed() {
  return fetch("https://api.example.com/data");
}

// POSITIVE: globalThis.fetch is the global fetch
export async function proxyGlobal(url: string) {
  return globalThis.fetch(url); // EXPECT: no-ssrf
}

// POSITIVE: a parameter's property, reached through a local variable
export async function proxyProperty(params: { url: string }) {
  const p = params;
  return fetch(p.url); // EXPECT: no-ssrf
}

// POSITIVE: a parameter through a cast in a local variable
export async function proxyCast(url: unknown) {
  const target = (url as string);
  return fetch(target); // EXPECT: no-ssrf
}

// POSITIVE: a destructured parameter
export async function proxyDestructured({ url }: { url: string }) {
  return fetch(url); // EXPECT: no-ssrf
}

// POSITIVE: a parameter destructured into a local variable
export async function proxyLocalDestructure(opts: { url: string }) {
  const { url } = opts;
  return fetch(url); // EXPECT: no-ssrf
}

// NEGATIVE: a URL built from a module const carries no input
const BASE = "https://api.example.com";
export async function fixedPath() {
  return fetch(BASE + "/data");
}

// POSITIVE: a lib constructor builds the URL from a parameter
export async function proxyUrl(url: string) {
  return fetch(new URL(url)); // EXPECT: no-ssrf
}

// POSITIVE: a whole-value conversion through a local const, behind a cast, nested, and read by property
export async function proxyConverted(url: string) {
  const target = new URL(url);
  await fetch(target); // EXPECT: no-ssrf
  await fetch(String(url) as string); // EXPECT: no-ssrf
  await fetch(new URL(String(url))); // EXPECT: no-ssrf
  return fetch(new URL(url).href); // EXPECT: no-ssrf
}

// POSITIVE: a lib method on the whole value keeps it input
export async function proxyTrimmed(url: string) {
  return fetch(url.trim()); // EXPECT: no-ssrf
}

// POSITIVE: either branch of a ternary, ?? or || may be the parameter
declare const fallbackUrl: string;
export async function proxyFallback(url: string | undefined, flag: boolean) {
  await fetch(flag ? (url ?? fallbackUrl) : fallbackUrl); // EXPECT: no-ssrf
  await fetch(url ?? fallbackUrl); // EXPECT: no-ssrf
  return fetch(url || fallbackUrl); // EXPECT: no-ssrf
}

// NEGATIVE: a project function between the parameter and the sink ends the trace
declare function allowlisted(url: string): string;
export async function proxyAllowlisted(url: string) {
  return fetch(allowlisted(url));
}

// NEGATIVE: a lib call inside the URL ends the trace, the host stays fixed
export async function search(q: string) {
  return fetch("https://api.example.com/search?q=" + encodeURIComponent(q));
}

// POSITIVE: a parameter behind await, an angle-bracket assertion and satisfies
export async function proxyAwaited(url: Promise<unknown>) {
  return fetch((<string>(await url)) satisfies string); // EXPECT: no-ssrf
}

// POSITIVE: a parameter in an array literal a lib method joins
export async function proxyJoined(host: string) {
  return fetch([host, "/api"].join("")); // EXPECT: no-ssrf
}

// NEGATIVE: a local function named fetch is not the global fetch
export async function localFetch(url: string) {
  const fetch = async (u: string) => u;
  return fetch(url);
}

// POSITIVE: a nameless default export is a Server Action as well
export default async (host: string) => fetch(host); // EXPECT: no-ssrf
