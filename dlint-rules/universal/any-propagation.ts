// Flags any spreading via assignments, untyped returns (arrow bodies too), member access and calls; catch
// variables, import() and lib receivers are exempt, and a returned member access on any is reported once.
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
      return valueSymbolOf(node, ctx.checker)?.declarations?.some((d) => ts.isCatchClause(d.parent)) ?? false;
    }

    function isThirdPartyCall(node: ts.Expression): boolean {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
      const objType = ctx.checker.getTypeAtLocation(node.expression.expression);
      const sym = objType.symbol ?? objType.aliasSymbol;
      // Third-party receivers return any by design; the TS lib (JSON, Reflect) sits under node_modules too
      return !!sym && isNodeModulesDeclaration(sym);
    }

    // A member access on any is reported as any-member-access, so its return is not reported again
    function isAnyMemberAccess(e: ts.Expression): boolean {
      return ts.isPropertyAccessExpression(e) && isAnyType(e.expression) && !isCatchVariable(e.expression);
    }

    // The expression a node returns: a return statement's, or the expression body of an arrow
    function returnedExpression(node: ts.Node): ts.Expression | undefined {
      if (ts.isReturnStatement(node)) return node.expression;
      if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return node.body;
      return undefined;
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

      const returned = returnedExpression(node);
      if (returned && isAnyType(returned) && !isCatchVariable(returned) && !isAnyMemberAccess(returned)) {
        // Skip: an explicit return type contains the any
        const fn = ts.isArrowFunction(node) ? node : ts.findAncestor(node.parent, ts.isFunctionLike);
        if (!fn?.type) report("any-return", "Add return type annotation -- returning any propagates unsafety", returned);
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
