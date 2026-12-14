// Document types, ids and the loader shared by the documents package (plan section 3, "Documents and traceability").
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "../docs/frontmatter.ts";
import { readFileSync } from "node:fs";

export const DOC_TYPES = ["BRD", "TDD", "LLD", "TS", "IMPL", "QA", "SEC", "BUG"] as const;
export type DocType = (typeof DOC_TYPES)[number];

/** Folder of each type under the docs location (plan section 3 layout). */
export const DOC_FOLDERS: Record<DocType, string> = {
  BRD: "brd",
  TDD: "tdd",
  LLD: "lld",
  TS: "tests",
  IMPL: "impl",
  QA: "qa",
  SEC: "security",
  BUG: "bugs",
};

export const ID_DIGITS = 6;
export const DOC_ID_PATTERN = /^(BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG)-(\d{6})$/;
const FILE_PATTERN = /^(BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG)-(\d{6})\.md$/;

export function formatId(type: DocType, n: number): string {
  return `${type}-${String(n).padStart(ID_DIGITS, "0")}`;
}

export function parseId(id: string): { type: DocType; n: number } | null {
  const m = DOC_ID_PATTERN.exec(id);
  return m ? { type: m[1] as DocType, n: Number(m[2]) } : null;
}

/** Path of a document relative to the docs folder, e.g. `brd/BRD-000123.md`. */
export function docRelPath(id: string): string {
  const p = parseId(id);
  if (!p) throw new Error(`not a document id: ${id}`);
  return `${DOC_FOLDERS[p.type]}/${id}.md`;
}

export interface DocInfo {
  id: string;
  type: DocType;
  /** Absolute path. */
  path: string;
  /** Path relative to the docs folder, with `/`. */
  rel: string;
  title: string;
  meta: Record<string, unknown>;
  body: string;
  bodyHash: string;
  approved: { by: string; at: string; hash: string } | null;
}

export interface UnreadableDoc {
  path: string;
  error: string;
}

/** Document files on disk (names only), per type folder. */
export function listDocFiles(docsDir: string): { id: string; type: DocType; path: string; rel: string }[] {
  const out: { id: string; type: DocType; path: string; rel: string }[] = [];
  for (const type of DOC_TYPES) {
    const folder = join(docsDir, DOC_FOLDERS[type]);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder).sort()) {
      const m = FILE_PATTERN.exec(name);
      if (!m || m[1] !== type) continue;
      out.push({ id: name.slice(0, -3), type, path: join(folder, name), rel: `${DOC_FOLDERS[type]}/${name}` });
    }
  }
  return out;
}

function approvalOf(meta: Record<string, unknown>): DocInfo["approved"] {
  const a = meta.approved;
  if (a && typeof a === "object" && !Array.isArray(a)) {
    const r = a as Record<string, unknown>;
    return { by: String(r.by ?? ""), at: String(r.at ?? ""), hash: String(r.hash ?? "") };
  }
  return null;
}

/** Read every document under `docsDir`; files that do not parse are returned in `unreadable`, never skipped silently. */
export function loadDocuments(docsDir: string): { docs: DocInfo[]; unreadable: UnreadableDoc[] } {
  const docs: DocInfo[] = [];
  const unreadable: UnreadableDoc[] = [];
  for (const f of listDocFiles(docsDir)) {
    try {
      const p = parseDocument(readFileSync(f.path, "utf8"), f.path);
      const title = typeof p.meta.title === "string" ? p.meta.title : (/^#\s+(.+)$/m.exec(p.body)?.[1] ?? f.id);
      docs.push({ ...f, title, meta: p.meta, body: p.body, bodyHash: p.bodyHash, approved: approvalOf(p.meta) });
    } catch (err) {
      unreadable.push({ path: f.path, error: (err as Error).message });
    }
  }
  return { docs, unreadable };
}
