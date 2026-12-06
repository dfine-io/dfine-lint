// Prevents Server-Side Request Forgery in Server Actions.
// Flags fetch() calls in exported Server Actions whose URL carries a function parameter's value.
// Traces parameter flow through the SDK's tracesToParameter: variables, destructuring, member access, casts,
// templates, + and a lib conversion of the whole URL (new URL(url), String(url)).
import ts from "typescript";
import {
  defineRule,
  hasDirective,
  getAllExportedFunctions,
  resolveCallee,
  tracesToParameter,
} from "@dfine-io-gmbh/dlint";

export default defineRule({
  meta: {
    category: "security",
    description: "No fetch() with user-controlled URL in Server Actions",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use server")) return;

    function scan(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const [url] = node.arguments;
        // The global fetch (TS lib DOM or @types/node), globalThis.fetch included; a local fetch helper is not it
        const callee = url ? resolveCallee(node, ctx.checker) : undefined;
        // A URL a module const or literal builds is no input
        if (url && callee?.global && callee.name === "fetch" && tracesToParameter(url, ctx.checker)) {
          ctx.reportAt(
            node,
            "Replace user-controlled URL in fetch() with literal URL or allowlist -- SSRF risk",
            {
              action: "use-literal-url",
              pattern: "Use string literal URL or validate against allowlist",
              reference: "https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html",
            }
          );
        }
      }
      ts.forEachChild(node, scan);
    }
    // Only exported Server Actions take client input, a nameless default export too; internal helpers are trusted.
    // Exports sit at the top level, so no exported body nests in another and each node is scanned once
    for (const fn of getAllExportedFunctions(ctx.sourceFile, ctx.checker)) {
      if (fn.body) scan(fn.body);
    }
  },
});
