// Database read policy (plan section 8, item 15; R21). What a read request may ask, how its query is logged, and when a
// profile may be used. Running the read is `smsai db-read` (not built here); this module holds the decisions.
//
// Only single read statements are accepted. Inspecting a query can't be fully trusted (a SELECT may call a function that
// writes): the real guarantee is the read-only account, so a profile not marked read-only is refused.

export const DEFAULT_ROW_LIMIT = 100;
export interface DbProfile {
  name: string;
  /** Must be true: the account has read-only privileges. */
  read_only: boolean;
  /** Production profiles are off unless the user's own configuration turns them on. */
  environment?: string;
  production?: boolean;
  /** Set only in ~/.smsai/db/, never in the repository. */
  allow_production_reads?: boolean;
  masked_columns?: string[];
}

/** Statement starts accepted: SELECT and EXPLAIN, and each database's schema-listing commands. */
const READ_START = /^(select|explain|show|describe|desc|pragma\s+(?:table_info|table_xinfo|index_list|index_info|foreign_key_list|table_list|database_list)|\\d\w*)\b/i;
const WRITE_WORD = /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|merge|replace|call|exec|execute|copy|into|vacuum|attach|detach|set|lock|load|outfile|dumpfile)\b/i;
const EXPLAIN_ANALYZE = /^explain\s+(?:\([^)]*\)\s*)?analy[sz]e\b/i;

/** Strip string literals and comments so keywords inside them don't count, keeping the structure. */
function stripLiterals(q: string): { code: string; bad: string | null } {
  let out = "";
  let i = 0;
  while (i < q.length) {
    const c = q[i]!;
    const two = q.slice(i, i + 2);
    if (two === "--" || c === "#") { const e = q.indexOf("\n", i); i = e === -1 ? q.length : e; out += " "; continue; }
    if (two === "/*") { const e = q.indexOf("*/", i + 2); if (e === -1) return { code: out, bad: "an unterminated comment" }; i = e + 2; out += " "; continue; }
    if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      for (; j < q.length; j++) {
        if (q[j] === c) { if (q[j + 1] === c) { j++; continue; } break; }
        if (q[j] === "\\" && c !== "`") j++;
      }
      if (j >= q.length) return { code: out, bad: "an unterminated string" };
      out += c === "'" ? "'?'" : `${c}x${c}`;
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return { code: out, bad: null };
}

export interface QueryCheck { ok: boolean; problems: string[]; /** The query with literal values masked, for the audit log. */ masked: string }

/** Mask literal values (strings and numbers) so the audit log holds the shape of the query, not the data it filtered by. */
export function maskLiterals(query: string): string {
  const { code } = stripLiterals(query);
  return code.replace(/'\?'/g, "?").replace(/\b\d+(?:\.\d+)?\b/g, "?").replace(/\s+/g, " ").trim();
}

export function checkReadQuery(query: string): QueryCheck {
  const problems: string[] = [];
  const { code, bad } = stripLiterals(query);
  if (bad) problems.push(`the query has ${bad}`);
  const body = code.trim().replace(/;\s*$/, "").trim();
  if (body === "") problems.push("the query is empty");
  if (body.includes(";")) problems.push("two statements are not accepted: one read statement per request");
  if (body !== "" && !READ_START.test(body)) problems.push("only SELECT, EXPLAIN and schema-listing statements are accepted");
  if (EXPLAIN_ANALYZE.test(body)) problems.push("EXPLAIN ANALYZE runs the statement");
  if (!/^pragma/i.test(body)) {
    const w = WRITE_WORD.exec(body.replace(/^show\b[^]*$/i, ""));
    if (w && !/^\\d/.test(body)) problems.push(`the keyword ${w[1]!.toUpperCase()} is not accepted in a read`);
  }
  return { ok: problems.length === 0, problems, masked: maskLiterals(query) };
}

export interface ReadRequest {
  id: string;
  profile: string;
  query: string;
  columns: string[];
  row_limit?: number;
  why: string;
}

export interface RequestCheck { ok: boolean; problems: string[]; warnings: string[]; rowLimit: number }

/** A request and the profile it names. `repoProfile` is true when the profile text came from the repository: it can never turn production on. */
export function checkReadRequest(req: ReadRequest, profile: DbProfile | null, opts: { maxRows?: number; fromRepository?: boolean } = {}): RequestCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const max = opts.maxRows ?? 10_000;
  if (!req.why || req.why.trim() === "") problems.push("a read request says why the data is needed");
  if (!Array.isArray(req.columns) || req.columns.length === 0) problems.push("a read request names the columns it needs");
  const rowLimit = req.row_limit ?? DEFAULT_ROW_LIMIT;
  if (!Number.isInteger(rowLimit) || rowLimit < 1 || rowLimit > max) problems.push(`row_limit must be 1 to ${max}`);
  const q = checkReadQuery(req.query);
  problems.push(...q.problems);
  if (!profile) problems.push(`no connection profile named "${req.profile}" in ~/.smsai/db/`);
  else {
    if (profile.read_only !== true) problems.push(`profile "${profile.name}" is not marked read-only: use an account with read-only privileges`);
    const prod = profile.production === true || /^prod/i.test(profile.environment ?? "");
    if (prod && (opts.fromRepository || profile.allow_production_reads !== true)) {
      problems.push(`profile "${profile.name}" is production: production reads are off unless your own ~/.smsai/db/ configuration turns them on`);
    } else if (prod) {
      warnings.push("production data: anything read is sent to the model provider");
    }
  }
  return { ok: problems.length === 0, problems, warnings, rowLimit };
}

/** `smsai db-read --query` must equal the stored request's query, character for character after trimming. */
export const queryMatchesRequest = (stored: string, given: string): boolean => stored.trim() === given.trim();

/** Mask the marked columns of one CSV-parsed row set; returns the rows with the value replaced. */
export function maskRows(header: readonly string[], rows: readonly (readonly string[])[], masked: readonly string[], limit: number): string[][] {
  const hide = new Set(masked.map((c) => c.toLowerCase()));
  return rows.slice(0, limit).map((r) => r.map((v, i) => (hide.has((header[i] ?? "").toLowerCase()) ? "***" : v)));
}
