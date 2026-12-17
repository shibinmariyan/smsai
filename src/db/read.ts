// `smsai db-read` core (plan section 8 item 15; R21): the user-approved database read. It checks the stored request against
// the typed `--query`, calls the database's own command-line client in a read-only session, cuts the rows to the limit,
// masks the profile's marked columns and writes `db-results/<request-id>.csv`. The client is injected (`ClientRunner`) so
// tests never need a database. Credentials live only in the profile's `env`; they are never printed, logged or returned.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../core/json-file.ts";
import { checkReadRequest, DEFAULT_ROW_LIMIT, maskLiterals, maskRows, queryMatchesRequest, type DbProfile, type ReadRequest } from "../policy/db-read.ts";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_BYTES = 1024 * 1024;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** A profile file in `~/.smsai/db/<name>.json`. `args` and `env` carry the connection and any credentials. */
export interface StoredProfile extends DbProfile {
  client: "sqlite3" | "psql" | "mysql";
  args?: string[];
  env?: Record<string, string>;
  timeout_ms?: number;
  max_bytes?: number;
}

export interface StoredRequest extends ReadRequest {
  /** The stage that asked; its results are removed when that stage ends. */
  stage?: string;
}

export interface ClientInvocation { program: string; args: string[]; env: Record<string, string>; timeoutMs: number; maxBytes: number }
export interface ClientOutput { code: number; stdout: string; stderr: string; truncated: boolean; timedOut: boolean }
export type ClientRunner = (inv: ClientInvocation) => Promise<ClientOutput>;

/** The real runner: the client process with the profile's environment only, a timeout and a byte limit on its output. */
export const spawnClient: ClientRunner = (inv) => new Promise((resolve) => {
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin", LANG: process.env["LANG"] ?? "C.UTF-8", ...inv.env };
  const p = spawn(inv.program, inv.args, { env, stdio: ["ignore", "pipe", "pipe"], shell: false });
  const out: Buffer[] = [];
  let bytes = 0, stderr = "", truncated = false, timedOut = false;
  const timer = setTimeout(() => { timedOut = true; p.kill("SIGKILL"); }, inv.timeoutMs);
  p.stdout.on("data", (c: Buffer) => {
    if (bytes >= inv.maxBytes) { truncated = true; p.kill("SIGKILL"); return; }
    const take = c.subarray(0, inv.maxBytes - bytes);
    out.push(take); bytes += take.length;
    if (take.length < c.length) { truncated = true; p.kill("SIGKILL"); }
  });
  p.stderr.on("data", (c: Buffer) => { if (stderr.length < 2000) stderr += c.toString("utf8"); });
  p.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, stdout: "", stderr: e.message, truncated, timedOut }); });
  p.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString("utf8"), stderr, truncated, timedOut }); });
});

/** The command line for each supported client: a read-only session and the profile's timeout. */
export function invocationFor(p: StoredProfile, query: string): ClientInvocation {
  const timeoutMs = p.timeout_ms ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = p.max_bytes ?? DEFAULT_MAX_BYTES;
  const env = { ...(p.env ?? {}) };
  const args = p.args ?? [];
  switch (p.client) {
    case "sqlite3": return { program: "sqlite3", args: ["-readonly", "-csv", "-header", ...args, query], env, timeoutMs, maxBytes };
    case "psql":
      env["PGOPTIONS"] = `-c default_transaction_read_only=on -c statement_timeout=${timeoutMs}`;
      return { program: "psql", args: ["-X", "--csv", "-v", "ON_ERROR_STOP=1", ...args, "-c", query], env, timeoutMs, maxBytes };
    case "mysql":
      return { program: "mysql", args: ["--batch", "--init-command=SET SESSION TRANSACTION READ ONLY", ...args, "-e", query], env, timeoutMs, maxBytes };
    default: throw new Error(`unsupported database client: ${String((p as { client?: unknown }).client)}`);
  }
}

/** Parse the client's CSV (or the tab-separated text of `mysql --batch`) into a header and rows. */
export function parseTable(text: string, tsv: boolean): { header: string[]; rows: string[][] } {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const sep = tsv ? "\t" : ",";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && !tsv) quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  const [header = [], ...rest] = rows.filter((r) => !(r.length === 1 && r[0] === ""));
  return { header, rows: rest };
}

const csvCell = (v: string): string => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toCsv = (header: readonly string[], rows: readonly (readonly string[])[]): string => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export const requestPath = (runDir: string, id: string): string => join(runDir, "db-requests", `${id}.json`);
export const resultPath = (runDir: string, id: string): string => join(runDir, "db-results", `${id}.csv`);

export type DbReadOutcome =
  | { ok: true; rows: number; path: string; maskedQuery: string; profile: string; warnings: string[]; truncated: boolean }
  | { ok: false; reason: "no-request" | "query-differs" | "request-rejected" | "client-failed"; problems: string[] };

export interface DbReadInput {
  runDir: string;
  requestId: string;
  query: string;
  /** The profile named by the request (read from ~/.smsai/db/); null when there is none. */
  loadProfile: (name: string) => StoredProfile | null;
  runClient: ClientRunner;
}

export async function performDbRead(i: DbReadInput): Promise<DbReadOutcome> {
  if (!ID_RE.test(i.requestId) || !existsSync(requestPath(i.runDir, i.requestId))) {
    return { ok: false, reason: "no-request", problems: [`there is no stored read request ${i.requestId} in the active run; the user approves a request the Lead has shown`] };
  }
  let req: StoredRequest;
  try { req = JSON.parse(readFileSync(requestPath(i.runDir, i.requestId), "utf8")) as StoredRequest; } catch { return { ok: false, reason: "no-request", problems: [`request ${i.requestId} is unreadable`] }; }
  if (typeof req.query !== "string" || !queryMatchesRequest(req.query, i.query)) {
    return { ok: false, reason: "query-differs", problems: [`the --query differs from the approved request ${i.requestId}; nothing ran`] };
  }
  const profile = i.loadProfile(req.profile);
  const check = checkReadRequest(req, profile);
  if (!check.ok || !profile) return { ok: false, reason: "request-rejected", problems: check.problems };
  let out: ClientOutput;
  try {
    out = await i.runClient(invocationFor(profile, req.query.trim()));
  } catch (e) {
    return { ok: false, reason: "client-failed", problems: [(e as Error).message] };
  }
  // The client's own error text can echo a connection string: it is reduced to a status line, never returned whole.
  if (out.code !== 0 || out.timedOut) return { ok: false, reason: "client-failed", problems: [out.timedOut ? "the read timed out" : `the database client exited with code ${out.code}`] };
  const { header, rows } = parseTable(out.stdout, profile.client === "mysql");
  const kept = maskRows(header, rows, profile.masked_columns ?? [], check.rowLimit);
  mkdirSync(join(i.runDir, "db-results"), { recursive: true });
  const path = resultPath(i.runDir, i.requestId);
  writeFileAtomic(path, toCsv(header, kept));
  return { ok: true, rows: kept.length, path, maskedQuery: maskLiterals(req.query), profile: profile.name, warnings: check.warnings, truncated: out.truncated || rows.length > kept.length };
}

/** End of a stage: its result files go (the runner calls this when a stage ends; results never outlive the stage that asked). */
export function removeDbResults(runDir: string, stage?: string): string[] {
  const dir = join(runDir, "db-results");
  if (!existsSync(dir)) return [];
  const gone: string[] = [];
  for (const f of readdirSync(dir)) {
    const id = f.replace(/\.csv$/, "");
    let reqStage: string | undefined;
    try { reqStage = (JSON.parse(readFileSync(requestPath(runDir, id), "utf8")) as StoredRequest).stage; } catch { /* unknown request: remove */ }
    if (stage === undefined || reqStage === undefined || reqStage === stage) { rmSync(join(dir, f), { force: true }); gone.push(f); }
  }
  return gone;
}

export { DEFAULT_ROW_LIMIT };
