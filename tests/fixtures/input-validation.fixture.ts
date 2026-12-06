"use strict";
"use server";
// input-validation — exported SA with a user-constructible object param must call safeParse.
// The "use strict" prologue ahead of "use server" checks that the whole directive prologue is read.
import { z } from "zod";

type Nested = { meta: { tag: string } };

// POSITIVE: object param (nested shape) without safeParse
export async function create(input: Nested) { // EXPECT: input-validation
  return input.meta.tag;
}

// NEGATIVE: same param validated via safeParse
const Schema = z.object({ meta: z.object({ tag: z.string() }) });
export async function createOk(input: Nested) {
  const result = Schema.safeParse(input);
  if (!result.success) return null;
  return result.data.meta.tag;
}

type Line = { sku: string; qty: number };

// POSITIVE: an array of objects carries the caller's data
export async function saveLines(lines: Line[]) { // EXPECT: input-validation
  return lines.length;
}

// POSITIVE: an array of objects nested in the param
export async function saveOrder(order: { id: string; lines: Line[] }) { // EXPECT: input-validation
  return order.id;
}

// POSITIVE: a lib mapped type over a nested shape is that shape
export async function patch(input: Partial<Nested>) { // EXPECT: input-validation
  return input.meta?.tag;
}

// NEGATIVE: arrays and records of primitives, and a recursive alias of them
type Json = string | number | boolean | null | Json[];
export async function tagAll(ids: string[], labels: { names: Record<string, string> }, value: Json) {
  return [ids.length, labels.names, value];
}

// NEGATIVE: expanding generic aliases of primitives end at the depth cap instead of overflowing the stack
type Deep<T> = T | Array<Deep<T[]>>;
type Wide<T> = T | Promise<Wide<Array<T>>> | Map<string, Wide<Set<T>>>;
export async function expand(deep: Deep<string>, wide: Wide<number>) {
  return [deep, wide];
}

// POSITIVE: an object param of any shape
export async function anyShape(input: object) { // EXPECT: input-validation
  return Object.keys(input);
}

// POSITIVE: an index signature, an intersection, a constrained generic and {} carry objects as well
export async function byKey(input: Record<string, Line>) { // EXPECT: input-validation
  return Object.keys(input);
}
export async function joined(input: Nested & { note: string }) { // EXPECT: input-validation
  return input.note;
}
export async function generic<T extends Nested>(input: T) { // EXPECT: input-validation
  return input.meta.tag;
}
export async function empty(input: {}) { // EXPECT: input-validation
  return input;
}

// POSITIVE: a lib type cut off by the depth cap is judged again where it sits shallower
export async function deepFirst(input: Map<Array<Array<Array<Array<Array<Line>>>>>, Array<Line>>) { // EXPECT: input-validation
  return input.size;
}

// NEGATIVE: a template literal id and a callback type carry no object data
export async function byPrefix(id: `user-${string}`, input: { id: `user-${string}` }, done?: () => void) {
  return [id, input.id, done];
}

// NEGATIVE: primitive param (not user-constructible)
export async function byId(id: string) {
  return id;
}

// POSITIVE: a server action exported through an export list
async function listed(input: Nested) { // EXPECT: input-validation
  return input.meta.tag;
}
export { listed as listedAction };

// NEGATIVE: safeParseAsync validates as well
export async function createAsync(input: Nested) {
  const result = await Schema.safeParseAsync(input);
  return result.success ? result.data.meta.tag : null;
}

// NEGATIVE: zod's validate() checks the params without throwing, like safeParse
export async function createChecked(input: Nested) {
  if (!Schema.validate(input)) return null;
  return input.meta.tag;
}

// POSITIVE: a lookalike safeParse is no zod validation
declare const lookalike: { parse(x: unknown): Nested; safeParse(x: unknown): { success: boolean } };
export async function createLookalike(input: Nested) { // EXPECT: input-validation
  return lookalike.safeParse(input).success;
}

// POSITIVE: unknown and an unconstrained generic take any object the caller sends
export async function rawUnknown(input: unknown) { // EXPECT: input-validation
  return input;
}
export async function rawGeneric<T>(input: T) { // EXPECT: input-validation
  return input;
}

// POSITIVE: a check of a constant validates nothing the caller sent
const DEFAULTS = { meta: { tag: "x" } };
export async function parsesConstant(input: Nested) { // EXPECT: input-validation
  if (!Schema.safeParse(DEFAULTS).success) return null;
  return input;
}

// NEGATIVE: a check of an object built from the param reads the param
export async function parsesBuilt(input: Nested) {
  const result = Schema.safeParse({ meta: { tag: input.meta.tag } });
  return result.success ? result.data : null;
}

// NEGATIVE: zod's free z.safeParse(schema, value) reads the param as its second argument
export async function freeParse(input: Nested) {
  const result = z.safeParse(Schema, input);
  return result.success ? result.data : null;
}

// NEGATIVE: the check three project-helper calls deep still validates the action's input
async function checkInput(input: Nested) {
  return Schema.safeParse(input).success;
}
async function stepTwo(input: Nested) {
  return checkInput(input);
}
async function stepOne(input: Nested) {
  return stepTwo(input);
}
export async function deepChecked(input: Nested) {
  return stepOne(input);
}

// POSITIVE: a fourth helper level is past the limit, so the check there is not seen
async function stepZero(input: Nested) {
  return stepOne(input);
}
export async function tooDeepChecked(input: Nested) { // EXPECT: input-validation
  return stepZero(input);
}

// POSITIVE: a nameless default export is a Server Action as well
export default async function (input: Nested) { // EXPECT: input-validation
  return input;
}
