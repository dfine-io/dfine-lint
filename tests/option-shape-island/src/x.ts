// option-shape: syncIo set to the single name "openSync" reports openSync, and closeSync, which that list leaves out, stays silent.
import { closeSync, openSync } from "node:fs";

export const fd = openSync("x", "r"); // EXPECT: performance
closeSync(fd);
