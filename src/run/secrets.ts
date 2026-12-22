// The runner's use of the secret scan's user side (plan section 8 item 16, R22): the project's added patterns, the user's
// approved false-positive marks, and the views the user is shown so that `smsai approve secret` can follow.
import { falsePositiveViews } from "../gates/secret-rules.ts";
import { isSecretFilePath, scanAddedLines, type FalsePositiveMark, type SecretFinding, type UserSecretRule } from "../gates/secret-scan.ts";
import type { SecretSupport } from "./context.ts";
import type { Problem } from "./types.ts";

export type SecretPrep = { ok: true; userRules: UserSecretRule[]; marks: FalsePositiveMark[] } | { ok: false; problems: Problem[] };

/** Load the project's rules and the marks that apply to the added lines. A rules file with problems yields no scan at all. */
export function prepareSecretScan(sec: SecretSupport | undefined, added: ReadonlyArray<{ file: string; line: number; text: string }>): SecretPrep {
  if (!sec) return { ok: true, userRules: [], marks: [] };
  const loaded = sec.load();
  if (loaded.problems.length > 0) return { ok: false, problems: loaded.problems.map((p) => ({ code: "secret-rules", at: p.at, message: p.message })) };
  const found = scanAddedLines(added.filter((a) => !isSecretFilePath(a.file)), { userRules: loaded.rules });
  return { ok: true, userRules: loaded.rules, marks: sec.marks(found) };
}

/** Record that the user is shown these findings, and return the lines that tell them how to mark a false positive. */
export function showFindings(sec: SecretSupport | undefined, findings: readonly SecretFinding[]): Problem[] {
  if (!sec) return [];
  const views = falsePositiveViews(findings);
  if (views.length === 0) return [];
  sec.shown(views);
  return views.map((v) => ({ code: "secret-false-positive", message: v.line }));
}
