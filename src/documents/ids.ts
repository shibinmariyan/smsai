// Id allocation (plan section 3 "Ids"; R39). The runner allocates every number under the lock, from the documents on
// disk and a counter file, so an id is never reused even after a document is deleted.
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { withLock } from "../core/lock.ts";
import { hashBody, parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { DOC_FOLDERS, DOC_TYPES, docRelPath, formatId, listDocFiles, loadDocuments, parseId, type DocType } from "./types.ts";
import { writeFileAtomic } from "../core/json-file.ts";

export const COUNTER_FILE = "doc-counters.json";

export interface AllocOptions {
  /** Ids that exist elsewhere (for example on the base branch) and must not be handed out. */
  reserved?: string[];
  /** Set when the caller already holds the `.smsai/lock`; the lock is not re-entrant. */
  alreadyLocked?: boolean;
  command?: string;
}

function readCounters(smsaiDir: string): Partial<Record<DocType, number>> {
  const file = join(smsaiDir, COUNTER_FILE);
  if (!existsSync(file)) return {};
  const raw = readJson(file) as { counters?: Record<string, unknown> };
  const out: Partial<Record<DocType, number>> = {};
  for (const t of DOC_TYPES) {
    const v = raw.counters?.[t];
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) out[t] = v;
  }
  return out;
}

/** Highest number in use for a type: files on disk, the counter file and reserved ids. */
function highest(docsDir: string, smsaiDir: string, type: DocType, reserved: string[]): number {
  let max = readCounters(smsaiDir)[type] ?? 0;
  for (const f of listDocFiles(docsDir)) if (f.type === type) max = Math.max(max, parseId(f.id)!.n);
  for (const r of reserved) {
    const p = parseId(r);
    if (p && p.type === type) max = Math.max(max, p.n);
  }
  return max;
}

export function allocateId(docsDir: string, smsaiDir: string, type: DocType, opts: AllocOptions = {}): string {
  const run = (): string => {
    const n = highest(docsDir, smsaiDir, type, opts.reserved ?? []) + 1;
    const counters = { ...readCounters(smsaiDir), [type]: n };
    writeJsonAtomic(join(smsaiDir, COUNTER_FILE), { schema: 1, counters });
    return formatId(type, n);
  };
  return opts.alreadyLocked ? run() : withLock(smsaiDir, { command: opts.command ?? `allocate ${type}` }, run);
}

/** A file on the base branch: its path relative to the docs folder, and the hash of its full text if known. */
export interface BaseEntry {
  path: string;
  hash?: string;
}

export interface Collision {
  id: string;
  path: string;
  /** Local document is approved: it keeps its number. */
  localApproved: boolean;
  /** `renumber-local` for the newer, unapproved document; `needs-decision` when the local one is approved, so it must not move. */
  action: "renumber-local" | "needs-decision";
}

/**
 * Local documents whose id is also used on the base branch by a different file (R39). `base` is the list of document
 * files the base branch added since this branch forked, so a same-path entry is a different document unless its hash
 * equals the local file's. The base documents are the older ones; the local one is renumbered unless it is approved.
 */
export function detectCollisions(docsDir: string, base: BaseEntry[]): Collision[] {
  const byPath = new Map(base.map((b) => [b.path, b]));
  const { docs } = loadDocuments(docsDir);
  const out: Collision[] = [];
  for (const d of docs) {
    const b = byPath.get(d.rel);
    if (!b) continue;
    if (b.hash !== undefined && b.hash === hashFile(d.path)) continue; // the same file
    out.push({ id: d.id, path: d.path, localApproved: d.approved !== null, action: d.approved ? "needs-decision" : "renumber-local" });
  }
  return out;
}

function hashFile(path: string): string {
  return hashBody(readFileSync(path, "utf8"));
}

export interface RenumberResult {
  oldId: string;
  newId: string;
  newPath: string;
  /** Other documents whose front matter links were rewritten. */
  relinked: string[];
  /** Documents whose body still mentions the old id: not rewritten (an approved body must not change); review by hand. */
  bodyMentions: string[];
}

/**
 * Give an unapproved document a new number (call after the user confirmed, R39). An approved document is refused.
 * Front matter references to the old id in other documents are rewritten; bodies are left alone.
 */
export function renumberDocument(docsDir: string, smsaiDir: string, id: string, opts: AllocOptions = {}): RenumberResult {
  const p = parseId(id);
  if (!p) throw new Error(`not a document id: ${id}`);
  const file = join(docsDir, docRelPath(id));
  const doc = parseDocument(readFileSync(file, "utf8"), file);
  if (doc.meta.approved) throw new Error(`${id} is approved and keeps its number (R39)`);
  const newId = allocateId(docsDir, smsaiDir, p.type, opts);
  const newPath = join(docsDir, DOC_FOLDERS[p.type], `${newId}.md`);
  writeFileAtomic(file, serializeDocument({ ...doc.meta, id: newId }, doc.body));
  renameSync(file, newPath);

  const relinked: string[] = [];
  const bodyMentions: string[] = [];
  const swap = (v: unknown): { v: unknown; changed: boolean } => {
    if (v === id) return { v: newId, changed: true };
    if (Array.isArray(v)) {
      let changed = false;
      const arr = v.map((x) => {
        const r = swap(x);
        changed ||= r.changed;
        return r.v;
      });
      return { v: arr, changed };
    }
    if (v && typeof v === "object") {
      let changed = false;
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const r = swap(x);
        changed ||= r.changed;
        o[k] = r.v;
      }
      return { v: o, changed };
    }
    return { v, changed: false };
  };
  for (const other of loadDocuments(docsDir).docs) {
    if (other.id === newId) continue;
    const r = swap(other.meta);
    if (r.changed) {
      // The body is untouched, so an approved document's hash still matches.
      writeFileAtomic(other.path, serializeDocument(r.v as Record<string, unknown>, other.body));
      relinked.push(other.id);
    }
    if (other.body.includes(id)) bodyMentions.push(other.id);
  }
  return { oldId: id, newId, newPath, relinked, bodyMentions };
}
