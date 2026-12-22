import { test } from "node:test";
import assert from "node:assert/strict";
import { BudgetConfigError, budgetTokens, CACHE_READ_WEIGHT, checkBudgets, parseBudgets, type ObservedUsage, type RunCounts } from "./budgets.ts";

const T = (input: number, output = 0, cacheRead = 0, cacheWrite = 0) => ({ input, output, cacheRead, cacheWrite });
const none: RunCounts = { agentStarts: {}, fixRounds: {}, minutes: {} };
const obs = (run: number, stage = 0): ObservedUsage => ({ run: T(run), stages: { lld: T(stage) }, agents: { architect: T(stage) } });

test("R7: budgets config is validated with the field path", () => {
  assert.throws(() => parseBudgets({ run: { warn_tokens: 10, pause_tokens: 5 } }), /budgets\.run\.warn_tokens must not exceed/);
  assert.throws(() => parseBudgets({ stages: { lld: { pause_tokens: 0 } } }), /budgets\.stages\.lld\.pause_tokens must be a positive integer/);
  assert.throws(() => parseBudgets({ fallback: { hours: 1 } }), BudgetConfigError);
  assert.throws(() => parseBudgets({ other: {} }), /not a budget scope/);
  assert.deepEqual(parseBudgets(undefined), {});
  assert.equal(parseBudgets({ fallback: { agent_starts_per_stage: 3 } }).fallback?.agent_starts_per_stage, 3);
});

test("R7: budgets count every token category, cache reads weighted by price, and say when one is unknown", () => {
  assert.deepEqual(budgetTokens(T(1, 2, 3, 4)), { total: 8, complete: true }); // 1 + 2 + 4 + ceil(3 x 0.1)
  assert.equal(CACHE_READ_WEIGHT, 0.1);
  assert.deepEqual(budgetTokens(T(0, 0, 1000, 0)), { total: 100, complete: true });
  assert.deepEqual(budgetTokens(T(0, 0, 1001, 0)), { total: 101, complete: true }); // rounded up, never down
  // The smoke run py-072003 (security-review): 1,708,273 at par, 267,274 weighted.
  assert.equal(budgetTokens(T(74, 24295, 1601110, 82794)).total, 267_274);
  assert.deepEqual(budgetTokens({ input: 5, output: null, cacheRead: 0, cacheWrite: 0 }), { total: 5, complete: false });
});

test("R7: warn and pause thresholds per run, stage and agent; overshoot is reported", () => {
  const cfg = parseBudgets({ run: { warn_tokens: 100, pause_tokens: 200 }, stages: { lld: { pause_tokens: 50 } }, agents: { architect: { warn_tokens: 10 } } });
  const ok = checkBudgets(cfg, obs(99, 9), none, "r1");
  assert.equal(ok.decision, "ok");
  assert.equal(ok.mode, "tokens");
  const warn = checkBudgets(cfg, obs(120, 9), none, "r1");
  assert.equal(warn.decision, "warn");
  assert.equal(warn.events[0]?.event, "budget.warning");
  const pause = checkBudgets(cfg, obs(150, 80), none, "r1");
  assert.equal(pause.decision, "pause");
  const stage = pause.checks.find((c) => c.scope === "stage")!;
  assert.equal(stage.overshoot, 30);
  assert.ok(pause.events.some((e) => e.event === "budget.pause" && e.stage === "lld"));
  assert.match(pause.lines.join("\n"), /over the cap by 30 \(soft cap, pause\)/);
  assert.doesNotMatch(pause.lines.join("\n"), /hard limit/);
});

test("R7: without usage records the token budgets are not enforced and the counted limits pause the run", () => {
  const cfg = parseBudgets({ run: { pause_tokens: 1 }, fallback: { agent_starts_per_stage: 2, fix_rounds_per_finding: 1, minutes_per_stage: 30 } });
  const counts: RunCounts = { agentStarts: { lld: 3, qa: 2 }, fixRounds: { "qa:F1": 1 }, minutes: { lld: 31.9 } };
  const r = checkBudgets(cfg, null, counts, "r1");
  assert.equal(r.mode, "fallback");
  assert.equal(r.decision, "pause");
  assert.ok(!r.checks.some((c) => c.enforcedBy === "tokens"));
  assert.deepEqual(r.checks.filter((c) => c.status === "pause").map((c) => `${c.scope}:${c.id}:${c.overshoot}`), ["agent-starts:lld:1", "minutes:lld:1"]);
  assert.match(r.lines[0]!, /could not be enforced.*no usage records/);
  assert.equal(r.events[0]?.event, "budget.pause");
  assert.equal(r.events[0]?.detail?.["enforced_by"], "fallback limit");
});

test("R7: no fallback limits configured is stated, not silently ok", () => {
  const r = checkBudgets({}, null, none);
  assert.match(r.lines.join("\n"), /nothing was enforced/);
});
