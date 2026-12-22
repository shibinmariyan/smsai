import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { writeJsonAtomic } from "../core/json-file.ts";
import { projectSlug, readClaudeCodeUsage } from "./claude-code.ts";
import { buildUsageReport, renderUsageReport, writeUsageSnapshot } from "./report.ts";
import { findPrice, loadPricing, type PricingTable } from "./pricing.ts";
import { parseBudgets } from "./budgets.ts";

const PRICING: PricingTable = { version: 1, currency: "USD", unit: "per_million_tokens", models: { m: { input: 1, output: 10, cache_read: 0.1, cache_write: 1.25, source: "t", as_of: "2026-01-01", verified: true } } };
const line = (id: string, ts: string, i: number, o: number) => JSON.stringify({ type: "assistant", timestamp: ts, message: { id, model: "m", usage: { input_tokens: i, output_tokens: o, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });

function setup() {
  const root = tempDir();
  const project = "/work/p";
  const rec = join(root, "records", projectSlug(project));
  mkdirSync(rec, { recursive: true });
  writeFileSync(join(rec, "s.jsonl"), [
    line("a", "2026-12-15T10:01:00Z", 1_000_000, 0),
    line("b", "2026-12-15T10:11:00Z", 0, 100_000),
    line("c", "2026-12-15T10:30:00Z", 500, 0),
  ].join("\n") + "\n");
  const runDir = join(root, "run");
  mkdirSync(runDir);
  writeJsonAtomic(join(runDir, "state.json"), { schema: 1, run: "r1", task: "t", items: [
    { n: 1, name: "lld", kind: "stage", agent: "architect", status: "done", started: "2026-12-15T10:00:00Z", finished: "2026-12-15T10:05:00Z", tokens: 1000000 },
    { n: 2, name: "implementation", kind: "stage", agent: "dev-1", status: "in progress", started: "2026-12-15T10:10:00Z" },
  ] });
  writeJsonAtomic(join(runDir, "attempts.json"), { schema: 1, run: "r1", task: "t", tier: "standard", created: "2026-12-15T09:59:00Z", attempts: [
    { id: "a1", item: 1, stage: "lld", agent: "architect", issued: "2026-12-15T10:00:00Z", status: "used", inputs: [] },
    { id: "a2", item: 2, stage: "implementation", agent: "dev-1", issued: "2026-12-15T10:10:00Z", status: "open", inputs: [] },
    { id: "a3", item: 2, stage: "implementation", agent: "dev-1", issued: "2026-12-15T10:20:00Z", status: "open", inputs: [] },
  ], produced: [], routes: [{ review: "qa", cycle: 1, finding: "F1", owner: "dev-1", stage: "implementation" }], omitted: [] });
  return { root, project, runDir, records: readClaudeCodeUsage(project, { recordsRoot: join(root, "records") }) };
}
const now = new Date("2026-12-15T10:40:00Z");

test("R7: usage per stage from the host's records, cost labelled an estimate, outside-stage requests shown", () => {
  const s = setup();
  const r = buildUsageReport({ runDir: s.runDir, records: s.records, pricing: PRICING, budgets: {}, now });
  assert.ok(r.available);
  assert.equal(r.rows[0]!.tokens.input, 1_000_000);
  assert.equal(r.rows[0]!.cost.total, 1);
  assert.equal(r.rows[1]!.tokens.output, 100_000);
  assert.equal(r.rows[1]!.requests, 2);
  assert.equal(r.total!.requests, 3);
  assert.equal(r.outsideStages!.requests, 0);
  const text = renderUsageReport(r).join("\n");
  assert.match(text, /estimated cost 1\.0000 USD/);
  assert.match(text, /an estimate, never a bill/);
});

test("R7: a stage budget past its cap is reported with the overshoot and the run is told to pause", () => {
  const s = setup();
  const budgets = parseBudgets({ stages: { lld: { warn_tokens: 500_000, pause_tokens: 900_000 } } });
  const r = buildUsageReport({ runDir: s.runDir, records: s.records, pricing: PRICING, budgets, now });
  assert.equal(r.budget.decision, "pause");
  assert.equal(r.budget.checks[0]!.overshoot, 100_000);
  assert.equal(r.budget.events[0]!.event, "budget.pause");
});

test("R7: no usage records means 'not available' and the counted limits apply (starts, fix rounds, minutes)", () => {
  const s = setup();
  const budgets = parseBudgets({ run: { pause_tokens: 1 }, fallback: { agent_starts_per_stage: 1, fix_rounds_per_finding: 1, minutes_per_stage: 20 } });
  const r = buildUsageReport({ runDir: s.runDir, records: { available: false, reason: "no records" }, pricing: PRICING, budgets, now });
  assert.equal(r.available, false);
  assert.equal(r.budget.mode, "fallback");
  const paused = r.budget.checks.filter((c) => c.status === "pause").map((c) => `${c.scope}:${c.id}`);
  assert.deepEqual(paused, ["agent-starts:implementation", "minutes:implementation"]);
  const text = renderUsageReport(r).join("\n");
  assert.match(text, /usage: not available: no records/);
  assert.match(text, /could not be enforced/);
});

test("R7: the usage snapshot keeps per-stage cost, and only when the cost is complete", () => {
  const s = setup();
  const r = buildUsageReport({ runDir: s.runDir, records: s.records, pricing: PRICING, budgets: {}, now });
  writeUsageSnapshot(s.runDir, r);
  assert.ok(existsSync(join(s.runDir, "usage.json")));
  const unpriced = buildUsageReport({ runDir: s.runDir, records: s.records, pricing: { ...PRICING, models: {} }, budgets: {}, now });
  assert.equal(unpriced.rows[0]!.cost.complete, false);
  assert.equal(unpriced.rows[0]!.cost.total, null);
});

test("R7: the shipped pricing table has verified prices with sources, and an unknown newer id is not given an older price", () => {
  const t = loadPricing();
  assert.equal(t.currency, "USD");
  const p = t.models["claude-sonnet-5-5"]!;
  assert.deepEqual([p.input, p.output, p.cache_read, p.cache_write, p.verified], [2, 10, 0.1, 2.5, true]);
  assert.match(p.source, /^https:\/\/platform\.claude\.com\//);
  assert.equal(findPrice(t, "claude-sonnet-5-5-20261001")?.key, "claude-sonnet-5-5");
  assert.equal(findPrice(t, "claude-opus-5-6"), null);
  assert.equal(t.models["claude-haiku-5-5"]!.input, null);
  for (const [id, m] of Object.entries(t.models)) assert.ok(m.verified ? m.input !== null && m.as_of !== null : m.input === null, id);
});
