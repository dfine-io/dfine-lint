// Flags async exported functions in "use client" files.
// React Client Components cannot be async — causes runtime error.
import ts from "typescript";
import { defineRule, getAllExportedFunctions, hasDirective, returnsReactElement } from "@dfine-io-gmbh/dlint";

export default defineRule({
  meta: {
    category: "quality",
    description: "Client Components cannot be async — causes runtime error",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use client")) return;

    // Every export form counts: a declaration, `export { Page }`, `export default Page` and a nameless default
    for (const fn of getAllExportedFunctions(ctx.sourceFile, ctx.checker)) {
      if ((ts.getCombinedModifierFlags(fn.func) & ts.ModifierFlags.Async) === 0 || !returnsReactElement(fn.func, ctx.checker)) continue;
      ctx.reportAt(
        fn.node,
        `Remove async from Client Component '${fn.name?.text ?? "the default export"}' -- Client Components cannot be async`,
        { action: "remove-async", pattern: "Remove async or move to Server Component", reference: "https://react.dev/reference/rsc/server-components" },
      );
    }
  },
});
