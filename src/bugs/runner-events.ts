// The runner's side of the bug statuses (R36): one call per runner event, keyed by the task. A task with no linked bug
// does nothing. The run code calls these at the moments named in `BUG_RUNNER_HOOKS`; a failure is returned, never thrown,
// so the caller decides whether to stop.
import type { Lock } from "../core/lock.ts";
import { applyBugEvent, BugError, setBugLinks, type BugEvent, type BugPaths, type Changed, type LinkKey } from "./bugs.ts";
import { bugOfTask } from "./links.ts";
import { join } from "node:path";

/** Where each runner event comes from (for the wiring in `src/run`). */
export const BUG_RUNNER_HOOKS = {
  reproduced: "bug-tier test-spec handoff accepted, and the reproduction test failed on the base for the reported reason",
  "fix-started": "the implementation stage of a bug-tier task starts",
  fixed: "the task's commit was made",
  verified: "the QA clearance for the task was recorded",
  closed: "task event `merged`",
} as const satisfies Partial<Record<BugEvent, string>>;

export type RunnerBugEvent = keyof typeof BUG_RUNNER_HOOKS;

export type TaskBugResult = { applied: false; reason: "no-bug" } | { applied: true; changed: Changed } | { applied: false; reason: "refused"; code: string; message: string };

export function bugEventForTask(p: BugPaths, task: string, event: RunnerBugEvent, opts: { now?: Date; lock?: Lock; links?: Partial<Record<LinkKey, string>> } = {}): TaskBugResult {
  const bug = bugOfTask(join(p.projectDir, ".smsai"), task);
  if (!bug) return { applied: false, reason: "no-bug" };
  try {
    const changed = applyBugEvent(p, bug, event, { by: "runner", ...(opts.now ? { now: opts.now } : {}), ...(opts.lock ? { lock: opts.lock } : {}) });
    if (opts.links) setBugLinks(p, bug, opts.links, { ...(opts.now ? { now: opts.now } : {}), ...(opts.lock ? { lock: opts.lock } : {}) });
    return { applied: true, changed };
  } catch (e) {
    if (e instanceof BugError) return { applied: false, reason: "refused", code: e.code, message: e.message };
    throw e;
  }
}
