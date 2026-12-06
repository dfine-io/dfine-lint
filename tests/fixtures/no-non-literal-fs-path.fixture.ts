// no-non-literal-fs-path — fs path API with a parameter-derived path is a traversal surface.
import * as fs from "node:fs";
import { readFileSync } from "fs";
import { readFile as readFileP } from "fs/promises";
import { writeFileSync as wfs } from "fs";
import { readFileSync as readNodeFs } from "node:fs";
import * as nodePath from "node:path";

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
