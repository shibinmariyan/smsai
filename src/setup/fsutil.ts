import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { writeFileAtomic } from "../core/json-file.ts";
import { GIT_REF, SetupError } from "./types.ts";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

export function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Folder that holds `info/exclude`: `.git`, or the target of a `.git` file (worktrees, submodules). Null when not a repository. */
export function gitDir(root: string): string | null {
  const dot = join(root, ".git");
  if (!existsSync(dot)) return null;
  if (statSync(dot).isDirectory()) return dot;
  const m = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(dot, "utf8"));
  return m ? resolve(root, m[1]!) : null;
}

/** Absolute path of a lock/desired reference: project-relative, absolute, or `@git/...`. */
export function resolveRef(root: string, ref: string): string {
  if (ref.startsWith(GIT_REF)) {
    const g = gitDir(root);
    if (!g) throw new SetupError("this folder is not a git repository, so .git/info/exclude cannot be used");
    return join(g, ref.slice(GIT_REF.length));
  }
  return isAbsolute(ref) ? ref : join(root, ref);
}

/** The reference to store for an absolute path: relative when inside the project. */
export function refOf(root: string, abs: string): string {
  const rel = relative(root, abs);
  return rel.startsWith("..") || isAbsolute(rel) ? abs : rel.split("\\").join("/");
}

/** Create the folders above `file` and return the ones that did not exist, outermost first (absolute). */
export function mkdirsTracked(file: string): string[] {
  const missing: string[] = [];
  let dir = dirname(file);
  while (!existsSync(dir)) {
    missing.unshift(dir);
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  mkdirSync(dirname(file), { recursive: true });
  return missing;
}

export function writeText(file: string, text: string): string[] {
  const created = mkdirsTracked(file);
  writeFileAtomic(file, text);
  return created;
}

export function removeFile(file: string): void {
  rmSync(file, { force: true });
}

/** Remove a folder only when it is empty. */
export function rmdirIfEmpty(dir: string): void {
  if (existsSync(dir) && statSync(dir).isDirectory() && readdirSync(dir).length === 0) rmdirSync(dir);
}
