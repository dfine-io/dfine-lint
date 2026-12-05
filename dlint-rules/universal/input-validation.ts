// Every exported Server Action with user-constructible object params must call Zod
// safeParse (or safeParseAsync, validate, validateAsync, as method or z.x) before business logic.
// Branded IDs, primitives, and library types (Request, Headers) are not user-constructible.
import ts from "typescript";
import {
  defineRule,
  hasDirective,
  getExportedFunctions,
  isTypeReference,
  resolveCallBody,
  resolveCallee,
} from "@dfine-io-gmbh/dlint";

// The checks that report a failure instead of throwing; validate() and validateAsync() exist from zod 4.5
const SAFE_PARSE_NAMES = new Set(["safeParse", "safeParseAsync", "validate", "validateAsync"]);

const PRIMITIVE_FLAGS =
  ts.TypeFlags.String |
  ts.TypeFlags.Number |
  ts.TypeFlags.Boolean |
  ts.TypeFlags.BigInt |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null |
  ts.TypeFlags.Void |
  ts.TypeFlags.Never |
  ts.TypeFlags.ESSymbol |
  ts.TypeFlags.StringLiteral |
  ts.TypeFlags.NumberLiteral |
  ts.TypeFlags.BooleanLiteral |
  ts.TypeFlags.BigIntLiteral;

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

// Check if an object type's properties are all safe (branded, primitive, library); a lib container's members are no fields
function isObjectWithSafeProperties(
  type: ts.Type,
  checker: ts.TypeChecker,
): boolean {
  if (!(type.flags & ts.TypeFlags.Object) || (isTypeReference(type) && isLibraryType(type))) return false;
  const props = type.getProperties();
  return props.every((prop) => {
    const propType = checker.getTypeOfSymbol(prop);
    return isLeafSafe(propType, checker);
  });
}

// Real params nest lib types a few levels; deeper counts as safe, as every lib type did before,
// so an expanding alias (Deep<T> = T | Deep<T[]>[]), which never meets the same type twice, ends here
const MAX_TYPE_ARGUMENT_DEPTH = 5;

// Recursively check if a type is safe: primitive, branded, or a lib type whose type arguments are safe
function isLeafSafe(type: ts.Type, checker: ts.TypeChecker, seen: Set<ts.Type> = new Set(), depth = 0): boolean {
  // A cyclic alias (Json = string | Json[]) meets itself again: safe when its other members are
  if (seen.has(type)) return true;
  seen.add(type);
  const resolved = checker.getNonNullableType(type);
  if (resolved.flags & PRIMITIVE_FLAGS) return true;
  if (isBrandedType(resolved)) return true;
  // Array<Line> carries the caller's data, Array<string> and Headers do not
  if (isLibraryType(resolved))
    return depth >= MAX_TYPE_ARGUMENT_DEPTH || typeArgumentsOf(resolved, checker).every((t) => isLeafSafe(t, checker, seen, depth + 1));
  if (resolved.isUnion())
    return resolved.types.every((t) => isLeafSafe(t, checker, seen, depth));
  return false;
}

// Does this function have at least one param that is a user-constructible object?
function hasUserConstructibleParam(
  params: readonly ts.ParameterDeclaration[],
  checker: ts.TypeChecker,
): boolean {
  return params.some((p) => {
    const type = checker.getTypeAtLocation(p);
    if (isLeafSafe(type, checker)) return false;
    if (isObjectWithSafeProperties(type, checker)) return false;
    if (type.isUnion()) {
      return type.types.some((t) => {
        if (isLeafSafe(t, checker)) return false;
        if (isObjectWithSafeProperties(t, checker)) return false;
        return true;
      });
    }
    // An object of any shape, the bare object keyword included
    return (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.NonPrimitive)) !== 0;
  });
}

// The callee is zod's safeParse, whatever the local name or the receiver's shape
function isZodSafeParseCall(node: ts.Node, checker: ts.TypeChecker): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = resolveCallee(node, checker);
  return callee?.packageName === "zod" && SAFE_PARSE_NAMES.has(callee.name);
}

// The body runs one of those zod checks, itself or one call deep in a project helper
function bodyHasSafeParse(body: ts.Node, checker: ts.TypeChecker, delegate = true): boolean {
  let found = false;
  function visit(node: ts.Node): void {
    if (found) return;
    const helper = delegate && ts.isCallExpression(node) ? resolveCallBody(checker, node) : null;
    if (isZodSafeParseCall(node, checker) || (helper !== null && bodyHasSafeParse(helper, checker, false))) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return found;
}

export default defineRule({
  meta: {
    category: "security",
    description: "Input validation — Zod safeParse or validate on Server Action params",
  },
  check(ctx) {
    if (!hasDirective(ctx.sourceFile, "use server")) return;

    for (const fn of getExportedFunctions(ctx.sourceFile, ctx.checker)) {
      if (!fn.name || !ts.isIdentifier(fn.name) || !fn.body) continue;
      if (!hasUserConstructibleParam(fn.parameters, ctx.checker)) continue;
      if (bodyHasSafeParse(fn.body, ctx.checker)) continue;

      ctx.reportAt(
        fn.name,
        `Add Zod safeParse or validate to ${fn.name.text} -- params are unsanitized`,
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
