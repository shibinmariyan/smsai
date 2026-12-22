// Schema versions of SMSAI's JSON files and their migrations (plan section 7: "an integer per file type ... the runner migrates
// forward"; "reads every schema from the oldest still supported up to its own"; "never writes a file in an older format").
// Every schema is 1 today, so the real migration list is empty; the engine is exercised with an injected registry.
// Not registered (open): files outside `.smsai/` and the run folder (the approvals file under the SMSAI home, the
// integrity anchor under the external root), per-attempt handoff records (a type is one fixed path), questions documents
// (schema in front matter) and user-written rule files (personal-data, secret rules, popular packages: SMSAI never rewrites them).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";

export type Scope = "project" | "run";
export interface SchemaType {
  id: string;
  scope: Scope;
  /** Path relative to `.smsai/` (project) or to the run folder (run). */
  file: string;
  current: number;
  oldest: number;
}
/** Turns a document of schema `from` into schema `from + 1` (the engine sets `schema`). */
export interface Migration { type: string; from: number; migrate: (doc: Record<string, unknown>) => Record<string, unknown> }
export interface Registry { types: readonly SchemaType[]; migrations: readonly Migration[] }

export const REGISTRY: Registry = {
  types: [
    { id: "smsai.json", scope: "project", file: "smsai.json", current: 1, oldest: 1 },
    { id: "generated.lock", scope: "project", file: "generated.lock", current: 1, oldest: 1 },
    { id: "tasks.json", scope: "project", file: "tasks.json", current: 1, oldest: 1 },
    { id: "governance.json", scope: "project", file: "governance.json", current: 1, oldest: 1 },
    { id: "bugs.json", scope: "project", file: "bugs.json", current: 1, oldest: 1 },
    { id: "facts-confirmed.json", scope: "project", file: "facts-confirmed.json", current: 1, oldest: 1 },
    { id: "views.json", scope: "project", file: "views.json", current: 1, oldest: 1 },
    { id: "run state", scope: "run", file: "state.json", current: 1, oldest: 1 },
    { id: "run ledger", scope: "run", file: "attempts.json", current: 1, oldest: 1 },
    { id: "run baseline", scope: "run", file: "baseline.json", current: 1, oldest: 1 },
    { id: "run check scripts", scope: "run", file: "check-scripts.json", current: 1, oldest: 1 },
  ],
  migrations: [],
};

export const currentSchemas = (reg: Registry, scope?: Scope): Record<string, number> =>
  Object.fromEntries(reg.types.filter((t) => !scope || t.scope === scope).map((t) => [t.id, t.current]));

export type FileState =
  | { status: "missing" | "current" }
  | { status: "older" | "newer"; schema: number }
  | { status: "unsupported"; schema: number }
  | { status: "unreadable"; message: string };

export function inspectSchema(t: SchemaType, path: string): FileState {
  if (!existsSync(path)) return { status: "missing" };
  let doc: unknown;
  try {
    doc = readJson(path);
  } catch (e) {
    return { status: "unreadable", message: (e as Error).message.split("\n")[0] ?? "" };
  }
  const s = (doc as { schema?: unknown } | null)?.schema;
  if (typeof s !== "number") return { status: "unreadable", message: `${path}: no "schema" number` };
  if (s > t.current) return { status: "newer", schema: s };
  if (s < t.oldest) return { status: "unsupported", schema: s };
  return s < t.current ? { status: "older", schema: s } : { status: "current" };
}

export const pathOf = (t: SchemaType, dir: string): string => join(dir, t.file);

/** Migrate one file forward step by step; returns the schemas it went from and to, or null when nothing was needed. */
export function migrateFile(reg: Registry, t: SchemaType, path: string): { from: number; to: number } | null {
  const st = inspectSchema(t, path);
  if (st.status !== "older") return null;
  let doc = readJson(path) as Record<string, unknown>;
  let s = st.schema;
  for (; s < t.current; s++) {
    const m = reg.migrations.find((x) => x.type === t.id && x.from === s);
    if (!m) throw new Error(`${path}: no migration from schema ${s} to ${s + 1} for ${t.id}`);
    doc = { ...m.migrate(doc), schema: s + 1 };
  }
  writeJsonAtomic(path, doc);
  return { from: st.schema, to: s };
}
