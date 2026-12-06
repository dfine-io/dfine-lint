"use client";
import { a } from "./a"; // EXPECT: no-client-server-only-import
export const one = a();
