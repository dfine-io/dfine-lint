import type { DlintConfig } from "@dfine-io-gmbh/dlint";

// Proves the ruleOptions reader: a value of the wrong shape stops the run with exit 2 and a `dlint:` line
// naming the rule and key, and a single name stands for a one-element list. DLINT_OPTION_CASE picks the case;
// performance runs by default, so its options are read in every case.
const cases: Record<string, Record<string, Record<string, unknown>>> = {
  single: { performance: { syncIo: "openSync" } },
  scalar: { performance: { maxChainDepth: "6" } },
  element: { performance: { syncIo: ["openSync", 1] } },
  // a Map has no own entries, so reading it as an object would leave effect-cleanup with nothing to check
  map: { "effect-cleanup": { cleanupMap: new Map([["addEventListener", ["removeEventListener"]]]) } },
};

export default {
  rulesDir: "../../dlint-rules/universal",
  severity: "error",
  ruleOptions: cases[process.env.DLINT_OPTION_CASE ?? "single"],
  include: ["src/**/*.ts"],
  exclude: ["node_modules"],
  tsconfig: "./tsconfig.json",
} satisfies DlintConfig;
