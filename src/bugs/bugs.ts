// Bug files (plan section 3 "Findings and bugs"; R36). A bug is a committed document `BUG-nnnnnn` with an append-only
// history. Its status changes only through a named event (BUG_EVENTS); the status the runner last wrote is also kept
// in a ledger outside the document (`.smsai/bugs.json`), so an agent that edits the status or rewrites the history of a
// file is found by `reconcileBugs` (detective, like the IMPL check). New files filed by an agent are adopted with
// status `new` only.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { readJson, writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { withLock, type Lock } from "../core/lock.ts";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { allocateId } from "../documents/ids.ts";
import { DOC_FOLDERS, DOC_ID_PATTERN } from "../documents/types.ts";

export const BUG_STATUSES = [
  "new", "triaged", "reproduced", "in progress", "fixed", "verified", "closed", "cannot reproduce", "duplicate", "won't fix", "reopened",
] as const;
export type BugStatus = (typeof BUG_STATUSES)[number];

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export type BugActor = "user" | "runner";

/** The only ways a status changes. `by` says who may cause the event: the user (through a dialog) or a runner event. */
export const BUG_EVENTS = {
  triage: { from: ["new"], to: "triaged", by: "user" },
  /** The QA Engineer's reproduction test fails as expected on the base. */
  reproduced: { from: ["triaged", "reopened"], to: "reproduced", by: "runner" },
  /** The implementation stage of the linked bug-tier task starts. */
  "fix-started": { from: ["reproduced"], to: "in progress", by: "runner" },
  /** The task's commit was made. */
  fixed: { from: ["in progress"], to: "fixed", by: "runner" },
  /** The QA clearance for the task was recorded. */
  verified: { from: ["fixed"], to: "verified", by: "runner" },
  /** The task's branch was merged. */
  closed: { from: ["verified"], to: "closed", by: "runner" },
  "cannot-reproduce": { from: ["triaged", "reopened"], to: "cannot reproduce", by: "user" },
  duplicate: { from: ["new", "triaged"], to: "duplicate", by: "user" },
  "wont-fix": { from: ["new", "triaged", "reproduced", "reopened", "cannot reproduce"], to: "won't fix", by: "user" },
  reopen: { from: ["fixed", "verified", "closed", "cannot reproduce", "won't fix"], to: "reopened", by: "user" },
} as const satisfies Record<string, { from: readonly BugStatus[]; to: BugStatus; by: BugActor }>;
export type BugEvent = keyof typeof BUG_EVENTS;
export const USER_EVENTS = (Object.keys(BUG_EVENTS) as BugEvent[]).filter((e) => BUG_EVENTS[e].by === "user");
export const RUNNER_EVENTS = (Object.keys(BUG_EVENTS) as BugEvent[]).filter((e) => BUG_EVENTS[e].by === "runner");

/** A status from which "fix BUG-x" may create a task. */
export const FIXABLE: readonly BugStatus[] = ["triaged", "reproduced", "in progress", "reopened"];

export const LINK_KEYS = ["branch", "impl", "lld", "qa", "test"] as const;
export type LinkKey = (typeof LINK_KEYS)[number];

export interface BugPaths {
  projectDir: string;
  /** Absolute docs folder (`docs/` by default). */
  docsDir: string;
}
export const smsaiDirOf = (p: BugPaths): string => join(p.projectDir, ".smsai");
/** Local-only reports (`reports.security = "local"`): same layout as the docs folder, ignored by git. */
export const reportsDirOf = (p: BugPaths): string => join(p.projectDir, ".smsai", "reports");
export const LEDGER_FILE = "bugs.json";

export type Location = "docs" | "reports";
const dirOf = (p: BugPaths, l: Location): string => (l === "docs" ? p.docsDir : reportsDirOf(p));
export const bugFile = (p: BugPaths, id: string, l: Location): string => join(dirOf(p, l), DOC_FOLDERS.BUG, `${id}.md`);

export interface LedgerEntry {
  status: BugStatus;
  /** Every history line, exactly as written. */
  history: string[];
  location: Location;
}
interface Ledger {
  schema: 1;
  bugs: Record<string, LedgerEntry>;
}

function readLedger(p: BugPaths): Ledger {
  const f = join(smsaiDirOf(p), LEDGER_FILE);
  if (!existsSync(f)) return { schema: 1, bugs: {} };
  const v = readJson(f) as Ledger;
  if (!v || v.schema !== 1 || typeof v.bugs !== "object") throw new Error(`${f}: not a schema 1 bug ledger`);
  return v;
}
const writeLedger = (p: BugPaths, l: Ledger): void => writeJsonAtomic(join(smsaiDirOf(p), LEDGER_FILE), l);

// ---- history -------------------------------------------------------------------------------------------------

const HISTORY_HEADING = "## History";
const HISTORY_LINE = /^- (\S+): (.+?) \(([^()]+)\)(?: - (.*))?$/;

export interface HistoryEntry { at: string; status: BugStatus; by: string; note?: string }

export const historyLine = (at: string, status: BugStatus, by: string, note?: string): string => `- ${at}: ${status} (${by})${note ? ` - ${note.replace(/\s+/g, " ").trim()}` : ""}`;

/** The list lines under `## History` (the last section), and whether every one of them parses. */
export function historyLines(body: string): { lines: string[]; entries: HistoryEntry[]; ok: boolean } {
  const at = body.indexOf(`\n${HISTORY_HEADING}`);
  const start = body.startsWith(HISTORY_HEADING) ? 0 : at === -1 ? -1 : at + 1;
  if (start === -1) return { lines: [], entries: [], ok: false };
  const lines = body.slice(start).split("\n").slice(1).filter((l) => l.startsWith("- "));
  const entries: HistoryEntry[] = [];
  let ok = true;
  for (const l of lines) {
    const m = HISTORY_LINE.exec(l);
    if (!m || !(BUG_STATUSES as readonly string[]).includes(m[2]!)) { ok = false; continue; }
    entries.push({ at: m[1]!, status: m[2] as BugStatus, by: m[3]!, ...(m[4] ? { note: m[4] } : {}) });
  }
  return { lines, entries, ok };
}

const appendLine = (body: string, line: string): string => `${body.endsWith("\n") ? body : `${body}\n`}${line}\n`;

// ---- creating ------------------------------------------------------------------------------------------------

export interface NewBug {
  title: string;
  severity: Severity;
  steps: string[];
  expected: string;
  actual: string;
  environment?: string;
  attachments?: string;
  /** A role id with the reason, as the bug-report skill asks. */
  suggestedOwner?: string;
  ticket?: string;
  /** Who filed it: `user` (through the Lead), `qa`, `security`, or a role id. */
  filedBy: string;
  /** A security bug: stored under `reports.security`. */
  security?: boolean;
}

export class BugError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function validateNewBug(b: NewBug): void {
  if (!b.title.trim()) throw new BugError("bug.title", "a bug needs a title");
  if (!(SEVERITIES as readonly string[]).includes(b.severity)) throw new BugError("bug.severity", `severity must be one of ${SEVERITIES.join(", ")}`);
  if (b.steps.filter((s) => s.trim()).length === 0) throw new BugError("bug.steps", "a bug needs at least one reproduction step");
  if (!b.expected.trim() || !b.actual.trim()) throw new BugError("bug.behaviour", "a bug needs expected and actual behaviour");
  if (!b.filedBy.trim()) throw new BugError("bug.filed-by", "a bug names who filed it");
}

function renderBody(b: NewBug, at: string): string {
  const steps = b.steps.filter((s) => s.trim()).map((s, i) => `${i + 1}. ${s.trim()}`).join("\n");
  return [
    `# ${b.title.trim()}`, "", "## Report", "", "### Steps", "", steps, "", "### Expected", "", b.expected.trim(), "", "### Actual", "", b.actual.trim(), "",
    "### Environment", "", b.environment?.trim() || "not stated", "", "### Attachments", "", b.attachments?.trim() || "none", "",
    HISTORY_HEADING, "",
    "Append-only. Statuses change only on runner events: new, triaged, reproduced, in progress, fixed, verified, closed; also cannot reproduce, duplicate, won't fix (the user only) and reopened.",
    "", historyLine(at, "new", b.filedBy), "",
  ].join("\n");
}

/** `reports.security` from `.smsai/smsai.json`; `local` when unset (the safe side: a security bug never reaches git by default). */
export function securityLocation(projectDir: string): "repo" | "local" {
  const f = join(projectDir, ".smsai", "smsai.json");
  try {
    const v = (JSON.parse(readFileSync(f, "utf8")) as { reports?: { security?: unknown } }).reports?.security;
    return v === "repo" ? "repo" : "local";
  } catch {
    return "local";
  }
}

function inLock<T>(p: BugPaths, lock: Lock | undefined, command: string, fn: (lock: Lock) => T): T {
  return lock ? fn(lock) : withLock(smsaiDirOf(p), { command }, fn);
}

export interface Created { id: string; path: string; location: Location }

/** File a bug with status `new`: allocate the id, write the file, register it in the ledger, log it. */
export function createBug(p: BugPaths, input: NewBug, opts: { now?: Date; lock?: Lock } = {}): Created {
  validateNewBug(input);
  const now = opts.now ?? new Date();
  return inLock(p, opts.lock, "smsai bug new", (lock) => {
    const location: Location = input.security && securityLocation(p.projectDir) === "local" ? "reports" : "docs";
    const other = dirOf(p, location === "docs" ? "reports" : "docs");
    const reserved = Object.keys(readLedger(p).bugs).concat(listBugIds(other));
    const id = allocateId(dirOf(p, location), smsaiDirOf(p), "BUG", { reserved, alreadyLocked: true });
    const at = now.toISOString();
    const meta = {
      id, title: input.title.trim(), severity: input.severity, priority: "", status: "new", ticket: input.ticket ?? "",
      links: { branch: "", impl: "", lld: "", qa: "", test: "" }, suggested_owner: input.suggestedOwner ?? "", filed_by: input.filedBy, security: input.security === true,
    };
    const body = renderBody(input, at);
    const file = bugFile(p, id, location);
    mkdirSync(join(dirOf(p, location), DOC_FOLDERS.BUG), { recursive: true });
    const ledger = readLedger(p);
    ledger.bugs[id] = { status: "new", history: historyLines(body).lines, location };
    writeLedger(p, ledger);
    writeFileAtomic(file, serializeDocument(meta, body));
    appendEvent(smsaiDirOf(p), lock, { event: "bug.new", outcome: "new", detail: { bug: id, severity: input.severity, by: input.filedBy, location } }, now);
    return { id, path: file, location };
  });
}

function listBugIds(dir: string): string[] {
  const folder = join(dir, DOC_FOLDERS.BUG);
  if (!existsSync(folder)) return [];
  return readdirSync(folder).sort().filter((n) => /^BUG-\d{6}\.md$/.test(n)).map((n) => n.slice(0, -3));
}

// ---- reading ---------------------------------------------------------------------------------------------------

export interface Bug {
  id: string;
  path: string;
  location: Location;
  meta: Record<string, unknown>;
  body: string;
  status: string;
  title: string;
}

export function loadBug(p: BugPaths, id: string): Bug | null {
  if (!DOC_ID_PATTERN.test(id) || !id.startsWith("BUG-")) return null;
  for (const location of ["docs", "reports"] as const) {
    const path = bugFile(p, id, location);
    if (!existsSync(path)) continue;
    const d = parseDocument(readFileSync(path, "utf8"), path);
    return { id, path, location, meta: d.meta, body: d.body, status: String(d.meta["status"] ?? ""), title: String(d.meta["title"] ?? id) };
  }
  return null;
}

export function listBugs(p: BugPaths): { bugs: Bug[]; unreadable: { path: string; error: string }[] } {
  const bugs: Bug[] = [];
  const unreadable: { path: string; error: string }[] = [];
  for (const location of ["docs", "reports"] as const) {
    for (const id of listBugIds(dirOf(p, location))) {
      try {
        const b = loadBug(p, id);
        if (b) bugs.push(b);
      } catch (e) {
        unreadable.push({ path: bugFile(p, id, location), error: (e as Error).message });
      }
    }
  }
  return { bugs: bugs.sort((a, b) => a.id.localeCompare(b.id)), unreadable };
}

// ---- status events --------------------------------------------------------------------------------------------

export interface EventOptions {
  by: BugActor;
  note?: string;
  /** For `duplicate`: the bug this one repeats. */
  of?: string;
  now?: Date;
  lock?: Lock;
}

export interface Changed { id: string; from: BugStatus; to: BugStatus; event: BugEvent }

/** Problems between a bug file and what the runner last wrote for it; empty when they agree. */
export function compareWithLedger(bug: Bug, entry: LedgerEntry): string[] {
  const out: string[] = [];
  if (bug.status !== entry.status) out.push(`status is "${bug.status}" but the runner last set "${entry.status}"`);
  const h = historyLines(bug.body);
  if (!h.ok) out.push("the history has a line that is not `- <time>: <status> (<by>)`");
  const same = entry.history.every((l, i) => h.lines[i] === l);
  if (!same || h.lines.length < entry.history.length) out.push("an earlier history line was changed or removed");
  else if (h.lines.length > entry.history.length) out.push("the history has lines the runner did not write");
  return out;
}

/** Apply one named event. Refuses an unknown event, the wrong actor, a status the event does not start from, and a file the runner did not leave as it was. */
export function applyBugEvent(p: BugPaths, id: string, event: BugEvent, opts: EventOptions): Changed {
  const rule = BUG_EVENTS[event] as { from: readonly BugStatus[]; to: BugStatus; by: BugActor } | undefined;
  if (!rule) throw new BugError("bug.event", `unknown bug event ${String(event)}`);
  if (rule.by !== opts.by) throw new BugError("bug.actor", rule.by === "user" ? `${event} is for the user only` : `${event} is a runner event, not a user command`);
  const now = opts.now ?? new Date();
  return inLock(p, opts.lock, "smsai bug event", (lock) => {
    const bug = loadBug(p, id);
    if (!bug) throw new BugError("bug.unknown", `there is no bug ${id}`);
    const ledger = readLedger(p);
    const entry = ledger.bugs[id];
    if (!entry) throw new BugError("bug.unregistered", `${id} is not registered by the runner: run \`smsai bug check\``);
    const diffs = compareWithLedger(bug, entry);
    if (diffs.length) throw new BugError("bug.tampered", `${id} was changed outside the runner: ${diffs.join("; ")}`);
    if (!rule.from.includes(entry.status)) throw new BugError("bug.transition", `${id} is ${entry.status}; ${event} applies from ${rule.from.join(", ")}`);
    let note = opts.note;
    if (event === "duplicate") {
      if (!opts.of || opts.of === id || !loadBug(p, opts.of)) throw new BugError("bug.duplicate-of", "duplicate needs --of <an existing other BUG id>");
      note = `duplicate of ${opts.of}`;
    }
    const line = historyLine(now.toISOString(), rule.to, opts.by, note);
    ledger.bugs[id] = { ...entry, status: rule.to, history: [...entry.history, line] };
    writeLedger(p, ledger);
    writeFileAtomic(bug.path, serializeDocument({ ...bug.meta, status: rule.to }, appendLine(bug.body, line)));
    appendEvent(smsaiDirOf(p), lock, { event: "bug.status", outcome: rule.to, detail: { bug: id, from: entry.status, event, by: opts.by } }, now);
    return { id, from: entry.status, to: rule.to, event };
  });
}

/** Set the user-owned fields (priority, ticket id). User only: the caller is a command on the ask list. */
export function setBugFields(p: BugPaths, id: string, fields: { priority?: string; ticket?: string }, opts: { now?: Date; lock?: Lock } = {}): void {
  inLock(p, opts.lock, "smsai bug set", (lock) => {
    const bug = loadBug(p, id);
    if (!bug) throw new BugError("bug.unknown", `there is no bug ${id}`);
    const meta = { ...bug.meta, ...(fields.priority !== undefined ? { priority: fields.priority } : {}), ...(fields.ticket !== undefined ? { ticket: fields.ticket } : {}) };
    writeFileAtomic(bug.path, serializeDocument(meta, bug.body));
    appendEvent(smsaiDirOf(p), lock, { event: "bug.set", outcome: "ok", detail: { bug: id } }, opts.now ?? new Date());
  });
}

/** Record where the work is (task branch, tests, LLD, IMPL, QA report). The runner calls this; ids and paths only. */
export function setBugLinks(p: BugPaths, id: string, links: Partial<Record<LinkKey, string>>, opts: { now?: Date; lock?: Lock } = {}): void {
  inLock(p, opts.lock, "smsai bug links", (lock) => {
    const bug = loadBug(p, id);
    if (!bug) throw new BugError("bug.unknown", `there is no bug ${id}`);
    for (const k of Object.keys(links)) if (!(LINK_KEYS as readonly string[]).includes(k)) throw new BugError("bug.link", `unknown link ${k}`);
    const cur = (bug.meta["links"] && typeof bug.meta["links"] === "object" ? bug.meta["links"] : {}) as Record<string, unknown>;
    writeFileAtomic(bug.path, serializeDocument({ ...bug.meta, links: { ...cur, ...links } }, bug.body));
    appendEvent(smsaiDirOf(p), lock, { event: "bug.links", outcome: "ok", detail: { bug: id, keys: Object.keys(links).join(",") } }, opts.now ?? new Date());
  });
}

// ---- the check (R36: an agent editing a status is refused) -----------------------------------------------------------

export interface BugProblem { id: string; code: string; message: string }
export interface Reconciled {
  problems: BugProblem[];
  /** Agent-filed files with status `new`, now registered. */
  adopted: string[];
  /** Files left one line behind the ledger by an interrupted write, completed from the ledger. */
  repaired: string[];
}

/**
 * Compare every bug file with the ledger. A file not in the ledger is adopted only as `new` with one history line;
 * any other state is a problem (the user records a bug that came from a teammate with `adoptBug`). A status or an
 * earlier history line that differs from the ledger is a problem, never silently accepted. Call at the end of each
 * stage and in the commit gate; it writes only the ledger and the repair case.
 */
export function reconcileBugs(p: BugPaths, opts: { now?: Date; lock?: Lock } = {}): Reconciled {
  return inLock(p, opts.lock, "smsai bug check", (lock) => {
    const { bugs, unreadable } = listBugs(p);
    const ledger = readLedger(p);
    const res: Reconciled = { problems: unreadable.map((u) => ({ id: u.path, code: "bug.unreadable", message: u.error })), adopted: [], repaired: [] };
    const seen = new Set<string>();
    for (const bug of bugs) {
      seen.add(bug.id);
      const entry = ledger.bugs[bug.id];
      const h = historyLines(bug.body);
      if (!entry) {
        if (bug.status === "new" && h.ok && h.entries.length === 1 && h.entries[0]!.status === "new") {
          ledger.bugs[bug.id] = { status: "new", history: h.lines, location: bug.location };
          res.adopted.push(bug.id);
        } else res.problems.push({ id: bug.id, code: "bug.unregistered", message: `${bug.id} is not known to the runner and is not a new bug with one history line` });
        continue;
      }
      if (entry.location !== bug.location) res.problems.push({ id: bug.id, code: "bug.moved", message: `${bug.id} moved from ${entry.location} to ${bug.location}` });
      const diffs = compareWithLedger(bug, entry);
      if (diffs.length === 0) continue;
      const behind = entry.history.length === h.lines.length + 1 && h.lines.every((l, i) => entry.history[i] === l) && h.ok;
      const prev = h.entries[h.entries.length - 1]?.status;
      if (behind && bug.status === prev) {
        writeFileAtomic(bug.path, serializeDocument({ ...bug.meta, status: entry.status }, appendLine(bug.body, entry.history[entry.history.length - 1]!)));
        res.repaired.push(bug.id);
      } else for (const d of diffs) res.problems.push({ id: bug.id, code: "bug.tampered", message: d });
    }
    for (const id of Object.keys(ledger.bugs)) if (!seen.has(id)) res.problems.push({ id, code: "bug.missing", message: `${id} was filed but its file is gone` });
    if (res.adopted.length) {
      writeLedger(p, ledger);
      for (const id of res.adopted) appendEvent(smsaiDirOf(p), lock, { event: "bug.adopted", outcome: "new", detail: { bug: id } }, opts.now ?? new Date());
    }
    return res;
  });
}

/** The user accepts a bug file as it is (for example one a teammate committed with a later status). */
export function adoptBug(p: BugPaths, id: string, opts: { now?: Date; lock?: Lock } = {}): LedgerEntry {
  return inLock(p, opts.lock, "smsai bug adopt", (lock) => {
    const bug = loadBug(p, id);
    if (!bug) throw new BugError("bug.unknown", `there is no bug ${id}`);
    const h = historyLines(bug.body);
    const last = h.entries[h.entries.length - 1];
    if (!h.ok || !last || last.status !== bug.status) throw new BugError("bug.history", `${id}: the history is not valid or does not end at the status ${bug.status}`);
    const entry: LedgerEntry = { status: bug.status as BugStatus, history: h.lines, location: bug.location };
    const ledger = readLedger(p);
    ledger.bugs[id] = entry;
    writeLedger(p, ledger);
    appendEvent(smsaiDirOf(p), lock, { event: "bug.adopted", outcome: bug.status, detail: { bug: id } }, opts.now ?? new Date());
    return entry;
  });
}
