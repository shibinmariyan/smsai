// Optional stage inputs (`?kind`), the run-start check of user skills (plan section 5, "Changes") and the approvals section
// of the final report (plan section 3, "Measure it").
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkTierGraph, loadTeamConfig, writeSmsaiConfig } from "../config/index.ts";
import { hashSkillFiles } from "../skills/user.ts";
import { tempDir } from "../test-support/tmp.ts";
import { abortTask, addTask, createRunnerContext, runStart, taskEventCommand } from "./index.ts";
import { loadLedger } from "./attempts.ts";
import { runDirOf } from "./context.ts";
import { pinInputs, sha256 } from "./inputs.ts";
import { approvalLines } from "./report-extras.ts";
import { renderReport } from "./report.ts";
import type { RunLedger } from "./attempts.ts";
import type { StageContract } from "../config/index.ts";

const config = loadTeamConfig();
const lld = config.stages.stages.find((s) => s.id === "lld")!;

test("an optional input is pinned when this run made it, and never reported missing", () => {
  const dir = tempDir("smsai-opt-");
  mkdirSync(join(dir, "docs/database"), { recursive: true });
  writeFileSync(join(dir, "docs/database/DB-1.md"), "# schema\n");
  const ctx = createRunnerContext({ projectDir: dir, config, externalRoot: tempDir("smsai-ext-"), projectId: "p", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true } });
  const task = { id: "T-0001", request: "r" } as never;
  const base = { schema: 1, run: "run-T-0001", task: "T-0001", tier: "standard", plan_hash: "a".repeat(64), attempts: [], omitted: [], routes: [], created: "2026-12-15T10:00:00Z" } as unknown as RunLedger;
  assert.ok(lld.inputs.includes("?db-design"));
  const contract: StageContract = { ...lld, inputs: ["plan", "?db-design"] };
  const skipped = pinInputs(ctx, { ...base, produced: [] }, task, contract);
  assert.deepEqual(skipped.missing, [], "a db-design that did not run is not missing");
  assert.deepEqual(skipped.pins.map((p) => p.kind), ["plan"]);
  const ran = pinInputs(ctx, { ...base, produced: [{ kind: "db-design", path: "docs/database/DB-1.md", sha256: "", stage: "db-design", attempt: "a1" }] }, task, contract);
  assert.deepEqual(ran.pins.map((p) => `${p.kind}:${p.ref}`), ["plan:plan:T-0001", "db-design:docs/database/DB-1.md"]);
});

test("the stage graph accepts an optional input with no source, in every tier", () => {
  for (const tier of ["trivial", "small", "bug", "standard", "large"] as const) {
    assert.deepEqual(checkTierGraph(tier, config.tiers.tiers[tier].stages, config.stages.stages), [], tier);
  }
});

test("run start records user skills; a changed one is reported as not loaded, in the run start message and the report", () => {
  const dir = tempDir("smsai-skills-");
  const files = new Map([["SKILL.md", Buffer.from("# skill\n")]]);
  mkdirSync(join(dir, ".smsai/skills/project/conv"), { recursive: true });
  writeFileSync(join(dir, ".smsai/skills/project/conv/SKILL.md"), "# skill\n");
  writeSmsaiConfig(join(dir, ".smsai/smsai.json"), { schema: 1, smsai_version: "0.0.0", requires: ">=0", mode: "committed", hosts: ["claude-code"], docs: "docs/", budgets: {}, skills: { user: { conv: { roles: ["dev-1"], sha256: hashSkillFiles(files), version: "1.0.0" } } } });
  const ctx = createRunnerContext({ projectDir: dir, config, externalRoot: tempDir("smsai-ext-"), projectId: "p", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true } });
  const start = (request: string): ReturnType<typeof runStart> => {
    const t = (addTask(ctx, request) as { ok: true; task: { id: string } }).task.id;
    taskEventCommand(ctx, t, "plan-presented");
    return runStart(ctx, { task: t, tier: "small", planHash: "a".repeat(64), profile: { areas: [], database: false, schema_changes: false, facts_stale: false } });
  };
  const first = start("first") as { ok: true; run: string; skillsNote?: unknown };
  assert.equal(first.ok, true);
  assert.equal(first.skillsNote, undefined, "an intact skill raises no note");
  assert.deepEqual(loadLedger(runDirOf(ctx, first.run)).user_skills, [{ name: "conv", status: "ok", roles: ["dev-1"] }]);
  // Finish the first run so a second can start, then edit the skill: the next run does not load it.
  abortTask(ctx, "T-0001");
  writeFileSync(join(dir, ".smsai/skills/project/conv/SKILL.md"), "# skill, edited\n");
  const second = start("second") as { ok: true; run: string; skillsNote?: { id: string; text: string } };
  assert.equal(second.ok, true);
  assert.equal(second.skillsNote?.id, "run.skills-skipped");
  assert.match(second.skillsNote!.text, /conv \(changed\)/);
  assert.deepEqual(loadLedger(runDirOf(ctx, second.run)).user_skills, [{ name: "conv", status: "changed", roles: ["dev-1"] }]);
});

test("the report lists user skills by status and the approvals with their view-to-approve seconds", () => {
  const base = { schema: 1, run: "run-T-0001", task: "T-0001", tier: "small", plan_hash: "a".repeat(64), attempts: [], omitted: [], routes: [], produced: [], created: "2026-12-15T10:00:00Z",
    user_skills: [{ name: "conv", status: "ok", roles: ["dev-1"] }, { name: "api", status: "changed", roles: ["dev-2"] }] } as unknown as RunLedger;
  const text = renderReport({ runDir: tempDir("smsai-r-"), state: { schema: 1, run: "run-T-0001", task: "T-0001", items: [] }, ledger: base, task: { id: "T-0001", request: "r" } as never, outcome: "accepted", at: new Date("2026-12-15T11:00:00Z"),
    extras: { mode: "committed", enforcement: [{ host: "claude-code", level: "enforced", note: "" }], usage: [], openQuestions: [], approvals: ["1 approval(s) recorded", "plan T-0001: approved at x, 12 s after the view was first shown"] } });
  assert.match(text, /## User skills\n- conv loaded for dev-1\n- api not loaded: its files changed/);
  assert.match(text, /## Approvals\n- 1 approval\(s\) recorded\n- plan T-0001: approved at x, 12 s/);
  assert.equal(sha256("x").length, 64);
});

test("approvalLines reads the audit log and the views: seconds from the first view to the approval", () => {
  const dir = tempDir("smsai-appr-");
  mkdirSync(join(dir, ".smsai/logs"), { recursive: true });
  const hash = "b".repeat(64);
  const ev = (at: string, detail: Record<string, string>, task?: string): string => JSON.stringify({ seq: 1, at, event: "approval.record", ...(task ? { task } : {}), detail });
  writeFileSync(join(dir, ".smsai/logs/audit-2026-12.jsonl"), [
    ev("2026-12-15T10:00:40Z", { subject: "document", ref: "BRD-000001", hash: hash.slice(0, 16) }),
    ev("2026-12-15T10:05:00Z", { subject: "document", ref: "BRD-000009", hash: hash.slice(0, 16) }),
    ev("2026-12-14T09:00:00Z", { subject: "document", ref: "BRD-000000", hash: "c".repeat(16) }),
  ].join("\n") + "\n");
  writeFileSync(join(dir, ".smsai/views.json"), JSON.stringify({ schema: 1, views: [{ doc: "BRD-000001", hash, at: "2026-12-15T10:00:10Z" }] }));
  const ledger = { run: "run-T-0001", task: "T-0001", created: "2026-12-15T09:00:00Z" } as RunLedger;
  assert.deepEqual(approvalLines(dir, ledger), [
    "2 approval(s) recorded",
    "document BRD-000001: approved at 2026-12-15T10:00:40Z, 30 s after the view was first shown",
    "document BRD-000009: approved at 2026-12-15T10:05:00Z, no recorded view time",
  ]);
});
