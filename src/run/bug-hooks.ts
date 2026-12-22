// The runner's side of the bug statuses (plan section 3 "Findings and bugs"; R36): the moments the run code calls `bugEventForTask`
// (src/bugs/runner-events.ts) and the check at the end of a stage and at the commit. A task with no linked bug does nothing here.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BUG_EVENTS, bugEventForTask, bugOfTask, loadBug, reconcileBugs, setBugLinks, type BugPaths, type LinkKey, type RunnerBugEvent } from "../bugs/index.ts";
import { appendEvent } from "../core/audit-log.ts";
import { DOC_ID_PATTERN } from "../documents/types.ts";
import { verifyCheckEvidence } from "../gates/check.ts";
import type { RunLedger } from "./attempts.ts";
import { projectLayout } from "./clearance.ts";
import type { Runtime } from "./context.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import type { Problem } from "./types.ts";

export const bugPathsOf = (projectDir: string): BugPaths => ({ projectDir, docsDir: join(projectDir, projectLayout(projectDir).docs) });

export type BugHookResult = { note?: RunnerMessage; refusedWith?: string };

/**
 * Record one runner event for the bug linked to `task`. Idempotent: a bug already at the event's status is left as it is (a stage
 * started again, a recovered commit). A refusal is returned as a note and logged; the caller decides whether it stops anything.
 */
export function bugHook(rt: Runtime, task: string, event: RunnerBugEvent, links?: Partial<Record<LinkKey, string>>): BugHookResult {
  const p = bugPathsOf(rt.ctx.projectDir);
  const bug = bugOfTask(rt.smsaiDir, task);
  if (!bug) return {};
  const current = loadBug(p, bug)?.status;
  const target = BUG_EVENTS[event].to;
  const opts = { now: rt.now, lock: rt.lock, ...(links ? { links } : {}) };
  if (current === target) {
    // Already there; only the links may be new.
    if (links) setBugLinks(p, bug, links, { now: rt.now, lock: rt.lock });
    return {};
  }
  const r = bugEventForTask(p, task, event, opts);
  if (r.applied || r.reason === "no-bug") return {};
  appendEvent(rt.smsaiDir, rt.lock, { event: "bug.event-refused", task, outcome: "refused", detail: { bug, event, code: r.code } }, rt.now);
  return { refusedWith: r.message, note: msg("bug.event-refused", { bug, event, reason: r.message.slice(0, 200) }) };
}

/** `reconcileBugs` as a gate: problems of the bug files against the runner's record (R36). Adoption of agent-filed `new` bugs is written. */
export function bugProblems(rt: Runtime): Problem[] {
  if (!hasBugs(rt)) return [];
  const r = reconcileBugs(bugPathsOf(rt.ctx.projectDir), { now: rt.now, lock: rt.lock });
  return r.problems.map((x) => ({ code: x.code, at: x.id, message: x.message }));
}

function hasBugs(rt: Runtime): boolean {
  const p = bugPathsOf(rt.ctx.projectDir);
  return existsSync(join(rt.smsaiDir, "bugs.json")) || existsSync(join(p.docsDir, "bugs")) || existsSync(join(rt.smsaiDir, "reports", "bugs"));
}

/** A check run that failed as a test does: it ran, exited non-zero, did not time out and was not cut short. */
export function failedRuns(runDir: string, ids: readonly string[]): string[] {
  return ids.filter((id) => {
    // A reproduction is a run that started, finished in time and failed: verifyCheckEvidence passes every integrity check
    // (record, argv, log) and then reports only the non-zero exit. `v.ok` is true only for exit 0, so it cannot be required here.
    const v = verifyCheckEvidence(runDir, id);
    const r = v.record;
    const failedOnly = !v.ok && r !== undefined && r.exitCode !== 0 && !r.timedOut && !r.spawnError && v.reason?.startsWith(`command failed with exit code ${r.exitCode}`) === true;
    return failedOnly && r.checkKind !== "secret-scan";
  });
}

/** Document ids of what the run produced, for the bug's links: the id in the file name (`LLD-000003.md`), comma-joined when there are several. */
export function linksFromRun(ledger: RunLedger, branch: string | undefined): Partial<Record<LinkKey, string>> {
  const ids = (kind: string): string => [...new Set(ledger.produced.filter((d) => d.kind === kind).map((d) => d.path.split("/").at(-1)!.replace(/\.md$/, "")).filter((i) => DOC_ID_PATTERN.test(i)))].join(",");
  const out: Partial<Record<LinkKey, string>> = {};
  if (branch) out.branch = branch;
  for (const [key, kind] of [["lld", "lld"], ["impl", "impl-status"], ["qa", "qa-report"], ["test", "test-spec"]] as const) {
    const v = ids(kind);
    if (v) out[key] = v;
  }
  return out;
}
