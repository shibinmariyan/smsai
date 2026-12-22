import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { tempDir } from "../test-support/tmp.ts";

/** Every file under `dir` (path to content) and every folder (path ending in "/"), for byte-for-byte comparisons. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const rel = relative(dir, p).split("\\").join("/");
      if (statSync(p).isDirectory()) { out[`${rel}/`] = ""; walk(p); } else out[rel] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

/** A temporary project, a git repository unless `git: false`, holding `files`. */
export function project(files: Record<string, string> = {}, opts: { git?: boolean } = {}): string {
  const dir = tempDir();
  if (opts.git !== false) spawnSync("git", ["init", "-q", dir]);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
