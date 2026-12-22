// The secret scan's user side (plan section 8 item 16, R22): patterns a project adds, and the user's false-positive marks.
//  - A user rule can ADD patterns, never remove or loosen a built-in one: the file has no field that does either, and an
//    unknown field is refused.
//  - Only the user marks a finding as not a secret, with `smsai approve`, pinned to the file and a hash of the matched line
//    value; a changed line hashes differently and is scanned again. An agent cannot write the approval (ask-list command,
//    stored outside the project), so this module only READS approvals and renders what the user is shown.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../core/json-file.ts";
import type { FalsePositiveMark, SecretFinding, UserSecretRule } from "./secret-scan.ts";

export const SECRET_RULES_FILE = ".smsai/secret-rules.json";
export const FALSE_POSITIVE_SUBJECT = "secret-false-positive";
const MAX_PATTERN = 200;
const MAX_RULES = 50;
const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;

export interface SecretRuleProblem {
  at: string;
  message: string;
}
export interface LoadedSecretRules {
  rules: UserSecretRule[];
  problems: SecretRuleProblem[];
}

/** Nested or adjacent unbounded repetition, the usual cause of catastrophic backtracking: `(a+)+`, `(.*)*`, `(a|b*)+`. */
const RISKY = /\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)[*+{]|\([^()]*\|[^()]*\)[*+]/;

/** Validate a rules document: `{ "schema": 1, "patterns": [{ "id", "pattern", "reason" }] }`. */
export function compileSecretRules(doc: unknown): LoadedSecretRules {
  const problems: SecretRuleProblem[] = [];
  const rules: UserSecretRule[] = [];
  const bad = (at: string, message: string): void => void problems.push({ at, message });
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return { rules, problems: [{ at: "$", message: "a secret-rules file is one JSON object" }] };
  const obj = doc as Record<string, unknown>;
  if (obj["schema"] !== 1) bad("schema", 'must be 1 ("schema": 1)');
  for (const k of Object.keys(obj)) if (k !== "schema" && k !== "patterns") bad(k, "unknown field; a rule can only add patterns, never remove or loosen the built-in ones");
  const list = obj["patterns"];
  if (!Array.isArray(list)) {
    bad("patterns", "must be a list");
    return { rules, problems };
  }
  if (list.length > MAX_RULES) bad("patterns", `at most ${MAX_RULES} patterns`);
  const seen = new Set<string>();
  list.slice(0, MAX_RULES).forEach((e: unknown, i) => {
    const at = `patterns[${i}]`;
    if (e === null || typeof e !== "object" || Array.isArray(e)) return bad(at, 'must be an object with "id", "pattern" and "reason"');
    const r = e as Record<string, unknown>;
    for (const k of Object.keys(r)) if (!["id", "pattern", "reason"].includes(k)) bad(`${at}.${k}`, "unknown field");
    const id = r["id"];
    const pattern = r["pattern"];
    if (typeof id !== "string" || !ID_RE.test(id)) return bad(`${at}.id`, "an id is 2 to 40 lowercase letters, digits or dashes, starting with a letter");
    if (seen.has(id)) return bad(`${at}.id`, `duplicate id ${id}`);
    seen.add(id);
    if (typeof r["reason"] !== "string" || r["reason"].trim() === "") return bad(`${at}.reason`, 'every pattern needs a "reason"');
    if (typeof pattern !== "string" || pattern === "") return bad(`${at}.pattern`, "must be a non-empty regular expression");
    if (pattern.length > MAX_PATTERN) return bad(`${at}.pattern`, `longer than ${MAX_PATTERN} characters`);
    if (RISKY.test(pattern)) return bad(`${at}.pattern`, "nested repetition can run for a very long time on one line; use a bounded form");
    let re: RegExp;
    try {
      re = new RegExp(pattern, "g");
    } catch (err) {
      return bad(`${at}.pattern`, `not a valid regular expression: ${(err as Error).message}`);
    }
    if (re.test("")) return bad(`${at}.pattern`, "matches an empty line, so it would flag everything");
    re.lastIndex = 0;
    rules.push({ id, re });
  });
  return { rules, problems };
}

/** Read `.smsai/secret-rules.json`; no file means no added patterns. A bad file yields problems and NO rules, and the caller stops. */
export function loadSecretRules(projectDir: string): LoadedSecretRules {
  const file = join(projectDir, SECRET_RULES_FILE);
  if (!existsSync(file)) return { rules: [], problems: [] };
  try {
    const r = compileSecretRules(readJson(file));
    return r.problems.length > 0 ? { rules: [], problems: r.problems } : r;
  } catch (err) {
    return { rules: [], problems: [{ at: SECRET_RULES_FILE, message: (err as Error).message }] };
  }
}

// ---- false positives -----------------------------------------------------------------------------------------

/** The reference an approval names: `<file>:<line>`. */
export const markRef = (f: Pick<SecretFinding, "file" | "line">): string => `${f.file}:${f.line}`;

/** The full SHA-256 an approval is pinned to (`smsai approve` takes a full hash): file, line and the finding's value hash. */
export function markHash(f: Pick<SecretFinding, "file" | "line" | "hash">): string {
  return createHash("sha256").update(`${FALSE_POSITIVE_SUBJECT}\0${f.file}\0${f.line}\0${f.hash}`).digest("hex");
}

export interface MarkApproval {
  subject: string;
  ref: string;
  sha256: string;
}

/** Marks for the user's approvals that match a finding exactly (file, line and hash). Used with `scanLines`' `falsePositives`. */
export function marksFromApprovals(findings: readonly SecretFinding[], approvals: readonly MarkApproval[]): FalsePositiveMark[] {
  const approved = new Set(approvals.filter((a) => a.subject === FALSE_POSITIVE_SUBJECT).map((a) => `${a.ref}\0${a.sha256}`));
  return findings.filter((f) => f.line > 0 && f.kind !== "secret-file" && approved.has(`${markRef(f)}\0${markHash(f)}`)).map((f) => ({ file: f.file, line: f.line, hash: f.hash }));
}

/**
 * What `smsai approval-view`-style output shows for each open finding, and what the runner records as shown: file, line
 * and kind, never the value. A P1 file (`secret-file`, line 0) cannot be marked: the file must leave the change.
 */
export function falsePositiveViews(findings: readonly SecretFinding[]): Array<{ subject: string; ref: string; sha256: string; line: string }> {
  return findings
    .filter((f) => f.line > 0 && f.kind !== "secret-file")
    .map((f) => ({
      subject: FALSE_POSITIVE_SUBJECT,
      ref: markRef(f),
      sha256: markHash(f),
      line: `${markRef(f)} ${f.kind}${f.rule ? ` ${f.rule}` : ""}: if this is not a secret, run: smsai approve secret ${markRef(f)} --hash ${markHash(f)}`,
    }));
}
