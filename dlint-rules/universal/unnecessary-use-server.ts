// Flags "use server" files where no export is transitively reachable from a "use client" file.
// Unnecessary "use server" exposes internal functions as public RPC endpoints.
// Import index (importers and client reach) built once per Program → O(N·fileSize) instead of O(S·N·fileSize).
import ts from "typescript";
import { basename } from "node:path";
import { collectValueImports, defineRule, hasDirective, isProjectSourceFile, resolveImportedModule, resolveSymbol } from "@dfine-io-gmbh/dlint";

type ImportIndex = { readonly importers: ReadonlyMap<string, readonly string[]>; readonly clientReach: ReadonlySet<string> };
const indexCache = new WeakMap<ts.Program, ImportIndex>();

// Build "who imports file X" and every file a "use client" file reaches, once per Program.
function buildImportIndex(program: ts.Program): ImportIndex {
  const importers = new Map<string, string[]>();
  const imports = new Map<string, string[]>();
  const clientReach = new Set<string>();
  for (const sf of program.getSourceFiles()) {
    if (!isProjectSourceFile(sf)) continue;
    const isClient = hasDirective(sf, "use client");
    if (isClient) clientReach.add(sf.fileName);
    // A "use server" file reaches the client only as RPC stubs, so its own imports never do
    const targets: string[] | undefined = isClient || !hasDirective(sf, "use server") ? [] : undefined;
    if (targets) imports.set(sf.fileName, targets);
    for (const literal of collectValueImports(program, sf)) {
      const resolved = resolveImportedModule(program, literal)?.resolvedFileName;
      if (!resolved) continue;
      targets?.push(resolved);
      const list = importers.get(resolved) ?? [];
      list.push(sf.fileName);
      importers.set(resolved, list);
    }
  }
  // One walk from every client file at once, so no import cycle can cut a file's answer short;
  // a Set's iterator also visits what is added while it runs
  for (const file of clientReach) for (const target of imports.get(file) ?? []) clientReach.add(target);
  return { importers, clientReach };
}

export default defineRule({
  meta: {
    category: "security",
    description: "Unnecessary use server — no transitive client callers",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use server")) return;
    // The cached reach lookup goes first, so a file a client reaches never resolves its exports
    let index = indexCache.get(ctx.program);
    if (!index) indexCache.set(ctx.program, (index = buildImportIndex(ctx.program)));
    if (index.clientReach.has(ctx.sourceFile.fileName)) return;

    const modSym = ctx.checker.getSymbolAtLocation(ctx.sourceFile);
    if (!modSym) return;
    // An export that can be an action: a function, a variable (a wrapped action too) or `export default <expression>`,
    // through a declaration or a list entry; a type is none
    const hasActionExport = ctx.checker
      .getExportsOfModule(modSym)
      .some((e) => resolveSymbol(ctx.checker, e).declarations?.some((d) => ts.isFunctionDeclaration(d) || ts.isVariableDeclaration(d) || ts.isExportAssignment(d)));
    if (!hasActionExport) return;

    // No client chain: a non-client/non-server importer is an RSC prop-passing violation; else dead directive.
    let rscImporter: string | null = null;
    for (const importer of index.importers.get(ctx.sourceFile.fileName) ?? []) {
      const sf = ctx.program.getSourceFile(importer);
      if (!sf || hasDirective(sf, "use server")) continue;
      rscImporter = basename(importer);
      break;
    }

    const directive = ctx.sourceFile.statements.find(
      (s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression) && s.expression.text === "use server",
    );
    if (!directive) return;
    if (rscImporter) {
      ctx.reportAt(
        directive,
        `Move "use server" import from RSC (${rscImporter}) to "use client" file -- no client caller in chain`,
        {
          action: "fix-import-chain",
          pattern: 'Client Component must import Server Action directly -> move import from RSC to "use client" file',
        },
      );
    } else {
      ctx.reportAt(
        directive,
        `Remove "use server" directive or move functions to utils -- no client callers found`,
        { action: "remove-directive", pattern: 'Remove "use server" or move functions to lib/utils/' },
      );
    }
  },
});
