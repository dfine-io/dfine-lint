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
  getAllExportedFunctions,
  getExportedFunctions,
} from "./core/program.js";
export type { ExportedFunction, ExportedFunctionLike } from "./core/program.js";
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
export type { FunctionComplexity } from "./helpers/function-complexity.js";
export type { OptionReader } from "./helpers/option-reader.js";
export { isNullishValue, isTypeReference } from "./helpers/type-predicates.js";
export { tracesToParameter, tracesToSource } from "./helpers/parameter-taint.js";
export {
  dbRootMethod,
  isDbCall,
  returnTypeHasProperties,
  isFromPackage,
  isTypeFromPackage,
  isPackageTypeNamed,
  resolveCallee,
  returnsReactElement,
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
