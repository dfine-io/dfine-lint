// Flags require()/dynamic import() with a parameter-derived module specifier (arbitrary module load).
// Allows static literal specifiers. Parameter taint comes from the SDK; require by its Node Require type.
import ts from "typescript";
import { defineRule, isTypeFromPackage, tracesToParameter } from "@dfine-io-gmbh/dlint";

export default defineRule({
  meta: {
    category: "security",
    description: "No require()/import() with a parameter-derived module specifier",
  },
  check(ctx) {
    const checker = ctx.checker;

    ctx.walk((node) => {
      if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
      const spec = node.arguments[0];
      if (!spec || !tracesToParameter(spec, checker)) return;

      // dynamic import(x)
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        ctx.reportAt(
          spec,
          "Dynamic import() with a parameter-derived specifier — load only from a fixed allowlist",
          { action: "allowlist-import", pattern: "Map untrusted keys to a fixed set of static imports", reference: "https://cheatsheetseries.owasp.org/cheatsheets/Nodejs_Security_Cheat_Sheet.html" },
        );
        return;
      }
      // require(x)
      // require or a createRequire() result: typed NodeJS.Require (NodeRequire in older @types/node)
      const requireType = checker.getTypeAtLocation(node.expression);
      const requireName = requireType.getSymbol()?.name;
      if ((requireName === "Require" || requireName === "NodeRequire") && isTypeFromPackage(requireType, checker, "node")) {
        ctx.reportAt(
          spec,
          "require() with a parameter-derived specifier — load only from a fixed allowlist",
          { action: "allowlist-require", pattern: "Map untrusted keys to a fixed set of static requires", reference: "https://cheatsheetseries.owasp.org/cheatsheets/Nodejs_Security_Cheat_Sheet.html" },
        );
      }
    });
  },
});
