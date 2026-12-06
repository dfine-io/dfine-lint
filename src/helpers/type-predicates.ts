import ts from "typescript";

/** True for a generic instance such as `Promise<T>` or `T[]`: an object type whose ObjectFlags hold Reference */
export function isTypeReference(type: ts.Type): type is ts.TypeReference {
  // TypeFlags.Object proves an ObjectType; TypeScript exports no public predicate for either step
  return (type.flags & ts.TypeFlags.Object) !== 0 && ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
}

/** True for an expression that is always null or undefined: `null`, `undefined`, `void 0` or a value typed exactly so */
export function isNullishValue(node: ts.Expression, checker: ts.TypeChecker): boolean {
  if (node.kind === ts.SyntaxKind.NullKeyword) return true;
  // A string, number or regex literal never is; `undefined` parses as an identifier, so its type decides
  return !ts.isLiteralExpression(node) && (checker.getTypeAtLocation(node).flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0;
}
