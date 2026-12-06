import type { ExtractorDefinition, ExtractorContext, DashboardAdapter } from "../extractor-types.js";

type DefineExtractorOptions<T> = {
  id: string;
  name: string;
  extract: (ctx: ExtractorContext) => T[];
  dashboard?: DashboardAdapter<T>;
};

// The type parameter ties extract's items to the dashboard; the definition erases both to unknown
export function defineExtractor<T>(opts: DefineExtractorOptions<T>): ExtractorDefinition {
  return opts;
}
