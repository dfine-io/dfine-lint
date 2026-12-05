// Flags RegExp built from a parameter-derived pattern (ReDoS / regex-injection surface).
// Allows static literal patterns and /regex/ literals.
// Parameter taint comes from the SDK; identifies RegExp by its lib constructor type.
import ts from "typescript";
import { defineRule, extendsLibType, tracesToParameter } from "@dfine-io-gmbh/dlint";

export default defineRule({
  meta: {
    category: "security",
    description: "No RegExp built from a parameter-derived pattern (ReDoS risk)",
  },
  check(ctx) {
    const checker = ctx.checker;

    ctx.walk((node) => {
      // new RegExp(x) or RegExp(x)
      if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return;
      const args = node.arguments;
      if (!args || args.length === 0) return;
      const pattern = args[0];
      if (!pattern || !tracesToParameter(pattern, checker)) return;
      // RegExp, globalThis.RegExp or const R = RegExp: anything typed as the lib's RegExpConstructor; a local RegExp is not
      if (!extendsLibType(checker.getTypeAtLocation(node.expression), checker, ["RegExpConstructor"])) return;
      ctx.reportAt(
        pattern,
        "RegExp built from a parameter-derived pattern -- use a static literal or escape untrusted input (ReDoS risk)",
        {
          action: "use-static-regex",
          pattern: "Use a literal /regex/ or escape untrusted input before new RegExp()",
          reference: "https://owasp.org/www-community/attacks/Regular_expression_Denial_of_Service_-_ReDoS",
        },
      );
    });
  },
});
