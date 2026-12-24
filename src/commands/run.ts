// Runner commands (plan section 2 and section 8 item 9; names match `RUNNER_ALLOW` in src/hosts/claude-code/settings.ts).
// Each prints the catalog message and exits 1 on a refusal, listing the problems.
import { logSizeWarning } from "../core/log-size.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { verifyLog, logDir } from "../core/audit-log.ts";
import { parseJson } from "../core/json-file.ts";
import {
  abortTask, acceptHandoff, addTask, getStatus, loadTasks, replanRun, resumeRun, reportBlocker, runStart, stageStart, taskEventCommand,
  type PlanProfile, type TaskEvent,
} from "../run/index.ts";
import { runStartRefusal } from "./prerun.ts";
import { readJson } from "../core/json-file.ts";
import type { InitFacts } from "../init/scan.ts";

/** The project's confirmed check commands (facts.json), as `smsai check -- <command>` accepts them. */
function confirmedCommands(project: string): Array<{ kind: string; command: string }> {
  const facts = readJson(join(project, ".smsai", "facts.json")) as InitFacts;
  return (facts.commands ?? []).map((c) => ({ kind: c.value.kind, command: c.value.command }));
}
import { approvedPlanRecord, approvedPlanTier, factsConfirmed, FULL_HASH, type Outcome, parse, planPath, print, projectDirOf, refusal, requireArg, runnerContext, sha256, UsageError, type Handler } from "./common.ts";

const NO_PROFILE: PlanProfile = { areas: [], database: false, schema_changes: false, facts_stale: false };
/** Events a model may report through `smsai task`; accept, abort and the commit's own events are not among them. */
export const TASK_EVENTS: readonly TaskEvent[] = ["plan-presented", "plan-changed", "wait-for-user", "user-answered", "pr-conflict", "conflict-resolved", "merged"];

function activeRun(project: string, given: string | undefined): string {
  if (given) return given;
  const t = loadTasks(join(project, ".smsai")).tasks.find((x) => x.run !== undefined && ["running", "waiting for user", "waiting for acceptance"].includes(x.status));
  if (!t?.run) throw new UsageError("no active run; pass --run <id>");
  return t.run;
}
export { activeRun };

export const status: Handler = (args, io) => {
  const { values } = parse(args, {});
  const project = projectDirOf(values);
  const s = getStatus(runnerContext(io, project, "smsai status"));
  const logWarning = logSizeWarning(project);
  if (values.json) {
    io.out(JSON.stringify(logWarning ? { ...s, logWarning } : s, null, 2));
    return s.integrity.ok ? 0 : 1;
  }
  io.out(s.message.text);
  if (logWarning) io.out(logWarning);
  for (const p of s.integrity.problems) io.out(`  ${p.at ? `${p.at}: ` : ""}${p.message}`);
  if (s.activeRun) io.out(s.activeRun.tracker.trimEnd());
  for (const t of [...s.waiting, ...s.queued]) io.out(`  ${t.id}: ${t.status}: ${t.request.slice(0, 80)}`);
  return s.integrity.ok ? 0 : 1;
};

export const tasks: Handler = (args, io) => {
  const { values, positionals } = parse(args, {});
  const project = projectDirOf(values);
  if (positionals[0] === "add") {
    const text = positionals.slice(1).join(" ");
    const r = addTask(runnerContext(io, project, "smsai tasks add"), text);
    return print(io, values.json, r, r.ok ? [`task: ${r.task.id}`] : []);
  }
  if (positionals.length > 0) throw new UsageError("usage: smsai tasks [add <request>]");
  const list = loadTasks(join(project, ".smsai")).tasks;
  if (values.json) io.out(JSON.stringify(list, null, 2));
  else if (list.length === 0) io.out("no tasks");
  else for (const t of list) io.out(`${t.id}  ${t.status}${t.tier ? `  ${t.tier}` : ""}  ${t.request.slice(0, 80)}`);
  return 0;
};

export const task: Handler = (args, io) => {
  const { values, positionals } = parse(args, { event: { type: "string" }, merged: { type: "boolean" } });
  const id = requireArg(positionals[0], "task id");
  const event = values.merged ? "merged" : values.event;
  if (!event) {
    const t = loadTasks(join(projectDirOf(values), ".smsai")).tasks.find((x) => x.id === id);
    if (!t) return print(io, values.json, refusal("task.unknown", `There is no task ${id}.`));
    io.out(values.json ? JSON.stringify(t, null, 2) : `${t.id}  ${t.status}${t.run ? `  run ${t.run}` : ""}\n  ${t.request}`);
    return 0;
  }
  if (!(TASK_EVENTS as readonly string[]).includes(event)) throw new UsageError(`--event must be one of ${TASK_EVENTS.join(", ")}`);
  const r = taskEventCommand(runnerContext(io, projectDirOf(values), "smsai task"), id, event as TaskEvent);
  return print(io, values.json, r, r.ok && r.bugNote ? [r.bugNote.text] : []);
};

export const runCmd: Handler = (args, io) => {
  const sub = args[0];
  const rest = args.slice(1);
  if (sub === "start") {
    const { values } = parse(rest, { task: { type: "string" }, tier: { type: "string" }, "plan-hash": { type: "string" }, profile: { type: "string" } });
    const project = projectDirOf(values);
    const planHash = requireArg(values["plan-hash"], "--plan-hash <sha256 printed by approval-view plan>");
    if (!FULL_HASH.test(planHash)) throw new UsageError("--plan-hash must be a full SHA-256 in hex");
    const task = requireArg(values.task, "--task");
    const tier = requireArg(values.tier, "--tier");
    // The plan is the text the runner stored when it showed the plan; a hash it never stored is refused.
    const stored = planPath(project, planHash);
    if (!existsSync(stored) || sha256(readFileSync(stored)) !== planHash) {
      return print(io, values.json, refusal("run.plan-not-stored", `No plan is stored for ${planHash.slice(0, 12)}. Show it first with \`smsai approval-view plan ${task} --text '<plan>'\`; the runner stores what it shows.`));
    }
    // The tier is part of what the user approved (plan section 3, K3): a run cannot use another one, and only an approval that names `trivial` allows it.
    const approvedTier = approvedPlanTier(io, project, task, planHash);
    if (approvedTier !== null && approvedTier !== tier) {
      return print(io, values.json, refusal("run.tier-not-approved", approvedTier === undefined
        ? `The plan of ${task} was approved without a tier; the user approves it again with its tier (\`smsai approve plan ${task} --hash <h> --tier <tier>\`).`
        : `The plan of ${task} was approved for the ${approvedTier} tier, not ${tier}.`));
    }
    let profile = NO_PROFILE;
    if (values.profile) profile = parseJson(values.profile, "--profile") as PlanProfile;
    const blocked = runStartRefusal(io, project);
    if (blocked) return print(io, values.json, blocked);
    const r = runStart(runnerContext(io, project, "smsai run start"), {
      task, tier, planHash, profile,
    });
    return print(io, values.json, r, r.ok ? [...(r.skillsNote ? [r.skillsNote.text] : []), ...(r.branch ? [`branch: ${r.branch.name} (from ${r.branch.base}${r.branch.created ? "" : "; HEAD was already on it"})`] : []), r.tracker.trimEnd(), ...r.omitted.map((o) => `  omitted ${o.stage}: ${o.reason}`)] : []);
  }
  if (sub === "resume") {
    const { values } = parse(rest, {});
    const r = resumeRun(runnerContext(io, projectDirOf(values), "smsai run resume"));
    return print(io, values.json, r);
  }
  if (sub === "replan") {
    // After an R49 stop: the Lead showed a new plan (`approval-view plan`), the user approved it with its tier, and the runner applies it.
    const { values } = parse(rest, { task: { type: "string" }, tier: { type: "string" }, "plan-hash": { type: "string" }, profile: { type: "string" } });
    const project = projectDirOf(values);
    const planHash = requireArg(values["plan-hash"], "--plan-hash <sha256 printed by approval-view plan>");
    if (!FULL_HASH.test(planHash)) throw new UsageError("--plan-hash must be a full SHA-256 in hex");
    const task = requireArg(values.task, "--task");
    const tier = requireArg(values.tier, "--tier");
    const stored = planPath(project, planHash);
    if (!existsSync(stored) || sha256(readFileSync(stored)) !== planHash) {
      return print(io, values.json, refusal("run.plan-not-stored", `No plan is stored for ${planHash.slice(0, 12)}. Show it first with \`smsai approval-view plan ${task} --text '<plan>'\`; the runner stores what it shows.`));
    }
    const approval = approvedPlanRecord(io, project, task, planHash);
    if (approval && approval.tier !== tier) {
      return print(io, values.json, refusal("run.tier-not-approved", approval.tier === undefined
        ? `The plan of ${task} was approved without a tier; the user approves it again with its tier (\`smsai approve plan ${task} --hash <h> --tier <tier>\`).`
        : `The plan of ${task} was approved for the ${approval.tier} tier, not ${tier}.`));
    }
    // A run's profile is the Lead's reading of the plan; without a new one the run's own profile is kept (and the stages it lacks stay missing).
    const profile = values.profile ? (parseJson(values.profile, "--profile") as PlanProfile) : null;
    const r = replanRun(runnerContext(io, project, "smsai run replan"), { task, tier, planHash, profile: profile ?? undefined, approvedAt: approval?.at ?? "" });
    return print(io, values.json, r, r.ok ? [r.tracker.trimEnd()] : []);
  }
  throw new UsageError("usage: smsai run start --task <id> --tier <tier> --plan-hash <sha256> [--profile <json>] | run replan --task <id> --tier <tier> --plan-hash <sha256> [--profile <json>] | run resume");
};

export const stage: Handler = (args, io) => {
  const sub = args[0];
  const { values, positionals } = parse(args.slice(1), { run: { type: "string" }, agent: { type: "string" }, reason: { type: "string" } });
  const project = projectDirOf(values);
  const name = requireArg(positionals[0], "stage name");
  const ctx = runnerContext(io, project, `smsai stage ${sub}`);
  if (sub === "start") {
    const r = stageStart(ctx, activeRun(project, values.run), name, values.agent ? { agent: values.agent } : {});
    // The confirmed commands, exactly as `smsai check` accepts them: agents name and run these and no others (smoke
    // 2026-12-23: an LLD named an unconfirmed test command, and a developer looked for the commands in the wrong file).
    const checks = r.ok && factsConfirmed(project) ? confirmedCommands(project) : [];
    const out: Outcome = r.ok ? ({ ...r, checks } as Outcome) : r;
    return print(io, values.json, out, r.ok ? [`attempt: ${r.attempt}`, ...r.inputs.map((i) => `  input ${i.name}: ${i.ref} sha256 ${i.sha256}`), ...(r.produces.length > 0 ? [`  produces: ${r.produces.join(", ")} (list it in the handoff's produced, kind and path)`] : []), ...r.reserved.map((d) => `  document id: ${d.id} for ${d.kind}, at ${d.path}, from .smsai/templates/${d.id.split("-")[0]}.md (reserved by the runner: give it to the author; never run next-id for it)`), ...checks.map((c) => `  check (${c.kind}): smsai check -- ${c.command}`), ...r.rules.map((x) => `  rule ${x.id}: ${x.path} sha256 ${x.sha256}`), ...(r.budgetNote ? [r.budgetNote.text] : [])] : []);
  }
  if (sub === "block") {
    return print(io, values.json, reportBlocker(ctx, activeRun(project, values.run), name, requireArg(values.reason, "--reason")));
  }
  throw new UsageError("usage: smsai stage start <stage> [--run <id>] [--agent <id>] | stage block <stage> --reason <text>");
};

export const handoff: Handler = (args, io) => {
  if (args[0] !== "check") throw new UsageError("usage: smsai handoff check <record.json> [--run <id>] [--tokens <n>]");
  const { values, positionals } = parse(args.slice(1), { run: { type: "string" }, tokens: { type: "string" } });
  const project = projectDirOf(values);
  const tokens = values.tokens === undefined ? undefined : Number(values.tokens);
  if (tokens !== undefined && !Number.isInteger(tokens)) throw new UsageError("--tokens must be an integer");
  const r = acceptHandoff(runnerContext(io, project, "smsai handoff check"), activeRun(project, values.run), requireArg(positionals[0], "record path"), tokens === undefined ? {} : { tokens });
  const extra = r.ok
    ? [
        `outcome: ${r.outcome}`,
        ...(r.accepted ? [`step: ${r.accepted.text}`] : []),
        ...(r.budgetNote ? [r.budgetNote.text] : []),
        ...(r.bugNote ? [r.bugNote.text] : []),
        ...r.awaitingApproval.map((d) => `  awaiting approval: ${d}`),
        ...r.routed.map((x) => `  finding ${x.finding} goes to ${x.owner} (${x.stage})`),
        ...(r.reopened.length ? [`  reopened: ${r.reopened.join(", ")}`] : []),
      ]
    : [];
  return print(io, values.json, r, extra);
};

export const abort: Handler = (args, io) => {
  const { values, positionals } = parse(args, { discard: { type: "boolean" } });
  return print(io, values.json, abortTask(runnerContext(io, projectDirOf(values), "smsai abort"), requireArg(positionals[0], "task id"), { discard: values.discard === true }));
};

export const log: Handler = (args, io) => {
  const { values } = parse(args, { verify: { type: "boolean" }, "smsai-dir": { type: "string" }, tail: { type: "string" } });
  const smsaiDir = resolve(values["smsai-dir"] ?? join(projectDirOf(values), ".smsai"));
  if (values.verify) {
    const r = verifyLog(smsaiDir);
    if (values.json) io.out(JSON.stringify(r, null, 2));
    else if (r.ok) io.out(`log verify: ${r.entries} entries, chain intact (head ${r.head.slice(0, 12)})`);
    else {
      io.out(`log verify: ${r.problems.length} problem(s) in ${r.entries} entries`);
      for (const p of r.problems) io.out(`  ${p.file}:${p.line}: ${p.problem}`);
    }
    return r.ok ? 0 : 1;
  }
  const dir = logDir(smsaiDir);
  const lines = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort().flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean))
    : [];
  const n = Number(values.tail ?? 20);
  if (!Number.isInteger(n) || n < 1) throw new UsageError("--tail must be a positive integer");
  for (const l of lines.slice(-n)) {
    if (values.json) io.out(l);
    else {
      const e = JSON.parse(l) as { seq: number; at: string; event: string; run?: string; stage?: string; task?: string; outcome?: string };
      io.out(`${e.seq} ${e.at} ${e.event}${e.task ? ` ${e.task}` : ""}${e.stage ? ` ${e.stage}` : ""}${e.outcome ? ` ${e.outcome}` : ""}`);
    }
  }
  return 0;
};

