// Detects functions with type-equivalent signatures and similar bodies across files.
// Type comparison via isTypeAssignableTo — no string losiness, branded types distinguished.
// Severity: warning — structural hints for consolidation, not build-breakers.
import ts from "typescript";
import { posix } from "node:path";
import {
  defineRule,
  getExportedFunctions,
  isProjectSourceFile,
  sharesReceiverTypes,
  tokenizeFile,
  tokenBagSimilarity,
  type TokenizedBlock,
} from "@dfine-io-gmbh/dlint";

// ===========================================================================
// CONFIG - tune for your project; the rule logic below stays generic
// ===========================================================================
const MIN_SEMANTIC_SIMILARITY = 0.80;
// syntactic-clone owns pairs at its minCloneSimilarity and minStatements within its fixed route distance 2; keep in step
const MIN_SYNTACTIC_THRESHOLD = 0.92;
const MIN_SYNTACTIC_STATEMENTS = 10;
const SYNTACTIC_ROUTE_DISTANCE = 2;
const MIN_PARAMS = 1;
// tokenizeFile yields blocks of 5+ statements only, so a lower value has no effect
const MIN_STATEMENTS = 5;
const MIN_LENGTH_RATIO = 0.4;
const MIN_ROUTE_DISTANCE = 2;
// ===========================================================================

type FnEntry = {
  readonly paramTypes: readonly ts.Type[];
  readonly returnType: ts.Type;
  readonly block: TokenizedBlock;
  // The file's directory segments, split once per file since the route test runs per pair
  readonly dirs: readonly string[];
};

type SemanticLimits = {
  readonly minSemanticSimilarity: number;
  readonly minSyntacticThreshold: number;
  readonly minSyntacticStatements: number;
  readonly minParams: number;
  readonly minStatements: number;
  readonly minLengthRatio: number;
  readonly minRouteDistance: number;
};

type SemanticPair = {
  readonly aFile: string;
  readonly aName: string;
  readonly bFile: string;
  readonly bName: string;
  readonly similarity: number;
};

function areDifferentRoutes(dirA: readonly string[], dirB: readonly string[], minRouteDistance: number): boolean {
  let shared = 0;
  const minLen = Math.min(dirA.length, dirB.length);
  for (let i = 0; i < minLen; i++) {
    if (dirA[i] !== dirB[i]) break;
    shared++;
  }
  return dirA.length - shared >= minRouteDistance && dirB.length - shared >= minRouteDistance;
}

// A parameter that accepts anything (unknown, any, object, {} or only optional members) proves no shared contract
function isVacuousParam(type: ts.Type, checker: ts.TypeChecker): boolean {
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) return true;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return false;
  if (!type.getProperties().every((p) => p.flags & ts.SymbolFlags.Optional)) return false;
  return checker.getIndexInfosOfType(type).every((info) => !!(info.type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)));
}

function signaturesMatch(a: FnEntry, b: FnEntry, checker: ts.TypeChecker): boolean {
  if (a.paramTypes.length !== b.paramTypes.length) return false;
  const vacuous = (t: ts.Type): boolean => isVacuousParam(t, checker);
  // Zero parameters prove nothing either way; only a non-empty all-vacuous list rejects the pair
  if (a.paramTypes.length > 0 && a.paramTypes.every(vacuous) && b.paramTypes.every(vacuous)) return false;
  for (let i = 0; i < a.paramTypes.length; i++) {
    const pa = a.paramTypes[i];
    const pb = b.paramTypes[i];
    if (!pa || !pb) return false;
    if (!checker.isTypeAssignableTo(pa, pb) ||
        !checker.isTypeAssignableTo(pb, pa)) return false;
  }
  return checker.isTypeAssignableTo(a.returnType, b.returnType) &&
         checker.isTypeAssignableTo(b.returnType, a.returnType);
}

const semanticPairsCache = new WeakMap<ts.Program, SemanticPair[]>();

function buildSemanticMap(program: ts.Program, checker: ts.TypeChecker, limits: SemanticLimits): SemanticPair[] {
  const { minSemanticSimilarity, minSyntacticThreshold, minSyntacticStatements, minParams, minStatements, minLengthRatio, minRouteDistance } = limits;
  const entries: FnEntry[] = [];

  for (const sf of program.getSourceFiles()) {
    if (!isProjectSourceFile(sf)) continue;
    // Keyed by the function node, so a method named like an export never stands in for its body
    const blocks = new Map<ts.Node, TokenizedBlock>();
    for (const block of tokenizeFile(sf)) if (block.stmtCount >= minStatements) blocks.set(block.node, block);
    // A file without a block at minStatements holds no candidate, so its export table is never read
    if (blocks.size === 0) continue;
    const dirs = sf.fileName.split("/").slice(0, -1);

    for (const fn of getExportedFunctions(sf, checker)) {
      const block = blocks.get(fn.func);
      if (!block) continue;
      const sym = checker.getSymbolAtLocation(fn.name);
      if (!sym) continue;
      const callSigs = checker.getTypeOfSymbol(sym).getCallSignatures();
      const sig = callSigs[0];
      if (!sig || sig.parameters.length < minParams) continue;
      entries.push({
        paramTypes: sig.parameters.map(p => checker.getTypeOfSymbol(p)),
        returnType: checker.getReturnTypeOfSignature(sig),
        block,
        dirs,
      });
    }
  }

  const pairs: SemanticPair[] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      if (!a || !b) continue;
      const blockA = a.block;
      const blockB = b.block;
      if (blockA.file === blockB.file) continue;
      const shorter = Math.min(blockA.tokens.length, blockB.tokens.length);
      const longer = Math.max(blockA.tokens.length, blockB.tokens.length);
      if (shorter / longer < minLengthRatio) continue;
      // Multiset Jaccard never exceeds (shorter-1)/(longer-1) bigrams: pairs below the threshold skip the signature check
      if ((shorter - 1) / (longer - 1) < minSemanticSimilarity) continue;
      // The route test walks both paths, so it runs only on the pairs both numeric bounds keep
      if (areDifferentRoutes(a.dirs, b.dirs, minRouteDistance)) continue;
      // The same measure as syntactic-clone, read from cached bigram counts, so it runs before the signature check
      const sim = tokenBagSimilarity(blockA.tokens, blockB.tokens);
      if (sim < minSemanticSimilarity) continue;
      // syntactic-clone reports a pair at its threshold, both blocks at 10+ statements, in one route, on a shared receiver
      if (
        sim >= minSyntacticThreshold &&
        Math.min(blockA.stmtCount, blockB.stmtCount) >= minSyntacticStatements &&
        !areDifferentRoutes(a.dirs, b.dirs, SYNTACTIC_ROUTE_DISTANCE) &&
        sharesReceiverTypes(blockA.node, blockB.node, checker)
      )
        continue;
      if (!signaturesMatch(a, b, checker)) continue;
      pairs.push({ aFile: blockA.file, aName: blockA.name, bFile: blockB.file, bName: blockB.name, similarity: sim });
    }
  }
  return pairs;
}

export default defineRule({
  meta: {
    category: "architecture",
    description: "Semantic clones: type-equivalent signature + >=80% body similarity",
  },
  check(ctx) {
    const limits: SemanticLimits = {
      minSemanticSimilarity: ctx.ruleOption.number("minSemanticSimilarity", MIN_SEMANTIC_SIMILARITY),
      minSyntacticThreshold: ctx.ruleOption.number("minSyntacticThreshold", MIN_SYNTACTIC_THRESHOLD),
      minSyntacticStatements: ctx.ruleOption.number("minSyntacticStatements", MIN_SYNTACTIC_STATEMENTS),
      minParams: ctx.ruleOption.number("minParams", MIN_PARAMS),
      minStatements: ctx.ruleOption.number("minStatements", MIN_STATEMENTS),
      minLengthRatio: ctx.ruleOption.number("minLengthRatio", MIN_LENGTH_RATIO),
      minRouteDistance: ctx.ruleOption.number("minRouteDistance", MIN_ROUTE_DISTANCE),
    };

    let semanticPairs = semanticPairsCache.get(ctx.program);
    if (!semanticPairs) {
      semanticPairs = buildSemanticMap(ctx.program, ctx.checker, limits);
      semanticPairsCache.set(ctx.program, semanticPairs);
    }

    const fileName = ctx.sourceFile.fileName;
    for (const pair of semanticPairs) {
      if (pair.aFile !== fileName && pair.bFile !== fileName) continue;
      const isLocal = pair.aFile === fileName;
      const localName = isLocal ? pair.aName : pair.bName;
      const remoteName = isLocal ? pair.bName : pair.aName;
      const remoteFile = isLocal ? pair.bFile : pair.aFile;
      const remoteShort = posix.basename(remoteFile);
      const pct = Math.round(pair.similarity * 100);
      ctx.reportAt(
        ctx.sourceFile,
        `Consolidate ${localName} with ${remoteName} in ${remoteShort} -- type-equivalent signature, ${pct}% body similarity`,
        { action: "consolidate-functions", pattern: "Extract shared logic or delegate to one implementation" },
      );
    }
  },
});
