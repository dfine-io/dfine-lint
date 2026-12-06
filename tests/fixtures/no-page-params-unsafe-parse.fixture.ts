// no-page-params-unsafe-parse — Schema.parse() on Next.js Page params crashes on bad URL.
import { z } from "zod";

const IdSchema = z.string();
declare const lookalike: { parse(x: unknown): string; safeParse(x: unknown): unknown };
declare function load(id: string): string;

export default function Page({ params }: { params: { id: string } }) {
  const id = IdSchema.parse(params.id); // EXPECT: no-page-params-unsafe-parse
  const fixed = IdSchema.parse("static-not-from-params"); // NEGATIVE: not params-derived
  const pending = IdSchema.parseAsync(params.id); // EXPECT: no-page-params-unsafe-parse
  const viaFunction = z.parse(IdSchema, params.id); // EXPECT: no-page-params-unsafe-parse
  const viaLookalike = lookalike.parse(params.id); // NEGATIVE: no zod schema
  const checked = IdSchema.parse(params.id satisfies string); // EXPECT: no-page-params-unsafe-parse
  const converted = IdSchema.parse(String(params.id)); // EXPECT: no-page-params-unsafe-parse
  const templated = IdSchema.parse(`${params.id}`); // EXPECT: no-page-params-unsafe-parse
  const joined = IdSchema.parse(params.id + ""); // EXPECT: no-page-params-unsafe-parse
  const trimmed = IdSchema.parse(params.id.trim()); // EXPECT: no-page-params-unsafe-parse
  const local = params.id;
  const ordered = IdSchema.parse(new URL(load(local), local)); // EXPECT: no-page-params-unsafe-parse
  const wrapped = IdSchema.parse(load(params.id)); // NEGATIVE: a project function wraps the param
  const picked = IdSchema.parse(params.id ? params.id : "none"); // EXPECT: no-page-params-unsafe-parse
  const defaulted = IdSchema.parse(params.id ?? "none"); // EXPECT: no-page-params-unsafe-parse
  const either = IdSchema.parse(params.id || "none"); // EXPECT: no-page-params-unsafe-parse
  void [pending, checked, converted, templated, joined, trimmed, ordered, wrapped, picked, defaulted, either];
  return id + fixed + viaFunction + viaLookalike;
}
