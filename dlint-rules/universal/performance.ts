// Flags performance antipatterns: regex built in loops, blocking fs calls, long method chains,
// array mutation inside .map()/.filter(), delete on collections and barrel imports.
// These patterns cause O(n^2) or worse degradation at scale.
import ts from "typescript";
import { defineRule, extendsLibType, isBuiltinCollection, isInsideLoop, isNodeModulesDeclaration, isTypeOnlyImport, resolveCallee, resolveImportedModule } from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const SYNC_IO = new Set([
  "readFileSync", "writeFileSync", "appendFileSync", "mkdirSync",
  "rmdirSync", "unlinkSync", "renameSync", "copyFileSync",
  "statSync", "existsSync", "accessSync", "readdirSync",
]);
const MAX_CHAIN_DEPTH = 6;
// ===========================================================================

// An inner call of a method chain (a.b() in a.b().c()), whose chain is counted at its outermost call
function isInnerChainCall(call: ts.CallExpression): boolean {
  const access = call.parent;
  return ts.isPropertyAccessExpression(access) && ts.isCallExpression(access.parent) && access.parent.expression === access;
}

export default defineRule({
  meta: {
    category: "performance",
    description: "Regex-in-loop, sync-io, long-chain, array-mutation-in-callback, array-delete, barrel-import",
    subChecks: 6,
  },
  check(ctx) {
    const offLongChain = ctx.isSubCheckDisabled("long-chain");
    const offBarrel = ctx.isSubCheckDisabled("no-barrel-import");
    const syncIo = ctx.ruleOption.stringSet("syncIo", SYNC_IO);
    const maxChainDepth = ctx.ruleOption.number("maxChainDepth", MAX_CHAIN_DEPTH);
    ctx.walk((node) => {
      // regex-in-loop: new RegExp() inside loop, through any alias of the lib's RegExpConstructor
      if (ts.isNewExpression(node) && isInsideLoop(node) &&
          extendsLibType(ctx.checker.getTypeAtLocation(node.expression), ctx.checker, ["RegExpConstructor"])) {
        ctx.reportAt(node, "new RegExp() inside loop — hoist to constant", { action: "hoist-regex", pattern: "const RE = new RegExp(...); for (...) RE.test(...)" });
      }

      // sync-io: readFileSync etc. from Node's fs, imported, aliased or reached as fs.readFileSync
      if (ts.isCallExpression(node)) {
        const callee = resolveCallee(node, ctx.checker);
        if (callee?.moduleName === "fs" && syncIo.has(callee.name)) {
          ctx.reportAt(node, `${callee.name}() blocks event loop — use async variant`, { action: "use-async-io", pattern: "await readFile(path) instead of readFileSync(path)" });
        }
      }

      // long-chain: method chain deeper than maxChainDepth (exempt third-party builder chains), one finding per chain
      if (!offLongChain && ts.isCallExpression(node) && !isInnerChainCall(node)) {
        const methods: ts.MemberName[] = [];
        let current: ts.Node = node;
        while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
          methods.push(current.expression.name);
          current = current.expression.expression;
        }
        const depth = methods.length;
        // Depth first, so the third-party symbol lookups run only on a chain past the cap
        const isThirdPartyMethod = (name: ts.MemberName): boolean => {
          const methodSym = ctx.checker.getSymbolAtLocation(name);
          return !!methodSym && isNodeModulesDeclaration(methodSym);
        };
        if (depth > maxChainDepth && !methods.some(isThirdPartyMethod)) {
          ctx.reportAt(node, `Method chain depth ${depth} — break into variables`, { action: "break-chain", pattern: "const step1 = a.b(); const step2 = step1.c();" }, "long-chain");
        }
      }

      // no-array-mutation-in-callback: .push() inside .map/.filter (exempt .reduce accumulator)
      if (
        ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      ) {
        const method = node.expression.name.text;
        if (method !== "push" && method !== "unshift" && method !== "splice") return;
        // queue.push() on a project class is no array mutation
        const mutatedType = ctx.checker.getTypeAtLocation(node.expression.expression);
        if (!ctx.checker.isArrayType(mutatedType) && !ctx.checker.isTupleType(mutatedType)) return;
        // The function the push runs in; an object method, accessor or nested declaration keeps it
        const fn = ts.findAncestor(node.parent, ts.isFunctionLike);
        if (!fn || (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn))) return;
        const callParent = fn.parent;
        if (ts.isCallExpression(callParent) && ts.isPropertyAccessExpression(callParent.expression)) {
          const cbMethod = callParent.expression.name.text;
          if (cbMethod === "map" || cbMethod === "filter") {
            const cbReceiverType = ctx.checker.getTypeAtLocation(callParent.expression.expression);
            if (ctx.checker.isArrayType(cbReceiverType) || ctx.checker.isTupleType(cbReceiverType)) {
              ctx.reportAt(node, `Array .${method}() inside .${cbMethod}() — use immutable pattern`, { action: "use-immutable", pattern: "Use .reduce() or .flatMap() instead of .push() in callback" });
            }
          }
        }
      }

      // no-array-delete: delete arr[i] creates sparse array
      if (ts.isDeleteExpression(node) && ts.isElementAccessExpression(node.expression)) {
        const targetType = ctx.checker.getTypeAtLocation(node.expression.expression);
        if (isBuiltinCollection(targetType, ctx.checker)) {
          ctx.reportAt(node, "delete on collection creates sparse hole — use .splice() or .delete()", { action: "use-splice", pattern: "arr.splice(i, 1) or set.delete(key)" });
        }
      }

      // no-barrel-import: import resolves to index file (TypeChecker-verified)
      if (
        !offBarrel && ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) &&
        !isTypeOnlyImport(node, ctx.program.getCompilerOptions())
      ) {
        const resolved = resolveImportedModule(ctx.program, node.moduleSpecifier);
        if (!resolved || resolved.isExternalLibraryImport) return;
        const target = ctx.program.getSourceFile(resolved.resolvedFileName);
        // A barrel only re-exports: every statement is `export … from`, whatever the file is called
        const isBarrel = !!target && target.statements.length > 0 &&
          target.statements.every((s) => ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined);
        if (isBarrel) {
          ctx.reportAt(node, "Barrel import — import directly from source file for tree-shaking", { action: "direct-import", pattern: "import { x } from './module' instead of './index'" }, "no-barrel-import");
        }
      }
    });
  },
});
