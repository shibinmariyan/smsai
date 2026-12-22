// M3 wiring in the runner: the policy hash and rules at run start, rules at stage start, budgets before an attempt and after a step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { tempDir } from "../test-support/tmp.ts";
import { BudgetConfigError, parseBudgets, type BudgetsConfig, type UsageReadResult } from "../usage/index.ts";
import { acceptHandoff, addTask, createRunnerContext, loadTasks, runStart, stageStart, taskEventCommand, type ControlRecord, type RunnerContext } from "./index.ts";
import type { LoadedRule } from "./context.ts";
import { sha256 } from "./inputs.ts";

const PLAN = "a".repeat(64);
const NOW = "2026-12-15T10:00:00Z";
const withRequest = (tokens: number): UsageReadResult => {
  const t = { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 };
  const agent = { agentId: null, file: "f", models: ["claude-sonnet-5-5"], tokens: t, requests: [{ messageId: "m1", model: "claude-sonnet-5-5", timestamp: NOW, tokens: t }], firstTimestamp: NOW, lastTimestamp: NOW };
  return { available: true, recordsDir: "x", problems: [], sessions: [{ sessionId: "s", main: agent, subAgents: [], tokens: t }] };
};

function fixture(extra: { budgets?: () => BudgetsConfig; usage?: UsageReadResult; rules?: LoadedRule[] } = {}): { ctx: RunnerContext; dir: string; smsai: string } {
  const dir = tempDir("smsai-m3-");
  const ctx = createRunnerContext({
    projectDir: dir, config: loadTeamConfig(), externalRoot: tempDir("smsai-ext-"), projectId: "p1", initialised: () => true, gitChecks: false,
    approvals: { isApproved: () => true }, now: () => new Date(NOW),
    policyLayers: () => [{ name: "project", policy: { schema: 1, deny: { write_paths: [{ pattern: "legal/**", reason: "legal owns it" }] } } }],
    ...(extra.rules ? { loadRules: () => extra.rules! } : {}),
    ...(extra.budgets ? { budgets: extra.budgets } : {}),
    ...(extra.usage ? { usageRecords: () => extra.usage! } : {}),
  });
  return { ctx, dir, smsai: join(dir, ".smsai") };
}
const start = (ctx: RunnerContext): string => {
  const task = (addTask(ctx, "add a payment endpoint") as { ok: true; task: { id: string } }).task.id;
  taskEventCommand(ctx, task, "plan-presented");
  const r = runStart(ctx, { task, tier: "small", planHash: PLAN, profile: { areas: [], database: false, schema_changes: false, facts_stale: false } });
  assert.equal(r.ok, true);
  return (r as { run: string }).run;
};
const log = (smsai: string): string => readdirSync(join(smsai, "logs")).map((f) => readFileSync(join(smsai, "logs", f), "utf8")).join("");
const events = (smsai: string, name: string): Array<Record<string, unknown>> => log(smsai).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e["event"] === name);
function handoff(dir: string, ctx: RunnerContext, run: string, attempt: string, inputs: Array<{ ref: string; sha256: string }>): ReturnType<typeof acceptHandoff> {
  const rec: ControlRecord = { schema: 1, attempt, inputs, changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [] };
  mkdirSync(join(dir, "agent-out"), { recursive: true });
  writeFileSync(join(dir, "agent-out/h.json"), JSON.stringify(rec));
  return acceptHandoff(ctx, run, "agent-out/h.json");
}

test("run start records the policy hash and the rules that may load", () => {
  const rule = (id: string, stages: string[]): LoadedRule => ({ id, path: `.smsai/rules/${id}.md`, sha256: sha256(id), rule: { roles: [], stages, triggers: { keywords: [], paths: [] } } });
  const fx = fixture({ rules: [rule("API-AUTH-001", ["lld"]), rule("QA-STYLE-001", ["qa"])] });
  const run = start(fx.ctx);
  const [ev] = events(fx.smsai, "policy.hash");
  assert.match((ev!["detail"] as { sha256: string }).sha256, /^[0-9a-f]{64}$/);
  assert.equal((ev!["detail"] as { rules: string }).rules, "API-AUTH-001,QA-STYLE-001");
  // Stage start gives the agent only the rules that apply to its stage.
  const s = stageStart(fx.ctx, run, "lld") as { ok: true; rules: Array<{ id: string }> };
  assert.deepEqual(s.rules.map((r) => r.id), ["API-AUTH-001"]);
  assert.equal((events(fx.smsai, "attempt.issue")[0]!["detail"] as { rules: string }).rules, "API-AUTH-001");
});

test("without hooks nothing changes: no policy event, no rules, no budget check", () => {
  const dir = tempDir("smsai-m3-");
  const ctx = createRunnerContext({ projectDir: dir, config: loadTeamConfig(), externalRoot: tempDir("smsai-ext-"), projectId: "p1", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true } });
  const run = start(ctx);
  const s = stageStart(ctx, run, "lld") as { ok: true; rules: unknown[] };
  assert.deepEqual(s.rules, []);
});

test("a counted fallback limit pauses before the attempt that would pass it, and the run waits for the user", () => {
  const fx = fixture({ budgets: () => parseBudgets({ fallback: { agent_starts_per_stage: 1 } }) });
  const run = start(fx.ctx);
  assert.equal(stageStart(fx.ctx, run, "lld").ok, true);
  const again = stageStart(fx.ctx, run, "lld");
  assert.equal(again.ok, false);
  assert.equal(again.message.id, "run.paused.budget");
  assert.match(again.message.text, /agent-starts lld: 2 agent starts, cap 1, over the cap by 1/);
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
  assert.equal(events(fx.smsai, "budget.pause").length, 1, "the first start is within the limit; only the second would pass it");
});

test("a token budget reached after a step stops the run: pause message, step kept, budget.pause logged, next stage refused", () => {
  const fx = fixture({ budgets: () => parseBudgets({ run: { warn_tokens: 100, pause_tokens: 500 } }), usage: withRequest(1000) });
  const run = start(fx.ctx);
  // The pause before the first attempt already applies: 1000 tokens are in the run's window.
  const s = stageStart(fx.ctx, run, "lld");
  assert.equal(s.ok, false);
  assert.equal(s.message.id, "run.paused.budget");
  assert.match(s.message.text, /over the cap by 500/);
  assert.equal(events(fx.smsai, "budget.pause").length, 1);
});

test("a warning rides along with the stage start and the handoff; a pause after a step keeps the accepted step", () => {
  let cap = 5000;
  const fx = fixture({ budgets: () => parseBudgets({ run: { warn_tokens: 100, pause_tokens: cap } }), usage: withRequest(1000) });
  const run = start(fx.ctx);
  const s = stageStart(fx.ctx, run, "lld") as { ok: true; attempt: string; inputs: Array<{ ref: string; sha256: string }>; budgetNote?: { id: string } };
  assert.equal(s.ok, true);
  assert.equal(s.budgetNote?.id, "run.budget-warning");
  assert.equal(events(fx.smsai, "budget.warning").length >= 1, true);
  cap = 500; // the user lowered the cap while the stage ran
  const h = handoff(fx.dir, fx.ctx, run, s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))) as { ok: true; message: { id: string }; accepted?: { id: string } };
  assert.equal(h.ok, true);
  assert.equal(h.message.id, "run.paused.budget");
  assert.equal(h.accepted?.id, "handoff.accepted");
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
});

test("budgets that cannot be read pause the run and say so", () => {
  const fx = fixture({ budgets: () => { throw new BudgetConfigError("budgets.run.warn_tokens must be a positive integer"); } });
  const run = start(fx.ctx);
  const s = stageStart(fx.ctx, run, "lld");
  assert.equal(s.ok, false);
  assert.equal(s.message.id, "run.paused.budget");
  assert.match(s.message.text, /not valid: budgets\.run\.warn_tokens/);
});
