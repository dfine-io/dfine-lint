// Blocks a throwing Zod parse of Next.js page params: invalid URL input must reach notFound(), not a 500.
// The zod call resolves through resolveCallee; tracesToSource follows params as the taint rules follow input.
import ts from "typescript";
import { defineRule, getAllExportedFunctions, resolveCallee, resolveSymbol, tracesToSource } from "@dfine-io-gmbh/dlint";

const THROWING_PARSE_NAMES = new Set(["parse", "parseAsync"]);

// A Next.js page takes its props first, and they hold params or searchParams
function pagePropsParameter(fn: ts.FunctionLikeDeclaration, checker: ts.TypeChecker): ts.ParameterDeclaration | undefined {
  const propsParam = fn.parameters[0];
  if (!propsParam) return undefined;
  const propsType = checker.getTypeAtLocation(propsParam);
  return propsType.getProperty("params") || propsType.getProperty("searchParams") ? propsParam : undefined;
}

// The names the props pattern binds to params or searchParams: function Page({ params, searchParams: query })
function collectPageParamDecls(propsParam: ts.ParameterDeclaration): Set<ts.Declaration> {
  const decls = new Set<ts.Declaration>();
  if (!ts.isObjectBindingPattern(propsParam.name)) return decls;
  for (const element of propsParam.name.elements) {
    if (!ts.isIdentifier(element.name)) continue;
    const propName =
      element.propertyName && ts.isIdentifier(element.propertyName)
        ? element.propertyName.text
        : element.name.text;
    if (propName === "params" || propName === "searchParams") decls.add(element);
  }
  return decls;
}

// The input a throwing zod parse reads: schema.parse(x) reads x, the exported z.parse(schema, x) reads its 2nd argument
function throwingParseInput(node: ts.CallExpression, checker: ts.TypeChecker): ts.Expression | undefined {
  const callee = resolveCallee(node, checker);
  if (callee?.packageName !== "zod" || !THROWING_PARSE_NAMES.has(callee.name)) return undefined;
  return callee.symbol.flags & ts.SymbolFlags.Variable ? node.arguments[1] : node.arguments[0];
}

export default defineRule({
  meta: {
    category: "security",
    description: "No Schema.parse() on Next.js Page params -- use a safe-parse-or-notFound helper",
  },
  check(ctx) {
    const { sourceFile, checker } = ctx;
    // The page is the default export in any form: export default function, export default Page, a default arrow
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    const defaultExport = moduleSymbol && checker.tryGetMemberInModuleExports(ts.InternalSymbolName.Default, moduleSymbol);
    // A file with no default export holds no page, so its export table is never walked
    if (!defaultExport) return;
    const defaultDecls = new Set<ts.Node>(resolveSymbol(checker, defaultExport).declarations);
    for (const fn of getAllExportedFunctions(sourceFile, checker)) {
      if (!fn.body || !defaultDecls.has(fn.node)) continue;
      const propsParam = pagePropsParameter(fn.func, checker);
      if (!propsParam) continue;
      const paramDecls = collectPageParamDecls(propsParam);
      if (paramDecls.size === 0) continue;
      // A callback parameter is no page param, so the trace stops there
      const isPageParam = (decl: ts.Declaration): boolean => paramDecls.has(decl);

      function visit(node: ts.Node): void {
        if (ts.isCallExpression(node)) {
          const arg = throwingParseInput(node, checker);
          if (arg && tracesToSource(arg, checker, isPageParam)) {
            ctx.reportAt(
              node,
              "Use a safe-parse helper that returns notFound() instead of Schema.parse() on page params -- .parse() crashes the page on invalid URL input",
              {
                action: "use-safe-parse-or-not-found",
                pattern:
                  "Use safeParse then notFound() on failure",
              },
            );
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(fn.body);
    }
  },
});
