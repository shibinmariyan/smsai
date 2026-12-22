// Personal-data warnings (plan section 8 item 15, "Personal data"; R5). A warning class next to the secret scan: it
// never blocks, and it reports file, line and kind, NEVER the value (not even a hash, because a hash of an e-mail
// address can be guessed). Shapes: e-mail addresses, phone numbers, card numbers that pass the Luhn check, and the
// national id formats the project configures in `.smsai/personal-data.json`. Scope: changed files under the docs
// folder, test fixtures, and handoffs (`inScope`).
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../core/json-file.ts";

export type PersonalKind = "email" | "phone" | "card" | "national-id";

export interface PersonalFinding {
  file: string;
  /** 1-based. */
  line: number;
  kind: PersonalKind;
  /** The project's national-id pattern that matched (kind "national-id" only). */
  rule?: string;
  message: string;
}

export interface NationalIdRule {
  id: string;
  re: RegExp;
}

export interface PersonalScanOptions {
  nationalIds?: readonly NationalIdRule[];
}

/** Longest line scanned: bounds the cost of a project pattern on a minified file. */
export const PERSONAL_MAX_LINE = 2000;
export const PERSONAL_DATA_FILE = ".smsai/personal-data.json";

const LABEL: Record<PersonalKind, string> = {
  email: "e-mail address",
  phone: "phone number",
  card: "card number (passes the Luhn check)",
  "national-id": "national id in a format the project configured",
};

// ---- shapes -------------------------------------------------------------------------------------------------------

const EMAIL = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.([A-Za-z]{2,24}))(?![A-Za-z0-9-])/g;
/** `icon@2x.png`, `name@1.0.0.tgz` and `git@github.com:` are not people. */
const FILE_EXT = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "css", "js", "ts", "json", "map", "tgz", "zip", "md", "html"]);
const NOT_A_PERSON = new Set(["git", "ssh", "hg"]);

const PHONE_INTL = /(?<![\w+])\+\d[\d ().-]{6,18}\d(?![\w])/g;
const PHONE_NANP = /(?<![\w.+-])\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?![\w-])/g;
const CARD = /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g;

const digitsOf = (s: string): string => s.replace(/\D/g, "");

/** The Luhn check (ISO/IEC 7812). */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function cardCandidate(raw: string): boolean {
  const d = digitsOf(raw);
  if (d.length < 13 || d.length > 19) return false;
  if (/^(\d)\1+$/.test(d)) return false; // 0000 0000 0000 0000 passes Luhn and is nobody's card
  // A millisecond timestamp (13 digits from 1, unseparated: 2001-09 to 2033-05) is not taken for a card (decision 2026-12-22):
  // about 1 in 10 pass Luhn, and they are common in code and fixtures. A card printed in groups is still checked.
  if (raw === d && d.length === 13 && d[0] === "1") return false;
  // Separators only between groups of two or more digits, as printed: "4111 1111 1111 1111", not "1 2 3 4 ...".
  if (/[ -]/.test(raw) && !/^\d{2,}(?:[ -]\d{2,})+$/.test(raw)) return false;
  return luhnValid(d);
}

function kindsInLine(text: string, nationalIds: readonly NationalIdRule[]): Array<{ kind: PersonalKind; rule?: string }> {
  const out: Array<{ kind: PersonalKind; rule?: string }> = [];
  const seen = new Set<string>();
  const add = (kind: PersonalKind, rule?: string): void => {
    const k = `${kind}\0${rule ?? ""}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ kind, ...(rule ? { rule } : {}) });
  };
  for (const m of text.matchAll(EMAIL)) {
    const local = m[1]!.toLowerCase();
    if (NOT_A_PERSON.has(local) || FILE_EXT.has(m[3]!.toLowerCase())) continue;
    add("email");
  }
  for (const m of text.matchAll(CARD)) if (cardCandidate(m[0])) add("card");
  for (const re of [PHONE_INTL, PHONE_NANP]) {
    for (const m of text.matchAll(re)) {
      const n = digitsOf(m[0]).length;
      if (n >= 8 && n <= 15 && !(n >= 13 && cardCandidate(m[0]))) add("phone");
    }
  }
  for (const r of nationalIds) for (const m of text.matchAll(r.re)) if (m[0].length > 0) add("national-id", r.id);
  return out;
}

export interface PersonalLine {
  line: number;
  text: string;
}

export function scanPersonalLines(file: string, lines: readonly PersonalLine[], opts: PersonalScanOptions = {}): PersonalFinding[] {
  const out: PersonalFinding[] = [];
  const ids = opts.nationalIds ?? [];
  for (const { line, text } of lines) {
    if (text.length > PERSONAL_MAX_LINE) continue;
    for (const k of kindsInLine(text, ids)) {
      out.push({ file, line, kind: k.kind, ...(k.rule ? { rule: k.rule } : {}), message: `${file}:${line}: ${LABEL[k.kind]}${k.rule ? ` (rule ${k.rule})` : ""}` });
    }
  }
  return out;
}

const MAX_SCAN_BYTES = 2 * 1024 * 1024;

/** Scan whole files under root; a file that is missing, binary or over 2 MiB is skipped. */
export function scanPersonalFiles(root: string, files: readonly string[], opts: PersonalScanOptions = {}): { findings: PersonalFinding[]; skipped: string[] } {
  const findings: PersonalFinding[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const abs = join(root, file);
    if (!existsSync(abs) || !statSync(abs).isFile() || statSync(abs).size > MAX_SCAN_BYTES) {
      skipped.push(file);
      continue;
    }
    const buf = readFileSync(abs);
    if (buf.includes(0)) {
      skipped.push(file);
      continue;
    }
    findings.push(...scanPersonalLines(file, buf.toString("utf8").split("\n").map((text, i) => ({ line: i + 1, text })), opts));
  }
  return { findings, skipped };
}

// ---- scope --------------------------------------------------------------------------------------------------------

const FIXTURE_SEGMENT = /(^|\/)(fixtures?|__fixtures__|testdata|test[-_]data|__snapshots__|__mocks__|mocks?|seeds?|samples?)(\/|$)/i;
const FIXTURE_FILE = /(^|\/)[^/]*\.(fixtures?|snap)(\.[^/]+)?$|(^|\/)[^/]*[-_.]fixtures?\.[^/]+$/i;

export interface ScopeOptions {
  /** The project's docs folder, project-relative (`projectLayout().docs`, or `docs/`). */
  docsDir?: string;
}

/** Plan scope: changed files under `docs/` (or the project's docs folder), test fixtures, and handoffs. */
export function inScope(path: string, opts: ScopeOptions = {}): boolean {
  const p = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const docs = (opts.docsDir ?? "docs").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (p === docs || p.startsWith(`${docs}/`) || p.startsWith("docs/")) return true;
  if (/(^|\/)handoffs\//.test(p)) return true;
  return FIXTURE_SEGMENT.test(p) || FIXTURE_FILE.test(p);
}

// ---- the project's national id formats ----------------------------------------------------------------------------

const MAX_PATTERN = 200;
const MAX_RULES = 20;
const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const RISKY = /\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)[*+{]|\([^()]*\|[^()]*\)[*+]/;

export interface PersonalRuleProblem {
  at: string;
  message: string;
}

/** `{ "schema": 1, "national_ids": [{ "id", "pattern", "reason" }] }`; same caps as the secret rules. */
export function compilePersonalRules(doc: unknown): { rules: NationalIdRule[]; problems: PersonalRuleProblem[] } {
  const rules: NationalIdRule[] = [];
  const problems: PersonalRuleProblem[] = [];
  const bad = (at: string, message: string): void => void problems.push({ at, message });
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) return { rules, problems: [{ at: "$", message: "a personal-data file is one JSON object" }] };
  const obj = doc as Record<string, unknown>;
  if (obj["schema"] !== 1) bad("schema", 'must be 1 ("schema": 1)');
  for (const k of Object.keys(obj)) if (k !== "schema" && k !== "national_ids") bad(k, "unknown field");
  const list = obj["national_ids"] ?? [];
  if (!Array.isArray(list)) {
    bad("national_ids", "must be a list");
    return { rules, problems };
  }
  if (list.length > MAX_RULES) bad("national_ids", `at most ${MAX_RULES} formats`);
  const seen = new Set<string>();
  list.slice(0, MAX_RULES).forEach((e: unknown, i) => {
    const at = `national_ids[${i}]`;
    if (e === null || typeof e !== "object" || Array.isArray(e)) return bad(at, 'must be an object with "id", "pattern" and "reason"');
    const r = e as Record<string, unknown>;
    for (const k of Object.keys(r)) if (!["id", "pattern", "reason"].includes(k)) bad(`${at}.${k}`, "unknown field");
    if (typeof r["id"] !== "string" || !ID_RE.test(r["id"])) return bad(`${at}.id`, "an id is 2 to 40 lowercase letters, digits or dashes, starting with a letter");
    if (seen.has(r["id"])) return bad(`${at}.id`, `duplicate id ${r["id"]}`);
    seen.add(r["id"]);
    if (typeof r["reason"] !== "string" || r["reason"].trim() === "") return bad(`${at}.reason`, 'every format needs a "reason"');
    const pattern = r["pattern"];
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
    rules.push({ id: r["id"], re });
  });
  return { rules, problems };
}

/**
 * Read `.smsai/personal-data.json`; no file means no national id formats. Unlike the secret rules, a bad file does not stop
 * anything (this is a warning class): the problems come back so the caller can say so, and the built-in shapes still run.
 */
export function loadPersonalRules(projectDir: string): { rules: NationalIdRule[]; problems: PersonalRuleProblem[] } {
  const file = join(projectDir, PERSONAL_DATA_FILE);
  if (!existsSync(file)) return { rules: [], problems: [] };
  try {
    const r = compilePersonalRules(readJson(file));
    return r.problems.length > 0 ? { rules: [], problems: r.problems } : r;
  } catch (err) {
    return { rules: [], problems: [{ at: PERSONAL_DATA_FILE, message: (err as Error).message }] };
  }
}

/** One line per finding: file, line, kind. Never the value. */
export function formatPersonalFindings(findings: readonly PersonalFinding[]): string[] {
  return findings.map((f) => `${f.file}:${f.line} ${f.kind}${f.rule ? ` ${f.rule}` : ""}`);
}
