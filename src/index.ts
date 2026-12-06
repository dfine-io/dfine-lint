export type {
  RuleDefinition,
  RuleOverride,
  RuleMeta,
  RuleCategory,
  Severity,
  DlintConfig,
  DefineRuleOptions,
  LintResult,
  CliOptions,
  TextChange,
  TypeDeclarationMember,
  TypeDeclaration,
  ReferenceIndex,
  LintTimings,
} from "./types.js";
export type {
  ExtractorDefinition,
  ExtractorContext,
  FunctionTag,
  ExtractResult,
  ComplexityMetrics,
  FunctionConsumption,
  DuplicationCandidate,
  DeadExport,
  DashboardAdapter,
  ScoreDefinition,
  GapDefinition,
  NodeViewConfig,
} from "./extractor-types.js";
export {
  hasDirective,
  getExportedFunctions,
} from "./core/program.js";
export type { ExportedFunction } from "./core/program.js";
export { defineRule } from "./helpers/define-rule.js";
export { defineExtractor } from "./helpers/define-extractor.js";
export {
  isLibDeclaration,
  isNodeModulesDeclaration,
  isInConditionalBranch,
  isInBooleanContext,
  isInsideLoop,
  isNullableType,
  hasOwnToString,
  isStringType,
  extendsLibType,
  classOrInterfaceOf,
  isProjectSourceFile,
  resolveSymbol,
  hasJsDocTag,
  isAssignableTo,
  unwrapPromiseType,
  isBuiltinCollection,
  isThenable,
  isWriteTarget,
  valueSymbolOf,
  isSameReference,
  implicitAnyReturnName,
} from "./helpers/ast.js";
export { functionComplexity, isFunctionNode } from "./helpers/function-complexity.js";
export { isNullishValue, isTypeReference } from "./helpers/type-predicates.js";
export { tracesToParameter } from "./helpers/parameter-taint.js";
export {
  dbRootMethod,
  isDbCall,
  returnTypeHasProperties,
  isFromPackage,
  isTypeFromPackage,
  resolveCallee,
} from "./helpers/detection.js";
export type { ResolvedCallee } from "./helpers/detection.js";
export {
  resolveCallBody,
  bodyContainsCall,
  resolveImportedModule,
  isTypeOnlyImport,
  collectValueImports,
} from "./helpers/cross-file.js";
export { tokenizeFile, tokenSimilarity, tokenBagSimilarity, sharesReceiverTypes } from "./clone/index.js";
export type { TokenizedBlock } from "./clone/index.js";
export {
  collectTypeDeclarations,
  collectFunctionSignatures,
  memberJaccard,
  signatureKey,
} from "./helpers/domain.js";
export { buildReferenceIndex } from "./core/reference-index.js";
