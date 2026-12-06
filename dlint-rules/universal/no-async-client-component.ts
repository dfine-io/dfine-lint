// Flags async exported functions in "use client" files.
// React Client Components cannot be async — causes runtime error.
import ts from "typescript";
import { defineRule, hasDirective, returnsReactElement } from "@dfine-io-gmbh/dlint";

function isExported(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
}

function isAsync(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return mods?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
}

export default defineRule({
  meta: {
    category: "quality",
    description: "Client Components cannot be async — causes runtime error",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use client")) return;

    for (const stmt of ctx.sourceFile.statements) {
      // async function Component() { ... }
      if (ts.isFunctionDeclaration(stmt) && isExported(stmt) && isAsync(stmt) && returnsReactElement(stmt, ctx.checker)) {
        ctx.reportAt(
          stmt,
          `Remove async from Client Component '${stmt.name?.text ?? "anonymous"}' -- Client Components cannot be async`,
          { action: "remove-async", pattern: "Remove async or move to Server Component", reference: "https://react.dev/reference/rsc/server-components" },
        );
      }
      // export const Component = async () => { ... }
      if (ts.isVariableStatement(stmt) && isExported(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (
            ts.isIdentifier(decl.name) &&
            decl.initializer &&
            (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) &&
            isAsync(decl.initializer) &&
            returnsReactElement(decl.initializer, ctx.checker)
          ) {
            ctx.reportAt(
              decl,
              `Remove async from Client Component '${decl.name.text}' -- Client Components cannot be async`,
              { action: "remove-async", pattern: "Remove async or move to Server Component", reference: "https://react.dev/reference/rsc/server-components" },
            );
          }
        }
      }
    }
  },
});
