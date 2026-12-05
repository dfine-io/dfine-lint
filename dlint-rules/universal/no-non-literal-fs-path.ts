// Flags fs path APIs called with a parameter-derived path (path-traversal surface).
// Only the documented path-first fs methods are matched; fd-based methods are excluded.
// Allows static path literals. Resolves the callee into Node's fs module (alias-proof); parameter taint
// comes from the SDK.
import ts from "typescript";
import { defineRule, resolveCallee, tracesToParameter } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const FS_PATH_METHODS = new Set([
  "readFile", "readFileSync", "writeFile", "writeFileSync", "appendFile", "appendFileSync",
  "readdir", "readdirSync", "unlink", "unlinkSync", "stat", "statSync", "lstat", "lstatSync",
  "access", "accessSync", "open", "openSync", "createReadStream", "createWriteStream",
  "rm", "rmSync", "rmdir", "rmdirSync", "mkdir", "mkdirSync", "copyFile", "copyFileSync",
  "realpath", "realpathSync", "readlink", "readlinkSync", "truncate", "truncateSync",
]);
// ===========================================================================

export default defineRule({
  meta: {
    category: "security",
    description: "No fs path API with a parameter-derived path (path traversal)",
  },
  check(ctx) {
    const checker = ctx.checker;
    const fsPathMethods = ctx.ruleOption.stringSet("fsPathMethods", FS_PATH_METHODS);

    ctx.walk((node) => {
      if (!ts.isCallExpression(node) || node.arguments.length === 0) return;
      const callee = resolveCallee(node, checker);
      if (!callee || !fsPathMethods.has(callee.name)) return;
      if (callee.moduleName !== "fs" && callee.moduleName !== "fs/promises") return;
      const path = node.arguments[0];
      if (!path || !tracesToParameter(path, checker)) return;
      ctx.reportAt(
        path,
        `Path traversal: ${callee.name}() with a parameter-derived path — resolve within a fixed base dir or validate against an allowlist`,
        {
          action: "validate-path",
          pattern: "Resolve the path and verify it stays within a fixed base directory",
          reference: "https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html",
        },
      );
    });
  },
});
