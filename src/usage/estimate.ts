// Token and cost estimates per stage (plan section 9, item 4). Always labelled estimates; assume no prompt caching.
// History first: the range from the median to the 90th percentile of the stage's recorded tokens at the same task
// tier (and model tier, when both sides record it). Before any history: a stated formula, marked "uncalibrated".
// A stage with neither shows "no estimate", never a guessed number.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../core/json-file.ts";
import { loadRunState } from "../core/tracker.ts";
import type { ModelPrice } from "./pricing.ts";

export interface StageSample {
  run: string;
  stage: string;
  taskTier: string;
  modelTier?: string;
  tokens: number;
  /** Estimated cost recorded with the run's usage snapshot; null when it was incomplete or unavailable. */
  cost: number | null;
}

export interface Range { low: number; high: number }
export interface StageEstimate {
  estimate: true;
  stage: string;
  basis: "history" | "uncalibrated" | "none";
  /** Number of recorded samples behind a history range. */
  samples: number;
  tokens: Range | null;
  cost: Range | null;
  note: string;
}

/** Quantile by the nearest-rank method on a sorted copy; median uses the mean of the two middle values. */
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export function percentile90(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(0.9 * s.length) - 1)]!;
}

interface SnapshotStage { n: number; cost: number | null }

/** Samples from every run folder: each finished stage row that has tokens recorded in the run's `state.json`. */
export function collectSamples(runsDir: string, modelTierOfAgent: (agent: string) => string | undefined = () => undefined): StageSample[] {
  if (!existsSync(runsDir)) return [];
  const out: StageSample[] = [];
  for (const run of readdirSync(runsDir).sort()) {
    const dir = join(runsDir, run);
    if (!existsSync(join(dir, "state.json")) || !existsSync(join(dir, "attempts.json"))) continue;
    const state = loadRunState(dir);
    const tier = (readJson(join(dir, "attempts.json")) as { tier?: string }).tier;
    if (typeof tier !== "string") continue;
    const snap = existsSync(join(dir, "usage.json")) ? ((readJson(join(dir, "usage.json")) as { stages?: SnapshotStage[] }).stages ?? []) : [];
    for (const it of state.items) {
      if (it.kind !== "stage" || it.tokens === undefined || (it.status !== "done" && it.status !== "needs fix")) continue;
      const mt = modelTierOfAgent(it.agent);
      out.push({ run, stage: it.name, taskTier: tier, ...(mt ? { modelTier: mt } : {}), tokens: it.tokens, cost: snap.find((s) => s.n === it.n)?.cost ?? null });
    }
  }
  return out;
}

export function estimateFromHistory(samples: StageSample[], q: { stage: string; taskTier: string; modelTier?: string }): StageEstimate | null {
  const same = samples.filter((s) => s.stage === q.stage && s.taskTier === q.taskTier && (q.modelTier === undefined || s.modelTier === undefined || s.modelTier === q.modelTier));
  if (same.length === 0) return null;
  const tokens = same.map((s) => s.tokens);
  const costs = same.map((s) => s.cost).filter((c): c is number => c !== null);
  return {
    estimate: true, stage: q.stage, basis: "history", samples: same.length,
    tokens: { low: median(tokens), high: percentile90(tokens) },
    // A cost range only when every sample has a cost; a partial set would understate it.
    cost: costs.length === same.length ? { low: median(costs), high: percentile90(costs) } : null,
    note: `estimate from ${same.length} recorded run(s): median to 90th percentile, no prompt caching assumed`,
  };
}

export interface StageDefaults { output_tokens: number; turns: number }

/**
 * Uncalibrated formula: input = ceil(characters / 4) tokens per turn (characters of the card, skill descriptions,
 * facts, code map and named documents; a rough rule), times the stage's default turns, plus the stage's default
 * output tokens. A single figure, so low equals high. Without per-stage defaults there is no estimate.
 */
export function estimateUncalibrated(q: { stage: string; characters: number; defaults?: StageDefaults | undefined; price?: ModelPrice | undefined }): StageEstimate {
  if (q.defaults === undefined || !(q.characters >= 0)) {
    return { estimate: true, stage: q.stage, basis: "none", samples: 0, tokens: null, cost: null, note: "no estimate: no recorded runs and no per-stage defaults in config" };
  }
  const input = Math.ceil(q.characters / 4) * q.defaults.turns;
  const output = q.defaults.output_tokens;
  const p = q.price;
  const cost = p && p.input !== null && p.output !== null ? (input * p.input + output * p.output) / 1_000_000 : null;
  return {
    estimate: true, stage: q.stage, basis: "uncalibrated", samples: 0,
    tokens: { low: input + output, high: input + output },
    cost: cost === null ? null : { low: cost, high: cost },
    note: "uncalibrated estimate: characters / 4 per turn x default turns, plus default output tokens; no prompt caching assumed",
  };
}

export function estimateStage(samples: StageSample[], q: { stage: string; taskTier: string; modelTier?: string; characters?: number; defaults?: StageDefaults | undefined; price?: ModelPrice | undefined }): StageEstimate {
  return estimateFromHistory(samples, q) ?? estimateUncalibrated({ stage: q.stage, characters: q.characters ?? NaN, defaults: q.defaults, price: q.price });
}

const rangeText = (r: Range | null, unit: string, digits: number): string => (r === null ? "no estimate" : r.low === r.high ? `${r.low.toFixed(digits)} ${unit}` : `${r.low.toFixed(digits)}-${r.high.toFixed(digits)} ${unit}`);

/** One line per stage plus a total, for the work-plan view; always labelled an estimate, a stage with none says so and is left out of the total. */
export function renderEstimateLines(tier: string, rows: readonly StageEstimate[]): string[] {
  const out = [`Estimate (not a bill; no prompt caching assumed) for the stages of tier ${tier}, from recorded runs of the same tier:`];
  for (const r of rows) out.push(`  ${r.stage}: ${rangeText(r.tokens, "tokens", 0)}${r.cost ? `, ${rangeText(r.cost, "cost", 4)}` : ""} [${r.basis}]${r.basis === "none" ? "" : ` ${r.note}`}`);
  const with_ = rows.filter((r) => r.tokens !== null);
  if (with_.length > 0) {
    const low = with_.reduce((n, r) => n + r.tokens!.low, 0);
    const high = with_.reduce((n, r) => n + r.tokens!.high, 0);
    out.push(`  total of the ${with_.length} stage(s) with an estimate: ${rangeText({ low, high }, "tokens", 0)}${with_.length < rows.length ? `; ${rows.length - with_.length} stage(s) have no estimate and are not counted` : ""}; stages this plan skips are still in the list`);
  } else out.push("  no stage has an estimate yet: there are no recorded runs of this tier");
  return out;
}
