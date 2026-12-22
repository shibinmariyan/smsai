// Traceability gate (R33), runner only, no model, phased (plan section 3). Each phase checks what exists by then:
//   every phase  (a) nothing cites an id that does not exist
//   lld          (b) every requirement and criterion has an LLD item, a task and a planned test
//   test-spec    (c) every criterion has test cases in a test spec
//   qa           (d) every criterion has a test that ran and passed (the passing tests are an input, nothing is run here)
// Phases are not cumulative beyond (a): in the bug tier test-spec runs before lld.
import { lifecycleOf } from "./indexes.ts";
import { loadDocuments, type DocInfo } from "./types.ts";
import { REQ_ID_SOURCE, type TestInfo } from "./test-scan.ts";
import { QUESTIONS_FILE, readQuestions } from "./questions.ts";
import { join } from "node:path";

export type TracePhase = "any" | "lld" | "test-spec" | "qa";

export interface PassingTest {
  name: string;
  /** If given, must match the test's file (suffix match); otherwise the name alone matches. */
  file?: string;
}

export interface TraceFinding {
  code: "unknown-id" | "no-lld-item" | "no-task" | "no-planned-test" | "no-test-case" | "no-test" | "no-passing-test" | "unreadable-document";
  /** The requirement, criterion or cited id. */
  id: string;
  /** Where the problem is (document id, or test file::name). */
  where?: string;
  message: string;
}

export interface TraceResult {
  ok: boolean;
  phase: TracePhase;
  findings: TraceFinding[];
  /** Tests that cite nothing: listed, never a failure. */
  uncitedTests: TestInfo[];
  /** Requirement and criterion ids that were required at this phase. */
  required: string[];
}

export interface TraceInput {
  docsDir: string;
  phase: TracePhase;
  /** Tests found in the project (see test-scan.ts). Needed for the qa phase; checked for unknown ids at every phase. */
  tests?: TestInfo[];
  /** Tests that ran and passed under `smsai check`. Needed for the qa phase. */
  passing?: PassingTest[];
}

const ANY_ID = new RegExp(`\\b(?:${REQ_ID_SOURCE}|FEAT-\\d+|Q-\\d{3,}|(?:BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG)-\\d{6})\\b`, "g");
const DEF_PREFIX = /^\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|\|\s*)?(?:\*\*|`)?\s*/;
const isCriterion = (id: string): boolean => /\.AC\d+$/.test(id);
const isRequirement = (id: string): boolean => id.startsWith("BR-") && !isCriterion(id);

interface Cite {
  id: string;
  section: string;
}

function fencedFlags(lines: string[]): boolean[] {
  let f = false;
  return lines.map((l) => {
    const fence = /^\s*(```|~~~)/.test(l);
    const r = f || fence;
    if (fence) f = !f;
    return r;
  });
}

/** Ids a BRD defines: an id at the start of a heading, list item or table row. */
function definitionsOf(d: DocInfo): { defs: Set<string>; defLines: Set<number> } {
  const defs = new Set<string>();
  const defLines = new Set<number>();
  const lines = d.body.split(/\r?\n/);
  const fenced = fencedFlags(lines);
  lines.forEach((l, i) => {
    if (fenced[i]) return;
    const m = new RegExp(`^(?:${REQ_ID_SOURCE}|FEAT-\\d+)\\b`).exec(l.replace(DEF_PREFIX, ""));
    if (m) {
      defs.add(m[0]);
      defLines.add(i);
    }
  });
  return { defs, defLines };
}

function walkStrings(v: unknown, fn: (s: string) => void): void {
  if (typeof v === "string") fn(v);
  else if (Array.isArray(v)) v.forEach((x) => walkStrings(x, fn));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => walkStrings(x, fn));
}

/** Every id the document cites, with the heading of the section it appears in (front matter: section ""). */
function citesOf(d: DocInfo, skipLines: Set<number> = new Set()): Cite[] {
  const out: Cite[] = [];
  for (const [k, v] of Object.entries(d.meta)) {
    if (k === "id" || k === "approved") continue;
    walkStrings(v, (s) => (s.match(ANY_ID) ?? []).forEach((id) => out.push({ id, section: "" })));
  }
  const lines = d.body.split(/\r?\n/);
  const fenced = fencedFlags(lines);
  let section = "";
  lines.forEach((l, i) => {
    const h = !fenced[i] ? /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(l) : null;
    if (h) section = h[1]!;
    if (skipLines.has(i)) return;
    for (const m of l.matchAll(ANY_ID)) out.push({ id: m[0], section });
  });
  return out;
}

function covered(cited: Set<string>, id: string): boolean {
  if (cited.has(id)) return true;
  if (!isRequirement(id)) return false;
  for (const c of cited) if (c.startsWith(`${id}.AC`)) return true;
  return false;
}

export function traceGate(input: TraceInput): TraceResult {
  const { docs, unreadable } = loadDocuments(input.docsDir);
  const findings: TraceFinding[] = unreadable.map((u) => ({ code: "unreadable-document", id: u.path, message: `${u.path} cannot be read, so it cannot be traced: ${u.error}` }));
  const life = lifecycleOf(docs);
  const tests = input.tests ?? [];

  // What exists.
  const exists = new Set<string>(docs.map((d) => d.id));
  const required = new Set<string>();
  const citesByDoc = new Map<string, Cite[]>();
  for (const d of docs) {
    if (d.type === "BRD") {
      const { defs, defLines } = definitionsOf(d);
      defs.forEach((id) => {
        exists.add(id);
        if (life.get(d.id) !== "superseded" && id.startsWith("BR-")) required.add(id);
      });
      citesByDoc.set(d.id, citesOf(d, defLines));
    } else citesByDoc.set(d.id, citesOf(d));
  }
  const registerFile = join(input.docsDir, QUESTIONS_FILE);
  readQuestions(registerFile).forEach((q) => exists.add(q.id));

  // (a) every phase.
  for (const [docId, cites] of citesByDoc) {
    const seen = new Set<string>();
    for (const c of cites) {
      if (exists.has(c.id) || seen.has(c.id)) continue;
      seen.add(c.id);
      findings.push({ code: "unknown-id", id: c.id, where: docId, message: `${docId} cites ${c.id}, which does not exist` });
    }
  }
  for (const t of tests) {
    for (const id of t.covers) {
      if (!exists.has(id)) findings.push({ code: "unknown-id", id, where: `${t.file}::${t.name}`, message: `test ${t.file}::${t.name} cites ${id}, which does not exist` });
    }
  }

  const reqs = [...required].sort();
  const criteria = reqs.filter(isCriterion);
  const byType = (type: string): DocInfo[] => docs.filter((d) => d.type === type);
  const citeSet = (ds: DocInfo[], only?: (c: Cite) => boolean): Set<string> => {
    const s = new Set<string>();
    for (const d of ds) for (const c of citesByDoc.get(d.id)!) if (!only || only(c)) s.add(c.id);
    return s;
  };

  if (input.phase === "lld") {
    const llds = byType("LLD");
    const lldCited = citeSet(llds);
    const tasked = citeSet(llds.filter((d) => typeof d.meta.task === "string" && d.meta.task !== ""));
    const plannedTests = citeSet(llds, (c) => /test/i.test(c.section));
    citeSet(byType("TS")).forEach((id) => plannedTests.add(id));
    for (const id of reqs) {
      if (!covered(lldCited, id)) findings.push({ code: "no-lld-item", id, message: `${id} has no LLD item` });
      else if (!covered(tasked, id)) findings.push({ code: "no-task", id, message: `${id} is in an LLD that names no task` });
      if (!covered(plannedTests, id)) findings.push({ code: "no-planned-test", id, message: `${id} has no planned test (cite it in an LLD test section or a test spec)` });
    }
  } else if (input.phase === "test-spec") {
    const specCited = citeSet(byType("TS"));
    for (const id of criteria) if (!specCited.has(id)) findings.push({ code: "no-test-case", id, message: `${id} has no test case in a test spec` });
  } else if (input.phase === "qa") {
    const passing = input.passing ?? [];
    const norm = (p: string): string => p.replace(/\\/g, "/");
    const passed = (t: TestInfo): boolean => passing.some((p) => p.name === t.name && (p.file === undefined || norm(t.file).endsWith(norm(p.file)) || norm(p.file).endsWith(norm(t.file))));
    for (const id of criteria) {
      const citing = tests.filter((t) => t.covers.includes(id));
      if (citing.length === 0) findings.push({ code: "no-test", id, message: `${id} has no test citing it` });
      else if (!citing.some(passed)) findings.push({ code: "no-passing-test", id, message: `${id} has tests (${citing.map((t) => `${t.file}::${t.name}`).join(", ")}) but none ran and passed` });
    }
  }

  const needed = input.phase === "lld" ? reqs : input.phase === "any" ? [] : criteria;
  return { ok: findings.length === 0, phase: input.phase, findings, uncitedTests: tests.filter((t) => t.covers.length === 0), required: needed };
}

