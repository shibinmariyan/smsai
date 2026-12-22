// Release check (S5; plan section 5 rule 8, R38, and the M2 "unverified references are a failure" decision). Fails on: validator
// errors, any reference with `"verified": false` (or not true), secret-scan hits, and deny-list matches. The deny list is the
// maintainer's private list of company, client and ticket-system names, e-mail addresses and private URLs: plan rule 8 keeps it in
// the maintainer's local configuration and names no path, so the caller passes one; nothing is shipped.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { scanFiles } from "../gates/secret-scan.ts";
import { unverifiedReferences, validateSkills } from "./skills.ts";

export interface DenyList {
  /** Names matched as whole words, case-insensitively. */
  terms: string[];
  /** Regular expressions (case-insensitive), for e-mail addresses, private URLs and similar. */
  patterns: string[];
}

export interface ReleaseFailure {
  kind: "validator" | "unverified" | "secret" | "deny-list";
  file: string;
  line?: number;
  message: string;
}

export interface ReleaseOptions {
  /** JSON file `{ "schema": 1, "terms": [...], "patterns": [...] }`. A missing or invalid file is a failure, not a pass. */
  denyListPath?: string;
  denyList?: DenyList;
  /** Fail when no deny list was given (the maintainer's release run); otherwise the gap is a warning. */
  requireDenyList?: boolean;
}

export interface ReleaseResult {
  ok: boolean;
  failures: ReleaseFailure[];
  warnings: string[];
  denyListChecked: boolean;
}

/** Read a deny list file. Throws an Error naming the file when it cannot be read or is malformed. */
export function loadDenyList(path: string): DenyList {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`deny list ${path}: ${(e as Error).message}`);
  }
  const o = v as { schema?: unknown; terms?: unknown; patterns?: unknown } | null;
  const strs = (x: unknown): string[] | null => (x === undefined ? [] : Array.isArray(x) && x.every((s) => typeof s === "string" && s !== "") ? (x as string[]) : null);
  const terms = strs(o?.terms);
  const patterns = strs(o?.patterns);
  if (o === null || typeof o !== "object" || o.schema !== 1 || !terms || !patterns) throw new Error(`deny list ${path}: expected {"schema": 1, "terms": [non-empty strings], "patterns": [non-empty strings]}`);
  for (const p of patterns) {
    try {
      new RegExp(p, "i");
    } catch {
      throw new Error(`deny list ${path}: a pattern is not a valid regular expression`);
    }
  }
  return { terms, patterns };
}

/** Every regular file under `dir` (project-relative POSIX paths, sorted); symbolic links are not followed. */
export function listFiles(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, prefix)).sort()) {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    const st = lstatSync(join(dir, rel));
    if (st.isDirectory()) out.push(...listFiles(dir, rel));
    else if (st.isFile()) out.push(rel);
  }
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Deny-list matches per file and line. The finding names the entry's position in the list, never its text (the list is private). */
export function denyListMatches(root: string, files: readonly string[], list: DenyList): ReleaseFailure[] {
  const rules = [
    ...list.terms.map((t, i) => ({ label: `terms[${i}]`, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, "iu") })),
    ...list.patterns.map((p, i) => ({ label: `patterns[${i}]`, re: new RegExp(p, "i") })),
  ];
  const out: ReleaseFailure[] = [];
  for (const file of files) {
    const buf = readFileSync(join(root, file));
    if (buf.includes(0)) continue;
    buf.toString("utf8").split("\n").forEach((text, i) => {
      for (const r of rules) if (r.re.test(text)) out.push({ kind: "deny-list", file, line: i + 1, message: `${file}:${i + 1}: matches deny-list entry ${r.label}` });
    });
  }
  return out;
}

export function releaseCheck(skillsDir: string, opts: ReleaseOptions = {}): ReleaseResult {
  const failures: ReleaseFailure[] = [];
  const warnings: string[] = [];
  for (const i of validateSkills(skillsDir)) {
    if (i.severity === "error") failures.push({ kind: "validator", file: i.file, message: `${i.file}: ${i.message}` });
  }
  for (const u of unverifiedReferences(skillsDir)) {
    failures.push({ kind: "unverified", file: u.file, message: `${u.file}: reference ${u.skill}/${u.reference} is not verified (plan section 5 rule 6)${u.note ? `: ${u.note}` : ""}` });
  }
  let files: string[] = [];
  try {
    files = listFiles(skillsDir);
  } catch (e) {
    failures.push({ kind: "validator", file: skillsDir, message: `${skillsDir}: ${(e as Error).message}` });
  }
  for (const f of scanFiles(skillsDir, files).findings) {
    failures.push({ kind: "secret", file: f.file, line: f.line, message: `${f.message} [${f.kind}]` });
  }
  let list = opts.denyList;
  if (!list && opts.denyListPath) {
    try {
      list = loadDenyList(opts.denyListPath);
    } catch (e) {
      failures.push({ kind: "deny-list", file: opts.denyListPath, message: (e as Error).message });
    }
  }
  if (list) failures.push(...denyListMatches(skillsDir, files, list));
  else if (!opts.denyListPath) {
    const m = "no deny list given: company and client names were not checked";
    if (opts.requireDenyList) failures.push({ kind: "deny-list", file: skillsDir, message: m });
    else warnings.push(m);
  }
  return { ok: failures.length === 0, failures, warnings, denyListChecked: list !== undefined };
}
