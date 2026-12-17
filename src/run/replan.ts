// Re-plan after an R49 stop (plan section 3, "Task tiers": "the user re-plans, the missing upstream stages run and are
// approved, and the reviews the change invalidates run again. Adding db-review at the end alone is not enough").
//
// The Lead shows a new plan (`approval-view plan`), the user approves it with its tier, and `smsai run replan` applies it
// to the live run. The run keeps its finished work; the stages the new plan adds are inserted in graph order (the tier's
// order), so the ordinary stage-order rule makes them run first and the approvals of their documents come before anything
// after them starts. Finished stages and reviews that consume what an added stage makes are reopened ("needs fix"), and
// so is every finished review after the first change. The stop is cleared, the open attempts are closed (a handoff the
// stop refused cannot be sent again), and the ledger and the audit log record it.
import { appendEvent } from "../core/audit-log.ts";
import { writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { applyTransition, renderTracker, type RunState, type WorkItem } from "../core/tracker.ts";
import { checkTierGraph, TIER_NAMES, type StageContract } from "../config/index.ts";
import { inputAlternatives } from "../config/team.ts";
import { join } from "node:path";
import { loadRun } from "./engine.ts";
import { withRunner } from "./context.ts";
import { saveLedger, type RunLedger } from "./attempts.ts";
import { outgrownPlan, worktreeChanges } from "./gating.ts";
import { msg } from "./messages.ts";
import { requiredStages } from "../policy/kinds.ts";
import { checkProfile, REVIEW_STAGES, selectStages, type PlanProfile } from "./profile.ts";
import { applyTaskEvent, loadTasks, saveTasks } from "./tasks.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";
import type { RunnerContext } from "./context.ts";

/**
 * Tiers only move up (plan section 3). A small or bug run goes to standard or large, standard to large; small and bug are not
 * ordered against each other, so neither moves to the other. Staying on the same tier is always allowed: the new plan then
 * changes what the profile selects (the bug tier gets db-review or infrastructure that way).
 */
export const TIER_MOVES: Readonly<Record<string, readonly string[]>> = {
  trivial: ["small", "bug", "standard", "large"],
  small: ["standard", "large"],
  bug: ["standard", "large"],
  standard: ["large"],
  large: [],
};

export interface ReplanInput {
  task: string;
  tier: string;
  /** SHA-256 of the new plan, which the user approved with this tier. */
  planHash: string;
  /** The new plan's profile; absent keeps the run's own. */
  profile?: PlanProfile;
  /** When that approval was given (ISO). It must be after the stop: a plan approved earlier was not made for this stop. */
  approvedAt: string;
}

export interface Replanned {
  run: string;
  from: string;
  tier: string;
  /** Stages the run did not have. */
  added: string[];
  /** Finished stages and reviews that run again. */
  reopened: string[];
  /** Stages that were running when the stop came and wait for the added ones. */
  waiting: string[];
  items: WorkItem[];
  tracker: string;
}

const oneLine = (s: string, n = 160): string => s.replace(/[\r\n]+/g, " ").slice(0, n);

export function replanRun(ctx: RunnerContext, input: ReplanInput): Ok<Replanned> | Refusal {
  return withRunner(ctx, (rt) => {
    const task = loadTasks(rt.smsaiDir).tasks.find((t) => t.id === input.task);
    if (!task) return refuse(msg("task.refused.unknown", { task: input.task }));
    if (!task.run) return refuse(msg("run.refused.replan-not-stopped", { run: `(none for ${task.id})` }));
    const loaded = loadRun(rt, task.run);
    if ("ok" in loaded) return loaded;
    const { runDir, state, ledger } = loaded;
    const stop = ledger.stopped;
    if (!stop) return refuse(msg("run.refused.replan-not-stopped", { run: ledger.run }));

    // The plan: a full hash, approved by the user with this tier after the stop, and not one the run already follows.
    if (!/^[0-9a-f]{64}$/.test(input.planHash)) return refuse(msg("run.refused.plan-not-approved", { task: task.id }), [{ code: "plan-hash", message: "the plan hash must be a full SHA-256 in hex" }]);
    if (!ctx.approvals.isApproved({ subject: "plan", ref: task.id, sha256: input.planHash, task: task.id })) return refuse(msg("run.refused.plan-not-approved", { task: task.id }));
    if (input.planHash === ledger.plan_hash || (ledger.replans ?? []).some((r) => r.plan_hash === input.planHash)) {
      return refuse(msg("run.refused.replan-plan", { run: ledger.run, reason: "the run already follows this plan; show a new plan that has the missing stages" }));
    }
    if (input.approvedAt < stop.at) {
      return refuse(msg("run.refused.replan-plan", { run: ledger.run, reason: `it was approved before the stop (${stop.at}); the user approves the new plan after seeing it` }));
    }
    if (!(TIER_NAMES as readonly string[]).includes(input.tier)) return refuse(msg("run.refused.tier-unknown", { tier: input.tier }));
    if (input.tier !== ledger.tier && !(TIER_MOVES[ledger.tier] ?? []).includes(input.tier)) {
      return refuse(msg("run.refused.replan-tier", { run: ledger.run, from: ledger.tier, to: input.tier, reason: "tiers only move up (small and bug move to standard or large, standard to large)" }));
    }
    const profile = input.profile ?? ledger.profile;
    const profileIssues = checkProfile(profile);
    if (profileIssues.length > 0) return refuse(msg("run.refused.profile"), profileIssues.map((i) => ({ code: "profile", at: i.path, message: i.message })));

    // The stages: the new tier's order, minus optional stages the profile leaves out, plus every stage the run already has
    // (finished work is kept even if the new profile would not have chosen it).
    const contracts = ctx.config.stages.stages;
    const contractOf = (id: string): StageContract => contracts.find((c) => c.id === id)!;
    const order = ctx.config.tiers.tiers[input.tier as keyof typeof ctx.config.tiers.tiers].stages;
    const have = state.items.filter((i) => i.kind !== "task");
    for (const h of have) {
      if (!order.includes(h.name)) return refuse(msg("run.refused.replan-tier", { run: ledger.run, from: ledger.tier, to: input.tier, reason: `the ${input.tier} tier has no ${h.name}, which the run already has` }));
    }
    const required = ctx.policyLayers ? requiredStages(ctx.policyLayers()) : [];
    const missingRequired = required.find((r) => !order.includes(r.stage));
    if (missingRequired) return refuse(msg("run.refused.required-stage", { stage: missingRequired.stage, reason: missingRequired.reason.replace(/[\r\n]+/g, " ").slice(0, 120), tier: input.tier }));
    const selected = selectStages(order, profile, contracts, new Set(required.map((r) => r.stage)));
    const effective = order.filter((n) => selected.stages.includes(n) || have.some((h) => h.name === n));
    const graph = [...checkTierGraph(input.tier, order, contracts), ...checkTierGraph(input.tier, effective, contracts)];
    if (graph.length > 0) {
      const seen = new Set<string>();
      const problems = graph.filter((i) => !seen.has(`${i.path}|${i.message}`) && seen.add(`${i.path}|${i.message}`)).map((i): Problem => ({ code: "tier-graph", at: i.path, message: i.message }));
      return refuse(msg("run.refused.tier-graph", { tier: input.tier, first: problems[0]!.message }), problems);
    }
    // The stop named stages; a plan that still lacks one is refused, and so is one that leaves another change unplanned.
    const lacking = stop.missing.filter((m) => !effective.includes(m));
    if (lacking.length > 0) {
      return refuse(msg("run.refused.replan-lacks", { run: ledger.run, missing: lacking.join(", ") }), lacking.map((m) => ({ code: "replan-lacks", at: m, message: `${m} is not among the stages of the ${input.tier} tier for this profile` })));
    }

    // Build the new rows in graph order; task rows stay behind the stage they followed.
    const taskRowsAfter = new Map<string, WorkItem[]>();
    let current: string | undefined;
    for (const it of state.items) {
      if (it.kind !== "task") current = it.name;
      else if (current) taskRowsAfter.set(current, [...(taskRowsAfter.get(current) ?? []), it]);
    }
    const added = effective.filter((n) => !have.some((h) => h.name === n));
    const merged: WorkItem[] = [];
    for (const name of effective) {
      const existing = have.find((h) => h.name === name);
      merged.push(existing ? { ...existing } : { n: 0, name, kind: REVIEW_STAGES.includes(name) ? "review" : "stage", agent: contractOf(name).agent, status: "planned" });
      for (const r of taskRowsAfter.get(name) ?? []) merged.push({ ...r });
    }
    const renumber = new Map<number, number>();
    merged.forEach((it, i) => {
      if (it.n !== 0) renumber.set(it.n, i + 1);
      it.n = i + 1;
    });

    // What the change invalidates: a finished stage that would now read what an added or reopened stage makes, and every
    // finished review after the first change (a review judged work that is about to change).
    let next: RunState = { ...state, items: merged };
    const changedKinds = new Set<string>();
    let anyChange = false;
    const reopened: string[] = [];
    for (const it of merged) {
      if (it.kind === "task") continue;
      const c = contractOf(it.name);
      const mark = (): void => {
        anyChange = true;
        for (const k of c.produces) changedKinds.add(k);
      };
      if (added.includes(it.name)) {
        mark();
        continue;
      }
      if (it.status !== "done") continue;
      const consumes = c.inputs.some((inp) => inputAlternatives(inp).some((alt) => changedKinds.has(alt)));
      if (it.kind === "review" ? anyChange : consumes) {
        const why = it.kind === "review" ? "a review of work the re-plan changes" : "it reads what a stage added by the re-plan makes";
        next = applyTransition(next, { type: "reopen", n: it.n, reason: `re-plan (${input.planHash.slice(0, 12)}): ${why}` }, rt.now, () => true);
        reopened.push(it.name);
        mark();
      }
    }
    // Rows that were running wait for the added stages; their open attempts are closed below.
    const waiting: string[] = [];
    const addedOrReopened = [...added, ...reopened];
    next = {
      ...next,
      items: next.items.map((it): WorkItem => {
        if (it.status !== "in progress") return it;
        waiting.push(it.name);
        return { ...it, status: "waiting", reason: `re-plan: start again${addedOrReopened.length ? `; first ${addedOrReopened.slice(0, 3).join(", ")}` : ""}`.slice(0, 280) };
      }),
    };

    // The tree the stop left is checked against the new stages as well: a plan that fixes one gap and leaves another is refused.
    const probe: RunLedger = { ...ledger, tier: input.tier };
    const stillGrown = outgrownPlan(ctx, probe, next, worktreeChanges(ctx));
    if (stillGrown.missing.length > 0) {
      return refuse(msg("run.refused.replan-lacks", { run: ledger.run, missing: stillGrown.missing.join(", ") }), stillGrown.reasons.map((r) => ({ code: "replan-lacks", message: r })));
    }

    // Apply: state first, then the ledger, then the task, then the log.
    writeJsonAtomic(join(runDir, "state.json"), next);
    writeFileAtomic(join(runDir, "tracker.md"), renderTracker(next));
    const fromTier = ledger.tier;
    for (const a of ledger.attempts) {
      a.item = renumber.get(a.item) ?? a.item;
      if (a.task_row !== undefined) a.task_row = renumber.get(a.task_row) ?? a.task_row;
      if (a.status === "open") a.status = "superseded";
    }
    ledger.tier = input.tier;
    ledger.plan_hash = input.planHash;
    ledger.profile = profile;
    ledger.omitted = selected.omitted.filter((o) => !effective.includes(o.stage));
    if (anyChange) {
      delete ledger.security_tree;
      if (ledger.clearance && !ledger.clearance.commit) delete ledger.clearance;
    }
    ledger.replans = [...(ledger.replans ?? []), { at: rt.now.toISOString(), plan_hash: input.planHash, from_tier: fromTier, tier: input.tier, stopped_at: stop.at, added, reopened }];
    delete ledger.stopped;
    saveLedger(runDir, ledger);

    const fresh = loadTasks(rt.smsaiDir);
    const t = fresh.tasks.find((x) => x.id === task.id)!;
    t.tier = input.tier;
    saveTasks(rt.smsaiDir, fresh);
    applyTaskEvent(rt, task.id, "user-answered"); // the task was waiting for the user; a refusal means it is already running

    for (const n of added) {
      const row = next.items.find((i) => i.name === n)!;
      appendEvent(rt.smsaiDir, rt.lock, { event: "item.add", run: ledger.run, task: task.id, stage: n, agent: row.agent, outcome: "planned" }, rt.now);
    }
    appendEvent(rt.smsaiDir, rt.lock, {
      event: "run.replan", run: ledger.run, task: task.id, stage: stop.stage, outcome: "replanned",
      detail: { plan: input.planHash.slice(0, 16), from: fromTier, tier: input.tier, added: added.join(","), reopened: reopened.join(","), stop: oneLine(stop.reasons[0] ?? "") },
    }, rt.now);
    return {
      ok: true,
      message: msg("run.replanned", { run: ledger.run, from: fromTier, tier: input.tier, plan: input.planHash.slice(0, 12), added: added.join(", ") || "none", reopened: reopened.join(", ") || "none" }),
      run: ledger.run, from: fromTier, tier: input.tier, added, reopened, waiting, items: next.items, tracker: renderTracker(next),
    };
  });
}
