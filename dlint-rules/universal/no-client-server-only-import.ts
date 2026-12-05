// Flags client-reachable modules that import server-only modules (value, not type-only).
// Walks each "use client" file's value-import closure, stopping at "use server" bridges.
// A chain ending at `import "server-only"` or a server-only package (db/SDK/node-builtin) is a violation.
import ts from "typescript";
import { relative } from "node:path";
import { builtinModules } from "node:module";
import { collectValueImports, defineRule, hasDirective, resolveImportedModule } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
// Deterministic server-only roots — no curated package list:
//   1. The `server-only` marker package (explicit boundary declaration, SSOT).
//   2. `next/headers` / `next/cache` (Next's own server-only APIs).
//   3. Node builtins — derived from Node's own `builtinModules`, the runtime definition itself.
// External SDKs (stripe/@aws-sdk/@clerk-server/@upstash) carry no marker and expose only types,
// so no static tool can auto-detect them — they must sit behind a `server-only`-marked wrapper.
const NEXT_SERVER_APIS = new Set(["server-only", "next/headers", "next/cache"]);
// ===========================================================================

const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((m: string) => `node:${m}`)]);

type ChainResult = readonly string[] | null;
const reachCache = new WeakMap<ts.Program, Map<string, ChainResult>>();
type Walk = { chains: Map<string, ChainResult>; seen: Set<string> }; // chains kept per program, files this walk entered

// A builtin name an installed package resolves (the npm events or buffer polyfill) is that package, not the builtin
function isServerOnlyRoot(specifier: string, resolved: ts.ResolvedModuleFull | undefined, nextServerApis: Set<string>): boolean {
  return nextServerApis.has(specifier) || (NODE_BUILTINS.has(specifier) && resolved === undefined);
}

// DFS: does `filePath` (transitively, via value imports) reach a server-only source?
// Returns the chain of files to it, or null; "use server" stops the walk (RPC bridge), an entered file answers null.
function reachesServerOnly(program: ts.Program, filePath: string, walk: Walk, nextServerApis: Set<string>): ChainResult {
  if (walk.chains.has(filePath)) return walk.chains.get(filePath) ?? null;
  if (walk.seen.has(filePath)) return null;

  const sf = program.getSourceFile(filePath);
  if (!sf || sf.isDeclarationFile || program.isSourceFileFromExternalLibrary(sf) || hasDirective(sf, "use server")) {
    walk.chains.set(filePath, null);
    return null;
  }

  walk.seen.add(filePath);
  for (const literal of collectValueImports(program, sf)) {
    const resolved = resolveImportedModule(program, literal);
    if (isServerOnlyRoot(literal.text, resolved, nextServerApis)) {
      const chain = [filePath];
      walk.chains.set(filePath, chain);
      return chain;
    }
    const target = resolved?.resolvedFileName;
    if (!target) continue;
    const sub = reachesServerOnly(program, target, walk, nextServerApis);
    if (sub) {
      const chain = [filePath, ...sub];
      walk.chains.set(filePath, chain);
      return chain;
    }
  }
  return null;
}

function formatChain(root: string, chain: readonly string[], cwd: string): string {
  return [root, ...chain].map((f) => relative(cwd, f)).join(" → ");
}

export default defineRule({
  meta: {
    category: "architecture",
    description: "Client modules must not reach server-only modules (value imports)",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use client")) return;
    const nextServerApis = ctx.options.nextServerApis ? new Set(ctx.options.nextServerApis as string[]) : NEXT_SERVER_APIS;
    const fromFile = ctx.sourceFile.fileName;
    let chains = reachCache.get(ctx.program);
    if (!chains) reachCache.set(ctx.program, (chains = new Map()));

    for (const literal of collectValueImports(ctx.program, ctx.sourceFile)) {
      const resolved = resolveImportedModule(ctx.program, literal);
      if (isServerOnlyRoot(literal.text, resolved, nextServerApis)) {
        ctx.reportAt(literal.parent, `Client component imports server-only resource "${literal.text}" — move behind a Server Action`, {
          action: "move-behind-server-action",
          pattern: "Call the server resource from a Server Action ('use server'); client invokes the action.",
        });
        continue;
      }
      const target = resolved?.resolvedFileName;
      if (!target) continue;
      // A miss inside a cycle holds only once the whole walk missed, so then every file it entered misses too
      const walk = { chains, seen: new Set<string>() };
      const chain = reachesServerOnly(ctx.program, target, walk, nextServerApis);
      if (!chain) for (const file of walk.seen) chains.set(file, null);
      if (chain) {
        ctx.reportAt(literal.parent, `Client reaches server-only module via: ${formatChain(fromFile, chain, ctx.projectRoot)} — split the module or route through a Server Action`, {
          action: "split-or-bridge",
          pattern: "Move the server-only part behind 'use server' / a server-only sibling; keep the pure part client-safe.",
        });
      }
    }
  },
});
