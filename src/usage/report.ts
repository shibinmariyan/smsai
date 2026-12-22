// The usage report of one run: tokens and an estimated cost per stage, the budget check, and the overshoot.
// Stage rows are attributed by time (a row's start to its finish) from the host's own records; where the host has
// none the report says "not available" and never estimates silently (plan section 9, items 1, 2 and 5).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadRunState, type WorkItem } from "../core/tracker.ts";
import { writeJsonAtomic } from "../core/json-file.ts";
import { loadLedger, type RunLedger } from "../run/attempts.ts";
import { attributeUsage, sumTokens, type Tokens, type UsageReadResult, type UsageRequest } from "./claude-code.ts";
import { checkBudgets, type BudgetReport, type BudgetsConfig, type ObservedUsage, type RunCounts } from "./budgets.ts";
import { estimateCost, type CostEstimate, type PricingTable } from "./pricing.ts";
import type { StageEstimate } from "./estimate.ts";

export interface StageUsageRow {
  n: number;
  name: string;
  agent: string;
  status: string;
  /** Tokens the runner recorded for the row from the handoff (a single total), if any. */
  recordedTokens: number | null;
  requests: number;
  tokens: Tokens;
  /** Largest context any one request reached (input + cache read + cache write), where the host reports it. */
  largestContext: number | null;
  cost: CostEstimate;
  estimate?: StageEstimate;
}

export interface UsageReport {
  run: string;
  tier: string;
  available: boolean;
  /** Why usage is not available. */
  reason?: string;
  rows: StageUsageRow[];
  total?: { requests: number; tokens: Tokens; cost: CostEstimate };
  /** Requests in the run's window that fall in no stage row (the Lead's own turns, between stages). */
  outsideStages?: { requests: number; tokens: Tokens };
  untimedRequests?: number;
  budget: BudgetReport;
  problems: string[];
}

const ZERO: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Counts the runner can make itself (the fallback limits): from the run's attempts, routes and state. */
export function runCounts(ledger: RunLedger, items: WorkItem[], now: Date): RunCounts {
  const agentStarts: Record<string, number> = {};
  for (const a of ledger.attempts) agentStarts[a.stage] = (agentStarts[a.stage] ?? 0) + 1;
  const fixRounds: Record<string, number> = {};
  for (const r of ledger.routes) fixRounds[`${r.review}:${r.finding}`] = (fixRounds[`${r.review}:${r.finding}`] ?? 0) + 1;
  const minutes: Record<string, number> = {};
  for (const it of items) {
    if (it.status !== "in progress" || it.started === undefined) continue;
    minutes[it.name] = Math.max(minutes[it.name] ?? 0, (now.getTime() - Date.parse(it.started)) / 60000);
  }
  return { agentStarts, fixRounds, minutes };
}

const ctx = (r: UsageRequest): number | null => {
  const t = r.tokens;
  return t.input === null || t.cacheRead === null || t.cacheWrite === null ? null : t.input + t.cacheRead + t.cacheWrite;
};

export function buildUsageReport(o: { runDir: string; records: UsageReadResult; pricing: PricingTable; budgets: BudgetsConfig; now?: Date; estimates?: Record<string, StageEstimate> }): UsageReport {
  const now = o.now ?? new Date();
  const state = loadRunState(o.runDir);
  const ledger = loadLedger(o.runDir);
  const counts = runCounts(ledger, state.items, now);
  const base = { run: ledger.run, tier: ledger.tier, problems: o.records.available ? o.records.problems.map((p) => `${p.kind}: ${p.file}`) : [] };
  if (!o.records.available) {
    return { ...base, available: false, reason: o.records.reason, rows: [], budget: checkBudgets(o.budgets, null, counts, ledger.run) };
  }
  const started = state.items.filter((i) => i.started !== undefined);
  const windows = [{ id: "run", start: ledger.created, end: now.toISOString() }, ...started.map((i) => ({ id: String(i.n), start: i.started!, end: i.finished ?? now.toISOString() }))];
  const a = attributeUsage(o.records, windows);
  if ("available" in a) return { ...base, available: false, reason: a.reason, rows: [], budget: checkBudgets(o.budgets, null, counts, ledger.run) };
  const reqs: UsageRequest[] = o.records.sessions.flatMap((s) => [...(s.main ? [s.main] : []), ...s.subAgents].flatMap((x) => x.requests));
  const rows: StageUsageRow[] = state.items.map((it) => {
    const w = a.windows.find((x) => x.id === String(it.n));
    const inWin = it.started === undefined ? [] : reqs.filter((r) => r.timestamp !== null && Date.parse(r.timestamp) >= Date.parse(it.started!) && Date.parse(r.timestamp) <= Date.parse(it.finished ?? now.toISOString()));
    const ctxs = inWin.map(ctx);
    return {
      n: it.n, name: it.name, agent: it.agent, status: it.status, recordedTokens: it.tokens ?? null,
      requests: w?.requestCount ?? 0, tokens: w?.tokens ?? ZERO,
      largestContext: inWin.length === 0 || ctxs.some((c) => c === null) ? null : Math.max(...(ctxs as number[])),
      cost: estimateCost(w?.byModel ?? {}, o.pricing),
      ...(o.estimates?.[it.name] ? { estimate: o.estimates[it.name]! } : {}),
    };
  });
  const run = a.windows.find((x) => x.id === "run")!;
  const stageReq = rows.reduce((s, r) => s + r.requests, 0);
  const stageTok = sumTokens(rows.map((r) => r.tokens));
  const sub = (x: Tokens, y: Tokens): Tokens => ({ input: x.input === null || y.input === null ? null : x.input - y.input, output: x.output === null || y.output === null ? null : x.output - y.output, cacheRead: x.cacheRead === null || y.cacheRead === null ? null : x.cacheRead - y.cacheRead, cacheWrite: x.cacheWrite === null || y.cacheWrite === null ? null : x.cacheWrite - y.cacheWrite });
  const stages: Record<string, Tokens> = {};
  const agents: Record<string, Tokens> = {};
  for (const r of rows) {
    stages[r.name] = sumTokens([stages[r.name] ?? ZERO, r.tokens]);
    agents[r.agent] = sumTokens([agents[r.agent] ?? ZERO, r.tokens]);
  }
  const observed: ObservedUsage = { run: run.tokens, stages, agents };
  return {
    ...base, available: true, rows,
    total: { requests: run.requestCount, tokens: run.tokens, cost: estimateCost(run.byModel, o.pricing) },
    outsideStages: { requests: run.requestCount - stageReq, tokens: sub(run.tokens, stageTok) },
    untimedRequests: a.untimed.requestCount,
    budget: checkBudgets(o.budgets, observed, counts, ledger.run),
  };
}

/**
 * Keep the run's per-stage figures in `<run>/usage.json` so later estimates can use the cost, not only the tokens
 * (the host's records may be cleaned up). Rewritten each time; derived data, not an authority.
 */
export function writeUsageSnapshot(runDir: string, report: UsageReport): void {
  if (!report.available) return;
  writeJsonAtomic(join(runDir, "usage.json"), {
    schema: 1, run: report.run, tier: report.tier, label: "estimate", currency: report.total?.cost.currency ?? null,
    stages: report.rows.map((r) => ({ n: r.n, name: r.name, agent: r.agent, requests: r.requests, tokens: r.tokens, largest_context: r.largestContext, cost: r.cost.complete ? r.cost.total : null })),
  });
}

export const hasRun = (runDir: string): boolean => existsSync(join(runDir, "state.json")) && existsSync(join(runDir, "attempts.json"));

const n = (v: number | null): string => (v === null ? "unknown" : String(v));
const money = (c: CostEstimate): string => (c.total === null ? "not available" : `${c.total.toFixed(4)} ${c.currency}${c.complete ? "" : " (incomplete)"}`);

/** Human lines of the report; every cost is labelled an estimate, every cap a soft cap. */
export function renderUsageReport(r: UsageReport): string[] {
  const out = [`usage of run ${r.run} (tier ${r.tier})`];
  if (!r.available) out.push(`usage: not available: ${r.reason ?? "no records"}`);
  else {
    for (const row of r.rows) {
      if (row.requests === 0 && row.recordedTokens === null) continue;
      const t = row.tokens;
      out.push(`  ${row.n}. ${row.name} (${row.agent}, ${row.status}): ${row.requests} request(s), input ${n(t.input)}, output ${n(t.output)}, cache read ${n(t.cacheRead)}, cache write ${n(t.cacheWrite)}; largest context ${n(row.largestContext)}; estimated cost ${money(row.cost)}${row.estimate ? `; planned ${row.estimate.tokens ? `${row.estimate.tokens.low}-${row.estimate.tokens.high} tokens` : "no estimate"} (${row.estimate.basis})` : ""}`);
    }
    const t = r.total!;
    out.push(`  total: ${t.requests} request(s), input ${n(t.tokens.input)}, output ${n(t.tokens.output)}, cache read ${n(t.tokens.cacheRead)}, cache write ${n(t.tokens.cacheWrite)}; estimated cost (an estimate, never a bill) ${money(t.cost)}`);
    if (r.outsideStages && r.outsideStages.requests > 0) out.push(`  ${r.outsideStages.requests} request(s) fell outside every stage row (the Lead's turns between stages)`);
    if (r.untimedRequests) out.push(`  ${r.untimedRequests} request(s) had no timestamp and are not counted`);
    if (t.cost.usesUnverifiedPrices) out.push("  some prices used are not verified");
  }
  for (const l of r.budget.lines) out.push(`  budget: ${l}`);
  if (r.budget.decision !== "ok") out.push(`  budget decision: ${r.budget.decision} (the run stays resumable; the user decides)`);
  for (const p of r.problems) out.push(`  note: ${p}`);
  return out;
}
