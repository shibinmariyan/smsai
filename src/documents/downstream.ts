// "Changes flow downstream" (plan section 3, R32). Pure functions over loaded documents, repository files only:
//  - a document is built on another when its front matter names it under `brd`, `tdd`, `lld` or `ts`;
//  - when a document that others are built on is superseded by an approved document, everything built on it
//    (transitively) needs re-approval, and finished work on it (IMPL, QA, SEC) needs fix;
//  - an approved document whose body no longer matches its recorded hash has a void approval.
import { readFileSync } from "node:fs";
import { writeFileAtomic } from "../core/json-file.ts";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { supersedesOf } from "./indexes.ts";
import { restageIfIndexed } from "./approvals.ts";
import { loadDocuments, type DocInfo, type DocType } from "./types.ts";

/** Front matter keys that say "built on". Not `supersedes` (that is a replacement) and not the free-form `links`. */
export const DEPENDENCY_KEYS = ["brd", "tdd", "lld", "ts"] as const;
/** Types that carry a user approval, so a change upstream sends them back for re-approval. */
export const REAPPROVAL_TYPES: readonly DocType[] = ["TDD", "LLD", "TS"];
/** Types that record finished work, which a change upstream marks *needs fix*. */
export const WORK_TYPES: readonly DocType[] = ["IMPL", "QA", "SEC"];

export interface StaleItem {
  /** `parent-superseded`: built on a document that an approved document supersedes. `approval-void`: edited after approval. */
  kind: "parent-superseded" | "approval-void";
  id: string;
  type: DocType;
  /** What must happen: re-approve (approval documents), fix (finished work), or review (not approved yet). */
  action: "re-approve" | "needs-fix" | "review";
  wasApproved: boolean;
  /** Task id of the document (`task:` in the front matter), so the runner can mark the tracker row *needs fix*. */
  task?: string;
  /** parent-superseded: the superseded document this one is built on, its approved hash (or body hash) and the approved superseder. */
  parent?: string;
  parentHash?: string;
  supersededBy?: string;
  supersededByHash?: string;
  /** The superseding document supersedes the parent only in part. */
  partial?: boolean;
  /** approval-void: recorded and current body hash. */
  approvedHash?: string;
  currentHash?: string;
  reason: string;
}

const refsOf = (d: DocInfo): string[] => {
  const out = new Set<string>();
  for (const k of DEPENDENCY_KEYS) {
    const v = d.meta[k];
    for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string" && x !== d.id) out.add(x);
  }
  return [...out];
};

/** Documents built on `id`, directly or through others, in id order. Never contains `id`; cycles are safe. */
export function downstreamOf(docs: DocInfo[], id: string): DocInfo[] {
  const children = new Map<string, DocInfo[]>();
  for (const d of docs) for (const r of refsOf(d)) (children.get(r) ?? children.set(r, []).get(r)!).push(d);
  const seen = new Set<string>([id]);
  const out: DocInfo[] = [];
  const queue = [id];
  while (queue.length > 0) {
    for (const c of children.get(queue.shift()!) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      queue.push(c.id);
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** True when the document carries an approval whose hash still matches its body. */
export const hasValidApproval = (d: DocInfo): boolean => d.approved !== null && d.approved.hash === d.bodyHash;

export interface Reapproval {
  parent: string;
  superseder: string;
  by: string;
  at: string;
  hash: string;
}

function reapprovalsOf(d: DocInfo): Reapproval[] {
  const raw = d.meta.reapproved;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    const o = r as Record<string, unknown>;
    return o && typeof o === "object" && typeof o.parent === "string" && typeof o.superseder === "string" && typeof o.hash === "string"
      ? [{ parent: o.parent, superseder: o.superseder, by: String(o.by ?? ""), at: String(o.at ?? ""), hash: o.hash }]
      : [];
  });
}

/**
 * Everything that is out of date, from the documents alone (no run folder, no log):
 *  1. approval-void: approved, but the body hash differs from the recorded one (or the record is malformed);
 *  2. parent-superseded: built on a document that a document with a valid approval supersedes, unless the document
 *     itself is superseded (dead) or was re-approved against that superseder at its current body hash.
 * An approval counts only while its own hash matches, so editing the superseding document withdraws the effect.
 */
export function staleApprovals(docs: DocInfo[]): StaleItem[] {
  const out: StaleItem[] = [];
  const byId = new Map(docs.map((d) => [d.id, d]));
  const wholeSuperseded = new Set<string>();
  for (const d of docs) for (const s of supersedesOf(d.meta)) if (!s.partial) wholeSuperseded.add(s.id);

  for (const d of docs) {
    if (!("approved" in d.meta)) continue;
    const a = d.approved;
    if (!a || !a.by || !a.at || !/^[0-9a-f]{64}$/.test(a.hash)) {
      out.push({ kind: "approval-void", id: d.id, type: d.type, action: "re-approve", wasApproved: true, ...taskOf(d), currentHash: d.bodyHash, reason: `${d.id}: the approval record is malformed; the approval is void` });
    } else if (a.hash !== d.bodyHash) {
      out.push({ kind: "approval-void", id: d.id, type: d.type, action: "re-approve", wasApproved: true, ...taskOf(d), approvedHash: a.hash, currentHash: d.bodyHash, reason: `${d.id}: edited after approval (approved ${a.hash}, now ${d.bodyHash}); the approval is void` });
    }
  }

  const seen = new Set<string>();
  for (const s of docs) {
    if (!hasValidApproval(s)) continue;
    for (const sup of supersedesOf(s.meta)) {
      const parent = byId.get(sup.id);
      if (!parent) continue;
      for (const d of downstreamOf(docs, parent.id)) {
        if (d.id === s.id || wholeSuperseded.has(d.id)) continue;
        const key = `${d.id}\u0000${parent.id}\u0000${s.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (reapprovalsOf(d).some((r) => r.parent === parent.id && r.superseder === s.id && r.hash === d.bodyHash && hasValidApproval(d))) continue;
        const parentHash = parent.approved?.hash ?? parent.bodyHash;
        const wasApproved = hasValidApproval(d);
        const action: StaleItem["action"] = WORK_TYPES.includes(d.type) ? "needs-fix" : REAPPROVAL_TYPES.includes(d.type) && wasApproved ? "re-approve" : "review";
        const what = action === "needs-fix" ? "finished work on it needs fix" : action === "re-approve" ? "it needs re-approval" : "it needs review";
        out.push({
          kind: "parent-superseded", id: d.id, type: d.type, action, wasApproved, ...taskOf(d),
          parent: parent.id, parentHash, supersededBy: s.id, supersededByHash: s.approved!.hash, partial: sup.partial || undefined,
          reason: `${d.id} is built on ${parent.id} (${parentHash}), which ${s.id}${sup.partial ? " supersedes in part" : " supersedes"}; ${what}`,
        });
      }
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id) || a.kind.localeCompare(b.kind) || (a.parent ?? "").localeCompare(b.parent ?? ""));
}

function taskOf(d: DocInfo): { task?: string } {
  return typeof d.meta.task === "string" && d.meta.task !== "" ? { task: d.meta.task } : {};
}

/** Gate check for one document before work builds on it: it must be approved, the hash must match, and nothing stale applies. */
export function gateDocument(docs: DocInfo[], id: string): { ok: boolean; reasons: string[] } {
  const d = docs.find((x) => x.id === id);
  if (!d) return { ok: false, reasons: [`${id} does not exist`] };
  const reasons: string[] = [];
  if (!d.approved) reasons.push(`${id} is not approved`);
  for (const s of staleApprovals(docs)) if (s.id === id && s.action !== "review") reasons.push(s.reason);
  for (const s of staleApprovals(docs)) if (s.id === id && s.action === "review" && !d.approved) reasons.push(s.reason);
  return { ok: reasons.length === 0, reasons };
}

export interface RepositoryCheck {
  ok: boolean;
  /** Everything stale, both kinds. */
  stale: StaleItem[];
  /** Documents that need re-approval (void approval, or built on a superseded parent). */
  reapprove: string[];
  /** Finished work (IMPL, QA, SEC) that needs fix, with the task ids to mark in the tracker. */
  needsFix: { id: string; task?: string; reason: string }[];
  unreadable: { path: string; error: string }[];
}

/** For `smsai doctor --verify-approvals`: reads the documents folder only. */
export function checkDownstream(docsDir: string): RepositoryCheck {
  const { docs, unreadable } = loadDocuments(docsDir);
  const stale = staleApprovals(docs);
  const reapprove = [...new Set(stale.filter((s) => s.action === "re-approve").map((s) => s.id))].sort();
  const needsFix = stale.filter((s) => s.action === "needs-fix").map((s) => ({ id: s.id, ...(s.task ? { task: s.task } : {}), reason: s.reason }));
  return { ok: stale.length === 0 && unreadable.length === 0, stale, reapprove, needsFix, unreadable };
}

/**
 * Record the user's re-approval of `docPath` against a superseder. Refuses a hash that is not the current body's and
 * a document that is not currently approved. The body hash is unchanged by this write, so the original approval stands.
 */
export function writeReapproval(docPath: string, parent: string, superseder: string, record: { by: string; at: string }, hash: string): void {
  const doc = parseDocument(readFileSync(docPath, "utf8"), docPath);
  if (hash !== doc.bodyHash) throw new Error(`hash ${hash} is not the body hash of ${docPath} (${doc.bodyHash})`);
  const a = doc.meta.approved as { hash?: string } | undefined;
  if (!a || a.hash !== doc.bodyHash) throw new Error(`${docPath} has no valid approval; re-approval needs the document approved first`);
  const prior = (Array.isArray(doc.meta.reapproved) ? doc.meta.reapproved : []).filter((r) => !(r && (r as Reapproval).parent === parent && (r as Reapproval).superseder === superseder));
  writeFileAtomic(docPath, serializeDocument({ ...doc.meta, reapproved: [...prior, { parent, superseder, by: record.by, at: record.at, hash }] }, doc.body));
  restageIfIndexed(docPath);
}
