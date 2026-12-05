"use server";
import { isAxiosError } from "axios";
import round, { formatAmount } from "./format";
declare function probe(): void;
export const act = async (x: number): Promise<string> => {
  probe();
  const text = isAxiosError(x) ? "" : formatAmount(round(x)) ?? "";
  return text;
};
export const tally = async (xs: readonly number[]): Promise<number> => {
  const step = { next(n: number): number { return n + 1; } };
  return xs.map(step.next).length;
};
