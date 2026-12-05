// Flags child_process exec()/execSync() with a parameter-derived command (command injection).
// exec/execSync spawn a shell, so a tainted command string is injectable; execFile/spawn with an
// argument array are intentionally NOT flagged. Allows static command literals.
// Resolves the callee into Node's child_process module (alias-proof); parameter taint comes from the SDK.
import ts from "typescript";
import { defineRule, resolveCallee, tracesToParameter } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const SHELL_METHODS = new Set(["exec", "execSync"]);
// ===========================================================================

export default defineRule({
  meta: {
    category: "security",
    description:
      "No child_process exec()/execSync() with a parameter-derived command (command injection)",
  },
  check(ctx) {
    const shellMethods = ctx.ruleOption.stringSet("shellMethods", SHELL_METHODS);
    const checker = ctx.checker;

    ctx.walk((node) => {
      if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
      const callee = resolveCallee(node, checker);
      if (!callee || callee.moduleName !== "child_process" || !shellMethods.has(callee.name)) return;
      const cmd = node.arguments[0];
      if (!cmd || !tracesToParameter(cmd, checker)) return;
      ctx.reportAt(
        cmd,
        `Command injection: ${callee.name}() runs a shell with a parameter-derived command — use execFile()/spawn() with an argument array`,
        {
          action: "use-execfile-args",
          pattern: "Use execFile(cmd, [arg1, arg2]) -> no shell string interpolation",
          reference: "https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html",
        },
      );
    });
  },
});
