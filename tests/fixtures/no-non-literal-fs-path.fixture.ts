// no-non-literal-fs-path — fs path API with a parameter-derived path is a traversal surface.
import * as fs from "node:fs";
import { readFileSync } from "fs";
import { mkdtemp, readFile as readFileP } from "fs/promises";
import { tmpdir } from "node:os";
import { writeFileSync as wfs } from "fs";
import { readFileSync as readNodeFs } from "node:fs";
import * as nodePath from "node:path";
import { z } from "zod";

// POSITIVE: namespace import, path directly from a parameter
export function load(name: string) {
  return fs.readFile(name, () => undefined); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: named import, path via concatenation
export function read(rel: string) {
  return readFileSync("/data/" + rel); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: fs/promises path from a parameter
export function readP(p: string) {
  return readFileP(p); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: aliased writeFileSync resolves to fs.writeFileSync
export function write(name: string, data: string) {
  return wfs(name, data); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: a lib conversion of the whole path keeps it input
export function converted(p: unknown) {
  return readFileSync(String(p)); // EXPECT: no-non-literal-fs-path
}

// NEGATIVE: static path literal
export function config() {
  return readFileSync("/etc/app/config.json");
}

// NEGATIVE: a local function named readFile is not fs.readFile
function readFile2(p: string) {
  return p;
}
export function ok(p: string) {
  return readFile2(p);
}

// POSITIVE: an aliased import from node:fs resolves to fs as well
export function readAlias(p: string) {
  return readNodeFs(p); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: Node's path.join rebuilds the parameter into the path, the usual traversal
export function readUnder(base: string, name: string) {
  return readFileSync(nodePath.join(base, name)); // EXPECT: no-non-literal-fs-path
}

// NEGATIVE: path.basename strips the directories a traversal needs, so the joined path carries no input
export function readBase(name: string) {
  return readFileSync(nodePath.join("/srv/files", nodePath.basename(name)));
}

// NEGATIVE: a local object shaped like fs is not Node's fs
const localFs = { readFileSync: (p: string) => p };
export function readLocal(p: string) {
  return localFs.readFileSync(p);
}

// NEGATIVE: a lib call's callback parameter carries what the call is handed, here paths the function builds itself
export async function readFrames() {
  const dir = await mkdtemp(nodePath.join(tmpdir(), "frames-"));
  const framePaths = [nodePath.join(dir, "a.png"), nodePath.join(dir, "b.png")];
  return Promise.all(framePaths.map((path) => readFileP(path)));
}

// NEGATIVE: an index Array.from hands its callback is no input either
export async function readNumbered(count: number) {
  const dir = await mkdtemp(nodePath.join(tmpdir(), "frames-"));
  return Promise.all(Array.from({ length: count }, (_, i) => readFileP(nodePath.join(dir, `frame-${i + 1}.png`))));
}

// POSITIVE: mapping over a parameter hands its elements on
export function readAll(paths: string[]) {
  return paths.map((p) => readFileSync(`/data/${p}`)); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: a project function may hand its callback anything, so the callback's parameter stays input
function eachRequested(handle: (name: string) => void) {
  handle("report.txt");
}
export function readEach() {
  eachRequested((name) => readFileSync(name)); // EXPECT: no-non-literal-fs-path
}

// POSITIVE: so may a package, here zod handing its transform the parsed value
export const fileContent = z.string().transform((p) => readFileSync(p)); // EXPECT: no-non-literal-fs-path
