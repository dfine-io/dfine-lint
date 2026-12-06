// Flags usage of symbols annotated with @deprecated JSDoc tag.
// Catches call expressions, property accesses, and standalone identifiers; TypeScript's lib counts like any other code.
// Excludes a declaration's own name and self-references within the deprecated declaration itself.
import ts from "typescript";
import { defineRule, resolveSymbol, valueSymbolOf } from "@dfine-io-gmbh/dlint";

const deprecatedCache = new WeakMap<ts.Symbol, string | null>();

export default defineRule({
  meta: {
    category: "quality",
    description: "Usage of @deprecated symbols",
  },
  check(ctx) {
    // The @deprecated note of the symbol a name reads, "" for a bare tag, null when it is not deprecated
    function deprecationNote(node: ts.Identifier): string | null {
      const rawSymbol = valueSymbolOf(node, ctx.checker);
      const symbol = rawSymbol ? resolveSymbol(ctx.checker, rawSymbol) : null;
      if (!symbol) return null;
      const cached = deprecatedCache.get(symbol);
      if (cached !== undefined) return cached;
      // A reference cannot pick an overload: it is deprecated only when every declaration is
      const tags = (symbol.declarations ?? []).map((d) => ts.getJSDocDeprecatedTag(d));
      const tag = tags.length > 0 && tags.every((t) => t !== undefined) ? tags[0] : undefined;
      const result = tag ? (ts.getTextOfJSDocComment(tag.comment) ?? "") : null;
      deprecatedCache.set(symbol, result);
      return result;
    }

    function isInOwnDeclaration(node: ts.Node): boolean {
      const nodeSymbol = ts.isIdentifier(node) ? valueSymbolOf(node, ctx.checker) : ctx.checker.getSymbolAtLocation(node);
      if (!nodeSymbol) return false;
      return ts.findAncestor(node.parent, (parent) =>
        (ts.isFunctionDeclaration(parent) ||
          ts.isMethodDeclaration(parent) ||
          ts.isPropertyDeclaration(parent) ||
          ts.isVariableDeclaration(parent)) &&
        !!parent.name &&
        ts.isIdentifier(parent.name) &&
        ctx.checker.getSymbolAtLocation(parent.name) === nodeSymbol,
      ) !== undefined;
    }

    function reportDeprecated(node: ts.Node, name: string, note: string): void {
      ctx.reportAt(node, `Replace deprecated '${name}'${note ? `: ${note}` : ""}`, {
        action: "replace-deprecated",
        pattern: "Use the recommended replacement from the deprecation notice",
      });
    }

    // A declaration's own name declares the symbol, so it is no use of it
    function isDeclarationName(node: ts.Identifier): boolean {
      return valueSymbolOf(node, ctx.checker)?.declarations?.some((d) => ts.getNameOfDeclaration(d) === node) ?? false;
    }

    function reportIfDeprecated(node: ts.Identifier, name: string): void {
      const note = deprecationNote(node);
      // The deprecation test hits a per-symbol cache; the name and ancestor checks only run for a deprecated hit
      if (note !== null && !isDeclarationName(node) && !isInOwnDeclaration(node)) reportDeprecated(node, name, note);
    }

    ctx.walk((node) => {
      if (ts.isCallExpression(node)) {
        const sig = ctx.checker.getResolvedSignature(node);
        const decl = sig?.getDeclaration();
        if (!decl) return;
        const depTag = ts.getJSDocDeprecatedTag(decl);
        if (!depTag) return;
        const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
        // A call node has no symbol: test the callee, so a deprecated function may call itself
        if (isInOwnDeclaration(callee)) return;
        const name = ts.isIdentifier(callee) || ts.isPrivateIdentifier(callee) ? callee.text : "call";
        reportDeprecated(node, name, ts.getTextOfJSDocComment(depTag.comment) ?? "");
        return;
      }
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        if (ts.isCallExpression(node.parent) && node.parent.expression === node) return;
        reportIfDeprecated(node.name, node.name.text);
      }
      if (
        ts.isIdentifier(node) &&
        // The branches above cover a callee and a member name; an argument or a receiver is checked here
        !(ts.isCallExpression(node.parent) && node.parent.expression === node) &&
        !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
        !ts.isImportSpecifier(node.parent)
      ) {
        reportIfDeprecated(node, node.text);
      }
    });
  },
});
