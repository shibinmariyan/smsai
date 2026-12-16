// Record checks (plan section 8 item 19, R58). Changes to a run's records are caught by `run/integrity.ts` (a copy of each record's
// hash outside the project). This adds the second half of R58: an approval whose view was never shown. The approvals file lives
// outside the project and only `smsai approve` and `approval-view` write it, but a record put there by hand has no view record.
import type { Problem } from "../run/types.ts";

export interface ApprovalLike {
  subject: string;
  ref: string;
  sha256: string;
  at?: string;
}
export interface ShownLike extends ApprovalLike {}

/** Approvals with no view at the same subject, ref and hash, or whose only views came after them. */
export function unseenApprovals(approvals: readonly ApprovalLike[], shown: readonly ShownLike[]): Problem[] {
  const out: Problem[] = [];
  for (const a of approvals) {
    const views = shown.filter((s) => s.subject === a.subject && s.ref === a.ref && s.sha256 === a.sha256);
    const before = views.some((v) => v.at === undefined || a.at === undefined || v.at <= a.at);
    if (views.length === 0) out.push({ code: "approval-unseen", at: `${a.subject} ${a.ref}`, message: `approved at ${a.sha256.slice(0, 12)} but no view of that hash was ever shown` });
    else if (!before) out.push({ code: "approval-before-view", at: `${a.subject} ${a.ref}`, message: `approved at ${a.sha256.slice(0, 12)} before its view was shown` });
  }
  return out;
}

/** Documents whose front matter carries an approval hash that no recorded view shows (`wasShown` is the documents package's check). */
export function unseenDocumentApprovals(docs: ReadonlyArray<{ id: string; approvedHash?: string | undefined }>, wasShown: (id: string, hash: string) => boolean): Problem[] {
  return docs
    .filter((d) => d.approvedHash !== undefined && !wasShown(d.id, d.approvedHash))
    .map((d) => ({ code: "approval-unseen", at: d.id, message: `${d.id} is approved at ${d.approvedHash!.slice(0, 12)} but no view of that hash was ever shown` }));
}
