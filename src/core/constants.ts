// constants.ts — System parameters only. No business logic, no project conventions.
import ts from "typescript";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DLINT_IGNORE_FILE = ".dlintignore";
export const MAX_FILE_SIZE = 500_000;
export const GIT_MAX_BUFFER = 10 * 1024 * 1024;
export const GIT_TIMEOUT_MS = 10_000;
// The report formats --format accepts; CliOptions.format derives its type from this list
export const OUTPUT_FORMATS = ["table", "json", "compact", "html"] as const;
// Gap severities from most to least urgent; the GapSeverity type derives from this list
export const GAP_SEVERITIES = ["critical", "high", "medium", "low"] as const;
// The built-in extractor whose items feed the html report's tag scores
export const FUNCTION_TAGS_EXTRACTOR_ID = "function-tags";
// Directory of the bundled TypeScript lib.*.d.ts files (typescript.d.ts lives there too)
export const TS_LIB_DIR = dirname(ts.getDefaultLibFilePath({}));
// The installed package, two levels above build/core
export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// Universal rules shipped with the package
export const BUNDLED_RULES_DIR = join(PACKAGE_ROOT, "dlint-rules", "universal");
