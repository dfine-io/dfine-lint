// Prevents `any` type from spreading through assignments, returns, and property access.
// Flags variable assignment from any-typed expression, untyped returns, and any-typed calls.
// Exempts catch variables, dynamic imports, and calls on lib or third-party receivers (JSON.parse, Reflect.get).
// Unchecked any propagation silently disables type safety across the entire call chain.
import ts from "typescript";
import { defineRule, isNodeModulesDeclaration, valueSymbolOf } from "@dfine-io-gmbh/dlint";

export default defineRule({
  meta: {
    category: "quality",
    description: "any type propagation through assignments and returns",
  },
  check(ctx) {
    function isAnyType(node: ts.Node): boolean {
      return (
        (ctx.checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0
      );
    }

    function isCatchVariable(node: ts.Node): boolean {
      if (!ts.isIdentifier(node)) return false;
      const symbol = valueSymbolOf(node, ctx.checker);
      if (!symbol?.declarations?.length) return false;
      return symbol.declarations.some((d) => ts.isCatchClause(d.parent));
    }

    function isThirdPartyCall(node: ts.Expression): boolean {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
      const objType = ctx.checker.getTypeAtLocation(node.expression.expression);
      const sym = objType.symbol ?? objType.aliasSymbol;
      // Third-party receivers return any by design; the TS lib (JSON, Reflect) sits under node_modules too
      return !!sym && isNodeModulesDeclaration(sym);
    }

    function report(action: string, message: string, node: ts.Node): void {
      ctx.reportAt(node, message, {
        action,
        pattern: "Add explicit type annotation or use unknown instead of any",
        reference: "https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#any",
      });
    }

    ctx.walk((node) => {
      if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        isAnyType(node.initializer) &&
        !isCatchVariable(node.initializer) &&
        !isThirdPartyCall(node.initializer)
      ) {
        report(
          "any-assignment",
          `Add explicit type annotation -- unsafe any assignment: ${node.initializer.getText(ctx.sourceFile).slice(0, 40)}`,
          node
        );
      }

      if (
        ts.isReturnStatement(node) &&
        node.expression &&
        isAnyType(node.expression) &&
        !isCatchVariable(node.expression)
      ) {
        // Skip: enclosing function has explicit return type annotation (any safely contained)
        const enclosingFunction = ts.findAncestor(node.parent, (n): n is ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration =>
          ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n));
        if (!enclosingFunction?.type) {
          report("any-return", "Add return type annotation -- returning any propagates unsafety", node.expression);
        }
      }

      if (
        ts.isPropertyAccessExpression(node) &&
        isAnyType(node.expression) &&
        !isCatchVariable(node.expression)
      ) {
        report(
          "any-member-access",
          `Add type annotation -- unsafe any member access: ${node.expression.getText(ctx.sourceFile).slice(0, 30)}.${node.name.text}`,
          node
        );
      }

      if (
        ts.isCallExpression(node) &&
        !ts.isPropertyAccessExpression(node.expression) &&
        node.expression.kind !== ts.SyntaxKind.ImportKeyword &&
        isAnyType(node.expression) &&
        !isCatchVariable(node.expression)
      ) {
        report(
          "any-call",
          `Add type annotation -- unsafe any-typed call: ${node.expression.getText(ctx.sourceFile).slice(0, 30)}()`,
          node.expression
        );
      }
    });
  },
});
