import ts from "typescript";
import { defineExtractor } from "../helpers/define-extractor.js";
import { hasDirective, getExportedFunctions } from "../core/program.js";
import { unwrapPromiseType } from "../helpers/ast.js";
import { FUNCTION_TAGS_EXTRACTOR_ID } from "../core/constants.js";
import type { FunctionTag } from "../extractor-types.js";

function collectCallNames(body: ts.Node): Set<string> {
  const names = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression)) names.add(node.expression.text);
      if (ts.isPropertyAccessExpression(node.expression)) names.add(node.expression.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return names;
}

// Past these, or with a repeated group, a regex tag's backtracking can stall the run; within them its
// cost stays polynomial in the call name's length
const MAX_TAG_QUANTIFIERS = 2;
const MAX_TAG_ALTERNATIVES = 8;

// The compiled regex of each regex tag, once per run; a plain tag has none
const tagRegexes = new Map<string, RegExp>();

// Compiles every regex tag, one starting with ^ or ending with $, and stops the run on one it refuses
function compileRegexTags(tags: readonly string[]): void {
  for (const tag of tags) {
    if ((!tag.startsWith("^") && !tag.endsWith("$")) || tagRegexes.has(tag)) continue;
    // An escaped character is a literal and a {n,m} quantifier one { token, so a literal } still counts before a *;
    // a ? after ( names a group kind and one after a quantifier makes it lazy, so neither counts
    const bare = tag.replace(/\\./g, "x").replace(/\{\d+(?:,\d*)?\}/g, "{");
    const quantifiers = bare.match(/(?<![(*+?{])[*+?{]/g)?.length ?? 0;
    const alternatives = bare.match(/\|/g)?.length ?? 0;
    if (/\)[*+{]/.test(bare) || quantifiers > MAX_TAG_QUANTIFIERS || alternatives > MAX_TAG_ALTERNATIVES) {
      throw new Error(
        `tags: "${tag}" repeats a group or holds more than ${MAX_TAG_QUANTIFIERS} quantifiers (* + ? {) or ` +
          `${MAX_TAG_ALTERNATIVES} alternatives (|), so it could stall the run`,
      );
    }
    try {
      tagRegexes.set(tag, new RegExp(tag));
    } catch (err) {
      throw new Error(`tags: "${tag}" is no valid regex: ${err instanceof Error ? err.message : String(err)}`, {
        cause: err,
      });
    }
  }
}

function matchTags(callNames: Set<string>, tags: readonly string[]): string[] {
  const matched: string[] = [];
  for (const tag of tags) {
    const regex = tagRegexes.get(tag);
    if (!regex) {
      if (callNames.has(tag)) matched.push(tag);
      continue;
    }
    for (const name of callNames) {
      if (regex.test(name)) {
        matched.push(tag);
        break;
      }
    }
  }
  return matched;
}

export default defineExtractor<FunctionTag>({
  id: FUNCTION_TAGS_EXTRACTOR_ID,
  name: "Function Tag Extractor",
  extract(ctx) {
    // Before the directive check, so a refused tag stops the run even when no file is tagged
    compileRegexTags(ctx.tags);
    if (!ctx.directive || !hasDirective(ctx.sourceFile, ctx.directive)) return [];
    if (ctx.tags.length === 0) return [];
    const allExports = getExportedFunctions(ctx.sourceFile, ctx.checker);
    const allNames = new Set(allExports.map((fn) => fn.name.text));
    const results: FunctionTag[] = [];
    for (const fn of allExports) {
      if (!fn.body || !ts.isBlock(fn.body)) continue;
      const sig = ctx.checker.getSignatureFromDeclaration(fn.func);
      const returnType = sig
        ? ctx.checker.typeToString(unwrapPromiseType(ctx.checker.getReturnTypeOfSignature(sig), ctx.checker))
        : "unknown";
      const callNames = collectCallNames(fn.body);
      results.push({
        functionName: fn.name.text,
        filePath: ctx.sourceFile.fileName,
        tags: matchTags(callNames, ctx.tags),
        returnType,
        callsExports: [...callNames].filter((n) => allNames.has(n) && n !== fn.name.text),
      });
    }
    return results;
  },
});
