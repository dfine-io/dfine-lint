import { join } from "node:path";
import type { CliOptions, DlintConfig } from "../types.js";
import type { ExtractorDefinition, ExtractResult } from "../extractor-types.js";
import { buildProgram } from "./program.js";
import type { BuiltProgram } from "./program.js";
import { collectFiles } from "./scanner.js";

export function extract(
  opts: CliOptions,
  extractors: readonly ExtractorDefinition[],
  config: DlintConfig,
  // A run that lints as well passes the program it built, so it is built once
  sharedProgram?: BuiltProgram,
): ExtractResult {
  const start = performance.now();
  const files = collectFiles(opts, config);

  const { program } = sharedProgram ?? buildProgram(opts.path, config.tsconfig);
  const checker = program.getTypeChecker();
  const sourceFiles = files.flatMap((f) => program.getSourceFile(join(opts.path, f)) ?? []);
  const results: ExtractResult["extractors"] = {};

  for (const extractor of extractors) {
    const items = sourceFiles.flatMap((sourceFile) =>
      extractor.extract({ program, checker, sourceFile, tags: config.tags ?? [], directive: config.directive ?? "" }),
    );
    results[extractor.id] = { items, count: items.length };
  }

  return {
    extractors: results,
    fileCount: sourceFiles.length,
    durationMs: Math.round(performance.now() - start),
  };
}
