// Work-item tracker for a run (plan section 2, tracker). Statuses change only on runner
// events: a row can't show done without its handoff, or pass without a verdict.
// Every change is written to state.json and tracker.md and logged, under the runner lock.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeFileAtomic, writeJsonAtomic } from "./json-file.ts";
import { appendEvent } from "./audit-log.ts";
import type { Lock } from "./lock.ts";

export const ITEM_STATUSES = ["planned", "waiting", "in progress", "blocked", "needs fix", "done", "skipped"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export type ItemKind = "stage" | "review" | "task";

export interface WorkItem {
  n: number;
  name: string;
  kind: ItemKind;
  agent: string;
  status: ItemStatus;
  reason?: string;
  started?: string;
  finished?: string;
  tokens?: number;
  handoff?: string;
  verdict?: "pass" | "fail";
  cycle?: number;
}

export interface RunState {
  schema: 1;
  run: string;
  task: string;
  items: WorkItem[];
}

export class TrackerError extends Error {}

export type Transition =
  | { type: "wait"; n: number; reason: string }
  /** `agent` re-assigns the row when another agent of the same stage takes it (Developer 1 or 2). */
  | { type: "start"; n: number; agent?: string }
  | { type: "block"; n: number; reason: string }
  | { type: "handoff"; n: number; handoff: string; tokens?: number }
  | { type: "verdict"; n: number; handoff: string; verdict: "pass" | "fail"; tokens?: number }
  | { type: "skip"; n: number; reason: string }
  /** A finished row whose result a fix has invalidated: it must run again ("needs fix", with the reason). */
  | { type: "reopen"; n: number; reason: string };

const FROM: Record<Transition["type"], readonly ItemStatus[]> = {
  wait: ["planned"],
  start: ["planned", "waiting", "blocked", "needs fix", "in progress"], // "in progress" = resume after a kill
  block: ["waiting", "in progress"],
  handoff: ["in progress"],
  verdict: ["in progress"],
  skip: ["planned", "waiting", "blocked", "needs fix", "in progress"],
  reopen: ["done"],
};

/** Apply one transition to a copy of the state. Throws on anything the rules forbid. */
export function applyTransition(
  state: RunState,
  t: Transition,
  now: Date,
  handoffExists: (path: string) => boolean,
): RunState {
  const items = state.items.map((i) => ({ ...i }));
  const item = items.find((i) => i.n === t.n);
  if (!item) throw new TrackerError(`no work item #${t.n}`);
  if (!FROM[t.type].includes(item.status)) {
    throw new TrackerError(`#${item.n} ${item.name}: can't ${t.type} from "${item.status}"`);
  }
  const at = now.toISOString();
  switch (t.type) {
    case "reopen":
      if (!t.reason.trim()) throw new TrackerError(`#${item.n}: reopen needs a reason`);
      item.status = "needs fix";
      item.reason = t.reason;
      delete item.finished;
      delete item.verdict;
      delete item.handoff;
      break;
    case "wait":
    case "block":
    case "skip":
      if (!t.reason.trim()) throw new TrackerError(`#${item.n}: ${t.type} needs a reason`);
      item.status = t.type === "wait" ? "waiting" : t.type === "block" ? "blocked" : "skipped";
      item.reason = t.reason;
      if (t.type === "skip") item.finished = at;
      break;
    case "start":
      item.status = "in progress";
      if (t.agent) item.agent = t.agent;
      item.started ??= at;
      delete item.reason;
      break;
    case "handoff":
      if (item.kind === "review") throw new TrackerError(`#${item.n} is a review: it finishes with a verdict`);
      if (!handoffExists(t.handoff)) throw new TrackerError(`#${item.n}: handoff ${t.handoff} not found; a row can't be done without it`);
      item.status = "done";
      item.handoff = t.handoff;
      item.finished = at;
      if (t.tokens !== undefined) item.tokens = (item.tokens ?? 0) + t.tokens;
      break;
    case "verdict":
      if (item.kind !== "review") throw new TrackerError(`#${item.n} is not a review: it has no verdict`);
      if (!handoffExists(t.handoff)) throw new TrackerError(`#${item.n}: handoff ${t.handoff} not found; a verdict needs it`);
      item.verdict = t.verdict;
      item.handoff = t.handoff;
      if (t.tokens !== undefined) item.tokens = (item.tokens ?? 0) + t.tokens;
      if (t.verdict === "pass") {
        item.status = "done";
        item.finished = at;
      } else {
        item.status = "needs fix";
        item.cycle = (item.cycle ?? 0) + 1;
      }
      break;
  }
  return { ...state, items };
}

export function renderTracker(state: RunState): string {
  const rows = state.items.map((i) => {
    const status = i.reason ? `${i.status} (${i.reason})` : i.cycle ? `${i.status} (cycle ${i.cycle})` : i.status;
    const result = i.verdict ?? (i.handoff ? "handoff" : "");
    const time = (s?: string) => (s ? s.slice(11, 16) : "");
    const tokens = i.tokens === undefined ? "" : i.tokens >= 1000 ? `${Math.round(i.tokens / 1000)}k` : String(i.tokens);
    return `| ${i.n} | ${i.name} | ${i.agent} | ${status} | ${time(i.started)} | ${time(i.finished)} | ${tokens} | ${result} |`;
  });
  return [
    `# Tracker: ${state.run} (${state.task})`,
    "",
    "Written by the runner. Edits here are ignored and overwritten.",
    "",
    "| # | Stage or task | Agent | Status | Started | Finished | Tokens | Result |",
    "|---|---|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

function validateState(v: unknown, path: string): RunState {
  const s = v as RunState;
  if (!s || s.schema !== 1 || typeof s.run !== "string" || typeof s.task !== "string" || !Array.isArray(s.items)) {
    throw new TrackerError(`${path}: not a schema 1 run state`);
  }
  for (const i of s.items) {
    if (!ITEM_STATUSES.includes(i.status)) throw new TrackerError(`${path}: item #${i.n} has unknown status ${JSON.stringify(i.status)}`);
  }
  return s;
}

export function loadRunState(runDir: string): RunState {
  const path = join(runDir, "state.json");
  return validateState(readJson(path), path);
}

function save(runDir: string, state: RunState): void {
  writeJsonAtomic(join(runDir, "state.json"), state);
  writeFileAtomic(join(runDir, "tracker.md"), renderTracker(state));
}

export function createRun(smsaiDir: string, lock: Lock, runDir: string, state: RunState, now = new Date()): void {
  if (existsSync(join(runDir, "state.json"))) throw new TrackerError(`${runDir} already has a run`);
  save(runDir, validateState(state, runDir));
  appendEvent(smsaiDir, lock, { event: "run.start", run: state.run, task: state.task, detail: { items: state.items.length } }, now);
}

/** The one way a status changes: validate, write state and tracker, log the event. */
export function recordTransition(smsaiDir: string, lock: Lock, runDir: string, t: Transition, now = new Date()): RunState {
  const before = loadRunState(runDir);
  const after = applyTransition(before, t, now, (p) => existsSync(join(runDir, p)));
  save(runDir, after);
  const item = after.items.find((i) => i.n === t.n)!;
  appendEvent(smsaiDir, lock, {
    event: `item.${t.type}`,
    run: after.run,
    task: after.task,
    stage: item.name,
    agent: item.agent,
    outcome: item.status,
    ...("tokens" in t && t.tokens !== undefined ? { tokens: t.tokens } : {}),
    ...("reason" in t ? { detail: { reason: t.reason.slice(0, 300) } } : {}),
  }, now);
  return after;
}

export interface NewRow {
  name: string;
  agent: string;
  /** Why the row waits, shown in the tracker (e.g. "after T1"). */
  reason?: string;
}

/**
 * Add task rows (kind "task", status planned) right after the row named `after`, as the plan says for implementation
 * tasks after the LLD stage (section 3, Tracker). Rows are numbered again from 1; the map says where each old number went,
 * so callers that hold row numbers (the attempt ledger) can follow. A name that already exists as a task row is not added twice.
 */
export function insertTaskRows(smsaiDir: string, lock: Lock, runDir: string, after: string, rows: readonly NewRow[], now = new Date()): { state: RunState; renumber: Map<number, number>; added: string[] } {
  const before = loadRunState(runDir);
  const at = before.items.findIndex((i) => i.name === after);
  if (at < 0) throw new TrackerError(`no work item named ${after}`);
  const fresh = rows.filter((r, i) => r.name.trim() && !before.items.some((x) => x.kind === "task" && x.name === r.name) && rows.findIndex((y) => y.name === r.name) === i);
  if (fresh.length === 0) return { state: before, renumber: new Map(before.items.map((i) => [i.n, i.n])), added: [] };
  const tail = at + 1;
  const items = [
    ...before.items.slice(0, tail),
    ...fresh.map((r): WorkItem => ({ n: 0, name: r.name, kind: "task", agent: r.agent, status: "planned", ...(r.reason ? { reason: r.reason } : {}) })),
    ...before.items.slice(tail),
  ];
  const renumber = new Map<number, number>();
  const numbered = items.map((it, i) => {
    if (it.n !== 0) renumber.set(it.n, i + 1);
    return { ...it, n: i + 1 };
  });
  const after2: RunState = { ...before, items: numbered };
  save(runDir, after2);
  for (const r of fresh) {
    appendEvent(smsaiDir, lock, { event: "item.add", run: before.run, task: before.task, stage: r.name, agent: r.agent, outcome: "planned" }, now);
  }
  return { state: after2, renumber, added: fresh.map((r) => r.name) };
}
