// Frozen documents (R32): the approval record `approved: {by, at, hash}` is written into the front matter, the hash
// covers the body only. Anyone can recheck it from the repository alone, with no run folder or log.
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { git } from "../git/git.ts";
import { writeFileAtomic } from "../core/json-file.ts";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { loadDocuments } from "./types.ts";

export interface ApprovalProblem {
  id: string;
  path: string;
  kind: "hash-mismatch" | "malformed-record";
  expected?: string;
  actual?: string;
  message: string;
}

export interface VerifyResult {
  ok: boolean;
  checked: number;
  approved: number;
  problems: ApprovalProblem[];
  unreadable: { path: string; error: string }[];
}

const SHA256 = /^[0-9a-f]{64}$/;

/** Every approved document whose body no longer matches its recorded hash. For `smsai doctor --verify-approvals`. */
export function verifyApprovals(docsDir: string): VerifyResult {
  const { docs, unreadable } = loadDocuments(docsDir);
  const problems: ApprovalProblem[] = [];
  let approved = 0;
  for (const d of docs) {
    if (!("approved" in d.meta)) continue;
    approved++;
    const a = d.approved;
    if (!a || !a.by || !a.at || !SHA256.test(a.hash)) {
      problems.push({ id: d.id, path: d.path, kind: "malformed-record", message: `${d.id}: the approval record must be {by, at, hash} with a SHA-256 hash` });
    } else if (a.hash !== d.bodyHash) {
      problems.push({
        id: d.id,
        path: d.path,
        kind: "hash-mismatch",
        expected: a.hash,
        actual: d.bodyHash,
        message: `${d.id}: edited after approval (approved ${a.hash}, now ${d.bodyHash}); the approval is void`,
      });
    }
  }
  return { ok: problems.length === 0 && unreadable.length === 0, checked: docs.length, approved, problems, unreadable };
}

/** Write the approval record. Refuses a hash that is not the current body's, and a document already approved. */
export function writeApproval(docPath: string, record: { by: string; at: string }, hash: string): void {
  const doc = parseDocument(readFileSync(docPath, "utf8"), docPath);
  if (doc.meta.approved) throw new Error(`${docPath} is already approved; a change is a new document with supersedes`);
  if (hash !== doc.bodyHash) throw new Error(`hash ${hash} is not the body hash of ${docPath} (${doc.bodyHash})`);
  writeFileAtomic(docPath, serializeDocument({ ...doc.meta, approved: { by: record.by, at: record.at, hash } }, doc.body));
  restageIfIndexed(docPath);
}

/**
 * The runner stages accepted documents (engine, handoff acceptance). Its own front-matter write must not leave the staged
 * copy behind, or the clearance sees an unstaged change; so a document already in the index is staged again. Outside a
 * git repository, or for a document not in the index, nothing happens.
 */
export function restageIfIndexed(docPath: string): void {
  try {
    const dir = dirname(docPath), name = basename(docPath);
    if (git(dir, ["ls-files", "--", name]).trim() !== "") git(dir, ["add", "--", name]);
  } catch {
    // not a git repository: nothing to keep in step
  }
}
