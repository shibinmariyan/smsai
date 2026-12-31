// Gates the runner applies around a stage that read the documents and the questions register (plan sections 3 and 8):
//  - R61: an input document with an assumption nobody confirmed, answered or accepted blocks the stage;
//  - open blocker questions block the stage or document they name (section 3, open questions);
//  - E3 / R32: a document that is void or built on a superseded parent is not built on, and cannot be committed;
//  - R49: the files a stage changed against the stages the plan has.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyCheckEvidence } from "../gates/check.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { gateDocument, isBlocked, loadDocuments, QUESTIONS_FILE, readQuestions, staleApprovals, supersedesOf, type DocInfo } from "../documents/index.ts";
import { statusPorcelain } from "../git/git.ts";
import type { RunState } from "../core/tracker.ts";
import type { PinnedInput, RunLedger } from "./attempts.ts";
import { confirmedFacts } from "./branch.ts";
import { projectLayout } from "./clearance.ts";
import type { RunnerContext } from "./context.ts";
import { checkFileLines } from "./handoff.ts";
import { hashPinnedFile, resolveInside, sha256 } from "./inputs.ts";
import { notSmallReason } from "./trivial.ts";
import type { Problem } from "./types.ts";

const docsDirOf = (ctx: RunnerContext): string => join(ctx.projectDir, projectLayout(ctx.projectDir).docs);
const isDocRef = (ref: string): boolean => !ref.includes(":");

/** Document kinds a later stage builds on and must find approved and not stale (E3). */
export const GATED_DOCUMENT_KINDS: readonly string[] = ["brd", "tdd", "lld", "test-spec"];

// ---------------------------------------------------------------------------------------------------
// R61: assumptions

/** The hash an acceptance of one assumption is pinned to: its id and the words the user was shown. */
export const assumptionHash = (a: { id: string; text?: string; affects?: string; confirm?: string }): string =>
  sha256(JSON.stringify([a.id, a.text ?? "", a.affects ?? "", a.confirm ?? ""]));

/** The approval `ref` for an assumption of a document: `<project-relative path>#<id>`. */
export const assumptionRef = (path: string, id: string): string => `${path}#${id}`;

interface RawAssumption {
  id: string;
  text?: string;
  affects?: string;
  confirm?: string;
  status?: string;
  evidence?: string;
  question?: string;
}

function readAssumptions(ctx: RunnerContext, rel: string): { items: RawAssumption[]; bad: string[] } {
  const real = resolveInside(ctx.projectDir, rel);
  if (!real) return { items: [], bad: [] };
  let meta: Record<string, unknown>;
  try {
    meta = parseDocument(readFileSync(real, "utf8"), rel).meta;
  } catch {
    return { items: [], bad: [] }; // not a document with front matter: no assumptions to read (broken ones are not inputs, see hashPinnedFile)
  }
  const raw = meta.assumptions;
  if (raw === undefined) return { items: [], bad: [] };
  if (!Array.isArray(raw)) return { items: [], bad: ["assumptions must be a list"] };
  const items: RawAssumption[] = [];
  const bad: string[] = [];
  raw.forEach((a, i) => {
    const o = a as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || typeof o.id !== "string" || !/^A-\d{3,}$/.test(o.id)) bad.push(`assumptions[${i}] has no id of the form A-nnn`);
    else items.push({ ...(o as unknown as RawAssumption) });
  });
  return { items, bad };
}

/**
 * Every assumption in the stage's input documents must be confirmed (with evidence that resolves), answered (a question
 * the user answered or waived) or accepted by the user (an approval pinned to the assumption's words). Anything else is open.
 */
export function assumptionGaps(ctx: RunnerContext, runDir: string, task: string, pins: readonly PinnedInput[]): Problem[] {
  const gaps: Problem[] = [];
  const questions = readQuestions(join(docsDirOf(ctx), QUESTIONS_FILE));
  for (const pin of pins) {
    if (!isDocRef(pin.ref)) continue;
    const { items, bad } = readAssumptions(ctx, pin.ref);
    for (const b of bad) gaps.push({ code: "assumption-open", at: pin.ref, message: `${pin.ref}: ${b}` });
    for (const a of items) {
      const at = `${pin.ref}#${a.id}`;
      const what = `${a.id}${a.text ? ` (${a.text.replace(/\s+/g, " ").slice(0, 80)})` : ""}`;
      if (a.status === "confirmed" && typeof a.evidence === "string" && evidenceResolves(ctx, runDir, a.evidence)) continue;
      if (a.status === "answered" && typeof a.question === "string" && questions.some((q) => q.id === a.question && (q.status === "answered" || q.status === "waived"))) continue;
      if (ctx.approvals.isApproved({ subject: "assumption", ref: assumptionRef(pin.ref, a.id), sha256: assumptionHash(a), task })) continue;
      gaps.push({ code: "assumption-open", at, message: `${pin.ref}: assumption ${what} is not confirmed, answered or accepted by the user` });
    }
  }
  return gaps;
}

/** Confirmation evidence: a passing `smsai check` run of this run, or a `path:line` (or `path:from-to`) that exists. */
function evidenceResolves(ctx: RunnerContext, runDir: string, evidence: string): boolean {
  const e = evidence.trim();
  const m = /^(.+?):(\d+)(?:-(\d+))?$/.exec(e);
  if (m) return checkFileLines(ctx.projectDir, "evidence", m[1]!, Number(m[2]), m[3] ? Number(m[3]) : undefined) === null;
  return verifyCheckEvidence(runDir, e).ok;
}

// ---------------------------------------------------------------------------------------------------
// open blocker questions

/** Open blocker questions that name the stage or one of its input documents (by id). */
export function blockerGaps(ctx: RunnerContext, stage: string, pins: readonly PinnedInput[], docs: readonly DocInfo[]): Problem[] {
  const file = join(docsDirOf(ctx), QUESTIONS_FILE);
  const names = new Set<string>([stage]);
  for (const p of pins) {
    const d = isDocRef(p.ref) ? docs.find((x) => x.path === resolve(ctx.projectDir, p.ref)) : undefined;
    if (d) names.add(d.id);
  }
  const seen = new Set<string>();
  return [...names].flatMap((n) => isBlocked(file, n)).filter((q) => !seen.has(q.id) && seen.add(q.id)).map((q) => ({
    code: "question-blocker", at: q.id, message: `${q.id} is an open blocker question: ${q.text.replace(/\s+/g, " ").slice(0, 120)}`,
  }));
}

// ---------------------------------------------------------------------------------------------------
// E3: documents the run builds on

export const loadDocs = (ctx: RunnerContext): DocInfo[] => loadDocuments(docsDirOf(ctx)).docs;

const docOf = (ctx: RunnerContext, docs: readonly DocInfo[], ref: string): DocInfo | undefined => docs.find((x) => x.path === resolve(ctx.projectDir, ref));

/**
 * Before a stage builds on a brd, tdd, lld or test-spec: `gateDocument` for each of them. A document the user approved
 * through the runner's approval store but that has no approval record in its front matter is judged by that store alone
 * (the check "is approved" is the store's, already done); every other reason stops the stage.
 */
export function documentGaps(ctx: RunnerContext, pins: readonly PinnedInput[], docs: readonly DocInfo[]): Problem[] {
  const out: Problem[] = [];
  for (const p of pins) {
    if (!isDocRef(p.ref) || !GATED_DOCUMENT_KINDS.includes(p.kind)) continue;
    const d = docOf(ctx, docs, p.ref);
    if (!d) continue; // not a numbered document (a fact or a loose file): hash pinning covers it
    const g = gateDocument([...docs], d.id);
    for (const r of g.reasons) if (r !== `${d.id} is not approved` || d.approved) out.push({ code: "document-stale", at: p.ref, message: r });
  }
  return out;
}

/**
 * Why work done on these pinned inputs is out of date, if it is: a pinned design document that changed since (its body
 * hash differs from the pin, even when the changed text is approved again), that is gone, that an approved document
 * supersedes, or that is void or built on a superseded parent (documentGaps). Facts and the user's sources are left to
 * hash pinning. Used to reopen a finished stage built on such a document.
 */
export function pinnedChanges(ctx: RunnerContext, pins: readonly PinnedInput[], docs: readonly DocInfo[]): Problem[] {
  const out: Problem[] = [];
  for (const p of pins) {
    if (!isDocRef(p.ref) || !GATED_DOCUMENT_KINDS.includes(p.kind)) continue;
    const d = docOf(ctx, docs, p.ref);
    const now = hashPinnedFile(ctx.projectDir, p.ref);
    const by = d ? docs.find((x) => x.approved && supersedesOf(x.meta).some((s) => s.id === d.id)) : undefined;
    const why = now === null ? `${p.ref} is gone`
      : now !== p.sha256 ? `${d?.id ?? "it"} changed after this stage used it`
      : by ? `${d!.id} is superseded by ${by.id}`
      : null;
    if (why) out.push({ code: "document-changed", at: p.ref, message: why });
  }
  return out.length > 0 ? out : documentGaps(ctx, pins, docs);
}

/** Documents the run depends on (inputs of its attempts, documents its stages made) that are void or built on a superseded parent. */
export function staleDependencies(ctx: RunnerContext, ledger: RunLedger): Problem[] {
  const docs = loadDocs(ctx);
  const refs = new Set<string>(ledger.produced.map((d) => d.path));
  for (const a of ledger.attempts) for (const p of a.inputs) if (isDocRef(p.ref)) refs.add(p.ref);
  const ids = new Set<string>();
  for (const r of refs) {
    const d = docOf(ctx, docs, r);
    if (d) ids.add(d.id);
  }
  return staleApprovals([...docs]).filter((s) => ids.has(s.id)).map((s) => ({ code: "document-stale", at: s.id, message: s.reason }));
}

// ---------------------------------------------------------------------------------------------------
// R49: the change outgrew the plan

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[^/]+$|(^|\/)test_[^/]+\.py$|_test\.py$/i;

/** Stages the changed paths need that the plan lacks, with the reason for each (plan section 3, "Task tiers"). */
export function outgrownPlan(ctx: RunnerContext, ledger: RunLedger, state: RunState, paths: readonly string[]): { missing: string[]; reasons: string[] } {
  if (ledger.tier === "trivial") return { missing: [], reasons: [] }; // its own runner gates refuse these changes (not small)
  const has = (s: string): boolean => state.items.some((i) => i.name === s);
  const docs = projectLayout(ctx.projectDir).docs;
  const facts = confirmedFacts(ctx.projectDir);
  const missing = new Set<string>();
  const reasons: string[] = [];
  const need = (stage: string | string[], why: string, path: string): void => {
    const options = Array.isArray(stage) ? stage : [stage];
    if (options.some(has)) return;
    for (const s of options.slice(0, 1)) missing.add(s);
    reasons.push(`${path}: ${why}`);
  };
  for (const p of new Set(paths)) {
    if (p.startsWith(".smsai/") || p.startsWith(docs)) continue;
    const kind = notSmallReason(p, facts);
    if (kind === "migration") {
      // The bug tier never lists db-design; there the schema review is the database stage it can have (plan section 3, bug row).
      need(ledger.tier === "bug" ? "db-review" : "db-design", "a migration or schema file needs the database stages, which this plan does not have", p);
    } else if (kind === "infrastructure") need("infrastructure", "infrastructure files need the infrastructure stage, which this plan does not have", p);
    else if (kind === "authentication" && ledger.tier === "small" && !TEST_PATH.test(p)) need("tdd", "authentication code in a small task needs a technical design (TDD), which this tier does not have", p);
  }
  return { missing: [...missing], reasons };
}

/** Paths changed in the work tree since the run started (the tree was clean at start), outside `.smsai/`. Empty without git. */
export function worktreeChanges(ctx: RunnerContext): string[] {
  if (!ctx.gitChecks) return [];
  try {
    return statusPorcelain(ctx.projectDir).map((e) => e.path).filter((p) => !p.startsWith(".smsai/"));
  } catch {
    return [];
  }
}
