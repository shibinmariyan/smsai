// Tasks: every change request the user gives the Lead (plan section 2, "Tracker", level 1). Kept in
// `.smsai/tasks.json`. A status changes only through a named runner event in TRANSITIONS; one run at a time
// per repository, so a second task is queued until the run in progress ends (R28).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import type { Runtime } from "./context.ts";
import { msg } from "./messages.ts";
import { refuse, type Ok, type Refusal } from "./types.ts";

export const TASK_STATUSES = [
  "queued",
  "waiting for init",
  "planning",
  "waiting for approval",
  "running",
  "waiting for user",
  "waiting for acceptance",
  "PR open",
  "conflicts",
  "merged / done",
  "rejected / aborted",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskHistoryEntry {
  at: string;
  event: string;
  from: TaskStatus | null;
  to: TaskStatus;
}
export interface Task {
  id: string;
  request: string;
  status: TaskStatus;
  created: string;
  updated: string;
  tier?: string;
  /** Run id, once the run has started. */
  run?: string;
  history: TaskHistoryEntry[];
}
export interface TasksFile {
  schema: 1;
  next: number;
  tasks: Task[];
}

/** The runner events that move a task, with the statuses each may start from. */
export const TASK_TRANSITIONS = {
  "init-confirmed": { from: ["waiting for init"], to: "planning" },
  "plan-presented": { from: ["planning"], to: "waiting for approval" },
  "plan-changed": { from: ["waiting for approval"], to: "planning" },
  queue: { from: ["planning", "waiting for approval"], to: "queued" },
  promote: { from: ["queued"], to: "planning" },
  "run-started": { from: ["waiting for approval"], to: "running" },
  "wait-for-user": { from: ["running"], to: "waiting for user" },
  "user-answered": { from: ["waiting for user"], to: "running" },
  cleared: { from: ["running"], to: "waiting for acceptance" },
  /** A change after the clearance voided it: the reviews run again (plan section 3, the commit gate). */
  "clearance-voided": { from: ["waiting for acceptance"], to: "running" },
  accepted: { from: ["waiting for acceptance"], to: "PR open" },
  "acceptance-rejected": { from: ["waiting for acceptance"], to: "rejected / aborted" },
  "pr-conflict": { from: ["PR open"], to: "conflicts" },
  "conflict-resolved": { from: ["conflicts"], to: "PR open" },
  merged: { from: ["PR open", "conflicts"], to: "merged / done" },
  aborted: {
    from: ["waiting for init", "queued", "planning", "waiting for approval", "running", "waiting for user", "waiting for acceptance"],
    to: "rejected / aborted",
  },
} as const satisfies Record<string, { from: readonly TaskStatus[]; to: TaskStatus }>;
export type TaskEvent = keyof typeof TASK_TRANSITIONS;

/** A run exists from `run start` until accept or abort: these statuses with a run id. */
const ACTIVE_RUN_STATUSES: readonly TaskStatus[] = ["running", "waiting for user", "waiting for acceptance"];

export const tasksPath = (smsaiDir: string): string => join(smsaiDir, "tasks.json");

export function loadTasks(smsaiDir: string): TasksFile {
  const p = tasksPath(smsaiDir);
  if (!existsSync(p)) return { schema: 1, next: 1, tasks: [] };
  const v = readJson(p) as TasksFile;
  if (!v || v.schema !== 1 || !Array.isArray(v.tasks) || typeof v.next !== "number") throw new Error(`${p}: not a schema 1 task list`);
  for (const t of v.tasks) if (!TASK_STATUSES.includes(t.status)) throw new Error(`${p}: task ${t.id} has unknown status ${JSON.stringify(t.status)}`);
  return v;
}

export function saveTasks(smsaiDir: string, file: TasksFile): void {
  writeJsonAtomic(tasksPath(smsaiDir), file);
}

export function activeRunTask(file: TasksFile): Task | undefined {
  return file.tasks.find((t) => t.run !== undefined && ACTIVE_RUN_STATUSES.includes(t.status));
}

export const taskId = (n: number): string => `T-${String(n).padStart(4, "0")}`;

function isInitialised(rt: Runtime): boolean {
  return rt.ctx.initialised ? rt.ctx.initialised() : existsSync(join(rt.smsaiDir, "facts.json"));
}

/** A change request becomes a task. Status: waiting for init, queued behind a run in progress, or planning. */
export function createTask(rt: Runtime, request: string): Ok<{ task: Task }> | Refusal {
  if (!request.trim()) return refuse(msg("task.refused.empty-request"));
  const file = loadTasks(rt.smsaiDir);
  const at = rt.now.toISOString();
  const status: TaskStatus = !isInitialised(rt) ? "waiting for init" : activeRunTask(file) ? "queued" : "planning";
  const task: Task = { id: taskId(file.next), request, status, created: at, updated: at, history: [{ at, event: "created", from: null, to: status }] };
  file.next += 1;
  file.tasks.push(task);
  saveTasks(rt.smsaiDir, file);
  appendEvent(rt.smsaiDir, rt.lock, { event: "task.create", task: task.id, outcome: status }, rt.now);
  const message =
    status === "waiting for init" ? msg("task.created.waiting-init", { task: task.id })
    : status === "queued" ? msg("task.created.queued", { task: task.id })
    : msg("task.created", { task: task.id });
  return { ok: true, message, task };
}

/** Apply one event to `file` in memory (no write). Throws nothing: returns the refusal. */
export function transitionTask(file: TasksFile, id: string, event: TaskEvent, at: Date): Ok<{ task: Task; from: TaskStatus }> | Refusal {
  const task = file.tasks.find((t) => t.id === id);
  if (!task) return refuse(msg("task.refused.unknown", { task: id }));
  const rule = TASK_TRANSITIONS[event] as { from: readonly TaskStatus[]; to: TaskStatus };
  if (!rule.from.includes(task.status)) {
    return refuse(msg("task.refused.transition", { task: id, event, status: task.status }));
  }
  const from = task.status;
  task.status = rule.to;
  task.updated = at.toISOString();
  task.history.push({ at: task.updated, event, from, to: rule.to });
  return { ok: true, message: msg("task.status-changed", { task: id, status: rule.to }), task, from };
}

/** Move the oldest queued task to planning, if no run is active and the project is initialised. */
export function promoteNext(rt: Runtime, file: TasksFile): Task | null {
  if (activeRunTask(file) || !isInitialised(rt)) return null;
  const next = file.tasks.find((t) => t.status === "queued");
  if (!next) return null;
  transitionTask(file, next.id, "promote", rt.now);
  appendEvent(rt.smsaiDir, rt.lock, { event: "task.status", task: next.id, outcome: "planning", detail: { event: "promote" } }, rt.now);
  return next;
}

/** The public way to change a task's status: one named event, logged. Finishing a run promotes the next queued task. */
export function applyTaskEvent(rt: Runtime, id: string, event: TaskEvent): Ok<{ task: Task; promoted?: string }> | Refusal {
  const file = loadTasks(rt.smsaiDir);
  const r = transitionTask(file, id, event, rt.now);
  if (!r.ok) return r;
  if (event === "init-confirmed" && activeRunTask(file)) {
    // One run at a time: the task waits its turn, it does not start planning.
    r.task.status = "queued";
    r.task.history.push({ at: rt.now.toISOString(), event: "queue", from: "planning", to: "queued" });
  }
  appendEvent(rt.smsaiDir, rt.lock, { event: "task.status", task: id, outcome: r.task.status, detail: { event, from: r.from } }, rt.now);
  const promoted = r.from !== r.task.status && ACTIVE_RUN_STATUSES.includes(r.from) && !ACTIVE_RUN_STATUSES.includes(r.task.status) ? promoteNext(rt, file) : null;
  saveTasks(rt.smsaiDir, file);
  return { ...r, ...(promoted ? { promoted: promoted.id } : {}) };
}
