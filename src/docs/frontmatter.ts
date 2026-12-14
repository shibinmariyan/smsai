// JSON front matter for documents and rules (plan section 6): a line `---json`, one JSON object, a line `---`,
// then the body. The body hash excludes the front matter, so writing an approval into it leaves the hash unchanged (R50).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { JsonFileError, parseJson, stringifyJson, writeFileAtomic } from "../core/json-file.ts";

export class FrontMatterError extends Error {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  constructor(file: string, line: number, column: number, detail: string) {
    super(`${file}:${line}:${column}: ${detail}`);
    this.name = "FrontMatterError";
    this.file = file;
    this.line = line;
    this.column = column;
  }
}

export interface ParsedDocument {
  meta: Record<string, unknown>;
  /** Everything after the closing `---` line, byte for byte. */
  body: string;
  /** SHA-256 (hex) of the body. */
  bodyHash: string;
}

const OPEN = "---json";
const CLOSE = "---";

/** SHA-256 hex of a document body, as UTF-8. */
export function hashBody(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/** Parse a document; `file` only labels errors. Throws FrontMatterError with a 1-based line and column. */
export function parseDocument(text: string, file = "(document)"): ParsedDocument {
  const stripCr = (s: string): string => (s.endsWith("\r") ? s.slice(0, -1) : s);
  let pos = 0;
  const nextLine = (): { text: string; start: number } | undefined => {
    if (pos >= text.length) return undefined;
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl;
    const line = { text: stripCr(text.slice(pos, end)), start: pos };
    pos = nl === -1 ? text.length : nl + 1;
    return line;
  };
  const first = nextLine();
  if (first === undefined || first.text !== OPEN) {
    throw new FrontMatterError(file, 1, 1, `a document must start with a line "${OPEN}"`);
  }
  const jsonStart = pos;
  let lineNo = 1;
  for (;;) {
    const line = nextLine();
    lineNo++;
    if (line === undefined) throw new FrontMatterError(file, lineNo, 1, `front matter is not closed: no line "${CLOSE}" found`);
    if (line.text === CLOSE) {
      const json = text.slice(jsonStart, line.start);
      let meta: unknown;
      try {
        meta = parseJson(json, file);
      } catch (err) {
        if (err instanceof JsonFileError) {
          // Line 1 of the JSON is line 2 of the document.
          throw new FrontMatterError(file, err.line + 1, err.column, err.message.replace(/^.*?:\d+:\d+: /, ""));
        }
        throw err;
      }
      if (meta === null || typeof meta !== "object" || Array.isArray(meta)) {
        throw new FrontMatterError(file, 2, 1, "front matter must be one JSON object");
      }
      const body = text.slice(pos);
      return { meta: meta as Record<string, unknown>, body, bodyHash: hashBody(body) };
    }
  }
}

/** Write a document: keys sorted, 2-space indent. `parseDocument(serializeDocument(m, b))` gives back `m` and `b`. */
export function serializeDocument(meta: Record<string, unknown>, body: string): string {
  return `${OPEN}\n${stringifyJson(meta)}${CLOSE}\n${body}`;
}

/** Change only the front matter of `text`; the body, and so its hash, stay byte-identical. */
export function updateFrontMatter(text: string, update: (meta: Record<string, unknown>) => Record<string, unknown>, file?: string): string {
  const doc = parseDocument(text, file);
  return serializeDocument(update(doc.meta), doc.body);
}

export function readDocument(path: string): ParsedDocument {
  return parseDocument(readFileSync(path, "utf8"), path);
}

export function writeDocument(path: string, meta: Record<string, unknown>, body: string): void {
  writeFileAtomic(path, serializeDocument(meta, body));
}
