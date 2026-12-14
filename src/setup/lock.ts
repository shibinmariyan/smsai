import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { LOCK_PATH, SetupError, type GeneratedLock } from "./types.ts";

export const emptyLock = (mode: GeneratedLock["mode"], hosts: string[]): GeneratedLock =>
  ({ schema: 1, mode, hosts, files: [], entries: [], jsonFiles: [], blocks: [], dirs: [] });

export function readLock(root: string): GeneratedLock | null {
  const p = join(root, LOCK_PATH);
  if (!existsSync(p)) return null;
  const v = readJson(p) as Partial<GeneratedLock>;
  if (v.schema !== 1 || !Array.isArray(v.files) || !Array.isArray(v.entries) || !Array.isArray(v.jsonFiles) || !Array.isArray(v.blocks) || !Array.isArray(v.dirs)) {
    throw new SetupError(`${p}: not a generated.lock this version understands`);
  }
  return v as GeneratedLock;
}

export function writeLock(root: string, lock: GeneratedLock): void {
  writeJsonAtomic(join(root, LOCK_PATH), lock);
}
