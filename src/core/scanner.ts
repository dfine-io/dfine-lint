import { statSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import ignore from "ignore";

import { MAX_FILE_SIZE as DEFAULT_MAX_FILE_SIZE, GIT_MAX_BUFFER, GIT_TIMEOUT_MS, DLINT_IGNORE_FILE } from "./constants.js";
import type { CliOptions, DlintConfig } from "../types.js";

// execFile (not exec): git runs with an argument array and no shell; a failed call throws, so the CLI exits 2
function gitExec(args: readonly string[], cwd: string): string {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const stderr = typeof err === "object" && err !== null && "stderr" in err ? String(err.stderr ?? "") : "";
    const firstLine = stderr.split("\n").find((l) => l.trim().length > 0);
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${firstLine?.trim() ?? (err instanceof Error ? err.message : String(err))}`, { cause: err });
  }
}

// Paths from a -z git listing: NUL-separated, so quotes, tabs, spaces and non-ASCII names arrive verbatim
function gitFiles(args: readonly string[], cwd: string): string[] {
  return gitExec(args, cwd).split("\0").filter((f) => f.length > 0);
}

// Whether a revision exists: an unknown one prints nothing, a failure such as no repository throws
function gitHasRevision(rev: string, cwd: string): boolean {
  return gitExec(["rev-list", "-n1", "--ignore-missing", `${rev}^{commit}`, "--"], cwd).length > 0;
}

// Staged, unstaged and untracked files; before the first commit every tracked file counts as uncommitted
function uncommittedFiles(projectPath: string, hasHead: boolean): string[] {
  const changed = hasHead
    ? gitFiles(["diff", "-z", "--name-only", "--relative", "HEAD"], projectPath)
    : gitFiles(["ls-files", "-z", "--cached"], projectPath);
  return [...changed, ...gitFiles(["ls-files", "-z", "--others", "--exclude-standard"], projectPath)];
}

function filterByExtension(files: readonly string[], extensions: readonly string[]): string[] {
  const extSet = new Set(extensions);
  return files.filter((f) => extSet.has(extname(f)));
}

// A file that still exists and is not over the size limit; a deleted or unreadable one drops out
function withinSizeLimit(projectPath: string, f: string, maxFileSize: number): boolean {
  try {
    return statSync(join(projectPath, f)).size <= maxFileSize;
  } catch {
    return false;
  }
}

function scanFiles(
  projectPath: string,
  extensions: readonly string[]
): string[] {
  return filterByExtension(gitFiles(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], projectPath), extensions);
}

function scanChangedFiles(
  projectPath: string,
  extensions: readonly string[]
): string[] {
  return filterByExtension([...new Set(uncommittedFiles(projectPath, gitHasRevision("HEAD", projectPath)))].sort(), extensions);
}

function scanCommitFiles(
  projectPath: string,
  extensions: readonly string[]
): string[] {
  const hasHead = gitHasRevision("HEAD", projectPath);
  const files = new Set(uncommittedFiles(projectPath, hasHead));
  // The last commit against its parent; a root commit lists its own files, a shallow clone cannot know them
  if (gitHasRevision("HEAD~1", projectPath)) {
    for (const f of gitFiles(["diff", "-z", "--name-only", "--relative", "HEAD~1"], projectPath)) files.add(f);
  } else if (gitExec(["rev-parse", "--is-shallow-repository"], projectPath).trim() === "true") {
    throw new Error("--commit needs the parent of HEAD, but this clone is shallow: fetch with depth 2 or more");
  } else if (hasHead) {
    for (const f of gitFiles(["diff-tree", "-z", "--root", "-r", "--name-only", "--no-commit-id", "--relative", "HEAD"], projectPath)) files.add(f);
  }
  return filterByExtension([...files].sort(), extensions);
}

function scanBranchFiles(
  projectPath: string,
  extensions: readonly string[],
  baseBranch = "origin/main"
): string[] {
  // No leading dash (git would read an option) and no ".." (git would read a range)
  if (!/^[a-zA-Z0-9_.\/][a-zA-Z0-9\/_.\-]*$/.test(baseBranch) || baseBranch.includes("..")) {
    throw new Error(`Invalid base branch: ${baseBranch}`);
  }
  if (!gitHasRevision(baseBranch, projectPath)) {
    throw new Error(`base branch ${baseBranch} not found: fetch it (in CI: full history) or set baseBranch in dlint.config.ts`);
  }
  return filterByExtension(gitFiles(["diff", "-z", `${baseBranch}...HEAD`, "--name-only", "--relative"], projectPath), extensions);
}

function collectFilesFromDir(
  dir: string, extensions: readonly string[], projectPath: string, isExcluded: (path: string) => boolean
): string[] {
  const result: string[] = [];
  function walk(d: string): void {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      const rel = relative(projectPath, full);
      if (statSync(full).isDirectory()) {
        if (!isExcluded(rel + "/")) walk(full);
      } else if (!isExcluded(rel)) {
        result.push(rel);
      }
    }
  }
  walk(dir);
  return filterByExtension(result, extensions);
}

function readOptional(file: string): string {
  try { return readFileSync(file, "utf-8"); } catch { return ""; }
}

// Every pattern carries its source as mark, so a skipped file can name the rule that excluded it
function loadIgnorePatterns(projectPath: string, exclude: readonly string[]): ReturnType<typeof ignore> {
  const ig = ignore();
  for (const source of [".gitignore", DLINT_IGNORE_FILE]) {
    for (const pattern of readOptional(join(projectPath, source)).split(/\r?\n/)) ig.add({ pattern, mark: source });
  }
  for (const pattern of exclude) ig.add({ pattern, mark: "the config's exclude list" });
  return ig;
}

// A file named on the command line and still excluded says why, as git check-ignore -v does
function noteExcluded(file: string, ig: ReturnType<typeof ignore>): void {
  const rule = ig.checkIgnore(file).rule;
  process.stderr.write(`dlint: skipped ${file}${rule ? `, it matches "${rule.pattern}" in ${rule.mark}` : ""}\n`);
}

// Files a run covers: explicit --files (directories expanded), a git selection, or the full scan
export function collectFiles(opts: CliOptions, config: DlintConfig): string[] {
  // An unset or zero maxFileSize keeps the default limit
  const maxFileSize = config.maxFileSize ? config.maxFileSize : DEFAULT_MAX_FILE_SIZE;
  const include = config.include ?? ["**/*.ts", "**/*.tsx"];
  const extensions = include.map((p) => extname(p)).filter((e) => e.length > 1);
  if (extensions.length === 0) throw new Error(`include has no file pattern with an extension (e.g. "**/*.ts"): ${JSON.stringify(config.include)}`);
  const ig = loadIgnorePatterns(opts.path, config.exclude ?? []);
  // include takes exclude's pattern syntax; a file is scanned when an include pattern matches it
  const included = ignore().add(include);
  // The patterns describe paths inside the project; a path outside it (../shared) matches none of them
  const isExcluded = (f: string): boolean => ignore.isPathValid(f) && ig.ignores(f);
  const isIncluded = (f: string): boolean => !ignore.isPathValid(f) || included.ignores(f);
  // A --files path, file or directory, is never size-filtered
  if (opts.files.length > 0) {
    const expanded: string[] = [];
    for (const f of opts.files) {
      const absPath = join(opts.path, f);
      if (!existsSync(absPath)) {
        throw new Error(`--files: "${f}" not found (a file or directory relative to ${opts.path})`);
      }
      // ./src/a.ts and src/a.ts name one file
      const rel = relative(opts.path, absPath);
      if (statSync(absPath).isDirectory()) expanded.push(...collectFilesFromDir(absPath, extensions, opts.path, isExcluded).filter(isIncluded));
      else if (isExcluded(rel)) noteExcluded(rel, ig);
      else expanded.push(rel);
    }
    return expanded;
  }
  // Every git listing drops excluded, deleted and oversized files
  const keep = (f: string): boolean => isIncluded(f) && !isExcluded(f) && withinSizeLimit(opts.path, f, maxFileSize);
  if (opts.commit) return scanCommitFiles(opts.path, extensions).filter(keep);
  if (opts.branch) return scanBranchFiles(opts.path, extensions, config.baseBranch).filter(keep);
  if (opts.changed) return scanChangedFiles(opts.path, extensions).filter(keep);
  // A full scan whose include matches none of the project's files is a broken pattern (say "./src/**"), not a clean run
  const all = scanFiles(opts.path, extensions);
  if (!all.some(isIncluded)) {
    throw new Error(`include matches no file: ${JSON.stringify(include)} (patterns are relative to ${opts.path}, without "./")`);
  }
  return all.filter(keep);
}
