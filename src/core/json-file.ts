// JSON files: parse with a path, line and column on error; write sorted, 2-space,
// atomically (temp file in the same folder, then rename). Plan section 6.
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { randomBytes } from "node:crypto";

export class JsonFileError extends Error {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  constructor(path: string, line: number, column: number, detail: string) {
    super(`${path}:${line}:${column}: ${detail}`);
    this.name = "JsonFileError";
    this.path = path;
    this.line = line;
    this.column = column;
  }
}

/** 1-based line and column of a 0-based character offset. */
export function lineColumnAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(offset, text.length)));
  const lines = before.split("\n");
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

export function parseJson(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const lc = /line (\d+) column (\d+)/.exec(message);
    if (lc) throw new JsonFileError(path, Number(lc[1]), Number(lc[2]), message);
    const pos = /position (\d+)/.exec(message);
    const { line, column } = lineColumnAt(text, pos ? Number(pos[1]) : text.length);
    throw new JsonFileError(path, line, column, message);
  }
}

export function readJson(path: string): unknown {
  return parseJson(readFileSync(path, "utf8"), path);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

/** The runner's one JSON style: keys sorted, 2-space indent, trailing newline. */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}

const RETRYABLE_RENAME = new Set(["EPERM", "EACCES", "EBUSY"]);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Write text so a reader sees the old file or the new one, never half of one. */
export function writeFileAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const fd = openSync(tmp, "wx", 0o644);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  // Windows: another program (an editor, an indexer) can hold the target briefly.
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (attempt < 10 && RETRYABLE_RENAME.has(code)) {
        sleepSync(20 * (attempt + 1));
        continue;
      }
      rmSync(tmp, { force: true });
      throw err;
    }
  }
}

export function writeJsonAtomic(path: string, value: unknown): void {
  writeFileAtomic(path, stringifyJson(value));
}
