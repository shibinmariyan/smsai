// The invalidation rule of a re-plan (plan section 3: "the reviews the change invalidates run again"), on a run whose rows are
// finished. The rows are set in the run's records and the user accepts them as the new baseline, as after any outside edit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { loadRunState } from "../core/tracker.ts";
import { writeJsonAtomic } from "../core/json-file.ts";
import { tempDir } from "../test-support/tmp.ts";
import { acceptCurrentRecords, addTask, createRunnerContext, replanRun, runStart, taskEventCommand, type PlanProfile } from "./index.ts";
import { runDirOf } from "./context.ts";
import { loadLedger, saveLedger } from "./attempts.ts";

const PLAN = "a".repeat(64);
const PLAN2 = "b".repeat(64);
const NONE: PlanProfile = { areas: [], database: false, schema_changes: false, facts_stale: false };
const INFRA: PlanProfile = { ...NONE, areas: ["infrastructure"] };

function setup(tier = "standard") {
  const dir = tempDir("smsai-replan-");
  const ext = tempDir("smsai-replan-ext-");
  mkdirSync(join(dir, ".smsai"), { recursive: true });
  const ctx = createRunnerContext({
    projectDir: dir, config: loadTeamConfig(), externalRoot: ext, projectId: "p1", initialised: () => true, gitChecks: false,
    approvals: { isApproved: (q) => q.subject === "plan" && (q.sha256 === PLAN || q.sha256 === PLAN2) }, knownId: () => true, now: () => new Date("2026-12-15T10:00:00Z"),
  });
  const task = (addTask(ctx, "add an endpoint") as { task: { id: string } }).task.id;
  taskEventCommand(ctx, task, "plan-presented");
  const run = (runStart(ctx, { task, tier, planHash: PLAN, profile: NONE }) as { run: string }).run;
  return { ctx, dir, run, task, runDir: runDirOf(ctx, run) };
}

test("a re-plan that adds infrastructure keeps the finished upstream stages and reopens the finished reviews after it", () => {
  const { ctx, run, runDir, task } = setup();
  const state = loadRunState(runDir);
  assert.deepEqual(state.items.map((i) => i.name), ["requirements", "tdd", "lld", "test-spec", "implementation", "security-review", "qa"]);
  writeJsonAtomic(join(runDir, "state.json"), { ...state, items: state.items.map((i) => ({ ...i, status: "done", handoff: `handoffs/${i.name}.json`, ...(i.kind === "review" ? { verdict: "pass" } : {}) })) });
  const ledger = loadLedger(runDir);
  saveLedger(runDir, { ...ledger, stopped: { at: "2026-12-15T09:00:00Z", stage: "security-review", missing: ["infrastructure"], reasons: ["infra/main.tf: infrastructure files need the infrastructure stage"] }, security_tree: { tree_hash: "t", attempt: "x", at: "2026-12-15T09:00:00Z" } });
  assert.equal(acceptCurrentRecords(ctx, "test setup").ok, true);

  const r = replanRun(ctx, { task, tier: "standard", planHash: PLAN2, profile: INFRA, approvedAt: "2026-12-15T09:30:00Z" });
  assert.equal(r.ok, true, JSON.stringify(r.message));
  assert.equal(r.ok && r.message.id, "run.replanned");
  const after = loadRunState(runDir);
  assert.deepEqual(after.items.map((i) => `${i.name}:${i.status}`), [
    "requirements:done", "tdd:done", "lld:done", "test-spec:done", "implementation:done", "infrastructure:planned", "security-review:needs fix", "qa:needs fix",
  ]);
  assert.equal(r.ok && r.run, run);
  assert.deepEqual(r.ok && r.added, ["infrastructure"]);
  assert.deepEqual(r.ok && r.reopened, ["security-review", "qa"]);
  const l = loadLedger(runDir);
  assert.equal(l.stopped, undefined);
  assert.equal(l.security_tree, undefined, "the security review's tree no longer stands");
  assert.equal(l.plan_hash, PLAN2);
  // an applied plan cannot be applied again
  const again = replanRun(ctx, { task, tier: "standard", planHash: PLAN2, profile: INFRA, approvedAt: "2026-12-15T09:30:00Z" });
  assert.equal(again.ok, false);
  assert.equal(again.message.id, "run.refused.replan-not-stopped");
});

test("a re-plan that adds a stage upstream reopens the finished stages that read what it makes, and those that read theirs", () => {
  const { ctx, runDir, task } = setup("small");
  const state = loadRunState(runDir);
  // the LLD was written from the request and the code was started on it; the change then needs the database stages and, with them, the standard tier
  writeJsonAtomic(join(runDir, "state.json"), { ...state, items: state.items.map((i) => (["lld", "implementation"].includes(i.name) ? { ...i, status: "done", handoff: `handoffs/${i.name}.json` } : i)) });
  saveLedger(runDir, { ...loadLedger(runDir), stopped: { at: "2026-12-15T09:00:00Z", stage: "implementation", missing: ["db-design"], reasons: ["db/migrations/1.sql: needs the database stages"] } });
  assert.equal(acceptCurrentRecords(ctx, "test setup").ok, true);
  const schema: PlanProfile = { areas: ["data"], database: true, schema_changes: true, facts_stale: false };
  const r = replanRun(ctx, { task, tier: "standard", planHash: PLAN2, profile: schema, approvedAt: "2026-12-15T09:30:00Z" });
  assert.equal(r.ok, true, JSON.stringify(r.message));
  const after = loadRunState(runDir);
  // the LLD reads the TDD it now has; the code reads the LLD. db-design is not an input of the LLD, so nothing else is reopened.
  assert.deepEqual(after.items.map((i) => `${i.name}:${i.status}`), [
    "requirements:planned", "db-assessment:planned", "tdd:planned", "db-design:planned", "db-alignment:planned", "lld:needs fix", "test-spec:planned",
    "implementation:needs fix", "db-review:planned", "security-review:planned", "qa:planned",
  ]);
  assert.deepEqual(r.ok && r.reopened, ["lld", "implementation"]);
  assert.deepEqual(r.ok && r.added, ["requirements", "db-assessment", "tdd", "db-design", "db-alignment", "test-spec", "db-review"]);
});

test("a re-plan is refused for a plan approved after the stop only, for tiers that do not move up, and for a stage the new tier lacks", () => {
  const { ctx, runDir, task } = setup();
  saveLedger(runDir, { ...loadLedger(runDir), stopped: { at: "2026-12-15T09:00:00Z", stage: "implementation", missing: ["infrastructure"], reasons: ["x"] } });
  assert.equal(acceptCurrentRecords(ctx, "test setup").ok, true);
  const ask = (over: Partial<Parameters<typeof replanRun>[1]>) => replanRun(ctx, { task, tier: "standard", planHash: PLAN2, profile: INFRA, approvedAt: "2026-12-15T09:30:00Z", ...over });
  assert.equal(ask({ approvedAt: "2026-12-15T08:00:00Z" }).message.id, "run.refused.replan-plan");
  assert.equal(ask({ planHash: PLAN }).message.id, "run.refused.replan-plan");
  assert.equal(ask({ tier: "small" }).message.id, "run.refused.replan-tier");
  assert.equal(ask({ tier: "bug" }).message.id, "run.refused.replan-tier");
  assert.equal(ask({ profile: NONE }).message.id, "run.refused.replan-lacks");
  assert.equal(ask({ tier: "huge" }).message.id, "run.refused.tier-unknown");
  assert.equal(loadLedger(runDir).stopped?.missing[0], "infrastructure", "refusals leave the stop");
});
