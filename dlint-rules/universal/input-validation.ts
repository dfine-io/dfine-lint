// An exported Server Action whose params take object data, unknown or any must run zod's safeParse, safeParseAsync,
// validate or validateAsync on them; branded IDs, primitives and lib types holding only those are safe.
import ts from "typescript";
import {
  defineRule,
  hasDirective,
  getAllExportedFunctions,
  isTypeReference,
  resolveCallBody,
  resolveCallee,
  tracesToParameter,
} from "@dfine-io-gmbh/dlint";

// The checks that report a failure instead of throwing; validate() and validateAsync() exist from zod 4.5
const SAFE_PARSE_NAMES = new Set(["safeParse", "safeParseAsync", "validate", "validateAsync"]);
// How many project-helper calls deep an action may hand its input before the check runs
const MAX_HELPER_DEPTH = 3;

// Every primitive kind, template literals (`user-${string}`) and enums included
const PRIMITIVE_FLAGS =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.VoidLike |
  ts.TypeFlags.Null |
  ts.TypeFlags.Never;

function isBrandedType(type: ts.Type): boolean {
  if (!type.isIntersection()) return false;
  return (
    type.types.some(
      (t) => t.flags & (ts.TypeFlags.String | ts.TypeFlags.Number),
    ) && type.types.some((t) => t.flags & ts.TypeFlags.Object)
  );
}

function isLibraryType(type: ts.Type): boolean {
  const sym = type.getSymbol() ?? type.aliasSymbol;
  if (!sym?.declarations?.length) return false;
  return sym.declarations.every((d) => d.getSourceFile().isDeclarationFile);
}

// The types a generic lib type carries: Line in Array<Line>, string and Line in Record<string, Line>
function typeArgumentsOf(type: ts.Type, checker: ts.TypeChecker): readonly ts.Type[] {
  return isTypeReference(type) ? checker.getTypeArguments(type) : (type.aliasTypeArguments ?? []);
}

// An object type whose fields and index signatures are all safe; a lib container's members are no fields
function isObjectWithSafeProperties(
  type: ts.Type,
  checker: ts.TypeChecker,
): boolean {
  if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) || (isTypeReference(type) && isLibraryType(type))) return false;
  const members = [
    ...checker.getPropertiesOfType(type).map((prop) => checker.getTypeOfSymbol(prop)),
    ...checker.getIndexInfosOfType(type).map((info) => info.type),
  ];
  // {} declares nothing and admits any object; a function type carries no data
  if (members.length === 0) return type.getCallSignatures().length > 0;
  return members.every((member) => isLeafSafe(member, checker));
}

// Real params nest lib types a few levels; deeper counts as safe, as every lib type did before,
// so an expanding alias (Deep<T> = T | Deep<T[]>[]), which never meets the same type twice, ends here
const MAX_TYPE_ARGUMENT_DEPTH = 5;

// Recursively check if a type is safe: primitive, branded, or a lib type whose type arguments are safe
function isLeafSafe(type: ts.Type, checker: ts.TypeChecker, path: Set<ts.Type> = new Set(), depth = 0): boolean {
  // A cyclic alias (Json = string | Json[]) meets itself on its own path: safe when its other members are.
  // Only the path counts, so a type the depth cap cut off is judged again where it sits shallower
  if (path.has(type)) return true;
  path.add(type);
  const resolved = checker.getNonNullableType(type);
  // Array<Line> carries the caller's data, Array<string> and Headers do not
  const safe = (resolved.flags & PRIMITIVE_FLAGS) !== 0 || isBrandedType(resolved) || (isLibraryType(resolved)
    ? depth >= MAX_TYPE_ARGUMENT_DEPTH || typeArgumentsOf(resolved, checker).every((t) => isLeafSafe(t, checker, path, depth + 1))
    : resolved.isUnion() && resolved.types.every((t) => isLeafSafe(t, checker, path, depth)));
  path.delete(type);
  return safe;
}

// A param type the caller can fill with its own object data: unknown or any, any member of a union, a generic through
// its constraint, where none is unknown
function isUserData(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) return true;
  if (type.flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(type);
    return constraint === undefined || isUserData(constraint, checker);
  }
  if (type.isUnion()) return type.types.some((t) => isUserData(t, checker));
  if (isLeafSafe(type, checker) || isObjectWithSafeProperties(type, checker)) return false;
  // An object of any shape, the bare object keyword and intersections included
  return (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Intersection)) !== 0;
}

// The input reads a parameter somewhere: the param itself, or an object, a call or a template built from it
function readsParameter(input: ts.Node, checker: ts.TypeChecker): boolean {
  const visit = (n: ts.Node): boolean => (ts.isIdentifier(n) && tracesToParameter(n, checker)) || (ts.forEachChild(n, visit) ?? false);
  return visit(input);
}

// zod's safeParse, whatever the local name or the receiver's shape, on input built from a parameter; a check of a
// constant validates nothing the caller sent
function isZodSafeParseOfParam(node: ts.Node, checker: ts.TypeChecker): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = resolveCallee(node, checker);
  if (callee?.packageName !== "zod" || !SAFE_PARSE_NAMES.has(callee.name)) return false;
  // schema.safeParse(x) reads x, the exported z.safeParse(schema, x) its 2nd argument
  const input = callee.symbol.flags & ts.SymbolFlags.Variable ? node.arguments[1] : node.arguments[0];
  return input !== undefined && readsParameter(input, checker);
}

// The body runs one of those zod checks, itself or up to MAX_HELPER_DEPTH calls deep in project helpers; one level
// at a time, so each helper body is read once per action, at the shallowest depth it is called from
function bodyHasSafeParse(body: ts.ConciseBody, checker: ts.TypeChecker): boolean {
  const seen = new Set<ts.Node>([body]);
  let level: ts.Node[] = [body];
  for (let depth = 0; level.length > 0; depth++) {
    const next: ts.Node[] = [];
    // forEachChild stops at the first true
    const visit = (node: ts.Node): boolean => {
      if (isZodSafeParseOfParam(node, checker)) return true;
      const helper = depth < MAX_HELPER_DEPTH && ts.isCallExpression(node) ? resolveCallBody(checker, node) : null;
      if (helper !== null && !seen.has(helper)) {
        seen.add(helper);
        next.push(helper);
      }
      return ts.forEachChild(node, visit) ?? false;
    };
    if (level.some(visit)) return true;
    level = next;
  }
  return false;
}

export default defineRule({
  meta: {
    category: "security",
    description: "Input validation — Zod safeParse or validate on Server Action params",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use server")) return;

    // A nameless default export is a Server Action as well
    for (const fn of getAllExportedFunctions(ctx.sourceFile, ctx.checker)) {
      if (!fn.body) continue;
      if (!fn.parameters.some((p) => isUserData(ctx.checker.getTypeAtLocation(p), ctx.checker))) continue;
      if (bodyHasSafeParse(fn.body, ctx.checker)) continue;

      ctx.reportAt(
        fn.name ?? fn.node,
        `Add Zod safeParse or validate to ${fn.name?.text ?? "the default export"} -- params are unsanitized`,
        {
          action: "add-validation",
          pattern:
            "Validate params with Schema.safeParse and return on failure",
          reference:
            "https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html",
        },
      );
    }
  },
});
