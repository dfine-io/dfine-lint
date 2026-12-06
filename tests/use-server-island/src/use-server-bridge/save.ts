"use server";
import { track } from "./track";
export async function save(): Promise<void> {
  await track();
}
