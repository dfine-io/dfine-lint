// no-page-params-unsafe-parse — a page written as a nameless default arrow is a page too.
import { z } from "zod";

const IdSchema = z.string();

// POSITIVE: the default export is an async arrow, and its params reach a throwing parse
export default async ({ params }: { params: { id: string } }) => IdSchema.parse(params.id); // EXPECT: no-page-params-unsafe-parse

// NEGATIVE: a named export with page-shaped props is no page
export const helper = ({ params }: { params: { id: string } }) => IdSchema.parse(params.id);
