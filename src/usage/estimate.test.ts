import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { writeJsonAtomic } from "../core/json-file.ts";
import { collectSamples, estimateFromHistory, estimateStage, estimateUncalibrated, median, percentile90, type StageSample } from "./estimate.ts";

const S = (tokens: number, cost: number | null = null, stage = "lld", taskTier = "standard", modelTier?: string): StageSample => ({ run: "r", stage, taskTier, tokens, cost, ...(modelTier ? { modelTier } : {}) });

test("R7: median and 90th percentile (nearest rank)", () => {
  assert.equal(median([1, 3, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(percentile90([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 9);
  assert.equal(percentile90([7]), 7);
});

test("R7: history estimate is median..p90 of the same stage and task tier, labelled an estimate", () => {
  const e = estimateFromHistory([S(100, 1), S(200, 2), S(900, 9), S(50, 1, "qa"), S(70, 1, "lld", "small")], { stage: "lld", taskTier: "standard" })!;
  assert.equal(e.estimate, true);
  assert.equal(e.basis, "history");
  assert.equal(e.samples, 3);
  assert.deepEqual(e.tokens, { low: 200, high: 900 });
  assert.deepEqual(e.cost, { low: 2, high: 9 });
  assert.match(e.note, /no prompt caching/);
});

test("R7: a cost range needs a cost on every sample; a model tier filters only when both sides have one", () => {
  const e = estimateFromHistory([S(100, 1), S(200, null)], { stage: "lld", taskTier: "standard" })!;
  assert.equal(e.cost, null);
  const f = estimateFromHistory([S(100, 1, "lld", "standard", "strong"), S(5000, 1, "lld", "standard", "light")], { stage: "lld", taskTier: "standard", modelTier: "strong" })!;
  assert.equal(f.samples, 1);
});

test("R7: no history and no defaults means no estimate, never a guess; defaults give a labelled uncalibrated figure", () => {
  const none = estimateStage([], { stage: "lld", taskTier: "standard" });
  assert.equal(none.basis, "none");
  assert.equal(none.tokens, null);
  assert.match(none.note, /^no estimate/);
  const u = estimateUncalibrated({ stage: "lld", characters: 4001, defaults: { output_tokens: 1000, turns: 3 }, price: { input: 2, output: 10, cache_read: null, cache_write: null, source: "t", as_of: null, verified: true } });
  assert.equal(u.basis, "uncalibrated");
  assert.deepEqual(u.tokens, { low: 4003, high: 4003 });
  assert.equal(u.cost!.low, (1001 * 3 * 2 + 1000 * 10) / 1_000_000);
});

test("R7: samples are read from run folders (state tokens, tier from the ledger, cost from the usage snapshot)", () => {
  const root = tempDir();
  const dir = join(root, "r1");
  mkdirSync(dir);
  writeJsonAtomic(join(dir, "state.json"), { schema: 1, run: "r1", task: "t", items: [
    { n: 1, name: "lld", kind: "stage", agent: "architect", status: "done", tokens: 300 },
    { n: 2, name: "qa", kind: "stage", agent: "qa", status: "in progress", tokens: 5 },
    { n: 3, name: "task a", kind: "task", agent: "dev-1", status: "done", tokens: 9 },
  ] });
  writeJsonAtomic(join(dir, "attempts.json"), { schema: 1, run: "r1", tier: "standard" });
  writeJsonAtomic(join(dir, "usage.json"), { schema: 1, stages: [{ n: 1, cost: 0.5 }] });
  const s = collectSamples(root, (a) => (a === "architect" ? "strong" : undefined));
  assert.deepEqual(s, [{ run: "r1", stage: "lld", taskTier: "standard", modelTier: "strong", tokens: 300, cost: 0.5 }]);
  assert.deepEqual(collectSamples(join(root, "missing")), []);
});
