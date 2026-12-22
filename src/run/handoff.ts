// The JSON control record of a handoff (plan section 3, "Stage attempts and handoff records") and the
// checks that need no run state: its shape, and that every citation in it resolves (plan section 8, item 19).
import { existsSync, readFileSync, statSync } from "node:fs";
import { validate, type Schema } from "../config/schema.ts";
import { checkPaths } from "../gates/check.ts";
import { isSecretPath, resolveInside, safeRelative } from "./inputs.ts";
import type { Problem } from "./types.ts";

export const CONTROL_SCHEMA_VERSION = 1;
export const OUTCOMES = ["done", "pass", "fail", "blocked", "needs-design"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface Citation {
  /** "file": a project file, optionally with a line range; "id": a document, requirement or criterion id. */
  type: "file" | "id";
  path?: string;
  from?: number;
  to?: number;
  id?: string;
}
export interface Finding {
  id: string;
  summary: string;
  /** Agent id that should fix it; required on a failed verdict. */
  owner?: string;
  path?: string;
  line?: number;
}
export interface InjectionFlag {
  file: string;
  line: number;
  /** A short summary, never the planted text. */
  summary: string;
}
export interface ControlRecord {
  schema: 1;
  attempt: string;
  inputs: Array<{ ref: string; sha256: string }>;
  changed_paths: string[];
  outcome: Outcome;
  findings: Finding[];
  blockers: Array<{ summary: string }>;
  injection_flags: InjectionFlag[];
  citations: Citation[];
  /** Ids of `smsai check` runs the handoff relies on. */
  check_runs: string[];
  /** Documents the stage made, by kind (a kind of the stage's `produces`); the runner pins them for the next stages. */
  produced?: Array<{ kind: string; path: string }>;
}

const text: Schema = { type: "string", minLength: 1 };
const short: Schema = { type: "string", minLength: 1, pattern: /^[^\n]{1,300}$/ };
export const CONTROL_SCHEMA: Schema = {
  type: "object",
  fields: {
    schema: { type: "integer", min: CONTROL_SCHEMA_VERSION, max: CONTROL_SCHEMA_VERSION },
    attempt: text,
    inputs: { type: "array", items: { type: "object", fields: { ref: text, sha256: { type: "string", pattern: /^[0-9a-f]{64}$/ } } } },
    changed_paths: { type: "array", items: text, unique: true },
    outcome: { type: "string", enum: OUTCOMES },
    findings: {
      type: "array",
      items: {
        type: "object",
        fields: {
          id: text,
          summary: short,
          owner: { type: "string", minLength: 1, optional: true },
          path: { ...text, optional: true },
          line: { type: "integer", min: 1, optional: true },
        },
      },
    },
    blockers: { type: "array", items: { type: "object", fields: { summary: short } } },
    injection_flags: { type: "array", items: { type: "object", fields: { file: text, line: { type: "integer", min: 1 }, summary: short } } },
    citations: {
      type: "array",
      items: {
        type: "object",
        fields: {
          type: { type: "string", enum: ["file", "id"] },
          path: { ...text, optional: true },
          from: { type: "integer", min: 1, optional: true },
          to: { type: "integer", min: 1, optional: true },
          id: { ...text, optional: true },
        },
      },
    },
    check_runs: { type: "array", items: text, unique: true },
    produced: { type: "array", items: { type: "object", fields: { kind: text, path: text } }, optional: true },
  },
};

/** Shape problems, with field paths such as `citations[2].from`. */
export function checkControlShape(v: unknown): Problem[] {
  const problems: Problem[] = validate(CONTROL_SCHEMA, v).map((i) => ({ code: "schema", at: i.path || "(record)", message: i.message }));
  if (problems.length > 0) return problems;
  const r = v as ControlRecord;
  r.citations.forEach((c, i) => {
    if (c.type === "file" && c.path === undefined) problems.push({ code: "schema", at: `citations[${i}].path`, message: "a file citation needs a path" });
    if (c.type === "id" && c.id === undefined) problems.push({ code: "schema", at: `citations[${i}].id`, message: "an id citation needs an id" });
    if (c.type === "id" && (c.path !== undefined || c.from !== undefined || c.to !== undefined)) problems.push({ code: "schema", at: `citations[${i}]`, message: "an id citation has no path or lines" });
    if (c.type === "file" && c.id !== undefined) problems.push({ code: "schema", at: `citations[${i}].id`, message: "a file citation has no id" });
    if (c.to !== undefined && c.from === undefined) problems.push({ code: "schema", at: `citations[${i}].from`, message: "a range needs its first line" });
  });
  return problems;
}

const MAX_CITED_BYTES = 8 * 1024 * 1024;

function lineCount(real: string): number | null {
  if (statSync(real).size > MAX_CITED_BYTES) return null;
  const t = readFileSync(real, "utf8");
  if (t.length === 0) return 0;
  const n = t.split("\n").length;
  return t.endsWith("\n") ? n - 1 : n;
}

/** A `path[:from[-to]]` claim: the file exists inside the project, is not a secret file, and the lines exist. */
export function checkFileLines(projectDir: string, at: string, path: string, from?: number, to?: number): Problem | null {
  const rel = safeRelative(path);
  if (!rel) return { code: "citation", at, message: `${JSON.stringify(path)} is not a project-relative path` };
  if (isSecretPath(rel)) return { code: "citation", at, message: `${rel} is a protected file and cannot be cited` };
  const real = resolveInside(projectDir, rel);
  if (!real) return { code: "citation", at, message: `${rel} does not exist in the project` };
  if (from === undefined) return null;
  const last = to ?? from;
  if (last < from) return { code: "citation", at, message: `${rel}: line range ${from}-${last} is backwards` };
  const lines = lineCount(real);
  if (lines === null) return { code: "citation", at, message: `${rel} is too large to check line numbers` };
  if (last > lines) return { code: "citation", at, message: `${rel} has ${lines} line(s); the citation reaches line ${last}` };
  return null;
}

export interface CitationDeps {
  projectDir: string;
  knownId?: ((id: string) => boolean) | undefined;
}

/** Every citation, finding location and check-run id of the record must exist (R59). Check-run evidence is judged separately. */
export function checkCitations(rec: ControlRecord, runDir: string, deps: CitationDeps): Problem[] {
  const problems: Problem[] = [];
  rec.citations.forEach((c, i) => {
    const at = `citations[${i}]`;
    if (c.type === "file") {
      const p = checkFileLines(deps.projectDir, at, c.path!, c.from, c.to);
      if (p) problems.push(p);
    } else if (!deps.knownId || !deps.knownId(c.id!)) {
      problems.push({ code: "citation", at, message: `id ${c.id} is not known` });
    }
  });
  rec.findings.forEach((f, i) => {
    if (f.path === undefined) return;
    const p = checkFileLines(deps.projectDir, `findings[${i}]`, f.path, f.line);
    if (p) problems.push(p);
  });
  rec.check_runs.forEach((id, i) => {
    let known = false;
    try {
      known = existsSync(checkPaths(runDir, id).record);
    } catch {
      known = false;
    }
    if (!known) problems.push({ code: "citation", at: `check_runs[${i}]`, message: `check run ${id} does not exist` });
  });
  return problems;
}
