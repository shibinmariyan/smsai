// The run engine: run start, stage start, handoff acceptance, verdicts, blockers, skips, resume, abort
// (plan sections 2, 3 and 8; R8, R20, R26, R31, R43, R46, R49, R59). Every call goes through `withRunner`
// (lock, detective check, new copy), every status change through the tracker, and every call returns
// data plus one catalog message.
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { JsonFileError, parseJson, writeFileAtomic } from "../core/json-file.ts";
import { pathGlobToRegExp } from "../core/glob.ts";
import { createRun, insertTaskRows, loadRunState, recordTransition, renderTracker, TrackerError, type RunState, type Transition, type WorkItem } from "../core/tracker.ts";
import { checkTierGraph, MANDATORY_STAGES, TIER_NAMES, type StageContract } from "../config/index.ts";
import { inputAlternatives } from "../config/team.ts";
import { removeDbResults } from "../db/read.ts";
import { readBaseline, runBaseline } from "../gates/baseline.ts";
import { verifyCheckEvidence, type CheckRecord } from "../gates/check.ts";
import { loadLedger, saveLedger, ledgerPath, type Attempt, type Clearance, type PinnedInput, type RunBranch, type RunLedger } from "./attempts.ts";
import { clearanceExclusions, clearanceFor, currentTree, projectLayout } from "./clearance.ts";
import { runDirOf, withRunner, withRunnerUnchecked, type RunnerContext, type Runtime } from "./context.ts";
import { checkCitations, checkControlShape, type ControlRecord, type InjectionFlag } from "./handoff.ts";
import { traceProblems } from "./trace.ts";
import { HANDOFF_SUBDIR, implRewriteProblems, moveHandoffFiles, qaOwnedProblems, snapshotImpl, unreadableProblems } from "./handoff-files.ts";
import { git, statusPorcelain } from "../git/git.ts";
import { excluder } from "../gates/tree-hash.ts";
import { verifyUserSkills } from "../skills/user.ts";
import { APPROVAL_KINDS, hashPinnedFile, pinInputs, resolveInside, safeRelative, sha256 } from "./inputs.ts";
import { seal } from "./integrity.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import { checkProfile, REVIEW_STAGES, selectStages, type PlanProfile } from "./profile.ts";
import { ensureTaskBranch } from "./branch.ts";
import { evaluateTrivial } from "./trivial.ts";
import { removeRunFolder, reportRel, writeFinalReport } from "./report.ts";
import { collectReportExtras } from "./report-extras.ts";
import { assumptionGaps, blockerGaps, documentGaps, loadDocs, outgrownPlan, pinnedChanges, worktreeChanges } from "./gating.ts";
import { lldTasks } from "./lld-tasks.ts";
import { allocateId } from "../documents/ids.ts";
import { docRelPath, type DocType } from "../documents/types.ts";
import { checkRunBudgets } from "./budget.ts";
import { policyHash } from "../policy/layers.ts";
import { approvedCheckCommands, patternCovers, protectedPathProblems, requiredStages } from "../policy/kinds.ts";
import { runGateCheck } from "../gates/gate-check.ts";
import { CHECK_SCRIPTS_SUBJECT, changedScripts, checkScriptsApprovalHash, readScriptPins, scriptTargets, scriptsHash, writeScriptPins } from "../gates/check-scripts.ts";
import { ruleApplies } from "../policy/rules.ts";
import { describeFlags } from "../gates/injection.ts";
import { bugHook, bugProblems, failedRuns } from "./bug-hooks.ts";
import { bugOfTask, loadBug } from "../bugs/index.ts";
import { bugPathsOf } from "./bug-hooks.ts";

/** Review stages whose pass must cite at least one check run (plan section 8 item 20: QA Engineer, Security Reviewer). */
export const STAGES_NEEDING_CHECK_RUN: readonly string[] = ["qa", "security-review"];
import { activeRunTask, applyTaskEvent, createTask, loadTasks, saveTasks, transitionTask, type Task, type TaskEvent } from "./tasks.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";
import { randomBytes } from "node:crypto";
import { startedWith } from "../upgrade/check.ts";
import { recordPersonal, scanStep } from "./personal.ts";
import { discardFiles, ledgerFiles, type DiscardResult } from "./discard.ts";

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_RECORD_BYTES = 1024 * 1024;

export type Loaded = { runDir: string; state: RunState; ledger: RunLedger; task: Task };

export function loadRun(rt: Runtime, run: string): Loaded | Refusal {
  if (!RUN_ID.test(run)) return refuse(msg("run.refused.no-run", { run }));
  const runDir = runDirOf(rt.ctx, run);
  if (!existsSync(join(runDir, "state.json")) || !existsSync(ledgerPath(runDir))) return refuse(msg("run.refused.no-run", { run }));
  const state = loadRunState(runDir);
  const ledger = loadLedger(runDir);
  const task = loadTasks(rt.smsaiDir).tasks.find((t) => t.id === ledger.task);
  if (!task) return refuse(msg("task.refused.unknown", { task: ledger.task }));
  return { runDir, state, ledger, task };
}

const contractOf = (ctx: RunnerContext, stage: string): StageContract => {
  const c = ctx.config.stages.stages.find((s) => s.id === stage);
  if (!c) throw new Error(`stage ${stage} has no contract`);
  return c;
};

/** The stage a task row is worked in: the first stage its owner may run that this run has. */
function taskStageOf(ctx: RunnerContext, state: RunState, agent: string): string | undefined {
  const def = ctx.config.agents.agents.find((a) => a.id === agent);
  return def?.stages.find((st) => state.items.some((i) => i.kind !== "task" && i.name === st));
}

/**
 * A finished stage built on a document that is now void or superseded runs again (plan section 2: approvals are tied
 * to the hash the user saw). Reopened ("needs fix") with the reason: every finished stage whose accepted attempt pinned
 * such a document, each finished stage that reads what a reopened stage makes, every finished review after the first
 * reopened stage, and the finished task rows of a reopened stage. The ordinary order rule then runs them again first,
 * on the documents as they are approved now. Without this, a design changed after implementation (a new LLD that
 * supersedes the approved one) left the run with no way on: the implementation was "done" (1.0.0 gate, 2026-12-31).
 */
function reopenStaleStages(ctx: RunnerContext, rt: Runtime, runDir: string, state: RunState, ledger: RunLedger, run: string): { state: RunState; reopened: string[] } {
  const docs = loadDocs(ctx);
  const changed = new Set<string>();
  const reopened: string[] = [];
  let cur = state;
  const reopen = (n: number, reason: string): void => { cur = recordTransition(rt.smsaiDir, rt.lock, runDir, { type: "reopen", n, reason: reason.slice(0, 280) }, rt.now); };
  // The staged tree changed after the Security Reviewer passed (a later stage staged more): the pass no longer covers
  // what would be committed, so the review runs again (gate 2027-01-01, py/sonnet #4: QA added a test after the pass and
  // the run had no way back). Only before the commit: the commit drops the recorded tree.
  const treeMoved = ((): string | null => {
    const passed = ledger.security_tree;
    if (!passed) return null;
    const t = currentTree(ctx.projectDir, clearanceExclusions(projectLayout(ctx.projectDir).docs));
    return t.ok && t.hash !== passed.tree_hash ? `the staged tree changed after the security review passed (was ${passed.tree_hash.slice(0, 12)}, now ${t.hash.slice(0, 12)})` : null;
  })();
  for (const it of [...state.items].sort((a, b) => a.n - b.n)) {
    if (it.kind === "task" || it.status !== "done") continue;
    const c = contractOf(ctx, it.name);
    const used = [...ledger.attempts].reverse().find((a) => a.item === it.n && a.status === "used");
    const stale = used ? pinnedChanges(ctx, used.inputs, docs) : [];
    const why = stale.length > 0 ? `built on ${stale[0]!.at}: ${stale[0]!.message}`
      : it.name === "security-review" && treeMoved ? treeMoved
      : it.kind === "review" && reopened.length > 0 ? `a review of work that runs again (${reopened[0]})`
      : c.inputs.some((inp) => inputAlternatives(inp).some((alt) => changed.has(alt))) ? `it reads what ${reopened.at(-1)} makes, which runs again`
      : null;
    if (!why) continue;
    reopen(it.n, why);
    reopened.push(it.name);
    for (const k of c.produces) changed.add(k);
    for (const t of cur.items.filter((i) => i.kind === "task" && i.status === "done" && taskStageOf(ctx, cur, i.agent) === it.name)) reopen(t.n, `${it.name} runs again: ${why}`);
  }
  if (reopened.length > 0) appendEvent(rt.smsaiDir, rt.lock, { event: "stage.reopen", run, stage: reopened[0]!, agent: "runner", detail: { stages: reopened.join(","), reason: treeMoved && reopened.includes("security-review") ? treeMoved : "a document a finished stage was built on is void or superseded" } }, rt.now);
  return { state: cur, reopened };
}

/** Run one tracker transition; the tracker's refusals become catalog refusals. */
function transition(rt: Runtime, runDir: string, t: Transition): { state: RunState } | { error: string } {
  try {
    return { state: recordTransition(rt.smsaiDir, rt.lock, runDir, t, rt.now) };
  } catch (e) {
    if (e instanceof TrackerError) return { error: e.message };
    throw e;
  }
}

function taskEvent(rt: Runtime, task: string, event: TaskEvent): void {
  applyTaskEvent(rt, task, event); // a refusal means the task is already where the event leads, or was moved by the user: nothing to do
}

// ---------------------------------------------------------------------------------------------------
// tasks

/** A change request becomes a task (`smsai tasks`). */
export function addTask(ctx: RunnerContext, request: string): Ok<{ task: Task }> | Refusal {
  return withRunner(ctx, (rt) => createTask(rt, request));
}

/** A named runner event moves a task (the CLI maps its commands to these). */
export function taskEventCommand(ctx: RunnerContext, task: string, event: TaskEvent): Ok<{ task: Task; promoted?: string; bugNote?: RunnerMessage }> | Refusal {
  return withRunner(ctx, (rt) => {
    const r = applyTaskEvent(rt, task, event);
    // R36: the merge of the task's branch closes the bug it fixes.
    const note = r.ok && event === "merged" ? bugHook(rt, task, "closed").note : undefined;
    return r.ok && note ? { ...r, bugNote: note } : r;
  });
}

// ---------------------------------------------------------------------------------------------------
// run start

export interface RunStartInput {
  task: string;
  tier: string;
  /** SHA-256 of the work plan the user approved. */
  planHash: string;
  profile: PlanProfile;
}

export const runIdFor = (task: string): string => `run-${task}`;

export function runStart(ctx: RunnerContext, input: RunStartInput): Ok<{ run: string; items: WorkItem[]; omitted: Array<{ stage: string; reason: string }>; tracker: string; recovered: boolean; branch?: RunBranch; skillsNote?: RunnerMessage }> | Refusal {
  return withRunner(ctx, (rt) => {
    const tasks = loadTasks(rt.smsaiDir);
    const task = tasks.tasks.find((t) => t.id === input.task);
    if (!task) return refuse(msg("task.refused.unknown", { task: input.task }));
    const run = runIdFor(task.id);
    const runDir = runDirOf(ctx, run);

    // One run at a time: a second task waits its turn.
    const active = activeRunTask(tasks);
    if (active && active.id !== task.id) {
      const q = transitionTask(tasks, task.id, "queue", rt.now);
      if (q.ok) {
        saveTasks(rt.smsaiDir, tasks);
        appendEvent(rt.smsaiDir, rt.lock, { event: "task.status", task: task.id, outcome: "queued", detail: { event: "queue" } }, rt.now);
      }
      return refuse(msg("run.queued", { task: task.id, active: active.id }));
    }

    const interrupted = existsSync(join(runDir, "state.json")) && task.run === undefined;
    if (!interrupted) {
      if (task.run !== undefined) return refuse(msg("run.refused.already-started", { task: task.id, run: task.run }));
      if (task.status !== "waiting for approval") return refuse(msg("run.refused.task-status", { task: task.id, status: task.status }));
    }
    if (!/^[0-9a-f]{64}$/.test(input.planHash)) return refuse(msg("run.refused.plan-not-approved", { task: task.id }), [{ code: "plan-hash", message: "the plan hash must be a full SHA-256 in hex" }]);
    if (!ctx.approvals.isApproved({ subject: "plan", ref: task.id, sha256: input.planHash, task: task.id })) {
      return refuse(msg("run.refused.plan-not-approved", { task: task.id }));
    }
    if (!(TIER_NAMES as readonly string[]).includes(input.tier)) return refuse(msg("run.refused.tier-unknown", { tier: input.tier }));
    const profileIssues = checkProfile(input.profile);
    if (profileIssues.length > 0) return refuse(msg("run.refused.profile"), profileIssues.map((i) => ({ code: "profile", at: i.path, message: i.message })));

    // The project's secret rules load at run start; a file that does not parse or breaks a cap refuses the start (R22).
    const secretRules = ctx.secrets?.load();
    if (secretRules && secretRules.problems.length > 0) {
      return refuse(msg("run.refused.secret-rules", { count: secretRules.problems.length, first: `${secretRules.problems[0]!.at}: ${secretRules.problems[0]!.message}`.slice(0, 200) }), secretRules.problems.map((p) => ({ code: "secret-rules", at: p.at, message: p.message })));
    }

    // R49: a tier whose stage graph is invalid never starts, whole or after the optional stages are left out.
    const contracts = ctx.config.stages.stages;
    const order = ctx.config.tiers.tiers[input.tier as keyof typeof ctx.config.tiers.tiers].stages;
    // Required stages of the policy layers are part of every run: a stage the profile would leave out is put back, and a tier
    // without the stage cannot start.
    const required = ctx.policyLayers ? requiredStages(ctx.policyLayers()) : [];
    const lacking = required.find((r) => !order.includes(r.stage));
    if (lacking) return refuse(msg("run.refused.required-stage", { stage: lacking.stage, reason: oneLine(lacking.reason, 120), tier: input.tier }));
    const selected = selectStages(order, input.profile, contracts, new Set(required.map((r) => r.stage)));
    const graph = [...checkTierGraph(input.tier, order, contracts), ...checkTierGraph(input.tier, selected.stages, contracts)];
    if (graph.length > 0) {
      const seen = new Set<string>();
      const problems = graph.filter((i) => !seen.has(`${i.path}|${i.message}`) && seen.add(`${i.path}|${i.message}`)).map((i) => ({ code: "tier-graph", at: i.path, message: i.message }));
      return refuse(msg("run.refused.tier-graph", { tier: input.tier, first: problems[0]!.message }), problems);
    }

    // One branch per task: created from the confirmed base on a clean tree, before any run record exists, so a refusal starts nothing.
    let branch: RunBranch | undefined;
    if (ctx.gitChecks) {
      const b = ensureTaskBranch(rt, task, run);
      if (!b.ok) return b;
      branch = b.branch;
    }

    let state: RunState;
    if (interrupted) {
      state = loadRunState(runDir);
      const old = loadLedger(runDir);
      if (old.plan_hash !== input.planHash || old.tier !== input.tier) return refuse(msg("run.refused.already-started", { task: task.id, run }));
      if (branch && !old.branch) saveLedger(runDir, { ...old, branch });
    } else {
      const items: WorkItem[] = selected.stages.map((id, i) => ({
        n: i + 1,
        name: id,
        kind: REVIEW_STAGES.includes(id) ? "review" : "stage",
        agent: contractOf(ctx, id).agent,
        status: "planned",
      }));
      state = { schema: 1, run, task: task.id, items };
      mkdirSync(runDir, { recursive: true });
      saveLedger(runDir, {
        user_skills: verifyUserSkills(ctx.projectDir, ctx.versions?.installed),
        ...(ctx.incompatibleItems ? { incompatible: ctx.incompatibleItems() } : {}),
        schema: 1, run, task: task.id, tier: input.tier, plan_hash: input.planHash, profile: input.profile,
        omitted: selected.omitted, created: rt.now.toISOString(), attempts: [], produced: [], routes: [], ...(branch ? { branch } : {}),
        ...(ctx.versions ? { started_with: startedWith(ctx.versions) } : {}),
      });
      createRun(rt.smsaiDir, rt.lock, runDir, state, rt.now);
    }

    // R47: the full suite runs once on the base commit (the branch was just made from it, on a clean tree) and the result is recorded.
    if (ctx.baselineSuite && !readBaseline(runDir) && loadLedger(runDir).attempts.length === 0) {
      const b = runBaseline(runDir, ctx.baselineSuite(), rt.now);
      appendEvent(rt.smsaiDir, rt.lock, { event: "baseline.recorded", run, task: task.id, outcome: b.status, detail: { argv: b.argv.join(" ").slice(0, 200) } }, rt.now);
    }

    // Plan item 10 (decision 2026-12-21): the scripts every check command runs are pinned before any agent works; a change
    // later in the run refuses that check's gate until the user accepts it.
    if (ctx.policyLayers && loadLedger(runDir).attempts.length === 0 && !readScriptPins(runDir)) {
      const pinned = writeScriptPins(runDir, ctx.projectDir, approvedCheckCommands(ctx.policyLayers()), rt.now);
      appendEvent(rt.smsaiDir, rt.lock, { event: "check-scripts.pinned", run, task: task.id, detail: { commands: Object.keys(pinned.pins).length } }, rt.now);
    }

    const fresh = loadTasks(rt.smsaiDir);
    const t = fresh.tasks.find((x) => x.id === task.id)!;
    const moved = transitionTask(fresh, task.id, "run-started", rt.now);
    if (!moved.ok) return refuse(moved.message);
    t.run = run;
    t.tier = input.tier;
    saveTasks(rt.smsaiDir, fresh);
    appendEvent(rt.smsaiDir, rt.lock, { event: "task.status", task: task.id, run, outcome: "running", detail: { event: "run-started" } }, rt.now);
    // Plan section 8, item 11: the policy in force is recorded at run start, with the rules the run may load.
    if (ctx.policyLayers) {
      const layers = ctx.policyLayers();
      const rules = ctx.loadRules ? ctx.loadRules().map((r) => r.id).join(",") : "";
      appendEvent(rt.smsaiDir, rt.lock, { event: "policy.hash", run, task: task.id, detail: { sha256: policyHash(layers), rules } }, rt.now);
    }
    const incompatible = loadLedger(runDir).incompatible ?? [];
    if (incompatible.length > 0) appendEvent(rt.smsaiDir, rt.lock, { event: "items.incompatible", run, task: task.id, outcome: "skipped", detail: { items: incompatible.map((i) => `${i.kind}:${i.name}:${i.requires}`).join(",").slice(0, 300) } }, rt.now);
    const notLoaded = loadLedger(runDir).user_skills?.filter((u) => u.status !== "ok") ?? [];
    if (notLoaded.length > 0) appendEvent(rt.smsaiDir, rt.lock, { event: "skills.skipped", run, task: task.id, outcome: "skipped", detail: { skills: notLoaded.map((u) => `${u.name}:${u.status}`).join(",") } }, rt.now);
    const skillsNote = notLoaded.length > 0 ? msg("run.skills-skipped", { skills: notLoaded.map((u) => `${u.name} (${u.status})`).join(", ") }) : undefined;
    return { ok: true, message: interrupted ? msg("run.started.recovered", { run, task: task.id, tier: input.tier, stages: state.items.length }) : msg("run.started", { run, task: task.id, tier: input.tier, stages: state.items.length }), ...(skillsNote ? { skillsNote } : {}), run, items: state.items, omitted: loadLedger(runDir).omitted, tracker: renderTracker(state), recovered: interrupted, ...(branch ? { branch } : {}) };
  });
}

// ---------------------------------------------------------------------------------------------------
// stage start

/** Documents that need the user's approval before anything after them starts, and are not approved at their current hash. */
function approvalGaps(ctx: RunnerContext, ledger: RunLedger, state: RunState, task: Task, pins: PinnedInput[], itemN: number): Problem[] {
  const candidates = new Map<string, string>();
  for (const d of ledger.produced) {
    const stageItem = state.items.find((i) => i.name === d.stage);
    if (stageItem && stageItem.n < itemN && APPROVAL_KINDS.includes(d.kind)) candidates.set(d.path, d.kind);
  }
  for (const p of pins) if (APPROVAL_KINDS.includes(p.kind) && !p.ref.includes(":")) candidates.set(p.ref, p.kind);
  const gaps: Problem[] = [];
  for (const [path, kind] of candidates) {
    const h = hashPinnedFile(ctx.projectDir, path);
    if (!h) gaps.push({ code: "approval-missing", at: path, message: `${kind} ${path} is missing or unreadable, so it cannot be approved` });
    else if (!ctx.approvals.isApproved({ subject: "document", ref: path, sha256: h, task: task.id, run: ledger.run })) {
      gaps.push({ code: "approval-missing", at: path, message: `${kind} ${path} is not approved at its current hash` });
    }
  }
  return gaps;
}

export interface StageStartOptions {
  /** Another agent of the stage (Developer 2 for implementation); default: the contract's agent. */
  agent?: string;
  /** Implementation: the tracker task row to work on (its name); default: the first row not done. */
  task?: string;
}

/**
 * Produced kinds that are one document per attempt: the runner reserves the id at stage start and prints it, so the
 * author never waits for the Lead to run `smsai next-id` (smoke 2026-12-23: developers blocked on a missing IMPL id,
 * and weaker models stalled there). An LLD stage can write one LLD per task, so its ids still come from the Lead.
 */
export const RESERVED_ID_KINDS: Readonly<Record<string, DocType>> = { "impl-status": "IMPL", "security-report": "SEC", "qa-report": "QA" };

/**
 * The document folders a stage's agent writes into, created before the agent starts: the handoff folder and the
 * fixed folder of each writable path under the documents folder (`docs/lld/**` gives `docs/lld`,
 * `docs/security/SEC-*.md` gives `docs/security`). Without them an agent reached for `mkdir`, which its shell rules
 * refuse, and stopped to ask the user (1.0.0 gate on beta.9: 1 of 31 counted Claude Code runs). Only folders: git does not
 * track an empty folder, so the tree and every check are unchanged. Paths outside the documents folder (a
 * developer's `**`) are left alone. Best effort: a folder that cannot be made leaves the agent where it was before.
 */
export function ensureStageFolders(projectDir: string, docs: string, writable: readonly string[]): string[] {
  const root = docs.replace(/\/*$/, "/");
  const dirs = new Set<string>([`${root}handoffs`]);
  for (const g of writable) {
    const glob = g.search(/[*?[{]/);
    const fixed = (glob < 0 ? g : g.slice(0, glob)).replace(/\/[^/]*$/, "");
    if (fixed.startsWith(root) && fixed.length > root.length && !fixed.split("/").includes("..")) dirs.add(fixed);
  }
  const made: string[] = [];
  for (const d of dirs) {
    try {
      const abs = join(projectDir, d);
      if (!existsSync(abs)) { mkdirSync(abs, { recursive: true }); made.push(d); }
    } catch { /* best effort */ }
  }
  return made;
}

export interface ReservedDoc {
  kind: string;
  id: string;
  /** Project-relative path the document goes to. */
  path: string;
}

export function stageStart(ctx: RunnerContext, run: string, stage: string, opts: StageStartOptions = {}): Ok<{ attempt: string; stage: string; agent: string; inputs: PinnedInput[]; item: WorkItem; rules: Array<{ id: string; path: string; sha256: string }>; produces: string[]; reserved: ReservedDoc[]; budgetNote?: RunnerMessage }> | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    const { runDir, ledger, task } = loaded;
    if (ledger.stopped) return refuse(msg("run.refused.stopped", { run, first: ledger.stopped.reasons[0] ?? "a change needs stages the plan lacks" }));
    const { state } = reopenStaleStages(ctx, rt, runDir, loaded.state, ledger, run);
    const item = state.items.find((i) => i.name === stage);
    if (!item) return refuse(msg("stage.refused.unknown", { stage, run }));
    if (item.status === "done" || item.status === "skipped") return refuse(msg("stage.refused.status", { stage, status: item.status }));
    const before = state.items.filter((i) => i.n < item.n && i.status !== "done" && i.status !== "skipped");
    if (before.length > 0) {
      return refuse(msg("stage.refused.order", { stage, before: before.map((i) => `${i.name} (${i.status})`).join(", ") }), before.map((i) => ({ code: "order", at: i.name, message: `${i.name} is ${i.status}` })));
    }
    const contract = contractOf(ctx, stage);
    // One tracker row per implementation task (plan section 3): the stage works through them one at a time.
    const taskRows = state.items.filter((i) => i.kind === "task" && i.status !== "done" && i.status !== "skipped" && taskStageOf(ctx, state, i.agent) === stage);
    const taskRow = opts.task === undefined ? taskRows[0] : taskRows.find((i) => i.name === opts.task);
    if (opts.task !== undefined && !taskRow) return refuse(msg("stage.refused.unknown", { stage: opts.task, run }));
    const agent = opts.agent ?? taskRow?.agent ?? item.agent;
    const def = ctx.config.agents.agents.find((a) => a.id === agent);
    if (!def || !def.stages.includes(stage)) return refuse(msg("stage.refused.agent", { agent, stage }));

    const { pins, missing } = pinInputs(ctx, ledger, task, contract);
    if (missing.length > 0) {
      return refuse(msg("stage.refused.inputs-missing", { stage, inputs: missing.join(", ") }), missing.map((m) => ({ code: "input-missing", at: m, message: `no document or fact found for input "${m}"` })));
    }
    const gaps = approvalGaps(ctx, ledger, state, task, pins, item.n);
    if (gaps.length > 0) {
      if (item.status === "planned") transition(rt, runDir, { type: "wait", n: item.n, reason: `approval pending: ${gaps.map((g) => g.at).join(", ")}`.slice(0, 280) });
      return refuse(msg("stage.refused.approval-missing", { stage, documents: gaps.map((g) => g.at).join(", ") }), gaps);
    }
    // E3 (R32): approved inputs that are void or built on a superseded parent are not built on. R61: open assumptions and
    // open blocker questions of the inputs wait for the user. Each parks the row as waiting, like a missing approval.
    const docs = loadDocs(ctx);
    const park = (reason: string): void => void (item.status === "planned" && transition(rt, runDir, { type: "wait", n: item.n, reason: reason.slice(0, 280) }));
    const stale = documentGaps(ctx, pins, docs);
    if (stale.length > 0) {
      park(`document stale: ${stale.map((g) => g.at).join(", ")}`);
      return refuse(msg("stage.refused.document-stale", { stage, first: stale[0]!.message }), stale);
    }
    const open = assumptionGaps(ctx, runDir, task.id, pins);
    if (open.length > 0) {
      park(`assumption open: ${open.map((g) => g.at).join(", ")}`);
      return refuse(msg("stage.refused.assumption-open", { stage, count: open.length, first: open[0]!.message }), open);
    }
    const blockers = blockerGaps(ctx, stage, pins, docs);
    if (blockers.length > 0) {
      park(`blocker question open: ${blockers.map((g) => g.at).join(", ")}`);
      return refuse(msg("stage.refused.blocker-open", { stage, questions: blockers.map((g) => g.at).join(", ") }), blockers);
    }

    // Budgets (plan section 9): before an attempt is issued; a pause stops here, so nothing new starts.
    const budget = checkRunBudgets(rt, run, runDir, stage);
    if (budget?.decision === "pause") {
      if (item.status === "planned") park("budget paused");
      taskEvent(rt, task.id, "wait-for-user");
      return refuse(budget.message);
    }
    // Rules added from the chat (status ok only) that apply to this role, stage and task text.
    const rules = (ctx.loadRules?.() ?? [])
      .filter((r) => ruleApplies(r.rule, { role: agent, stage, text: task.request }, (g, p) => pathGlobToRegExp(g).test(p)))
      .map((r) => ({ id: r.id, path: r.path, sha256: r.sha256 }));

    // R36: the implementation stage of a bug-tier task starts the fix; the bug must have a failing reproduction on record.
    if (ledger.tier === "bug" && stage === "implementation") {
      const h = bugHook(rt, task.id, "fix-started");
      if (h.refusedWith) {
        const bug = bugOfTask(rt.smsaiDir, task.id) ?? "";
        return refuse(msg("stage.refused.bug-not-reproduced", { stage, bug, status: loadBug(bugPathsOf(rt.ctx.projectDir), bug)?.status ?? "unknown" }), [{ code: "bug-not-reproduced", at: bug, message: h.refusedWith }]);
      }
    }
    // A new attempt supersedes any open one of this stage (resume after a kill, or a retry): the old id is now stale.
    const superseded = ledger.attempts.filter((a) => a.item === item.n && a.status === "open");
    for (const a of superseded) a.status = "superseded";
    // A retry of the same row keeps the id an earlier attempt reserved, so a document is never split over two ids.
    const docs0 = join(ctx.projectDir, projectLayout(ctx.projectDir).docs);
    const earlier = ledger.attempts.filter((a) => a.item === item.n && a.task_row === taskRow?.n).reverse();
    const ids: Record<string, string> = {};
    for (const kind of contract.produces) {
      const type = RESERVED_ID_KINDS[kind];
      if (!type) continue;
      ids[kind] = earlier.find((a) => a.ids?.[kind])?.ids?.[kind] ?? allocateId(docs0, rt.smsaiDir, type, { alreadyLocked: true, command: "smsai stage start" });
    }
    const reserved: ReservedDoc[] = Object.entries(ids).map(([kind, id]) => ({ kind, id, path: relative(ctx.projectDir, join(docs0, docRelPath(id))).split(sep).join("/") }));
    const attempt: Attempt = { id: `att-${randomBytes(4).toString("hex")}`, item: item.n, stage, agent, issued: rt.now.toISOString(), status: "open", inputs: pins, ...(taskRow ? { task_row: taskRow.n } : {}), ...(reserved.length > 0 ? { ids } : {}) };
    ledger.attempts.push(attempt);
    saveLedger(runDir, ledger);
    ensureStageFolders(ctx.projectDir, projectLayout(ctx.projectDir).docs, def.writable_paths);
    const t = transition(rt, runDir, { type: "start", n: item.n, agent });
    if ("error" in t) return refuse(msg("stage.refused.status", { stage, status: t.error }));
    if (taskRow) transition(rt, runDir, { type: "start", n: taskRow.n, agent });
    appendEvent(rt.smsaiDir, rt.lock, { event: "attempt.issue", run, stage, agent, task: task.id, detail: { attempt: attempt.id, inputs: pins.length, ...(rules.length > 0 ? { rules: rules.map((r) => r.id).join(",") } : {}) } }, rt.now);
    if (task.status === "waiting for user") taskEvent(rt, task.id, "user-answered");
    const started = t.state.items.find((i) => i.n === item.n)!;
    return { ok: true, message: superseded.length > 0 ? msg("stage.restarted", { stage, agent, attempt: attempt.id }) : msg("stage.started", { stage, agent, attempt: attempt.id }), attempt: attempt.id, stage, agent, inputs: pins, item: started, rules, produces: [...contract.produces], reserved, ...(budget ? { budgetNote: budget.message } : {}) };
  });
}

// ---------------------------------------------------------------------------------------------------
// handoff

export interface AcceptOptions {
  /** Tokens the host reported for this attempt (the runner reads them from usage records, not from the agent). */
  tokens?: number;
}

export interface Accepted {
  attempt: string;
  stage: string;
  outcome: ControlRecord["outcome"];
  handoff: string;
  item: WorkItem;
  /** A failed verdict: the owners the work goes back to and the stages reopened (the owner's, then reviews it invalidates). */
  routed: Array<{ finding: string; owner: string; stage: string }>;
  reopened: string[];
  /** Documents of this stage that wait for the user's approval. */
  awaitingApproval: string[];
  /** LLD stage: the tracker rows added, one per implementation task. */
  tasksAdded: string[];
  /** "observed": the handoff cites `smsai check` runs; "reported": it cites none, so what it says about tests is a claim (R61, R47). */
  evidence: "observed" | "reported";
  /** A budget reached its warning level after this step (the run continues). */
  budgetNote?: RunnerMessage;
  /** A runner event for the bug linked to the task could not be recorded, or no failing reproduction was cited (R36). */
  bugNote?: RunnerMessage;
  /** Personal data (e-mail, phone, card, configured national id) was found in the handoff or its changed docs or fixtures: a warning, file and line only (R5). */
  personalDataNote?: RunnerMessage;
  /** A budget reached its pause level: `message` is the pause, and this is what the step itself would have said. */
  accepted?: RunnerMessage;
}

/** A path counts as tracked unless git lists it as untracked; outside a git repository every path counts as tracked. */
function untrackedCheck(projectDir: string): (path: string) => boolean {
  let untracked: Set<string> | null = null;
  try { untracked = new Set(statusPorcelain(projectDir).filter((e) => e.untracked).map((e) => e.path)); } catch { untracked = null; }
  return (path) => !untracked || !untracked.has(path);
}

export const handoffFileName = (stage: string, task: string, attempt: string): string => `handoffs/${stage}-${task}-${attempt}.json`;
export const flagsHash = (flags: readonly InjectionFlag[]): string => sha256(JSON.stringify(flags.map((f) => [f.file, f.line, f.summary])));
const oneLine = (s: string, n = 200): string => s.replace(/[\r\n]+/g, " ").slice(0, n);
const relativeTo = (from: string, to: string): string => (to.startsWith(from + "/") ? to.slice(from.length + 1) : to);

export function acceptHandoff(ctx: RunnerContext, run: string, controlRecordPath: string, opts: AcceptOptions = {}): Ok<Accepted> | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    const { runDir, ledger, task } = loaded;
    if (ledger.stopped) return refuse(msg("run.refused.stopped", { run, first: ledger.stopped.reasons[0] ?? "a change needs stages the plan lacks" }));
    let attempt: Attempt | undefined;
    const reject = (message: ReturnType<typeof msg>, problems: Problem[]): Refusal => {
      appendEvent(rt.smsaiDir, rt.lock, { event: "handoff.reject", run, task: task.id, ...(attempt ? { stage: attempt.stage, agent: attempt.agent } : {}), outcome: "rejected", detail: { reason: message.id } }, rt.now);
      return refuse(message, problems);
    };

    // 1. The record itself.
    const real = resolveInside(ctx.projectDir, safeRelativeTo(ctx.projectDir, controlRecordPath) ?? "");
    if (!real || statSync(real).size > MAX_RECORD_BYTES) return reject(msg("handoff.rejected.unreadable", { path: oneLine(controlRecordPath, 100) }), [{ code: "unreadable", at: controlRecordPath, message: "not a readable file inside the project (or larger than 1 MiB)" }]);
    const raw = readFileSync(real, "utf8");
    const handoffRel = safeRelativeTo(ctx.projectDir, controlRecordPath);
    const handoffFiles = handoffRel ? [handoffRel, handoffRel.replace(/\.json$/i, ".md")] : [];
    let parsed: unknown;
    try {
      parsed = parseJson(raw, controlRecordPath);
    } catch (e) {
      const m = e instanceof JsonFileError ? `line ${e.line}, column ${e.column}` : "not JSON";
      return reject(msg("handoff.rejected.unreadable", { path: oneLine(controlRecordPath, 100) }), [{ code: "unreadable", at: controlRecordPath, message: m }]);
    }
    const shape = checkControlShape(parsed);
    if (shape.length > 0) return reject(msg("handoff.rejected.schema", { first: `${shape[0]!.at}: ${shape[0]!.message}` }), shape);
    const rec = parsed as ControlRecord;

    // 2. Its attempt: unknown, already used and older attempts are refused (R46).
    attempt = ledger.attempts.find((a) => a.id === rec.attempt);
    if (!attempt) return reject(msg("handoff.rejected.attempt-unknown", { attempt: oneLine(rec.attempt, 40) }), []);
    if (attempt.status === "used") return reject(msg("handoff.rejected.attempt-used", { attempt: attempt.id }), []);
    if (attempt.status === "superseded") return reject(msg("handoff.rejected.attempt-stale", { attempt: attempt.id, stage: attempt.stage }), []);
    const item = loaded.state.items.find((i) => i.n === attempt!.item)!;
    const rel = handoffFileName(attempt.stage, task.id, attempt.id);

    // Recovery: the runner was killed after it wrote the row but before it closed the attempt. Finish it.
    if (item.handoff === rel && existsSync(join(runDir, rel)) && sha256(readFileSync(join(runDir, rel))) === sha256(raw)) {
      return afterStep(rt, loaded, finish(rt, loaded, attempt, rec, item, rel, [], null, handoffFiles));
    }
    if (item.status !== "in progress") return reject(msg("handoff.rejected.stage-not-running", { stage: attempt.stage, status: item.status }), []);

    const contract = contractOf(ctx, attempt.stage);
    const def = ctx.config.agents.agents.find((a) => a.id === attempt!.agent)!;

    // Injection flags are logged once, then shown to the user; the stage waits for the user's acknowledgement.
    if (rec.injection_flags.length > 0 && !attempt.flags_logged) {
      for (const f of rec.injection_flags) {
        appendEvent(rt.smsaiDir, rt.lock, { event: "injection.flag", run, stage: attempt.stage, agent: attempt.agent, task: task.id, detail: { attempt: attempt.id, file: oneLine(f.file), line: f.line } }, rt.now);
      }
      attempt.flags_logged = true;
      saveLedger(runDir, ledger);
    }

    // 3. Outcome, blockers and findings fit the stage.
    const allowed = item.kind === "review" ? ["pass", "fail", "blocked"] : def.stages.includes("implementation") ? ["done", "blocked", "needs-design"] : ["done", "blocked"];
    if (!allowed.includes(rec.outcome)) return reject(msg("handoff.rejected.outcome", { stage: attempt.stage, outcome: rec.outcome, allowed: allowed.join(", ") }), []);
    const blockerProblems: Problem[] = [];
    if (rec.outcome === "blocked" && rec.blockers.length === 0) blockerProblems.push({ code: "blockers", at: "blockers", message: "outcome blocked needs at least one blocker" });
    if (rec.outcome !== "blocked" && rec.outcome !== "needs-design" && rec.blockers.length > 0) blockerProblems.push({ code: "blockers", at: "blockers", message: `blockers are listed but the outcome is ${rec.outcome}` });
    if (blockerProblems.length > 0) return reject(msg("handoff.rejected.blockers", { stage: attempt.stage }), blockerProblems);
    const owners = new Map<string, WorkItem>();
    const findingProblems: Problem[] = [];
    if (rec.outcome === "fail") {
      if (rec.findings.length === 0) findingProblems.push({ code: "findings", at: "findings", message: "a failed verdict needs at least one finding" });
      rec.findings.forEach((f, i) => {
        const at = `findings[${i}].owner`;
        if (!f.owner) return void findingProblems.push({ code: "findings", at, message: "a finding of a failed verdict names its owner" });
        const owned = ctx.config.agents.agents.find((a) => a.id === f.owner);
        if (!owned || owned.id === "lead") return void findingProblems.push({ code: "findings", at, message: `${f.owner} is not an agent that can fix work` });
        if (f.owner === attempt!.agent) return void findingProblems.push({ code: "findings", at, message: "a reviewer cannot be the owner of its own finding" });
        const target = [...loaded.state.items].reverse().find((x) => x.kind !== "task" && x.n < item.n && x.agent === f.owner && x.status === "done");
        if (!target) return void findingProblems.push({ code: "findings", at, message: `${f.owner} has no finished stage before ${attempt!.stage} in this run` });
        owners.set(f.id, target);
      });
    }
    if (findingProblems.length > 0) return reject(msg("handoff.rejected.findings", { stage: attempt.stage, first: findingProblems[0]!.message }), findingProblems);

    // 4. Input hashes: the record's against the pinned ones, and the files on disk against both (R46).
    const inputProblems: Problem[] = [];
    const claimed = new Map(rec.inputs.map((x) => [x.ref, x.sha256]));
    for (const pin of attempt.inputs) {
      const got = claimed.get(pin.ref);
      // The pinned hash is named (stage start printed it already), so a mistyped copy can be corrected (smoke
      // 2026-12-23-codex-py-170612: one wrong character in 64, and the agent could not tell which hash was wanted).
      if (got === undefined) inputProblems.push({ code: "inputs", at: pin.ref, message: `the record does not list this pinned input; add it with sha256 ${pin.sha256}` });
      else if (got !== pin.sha256) inputProblems.push({ code: "inputs", at: pin.ref, message: `the record's hash ${got} differs from the pinned hash ${pin.sha256}; copy the pinned one exactly` });
      if (!pin.ref.includes(":") && hashPinnedFile(ctx.projectDir, pin.ref) !== pin.sha256) inputProblems.push({ code: "inputs", at: pin.ref, message: "the input changed on disk since the attempt started" });
    }
    for (const r of claimed.keys()) if (!attempt.inputs.some((p) => p.ref === r)) inputProblems.push({ code: "inputs", at: r, message: "not an input of this attempt" });
    if (inputProblems.length > 0) return reject(msg("handoff.rejected.inputs-changed", { stage: attempt.stage, first: inputProblems[0]!.at ?? "" }), inputProblems);

    // 5. Changed paths stay inside what the stage's agent may write; documents it says it made are among them.
    const globs = def.writable_paths.map((g) => pathGlobToRegExp(g));
    const recordRel = safeRelativeTo(ctx.projectDir, controlRecordPath);
    const pathProblems: Problem[] = [];
    for (const p of rec.changed_paths) {
      const n = safeRelative(p);
      if (!n) pathProblems.push({ code: "path", at: p, message: "not a project-relative path" });
      else if (n !== recordRel && !globs.some((re) => re.test(n))) pathProblems.push({ code: "path", at: p, message: `${attempt.agent} may not write this path` });
    }
    const changed = new Set(rec.changed_paths.map((p) => safeRelative(p)));
    (rec.produced ?? []).forEach((d, i) => {
      const n = safeRelative(d.path);
      if (!contract.produces.includes(d.kind)) pathProblems.push({ code: "produced", at: `produced[${i}].kind`, message: `${attempt!.stage} does not produce ${d.kind}; it produces ${contract.produces.join(", ") || "no documents"} (the exact kind name)` });
      else if (!n || !changed.has(n) || !resolveInside(ctx.projectDir, n)) pathProblems.push({ code: "produced", at: `produced[${i}].path`, message: `${d.path} must exist and be among the changed paths` });
      // The handoff folder is emptied into the run folder once the handoff is accepted, so a document there would vanish
      // and the stage that takes it as input could never start (pass-rate run 2026-12-23-js-060205: impl-status pointed at
      // the handoff note; the security review was stuck with "missing input impl-status").
      else if (n.startsWith(projectLayout(ctx.projectDir).docs.replace(/\/*$/, "/") + HANDOFF_SUBDIR)) pathProblems.push({ code: "produced", at: `produced[${i}].path`, message: `${d.path} is in the handoff folder, which is cleared when the handoff is accepted; write the ${d.kind} document in its own folder (see your card) and list that path` });
    });
    if (pathProblems.length > 0) return reject(msg("handoff.rejected.path-not-writable", { stage: attempt.stage, first: pathProblems[0]!.at ?? "" }), pathProblems);
    // Protected and forbidden paths of the policy layers: a changed file there is refused, whatever the agent may usually write.
    const policyPaths = ctx.policyLayers ? protectedPathProblems(ctx.policyLayers(), [...new Set([...rec.changed_paths, ...(rec.produced ?? []).map((d) => d.path)].map((p) => safeRelative(p)).filter((p): p is string => p !== null))]) : [];
    if (policyPaths.length > 0) {
      const f = policyPaths[0]!;
      return reject(msg("handoff.rejected.path-protected", { stage: attempt.stage, path: f.path, layer: f.layer, kind: f.kind === "protected_paths" ? "protected path" : "forbidden path", reason: oneLine(f.reason, 120) }), policyPaths.map((x) => ({ code: "path-protected", at: x.path, message: `${x.pattern}: ${x.reason}` })));
    }

    // 5b. Policy check commands of this stage's gate (plan item 12, "Checked"): approved ones run when a changed path matches
    // their `paths` (or always, with none); a non-zero exit, a timeout or a refusal by the core protections rejects the handoff.
    for (const c of ctx.policyLayers ? approvedCheckCommands(ctx.policyLayers()) : []) {
      if (c.gate !== attempt.stage) continue;
      if (c.paths && !rec.changed_paths.some((p) => c.paths!.some((g) => patternCovers(g, p)))) continue;
      // Plan item 10: the scripts the command runs must be the ones pinned at run start and, for a project request, the ones
      // the user approved; otherwise the check does not run and the gate refuses until the user accepts the change.
      const files = scriptTargets(ctx.projectDir, c.command);
      const now = scriptsHash(files);
      const pin = readScriptPins(runDir)?.pins[c.id];
      const approvedAt = c.layer === "project" ? ctx.checkScripts?.approvedScripts(c.id, c.hash) : undefined;
      const pinOk = pin ? pin.hash === now : approvedAt !== undefined;
      const approvalOk = approvedAt === undefined || approvedAt === now;
      const ref = `${run}:${c.id}`;
      const accept = checkScriptsApprovalHash(run, c.hash, now);
      if (!(pinOk && approvalOk) && !(ctx.checkScripts?.accepted(ref, accept) ?? false)) {
        const changed = pin && !pinOk ? changedScripts(pin.files, files) : files.map((f) => f.path);
        const why = pin && !pinOk ? "the script it runs changed after the run started" : pin ? "the script it runs is not the one the user approved" : "it was added after the run started, so its script was never pinned";
        ctx.checkScripts?.shown([{ subject: CHECK_SCRIPTS_SUBJECT, ref, sha256: accept }]);
        appendEvent(rt.smsaiDir, rt.lock, { event: "check.scripts-changed", run, task: task.id, stage: attempt.stage, agent: attempt.agent, outcome: "refused", detail: { name: c.name, layer: c.layer, files: changed.join(",").slice(0, 300), scripts: now.slice(0, 16) } }, rt.now);
        return reject(
          msg("handoff.rejected.check-scripts", { layer: c.layer, name: c.name, stage: attempt.stage, files: changed.join(", ") || "no script files", why, ref, hash: accept, again: c.layer === "project" ? ` To accept it for good, the user runs \`smsai approval-view ${c.id}\` and approves the request again.` : "" }),
          [{ code: "check-scripts", at: c.name, message: `${c.command}: scripts changed (${changed.join(", ")})` }],
        );
      }
      const res = runGateCheck({ projectDir: ctx.projectDir, runDir, name: c.name, command: c.command, home: join(ctx.externalRoot, ctx.projectId, "check-home") });
      appendEvent(rt.smsaiDir, rt.lock, { event: "check.gate", run, task: task.id, stage: attempt.stage, agent: attempt.agent, outcome: res.passed ? "passed" : "failed", detail: { name: c.name, id: res.id, layer: c.layer, exit: res.exitCode, command_hash: c.hash.slice(0, 16) } }, rt.now);
      if (!res.passed) return reject(msg("handoff.rejected.check-command", { layer: c.layer, name: c.name, outcome: res.refused ? `was refused (${oneLine(res.refused, 100)})` : res.timedOut ? "timed out" : res.spawnError ? "could not start" : `failed (exit ${res.exitCode})`, stage: attempt.stage, log: relativeTo(runDir, res.log) }), [{ code: "check-command", at: c.name, message: `${c.command}: exit ${res.exitCode}` }]);
    }

    // 5a. R4: a changed file that cannot be read, or a produced document that cannot be parsed, stops the stage.
    // R34: nobody but the QA Engineer changes the test specification; an IMPL file only grows.
    const fileProblems = [
      ...unreadableProblems({ projectDir: ctx.projectDir, changed: rec.changed_paths, produced: rec.produced ?? [] }),
      ...qaOwnedProblems(rec.changed_paths, attempt.agent, projectLayout(ctx.projectDir).docs, ledger.produced.filter((p) => p.kind === "test-spec" && p.stage !== attempt!.stage).map((p) => p.path)),
      ...implRewriteProblems(ctx.projectDir, runDir, rec.produced ?? []),
    ];
    if (fileProblems.length > 0) {
      const f = { stage: attempt.stage, first: oneLine(fileProblems[0]!.message, 200) };
      const code = fileProblems[0]!.code;
      return reject(code === "not-owner" ? msg("handoff.rejected.not-owner", f) : code === "impl-rewritten" ? msg("handoff.rejected.impl-rewritten", f) : msg("handoff.rejected.unreadable-file", f), fileProblems);
    }

    // 5b. R49: at every stage end the changed files are compared with the plan's stages. A change that needs stages the plan
    // lacks stops the run (the handoff is not accepted); the user re-plans.
    if (rec.outcome !== "blocked") {
      const grown = outgrownPlan(ctx, ledger, loaded.state, [...rec.changed_paths.map((p) => safeRelative(p) ?? p), ...worktreeChanges(ctx)]);
      if (grown.missing.length > 0) {
        ledger.stopped = { at: rt.now.toISOString(), stage: attempt.stage, missing: grown.missing, reasons: grown.reasons };
        saveLedger(runDir, ledger);
        appendEvent(rt.smsaiDir, rt.lock, { event: "run.stop", run, task: task.id, stage: attempt.stage, agent: attempt.agent, outcome: "stopped", detail: { missing: grown.missing.join(","), first: oneLine(grown.reasons[0]!, 160) } }, rt.now);
        taskEvent(rt, task.id, "wait-for-user");
        return refuse(msg("run.stopped.outgrew-plan", { stage: attempt.stage, first: oneLine(grown.reasons[0]!, 200), missing: grown.missing.join(", ") }), grown.reasons.map((r) => ({ code: "outgrew-plan", message: r })));
      }
    }

    // 5c. An LLD handoff names the implementation tasks: a task that cannot be read with its owner is sent back.
    if (attempt.stage === "lld" && rec.outcome === "done") {
      const probe: RunLedger = { ...ledger, produced: [...ledger.produced.filter((p) => !(p.stage === "lld" && (rec.produced ?? []).some((d) => d.path === p.path))), ...(rec.produced ?? []).map((d) => ({ kind: d.kind, path: safeRelative(d.path) ?? d.path, sha256: "", stage: "lld", attempt: attempt!.id }))] };
      const t = lldTasks(ctx.projectDir, probe, ctx.config, loaded.state.items.find((i) => i.name === "implementation")?.agent ?? "dev-1");
      if (!t.ok) return reject(msg("handoff.rejected.lld-tasks", { stage: attempt.stage, first: oneLine(t.problems[0]!, 200) }), t.problems.map((m) => ({ code: "lld-tasks", message: m })));
    }

    // 6. Citations resolve (R59).
    const cites = checkCitations(rec, runDir, { projectDir: ctx.projectDir, knownId: ctx.knownId });
    if (cites.length > 0) return reject(msg("handoff.rejected.citation", { stage: attempt.stage, count: cites.length, first: `${cites[0]!.at}: ${cites[0]!.message}` }), cites);

    // 6b. R36: at the end of every stage the bug files are compared with the runner's record; an edited status or history refuses.
    const bugs = bugProblems(rt);
    if (bugs.length > 0) return reject(msg("handoff.rejected.bugs", { stage: attempt.stage, count: bugs.length, first: oneLine(`${bugs[0]!.at ?? ""}: ${bugs[0]!.message}`, 200) }), bugs);

    // 6c. The traceability gate (R33) at the end of the stage; the phase depends on the stage (trace.ts). A QA pass is cleared
    // only when every acceptance criterion has a test that passed under the QA attempt's own `smsai check` run.
    if (rec.outcome === "done" || rec.outcome === "pass") {
      const trace = traceProblems({ projectDir: ctx.projectDir, runDir, stage: attempt.stage, attempt: attempt.id, checkRuns: rec.check_runs });
      if (trace.length > 0) return reject(msg("handoff.rejected.trace", { stage: attempt.stage, count: trace.length, first: oneLine(trace[0]!.message, 200) }), trace);
    }

    // 7. A pass rests on observed evidence only: every cited `smsai check` run passed (R46, R47). Plan section 8
    // item 20 requires the reviewer's own check runs for QA and security review only; other reviews (db-alignment,
    // db-review) rest on citations. Not yet enforced: that the runs come from this attempt, and that a security pass
    // includes a secret-scan run (check records carry no attempt id or kind yet; R61 gap in m1/PLAN.md).
    if (rec.outcome === "pass") {
      const needsRun = STAGES_NEEDING_CHECK_RUN.includes(attempt.stage);
      const evidence: Problem[] = needsRun && rec.check_runs.length === 0 ? [{ code: "evidence", at: "check_runs", message: `a ${attempt.stage} pass needs at least one smsai check run of its own` }] : [];
      rec.check_runs.forEach((id, i) => {
        const v = verifyCheckEvidence(runDir, id);
        if (!v.ok) evidence.push({ code: "evidence", at: `check_runs[${i}]`, message: `${id}: ${v.reason}` });
      });
      if (evidence.length > 0) return reject(msg("handoff.rejected.no-evidence", { stage: attempt.stage }), evidence);
      // R61 (plan section 8 item 20): a reviewer's evidence is its own. Check runs of other attempts (the developer's) do not
      // count, and a security pass includes its own secret-scan run. Runs count only on the staged tree the pass covers.
      if (needsRun) {
        const own = ownEvidence(ctx, runDir, rec.check_runs, attempt.id);
        const why = own.length === 0 ? `none of its ${rec.check_runs.length} cited check run(s) was run by this attempt (runs of other attempts, such as the developer's, do not count, nor do runs on another staged tree)`
          : attempt.stage === "security-review" && !own.some((r) => r.checkKind === "secret-scan") ? "it has no secret-scan run of its own (smsai check --secret-scan, on the staged tree)" : null;
        if (why) return reject(msg("handoff.rejected.evidence-not-own", { stage: attempt.stage, reason: why }), [{ code: "evidence-not-own", at: "check_runs", message: why }]);
      }
    }

    // 8. The user has seen the injection flags.
    if (rec.injection_flags.length > 0 && !ctx.approvals.isApproved({ subject: "flags", ref: attempt.id, sha256: flagsHash(rec.injection_flags), task: task.id, run })) {
      return reject(msg("handoff.rejected.flags-unacknowledged", { stage: attempt.stage, attempt: attempt.id, count: rec.injection_flags.length }), describeFlags(ctx.projectDir, rec).map((l) => ({ code: "injection-flag", message: l.text })));
    }

    // 8a. A document that a later stage of this run takes as its only choice for an input must be listed as produced, or
    // that stage could never start (m1/smoke 2026-12-18: implementation accepted without impl-status, security review stuck).
    if (rec.outcome === "done" || rec.outcome === "pass" || rec.outcome === "fail") {
      const later = new Set(loaded.state.items.filter((i) => i.n > item.n && i.kind !== "task").flatMap((i) => {
        const c = ctx.config.stages.stages.find((x) => x.id === i.name);
        return (c?.inputs ?? []).filter((inp) => !inp.startsWith("?") && !inp.includes("|"));
      }));
      const missingKind = contract.produces.find((k) => later.has(k) && !(rec.produced ?? []).some((d) => d.kind === k));
      if (missingKind && !(attempt.task_row !== undefined && ledger.produced.some((d) => d.kind === missingKind && d.stage === attempt!.stage))) {
        return reject(msg("handoff.rejected.not-produced", { stage: attempt.stage, kind: missingKind }), [{ code: "not-produced", at: "produced", message: `a later stage needs ${missingKind}; list it in produced (kind ${missingKind}, its path among the changed paths)` }]);
      }
    }

    // 8b. Security review and QA end with their report (plan section 3, Documents: SEC and QA reports, one section per round).
    // A blocked handoff has no verdict, so no round to record.
    if (item.kind === "review" && rec.outcome !== "blocked" && ["security-review", "qa"].includes(attempt.stage)) {
      const kind = contract.produces[0] ?? "";
      if (kind && !(rec.produced ?? []).some((d) => d.kind === kind)) {
        return reject(msg("handoff.rejected.no-report", { stage: attempt.stage, kind }), [{ code: "no-report", at: "produced", message: `no ${kind} document is listed as produced` }]);
      }
    }

    // 9. A QA pass is the clearance (plan section 3): it must rest on one staged tree, the one the security review passed on.
    let cleared: Clearance | null = null;
    if (rec.outcome === "pass" && attempt.stage === "qa") {
      const c = clearanceFor(ctx.projectDir, ledger, loaded.state, attempt.id, rt.now);
      if (!c.ok) return reject(msg("handoff.rejected.no-clearance", { stage: attempt.stage, reason: c.reason }), [{ code: "clearance", at: "qa", message: c.reason }]);
      cleared = c.clearance;
    }

    // 9b. The trivial tier's only developer stage ends in the runner gates: the same staged-tree binding as a QA clearance, but never called one.
    if (ctx.gitChecks && rec.outcome === "done" && ledger.tier === "trivial" && attempt.stage === "implementation") {
      const g = evaluateTrivial({ projectDir: ctx.projectDir, runDir, checkRuns: rec.check_runs, attempt: attempt.id, at: rt.now, maxFiles: ctx.trivialMaxFiles, ...(ctx.secrets ? { secrets: ctx.secrets } : {}) });
      if (!g.ok) return reject(msg("handoff.rejected.trivial-gates", { stage: attempt.stage, first: oneLine(g.reasons[0]!, 160) }), g.reasons.map((r) => ({ code: "trivial-gates", at: "implementation", message: r })));
      cleared = g.clearance;
    }

    // Accepted. Copy the record into the run folder (never overwritten), then move the row, then close the attempt.
    const dest = join(runDir, rel);
    if (existsSync(dest) && sha256(readFileSync(dest)) !== sha256(raw)) return reject(msg("handoff.rejected.attempt-used", { attempt: attempt.id }), []);
    writeFileAtomic(dest, raw);
    const tokens = opts.tokens === undefined ? {} : { tokens: opts.tokens };
    const tr: Transition =
      rec.outcome === "blocked" || rec.outcome === "needs-design" ? { type: "block", n: item.n, reason: (rec.outcome === "needs-design" ? "needs design: " : "") + rec.blockers.map((b) => b.summary).join("; ").slice(0, 260) }
      : rec.outcome === "done" ? { type: "handoff", n: item.n, handoff: rel, ...tokens }
      : { type: "verdict", n: item.n, handoff: rel, verdict: rec.outcome, ...tokens };
    // An implementation attempt for one task row finishes that row; the stage row is done when no task row is left.
    const taskRowN = attempt.task_row;
    const siblings = taskRowN === undefined ? [] : loaded.state.items.filter((i) => i.kind === "task" && i.n !== taskRowN && i.status !== "done" && i.status !== "skipped" && taskStageOf(ctx, loaded.state, i.agent) === attempt!.stage);
    let moved: { state: RunState } | { error: string };
    if (taskRowN !== undefined && rec.outcome === "done") {
      const rowDone = transition(rt, runDir, { type: "handoff", n: taskRowN, handoff: rel });
      if ("error" in rowDone) return reject(msg("handoff.rejected.stage-not-running", { stage: attempt.stage, status: rowDone.error }), []);
      moved = siblings.length === 0 ? transition(rt, runDir, tr) : rowDone;
    } else {
      moved = transition(rt, runDir, tr);
      if (taskRowN !== undefined && (rec.outcome === "blocked" || rec.outcome === "needs-design") && !("error" in moved)) transition(rt, runDir, { type: "block", n: taskRowN, reason: rec.blockers.map((b) => b.summary).join("; ").slice(0, 280) });
    }
    if ("error" in moved) return reject(msg("handoff.rejected.stage-not-running", { stage: attempt.stage, status: moved.error }), []);
    const routed = rec.findings.filter((f) => owners.has(f.id)).map((f) => ({ finding: f.id, owner: f.owner!, stage: owners.get(f.id)!.name }));
    return afterStep(rt, loaded, finish(rt, loaded, attempt, rec, moved.state.items.find((i) => i.n === item.n)!, rel, routed, cleared, handoffFiles));
  });
}

/** After each accepted step the budgets are checked: a warning rides along; a pause stops the run and replaces the message. */
function afterStep(rt: Runtime, loaded: Loaded, r: Ok<Accepted> | Refusal): Ok<Accepted> | Refusal {
  if (!r.ok) return r;
  const note = checkRunBudgets(rt, loaded.ledger.run, loaded.runDir);
  if (!note) return r;
  if (note.decision === "warn") return { ...r, budgetNote: note.message };
  taskEvent(rt, loaded.task.id, "wait-for-user");
  return { ...r, message: note.message, accepted: r.message };
}

/** Check runs of this attempt, passing, and on the staged tree now (when the tree can be hashed). */
function ownEvidence(ctx: RunnerContext, runDir: string, ids: readonly string[], attempt: string): CheckRecord[] {
  const tree = ctx.gitChecks ? currentTree(ctx.projectDir, clearanceExclusions(projectLayout(ctx.projectDir).docs)) : null;
  return ids.flatMap((id) => {
    const v = verifyCheckEvidence(runDir, id);
    const r = v.record;
    if (!v.ok || !r || r.origin?.attempt !== attempt) return [];
    if (tree?.ok && r.treeHash !== tree.hash) return [];
    return [r];
  });
}

/** Relative path of `p` from the project, accepting absolute paths inside it. */
function safeRelativeTo(projectDir: string, p: string): string | null {
  const abs = resolve(projectDir, p);
  const root = resolve(projectDir);
  return abs.startsWith(root + "/") ? safeRelative(abs.slice(root.length + 1)) : null;
}

/** Everything after the row moved; idempotent, so the recovery path can run it again. */
function finish(rt: Runtime, loaded: Loaded, attempt: Attempt, rec: ControlRecord, item: WorkItem, rel: string, routedIn: Accepted["routed"], cleared: Clearance | null, handoffFiles: readonly string[] = []): Ok<Accepted> | Refusal {
  const { runDir, task } = loaded;
  const ledger = loadLedger(runDir);
  const at = ledger.attempts.find((a) => a.id === attempt.id)!;
  at.status = "used";
  at.handoff = rel;
  for (const d of rec.produced ?? []) {
    const n = safeRelative(d.path)!;
    ledger.produced = ledger.produced.filter((p) => !(p.kind === d.kind && p.path === n && p.stage === attempt.stage));
    ledger.produced.push({ kind: d.kind, path: n, sha256: hashPinnedFile(rt.ctx.projectDir, n) ?? "", stage: attempt.stage, attempt: attempt.id });
  }
  const ev = (event: string, extra: { outcome?: string; detail?: Record<string, string | number | boolean> } = {}): void =>
    void appendEvent(rt.smsaiDir, rt.lock, { event, run: ledger.run, task: task.id, stage: attempt.stage, agent: attempt.agent, ...extra }, rt.now);

  // R21: database read results never outlive the stage that asked for them.
  const removedDb = removeDbResults(runDir, attempt.stage);
  if (removedDb.length > 0) ev("db.results-removed", { detail: { files: removedDb.length } });

  let routed = routedIn;
  const reopened: string[] = [];
  let state = loadRunState(runDir);
  if (rec.outcome === "fail") {
    if (routed.length === 0) routed = rec.findings.filter((f) => f.owner).map((f) => ({ finding: f.id, owner: f.owner!, stage: [...state.items].reverse().find((x) => x.kind !== "task" && x.n < item.n && x.agent === f.owner)?.name ?? "" }));
    let first = Infinity;
    for (const r of routed) {
      const target = state.items.find((i) => i.name === r.stage);
      if (!target) continue;
      first = Math.min(first, target.n);
      if (!ledger.routes.some((x) => x.review === attempt.stage && x.cycle === item.cycle && x.finding === r.finding)) {
        ledger.routes.push({ review: attempt.stage, cycle: item.cycle ?? 1, finding: r.finding, owner: r.owner, stage: r.stage });
      }
      if (target.status === "done") {
        state = recordTransition(rt.smsaiDir, rt.lock, runDir, { type: "reopen", n: target.n, reason: `fix ${r.finding} for ${attempt.stage} (owner ${r.owner})` }, rt.now);
        reopened.push(target.name);
      }
    }
    // The fix changes what the reviews between it and this one looked at: they run again.
    for (const other of state.items) {
      if (other.kind === "review" && other.n > first && other.n < item.n && other.status === "done") {
        state = recordTransition(rt.smsaiDir, rt.lock, runDir, { type: "reopen", n: other.n, reason: `invalidated by the fix after ${attempt.stage} failed` }, rt.now);
        reopened.push(other.name);
      }
    }
  }
  // The tree each review covered; a failed verdict drops both, so the next passes name the new tree (R1).
  if (rec.outcome === "pass" && attempt.stage === "security-review") {
    const t = currentTree(rt.ctx.projectDir, clearanceExclusions(projectLayout(rt.ctx.projectDir).docs));
    if (t.ok) ledger.security_tree = { tree_hash: t.hash, attempt: attempt.id, at: rt.now.toISOString() };
    else delete ledger.security_tree;
  }
  if (rec.outcome === "fail") {
    delete ledger.security_tree;
    if (ledger.clearance && !ledger.clearance.commit) delete ledger.clearance;
  }
  if (cleared) ledger.clearance = cleared;
  // R5: personal data in the handoff, its body, and the changed docs or fixtures is a warning, never a block.
  const personalNote = recordPersonal(rt, ledger, attempt.stage, attempt.agent, attempt.id, scanStep(rt, handoffFiles, rec.changed_paths.map((p) => safeRelative(p) ?? p)));
  // After the LLD stage each implementation task gets a tracker row with its owner (plan section 3, Tracker). The rows are
  // numbered again, so the ledger's row numbers follow.
  let taskRows: string[] = [];
  if (attempt.stage === "lld" && rec.outcome === "done") {
    const t = lldTasks(rt.ctx.projectDir, ledger, rt.ctx.config, state.items.find((i) => i.name === "implementation")?.agent ?? "dev-1");
    if (t.ok && t.tasks.length > 0) {
      const byStage = new Map<string, typeof t.tasks>();
      for (const k of t.tasks) {
        const st = taskStageOf(rt.ctx, state, k.agent) ?? "implementation";
        byStage.set(st, [...(byStage.get(st) ?? []), k]);
      }
      for (const [st, list] of byStage) {
        if (!state.items.some((i) => i.name === st)) continue;
        const r = insertTaskRows(rt.smsaiDir, rt.lock, runDir, st, list.map((k) => ({ name: k.name, agent: k.agent })), rt.now);
        for (const a of ledger.attempts) {
          a.item = r.renumber.get(a.item) ?? a.item;
          if (a.task_row !== undefined) a.task_row = r.renumber.get(a.task_row) ?? a.task_row;
        }
        taskRows = [...taskRows, ...r.added];
        state = r.state;
      }
    }
  }
  saveLedger(runDir, ledger);
  snapshotImpl(rt.ctx.projectDir, runDir, rec.produced ?? []);
  moveHandoffFiles(rt.ctx.projectDir, runDir, projectLayout(rt.ctx.projectDir).docs, rel, handoffFiles, untrackedCheck(rt.ctx.projectDir));
  // The runner stages what an accepted handoff changed and produced (paths already checked against the agent's write
  // scope), so code and documents reach the reviewed tree and the commit without relying on an agent's `git add`
  // (m1/smoke 2026-12-18: documents were left untracked). SEC and QA reports are outside the cleared tree's hash.
  if (rt.ctx.gitChecks && rec.outcome !== "blocked" && rec.outcome !== "needs-design") {
    const skip = new Set(handoffFiles);
    // A handoff that made the clearance (QA pass, trivial gates) was judged on the tree its agent staged: only paths outside
    // the cleared hash (reports, indexes) may be added now, or the clearance would be void at once.
    // A security pass records the tree it passed on (above) before this point: the same limit applies, or QA would find a
    // different tree (m1/smoke 2026-12-20).
    const frozen = cleared ? cleared.exclusions : rec.outcome === "pass" && attempt.stage === "security-review" ? clearanceExclusions(projectLayout(rt.ctx.projectDir).docs) : null;
    const outsideClearance = frozen ? excluder(frozen) : null;
    const paths = [...new Set([...rec.changed_paths, ...(rec.produced ?? []).map((d) => d.path)].map((p) => safeRelative(p)).filter((p): p is string => p !== null && !p.startsWith(".smsai/") && !skip.has(p) && (!outsideClearance || outsideClearance(p))))];
    if (paths.length > 0) {
      try { git(rt.ctx.projectDir, ["add", "-A", "--", ...paths]); }
      catch (e) { ev("handoff.stage-failed", { detail: { attempt: attempt.id, error: oneLine((e as Error).message, 160) } }); }
    }
  }
  ev("handoff.accept", { outcome: rec.outcome, detail: { attempt: attempt.id } });
  if (rec.outcome === "fail") ev("verdict", { outcome: "fail", detail: { attempt: attempt.id, findings: rec.findings.length } });
  if (rec.outcome === "pass") ev("verdict", { outcome: "pass", detail: { attempt: attempt.id, checks: rec.check_runs.length } });

  // R36: runner events for the bug linked to the task (bug tier only). A refusal is a note; the step stands.
  let bugNote: RunnerMessage | undefined;
  if (ledger.tier === "bug" && rec.outcome === "done" && attempt.stage === "test-spec") {
    const bug = bugOfTask(rt.smsaiDir, task.id);
    if (bug) {
      if (failedRuns(runDir, rec.check_runs).length > 0) bugNote = bugHook(rt, task.id, "reproduced").note;
      else bugNote = msg("bug.not-reproduced", { bug });
    }
  }
  if (ledger.tier === "bug" && rec.outcome === "pass" && attempt.stage === "qa" && ledger.clearance?.attempt === attempt.id) bugNote = bugHook(rt, task.id, "verified").note;

  const finalItem = state.items.find((i) => i.n === item.n)!;
  const awaiting = rec.outcome === "done" || rec.outcome === "pass" ? (rec.produced ?? []).filter((d) => APPROVAL_KINDS.includes(d.kind)).map((d) => safeRelative(d.path)!) : [];
  const base = { attempt: attempt.id, stage: attempt.stage, outcome: rec.outcome, handoff: rel, item: finalItem, routed, reopened, awaitingApproval: awaiting, tasksAdded: taskRows, evidence: (rec.check_runs.length > 0 ? "observed" : "reported") as "observed" | "reported", ...(bugNote ? { bugNote } : {}), ...(personalNote ? { personalDataNote: personalNote } : {}) };
  const p = { stage: attempt.stage, agent: attempt.agent };

  if (rec.outcome === "needs-design") {
    taskEvent(rt, task.id, "wait-for-user");
    return { ok: true, message: msg("handoff.needs-design", p), ...base };
  }
  if (rec.outcome === "blocked") {
    taskEvent(rt, task.id, "wait-for-user");
    return { ok: true, message: msg("handoff.blocked", { ...p, reason: finalItem.reason ?? "" }), ...base };
  }
  if (rec.outcome === "fail") {
    const same = routed.map((r) => ledger.routes.filter((x) => x.review === attempt.stage && x.finding === r.finding).length);
    if (Math.max(0, ...same) >= rt.ctx.maxFixRounds) {
      taskEvent(rt, task.id, "wait-for-user");
      ev("rounds.exceeded", { outcome: "stopped" });
      return { ok: true, message: msg("handoff.rounds-exceeded", { ...p, rounds: rt.ctx.maxFixRounds }), ...base };
    }
    return { ok: true, message: msg("handoff.verdict-fail", { ...p, owners: [...new Set(routed.map((r) => r.owner))].join(", "), reopened: reopened.join(", ") || "none" }), ...base };
  }
  if (rec.outcome === "done" && ledger.tier === "trivial" && ledger.clearance?.kind === "runner-gates" && ledger.clearance.attempt === attempt.id) {
    taskEvent(rt, task.id, "cleared");
    ev("gates.pass", { outcome: "gates-passed", detail: { tree: ledger.clearance.tree_hash.slice(0, 16), files: ledger.clearance.files } });
    return { ok: true, message: msg("handoff.gates-passed", { ...p, tree: ledger.clearance.tree_hash.slice(0, 12) }), ...base };
  }
  if (rec.outcome === "pass" && attempt.stage === "qa" && ledger.clearance?.attempt === attempt.id) {
    taskEvent(rt, task.id, "cleared");
    ev("clearance.record", { outcome: "cleared", detail: { tree: ledger.clearance.tree_hash.slice(0, 16), files: ledger.clearance.files } });
    return { ok: true, message: msg("handoff.cleared", { ...p, tree: ledger.clearance.tree_hash.slice(0, 12) }), ...base };
  }
  if (awaiting.length > 0) {
    taskEvent(rt, task.id, "wait-for-user");
    return { ok: true, message: msg("stage.waiting-approval", { ...p, documents: awaiting.join(", ") }), ...base };
  }
  if (rec.outcome === "done" && attempt.stage === "implementation" && rec.check_runs.length === 0) return { ok: true, message: msg("handoff.accepted-reported", p), ...base };
  return { ok: true, message: rec.outcome === "pass" ? msg("handoff.verdict-pass", p) : msg("handoff.accepted", p), ...base };
}

// ---------------------------------------------------------------------------------------------------
// skip, blocker

/** The user's skip of a planned stage. The caller has the user's decision (it goes through the host's dialog). */
export function skipStage(ctx: RunnerContext, run: string, stage: string, reason: string): Ok<{ item: WorkItem }> | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    if (MANDATORY_STAGES.includes(stage)) return refuse(msg("stage.skip-refused.mandatory", { stage }));
    const needed = ctx.policyLayers ? requiredStages(ctx.policyLayers()).find((r) => r.stage === stage) : undefined;
    if (needed) return refuse(msg("stage.skip-refused.required", { stage, layer: needed.layer, reason: oneLine(needed.reason, 120) }));
    const item = loaded.state.items.find((i) => i.name === stage);
    if (!item) return refuse(msg("stage.refused.unknown", { stage, run }));
    if (!reason.trim()) return refuse(msg("stage.skip-refused.reason", { stage }));
    const t = transition(rt, loaded.runDir, { type: "skip", n: item.n, reason });
    if ("error" in t) return refuse(msg("stage.refused.status", { stage, status: item.status }));
    for (const a of loaded.ledger.attempts) if (a.item === item.n && a.status === "open") a.status = "superseded";
    saveLedger(loaded.runDir, loaded.ledger);
    return { ok: true, message: msg("stage.skipped", { stage, reason: oneLine(reason, 100) }), item: t.state.items.find((i) => i.n === item.n)! };
  });
}

/** A blocker the Lead reports without a handoff (an agent's own blockers arrive in its handoff). */
export function reportBlocker(ctx: RunnerContext, run: string, stage: string, reason: string): Ok<{ item: WorkItem }> | Refusal {
  return withRunner(ctx, (rt) => {
    const loaded = loadRun(rt, run);
    if ("ok" in loaded) return loaded;
    const item = loaded.state.items.find((i) => i.name === stage);
    if (!item) return refuse(msg("stage.refused.unknown", { stage, run }));
    const t = transition(rt, loaded.runDir, { type: "block", n: item.n, reason });
    if ("error" in t) return refuse(msg("stage.block-refused", { stage, status: item.status }));
    for (const a of loaded.ledger.attempts) if (a.item === item.n && a.status === "open") a.status = "superseded";
    saveLedger(loaded.runDir, loaded.ledger);
    taskEvent(rt, loaded.task.id, "wait-for-user");
    return { ok: true, message: msg("stage.blocked", { stage, reason: oneLine(reason, 100) }), item: t.state.items.find((i) => i.n === item.n)! };
  });
}

// ---------------------------------------------------------------------------------------------------
// resume, abort, reseal

export interface ResumePoint {
  run: string;
  task: string;
  /** The first row that is not done or skipped; null when every row is finished. */
  next: { stage: string; status: string; agent: string; openAttempt?: string } | null;
  items: WorkItem[];
}

/** After a kill, a compaction or a new session: where the run stands, from its files alone (R8, R20). */
export function resumeRun(ctx: RunnerContext): Ok<ResumePoint> | Refusal {
  return withRunner(ctx, (rt) => {
    const active = activeRunTask(loadTasks(rt.smsaiDir));
    if (!active?.run) return refuse(msg("run.none-active"));
    const loaded = loadRun(rt, active.run);
    if ("ok" in loaded) return loaded;
    const row = loaded.state.items.find((i) => i.status !== "done" && i.status !== "skipped");
    const open = row ? loaded.ledger.attempts.find((a) => a.item === row.n && a.status === "open") : undefined;
    appendEvent(rt.smsaiDir, rt.lock, { event: "run.resume", run: active.run, task: active.id, ...(row ? { stage: row.name } : {}) }, rt.now);
    const point: ResumePoint = { run: active.run, task: active.id, next: row ? { stage: row.name, status: row.status, agent: row.agent, ...(open ? { openAttempt: open.id } : {}) } : null, items: loaded.state.items };
    if (!row) return { ok: true, message: msg("run.resume.all-done", { run: active.run }), ...point };
    return { ok: true, message: open ? msg("run.resume.attempt-open", { run: active.run, stage: row.name, attempt: open.id }) : msg("run.resume.next", { run: active.run, stage: row.name, status: row.status }), ...point };
  });
}

/** Runs end with a final report and the run folder gone (plan section 9 item 7); the log and the report stay. */
function endRun(rt: Runtime, run: string, outcome: "accepted" | "aborted"): { ok: true; report: string } | Refusal {
  const loaded = loadRun(rt, run);
  if ("ok" in loaded) return loaded;
  const extras = collectReportExtras(rt.ctx.projectDir, loaded.ledger, rt.now, join(dirname(rt.ctx.externalRoot), "approvals", `${rt.ctx.projectId}.json`), rt.ctx.budgets);
  const report = writeFinalReport(rt.ctx.projectDir, { runDir: loaded.runDir, state: loaded.state, ledger: loaded.ledger, task: loaded.task, outcome, at: rt.now, extras });
  appendEvent(rt.smsaiDir, rt.lock, { event: "report.write", run, task: loaded.task.id, outcome, detail: { path: report } }, rt.now);
  return { ok: true, report };
}

/**
 * The user stops a task. A task with a run gets its final report, then the run folder is removed; the agents' changes, the task
 * branch and any commit stay (plan section 9: "Rejecting or aborting never deletes the task branch or a commit").
 */
export function abortTask(ctx: RunnerContext, taskId: string, opts: { discard?: boolean } = {}): Ok<{ task: Task; promoted?: string; report?: string; discarded?: DiscardResult }> | Refusal {
  return withRunner(ctx, (rt) => {
    const before = loadTasks(rt.smsaiDir).tasks.find((t) => t.id === taskId);
    const runDir = before?.run ? runDirOf(ctx, before.run) : null;
    let report: string | undefined;
    // --discard: the ledger's files and the base commit are read before the run folder goes (plan section 9 item 7).
    let toDiscard: { base: string; files: string[] } | undefined;
    if (opts.discard && before?.run && runDir && existsSync(join(runDir, "state.json"))) {
      const led = loadLedger(runDir);
      const base = led.branch?.base_sha;
      if (!base) return refuse(msg("run.refused.discard-no-base", { task: taskId }));
      toDiscard = { base, files: ledgerFiles(runDir, led) };
    }
    if (before?.run && runDir && existsSync(join(runDir, "state.json")) && ["running", "waiting for user", "waiting for acceptance"].includes(before.status)) {
      const ledger = loadLedger(runDir);
      for (const a of ledger.attempts) if (a.status === "open") a.status = "superseded";
      saveLedger(runDir, ledger);
      const w = endRun(rt, before.run, "aborted");
      if (!w.ok) return w;
      report = w.report;
    }
    const r = applyTaskEvent(rt, taskId, "aborted");
    if (!r.ok) return r;
    if (r.task.run) {
      appendEvent(rt.smsaiDir, rt.lock, { event: "run.abort", run: r.task.run, task: taskId }, rt.now);
      if (report && runDir) removeRunFolder(rt.smsaiDir, runDir);
    }
    const discarded = toDiscard ? discardFiles(ctx.projectDir, toDiscard.base, toDiscard.files) : undefined;
    if (discarded) appendEvent(rt.smsaiDir, rt.lock, { event: "run.discard", run: r.task.run ?? "", task: taskId, detail: { restored: discarded.restored.length, removed: discarded.removed.length, failed: discarded.failed.length } }, rt.now);
    return {
      ok: true,
      message: discarded ? msg("run.aborted.discarded", { task: taskId, restored: String(discarded.restored.length + discarded.removed.length), failed: String(discarded.failed.length) })
        : report ? msg("run.aborted.report", { task: taskId, report })
        : msg("run.aborted", { task: taskId }),
      task: r.task, ...(r.promoted ? { promoted: r.promoted } : {}), ...(report ? { report } : {}), ...(discarded ? { discarded } : {}),
    };
  }, { abortsRun: true });
}

/** The user accepts a task waiting for acceptance: final report, task PR open, run folder removed. */
export function acceptTask(ctx: RunnerContext, taskId: string): Ok<{ task: Task; report: string }> | Refusal {
  return withRunner(ctx, (rt) => {
    const t = loadTasks(rt.smsaiDir).tasks.find((x) => x.id === taskId);
    if (!t) return refuse(msg("task.refused.unknown", { task: taskId }));
    // A cut-off accept: the task is PR open and its report exists, but the folder was not removed yet.
    if (t.status === "PR open" && t.run && existsSync(join(rt.smsaiDir, "reports", `${t.run}.md`)) && existsSync(runDirOf(ctx, t.run))) {
      removeRunFolder(rt.smsaiDir, runDirOf(ctx, t.run));
      return { ok: true, message: msg("accept.done", { task: taskId, report: reportRel(t.run) }), task: t, report: reportRel(t.run) };
    }
    if (t.status !== "waiting for acceptance" || !t.run) {
      const r = applyTaskEvent(rt, taskId, "accepted"); // the transition table refuses with the catalog message
      if (!r.ok) return r;
      return { ok: true, message: msg("accept.done", { task: taskId, report: "none (the task had no run)" }), task: r.task, report: "" };
    }
    const w = endRun(rt, t.run, "accepted");
    if (!w.ok) return w;
    const r = applyTaskEvent(rt, taskId, "accepted");
    if (!r.ok) return r;
    appendEvent(rt.smsaiDir, rt.lock, { event: "run.accept", run: t.run, task: taskId }, rt.now);
    removeRunFolder(rt.smsaiDir, runDirOf(ctx, t.run));
    return { ok: true, message: msg("accept.done", { task: taskId, report: w.report }), task: r.task, report: w.report };
  });
}

/**
 * After a stop by the detective check, and after the user has looked at what `status` names: take the
 * current records and log as the new baseline. Logged. It skips the check on purpose; the caller must have the user's decision.
 */
export function acceptCurrentRecords(ctx: RunnerContext, reason: string): Ok | Refusal {
  return withRunnerUnchecked(ctx, (rt) => {
    const active = activeRunTask(loadTasks(rt.smsaiDir));
    appendEvent(rt.smsaiDir, rt.lock, { event: "integrity.reseal", ...(active?.run ? { run: active.run } : {}), detail: { reason: oneLine(reason) } }, rt.now);
    seal(rt, active?.run ?? null);
    return { ok: true, message: msg("integrity.resealed", { run: active?.run ?? "(none)" }) };
  });
}
