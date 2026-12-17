// `smsai db-request <file>` (plan section 8 item 15.1; R21): an agent's database read request becomes a stored request
// the user can approve. The agent writes its draft outside `.smsai/` (agents cannot write there, P6); the runner validates
// it with `checkReadRequest`, assigns the id, takes the stage and agent from the open attempt, writes
// `<run>/db-requests/<id>.json` and ends the stage `blocked`, so the Lead shows the request. No connection is made and no
// data is read here: that is `smsai db-read`, the user's decision.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { writeFileAtomic } from "../core/json-file.ts";
import { requestPath, type StoredRequest } from "../db/read.ts";
import { checkReadRequest, maskLiterals, type DbProfile } from "../policy/db-read.ts";
import { applyTaskEvent } from "./tasks.ts";
import { saveLedger } from "./attempts.ts";
import { resolveInside, safeRelative } from "./inputs.ts";
import { withRunner, type RunnerContext } from "./context.ts";
import { loadRun } from "./engine.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import { recordTransition, TrackerError } from "../core/tracker.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";


const MAX_DRAFT_BYTES = 64 * 1024;
const DRAFT_FIELDS = new Set(["profile", "query", "columns", "why", "row_limit"]);

export interface DbRequestInput {
  /** Path of the agent's draft (inside the project, outside `.smsai/`). */
  file: string;
  /** The profile named by the draft, without its connection or credentials; null when there is none. */
  loadProfile: (name: string) => DbProfile | null;
}
export type DbRequested = { request: string; stage: string; profile: string };

/** The next `Q-<n>`: the runner chooses, never the agent. */
function nextRequestId(runDir: string): string {
  const dir = join(runDir, "db-requests");
  const used = existsSync(dir) ? readdirSync(dir).map((f) => /^Q-(\d+)\.json$/.exec(f)?.[1]).filter((n): n is string => n !== undefined).map(Number) : [];
  return `Q-${Math.max(0, ...used) + 1}`;
}

/** Shape of the draft; the agent supplies profile, query, columns, why and an optional row_limit, nothing else. */
function draftProblems(raw: unknown): { problems: Problem[]; draft?: { profile: string; query: string; columns: string[]; why: string; row_limit?: number } } {
  const bad = (at: string, message: string): Problem => ({ code: "schema", at, message });
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { problems: [bad("$", "a read request is one JSON object")] };
  const o = raw as Record<string, unknown>;
  const problems: Problem[] = [];
  for (const k of Object.keys(o)) if (!DRAFT_FIELDS.has(k)) problems.push(bad(k, k === "id" || k === "stage" ? `${k} is set by the runner, never by the agent` : "unknown field"));
  for (const k of ["profile", "query", "why"] as const) if (typeof o[k] !== "string" || (o[k] as string).trim() === "") problems.push(bad(k, `${k} must be a non-empty string`));
  if (!Array.isArray(o["columns"]) || !(o["columns"] as unknown[]).every((c) => typeof c === "string" && c !== "")) problems.push(bad("columns", "columns must be a list of column names"));
  if (o["row_limit"] !== undefined && typeof o["row_limit"] !== "number") problems.push(bad("row_limit", "row_limit must be a whole number"));
  if (problems.length > 0) return { problems };
  return { problems, draft: { profile: o["profile"] as string, query: o["query"] as string, columns: o["columns"] as string[], why: o["why"] as string, ...(o["row_limit"] !== undefined ? { row_limit: o["row_limit"] as number } : {}) } };
}

export function requestDbRead(ctx: RunnerContext, run: string, input: DbRequestInput): Ok<DbRequested> | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    const { runDir, ledger, state, task } = loaded;
    const reject = (message: RunnerMessage, problems: Problem[]): Refusal => {
      appendEvent(rt.smsaiDir, rt.lock, { event: "db.request.refused", run, task: task.id, outcome: "rejected", detail: { reason: message.id } }, rt.now);
      return refuse(message, problems);
    };
    // The open attempt says which stage and agent ask; a request outside an attempt has no stage to end.
    const attempt = [...ledger.attempts].reverse().find((a) => a.status === "open");
    if (!attempt) return reject(msg("db-request.refused.no-attempt"), []);
    // The draft: inside the project, not under `.smsai/` (a path an agent cannot write), small, and JSON.
    const rel = relative(resolve(ctx.projectDir), resolve(ctx.projectDir, input.file));
    const safe = safeRelative(rel);
    const real = safe ? resolveInside(ctx.projectDir, safe) : null;
    if (!safe || !real || safe === ".smsai" || safe.startsWith(".smsai/") || statSync(real).size > MAX_DRAFT_BYTES) {
      return reject(msg("db-request.refused.unreadable", { path: input.file.slice(0, 100) }), [{ code: "unreadable", at: input.file, message: "not a readable file inside the project, outside .smsai/ (or larger than 64 KiB)" }]);
    }
    let raw: unknown;
    try { raw = JSON.parse(readFileSync(real, "utf8")); } catch { return reject(msg("db-request.refused.unreadable", { path: input.file.slice(0, 100) }), [{ code: "unreadable", at: input.file, message: "not JSON" }]); }
    const shape = draftProblems(raw);
    if (!shape.draft) return reject(msg("db-request.refused.schema", { first: shape.problems[0]!.message }), shape.problems);
    const draft = shape.draft;
    // The same check `db-read` repeats later: a write statement, two statements, a bad limit or an unusable profile stop here.
    const check = checkReadRequest({ id: "", ...draft }, input.loadProfile(draft.profile));
    if (!check.ok) return reject(msg("db-request.refused.rejected", { first: check.problems[0]! }), check.problems.map((m) => ({ code: "rejected", message: m })));

    const id = nextRequestId(runDir);
    const stored: StoredRequest = { id, ...draft, stage: attempt.stage };
    mkdirSync(join(runDir, "db-requests"), { recursive: true });
    writeFileAtomic(requestPath(runDir, id), JSON.stringify({ ...stored, agent: attempt.agent, attempt: attempt.id, requested: rt.now.toISOString() }, null, 2) + "\n");
    appendEvent(rt.smsaiDir, rt.lock, {
      event: "db.request", run, stage: attempt.stage, agent: attempt.agent, task: task.id,
      detail: { request: id, profile: draft.profile, query: maskLiterals(draft.query).slice(0, 300), columns: draft.columns.length, warnings: check.warnings.length },
    }, rt.now);

    // The stage ends blocked until the user decides; the attempt is closed like any other blocker (the agent stops here).
    const item = state.items.find((i) => i.n === attempt.item)!;
    try { recordTransition(rt.smsaiDir, rt.lock, runDir, { type: "block", n: item.n, reason: `database read request ${id} waits for the user`.slice(0, 280) }, rt.now); } catch (e) { if (!(e instanceof TrackerError)) throw e; }
    for (const a of ledger.attempts) if (a.item === item.n && a.status === "open") a.status = "superseded";
    saveLedger(runDir, ledger);
    applyTaskEvent(rt, task.id, "wait-for-user");
    return { ok: true, message: msg("db-request.blocked", { stage: attempt.stage, request: id, profile: draft.profile }), request: id, stage: attempt.stage, profile: draft.profile };
  });
}

/** Names of the stored profiles, from the folder listing alone: no profile file is opened, so no connection detail or credential is read. */
export function listProfileNames(dbDir: string): string[] {
  if (!existsSync(dbDir)) return [];
  return readdirSync(dbDir).filter((f) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort();
}
