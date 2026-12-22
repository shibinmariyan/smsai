// `smsai status`: initialised?, the active run, queued and waiting tasks, the tracker, and whether the
// detective check passes (plan section 2, "What the Lead does", step 1; R2, R26, R28, R58).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadRunState, renderTracker, type WorkItem } from "../core/tracker.ts";
import { runDirOf, smsaiDirOf, type RunnerContext } from "./context.ts";
import { checkIntegrity } from "./integrity.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import { activeRunTask, loadTasks, type Task } from "./tasks.ts";
import type { Problem } from "./types.ts";

export interface StatusReport {
  initialised: boolean;
  activeRun: { run: string; task: string; tier?: string; items: WorkItem[]; tracker: string } | null;
  queued: Task[];
  /** Waiting for init, in planning, or waiting for approval, the user or acceptance. */
  waiting: Task[];
  integrity: { ok: boolean; problems: Problem[] };
  message: RunnerMessage;
}

const WAITING = ["waiting for init", "planning", "waiting for approval", "waiting for user", "waiting for acceptance"];

/** Read-only: takes no lock, writes nothing. A difference from the outside copy is reported, not raised. */
export function getStatus(ctx: RunnerContext): StatusReport {
  const smsaiDir = smsaiDirOf(ctx);
  const file = loadTasks(smsaiDir);
  const active = activeRunTask(file);
  const initialised = ctx.initialised ? ctx.initialised() : existsSync(join(smsaiDir, "facts.json"));
  const integ = checkIntegrity(ctx, active?.run ?? null);
  let activeRun: StatusReport["activeRun"] = null;
  if (active?.run && existsSync(join(runDirOf(ctx, active.run), "state.json"))) {
    const state = loadRunState(runDirOf(ctx, active.run));
    activeRun = { run: active.run, task: active.id, ...(active.tier ? { tier: active.tier } : {}), items: state.items, tracker: renderTracker(state) };
  }
  const queued = file.tasks.filter((t) => t.status === "queued");
  const waiting = file.tasks.filter((t) => WAITING.includes(t.status));
  let message: RunnerMessage;
  if (!integ.ok) message = msg("status.integrity-stop", { detail: integ.problems.map((p) => `${p.at ?? ""} ${p.message}`.trim()).slice(0, 5).join("; ") });
  else if (!initialised) message = msg("status.not-initialised");
  else if (activeRun) message = msg("status.active-run", { run: activeRun.run, task: activeRun.task, done: activeRun.items.filter((i) => i.status === "done" || i.status === "skipped").length, total: activeRun.items.length });
  else if (queued.length + waiting.length > 0) message = msg("status.waiting", { count: queued.length + waiting.length });
  else message = msg("status.idle");
  return { initialised, activeRun, queued, waiting, integrity: { ok: integ.ok, problems: integ.problems }, message };
}
