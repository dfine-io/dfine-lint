// Prevents Server-Side Request Forgery in Server Actions.
// Flags fetch() calls in exported Server Actions whose URL carries a function parameter's value.
// Traces parameter flow through the SDK's tracesToParameter: variables, destructuring, member access, casts,
// templates, +; a lib constructor or conversion built from a parameter (new URL(url), String(url)) counts too.
import ts from "typescript";
import {
  defineRule,
  hasDirective,
  getExportedFunctions,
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
    // A URL a module const or literal builds is no input; one a lib call builds from a parameter still is
    const isUserControlledUrl = (url: ts.Expression): boolean => {
      if (tracesToParameter(url, ctx.checker)) return true;
      if (!ts.isCallExpression(url) && !ts.isNewExpression(url)) return false;
      return !!resolveCallee(url, ctx.checker)?.lib && (url.arguments ?? []).some((arg) => tracesToParameter(arg, ctx.checker));
    };

    function scan(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const [url] = node.arguments;
        // The global fetch (TS lib DOM or @types/node), globalThis.fetch included; a local fetch helper is not it
        const callee = url ? resolveCallee(node, ctx.checker) : undefined;
        if (url && callee?.global && callee.name === "fetch" && isUserControlledUrl(url)) {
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
    // Only exported Server Actions take client input; internal helpers are trusted. Exports sit at the top level,
    // so no exported body nests in another and each node is scanned once
    for (const fn of getExportedFunctions(ctx.sourceFile, ctx.checker)) {
      if (fn.body) scan(fn.body);
    }
  },
});
