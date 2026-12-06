"use client";
import { b } from "./b"; // EXPECT: no-client-server-only-import
export const two = b;
