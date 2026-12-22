// `smsai usage`: the host's records (as before), `usage report --run <id>` (per stage, budgets, overshoot),
// `usage estimate --tier <tier>` (per-stage estimate from recorded runs). Replaces the handler in misc.ts.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadSmsaiConfig } from "../config/index.ts";
import { appendEvent } from "../core/audit-log.ts";
import { withLock } from "../core/lock.ts";
import { readProjectUsage } from "../hosts/registry.ts";
import { BudgetConfigError, buildUsageReport, collectSamples, estimateCost, estimateStage, hasRun, loadPricing, parseBudgets, renderUsageReport, sumTokens, tokensByModel, writeUsageSnapshot, type StageEstimate, type UsageRequest } from "../usage/index.ts";
import { effectiveBudgets, loadTeam, parse, projectDirOf, UsageError, type Handler, type Io } from "./common.ts";

const OPTS = { session: { type: "string" }, "records-root": { type: "string" }, run: { type: "string" }, tier: { type: "string" }, export: { type: "boolean" }, write: { type: "boolean" } } as const;

function budgets(io: Io, project: string) {
  try {
    return effectiveBudgets(io, project);
  } catch (e) {
    if (e instanceof BudgetConfigError) throw new UsageError(e.message);
    throw e;
  }
}

const fmtRange = (e: StageEstimate): string => (e.tokens === null ? "no estimate" : e.tokens.low === e.tokens.high ? `${Math.round(e.tokens.low)} tokens` : `${Math.round(e.tokens.low)}-${Math.round(e.tokens.high)} tokens`);

/** Per-stage estimates for a task tier from the project's recorded runs (shared by `usage estimate` and the plan view). Null for an unknown tier. */
export function tierEstimates(project: string, tier: string, excludeRun?: string): StageEstimate[] | null {
  const team = loadTeam(project);
  const def = (team.tiers.tiers as Record<string, { stages: string[] } | undefined>)[tier];
  if (!def) return null;
  const agentOf = (id: string) => team.agents.agents.find((a) => a.id === id);
  const stageAgent = (stage: string) => team.stages.stages.find((s) => s.id === stage)?.agent;
  const samples = collectSamples(join(project, ".smsai", "runs"), (a) => agentOf(a)?.model_tier).filter((x) => x.run !== excludeRun);
  return def.stages.map((stage) => {
    const mt = agentOf(stageAgent(stage) ?? "")?.model_tier;
    return estimateStage(samples, { stage, taskTier: tier, ...(mt ? { modelTier: mt } : {}) });
  });
}

export const usageCmd: Handler = (args, io) => {
  const { values, positionals } = parse(args, OPTS);
  const project = projectDirOf(values);
  const sub = positionals[0];
  const readOpts = { ...(values.session ? { sessionId: values.session } : {}), ...(values["records-root"] ? { recordsRoot: values["records-root"] } : {}) };

  if (sub === "report") {
    if (!values.run) throw new UsageError("usage: smsai usage report --run <id> [--records-root <dir>] [--export] [--write] [--json]");
    const runDir = join(project, ".smsai", "runs", values.run);
    if (!hasRun(runDir)) throw new UsageError(`no run "${values.run}" in ${join(project, ".smsai", "runs")}`);
    const report = buildUsageReport({ runDir, records: readProjectUsage(project, readOpts), pricing: loadPricing(), budgets: budgets(io, project) });
    if (values.write) {
      writeUsageSnapshot(runDir, report);
      if (report.budget.events.length > 0) {
        const dir = join(project, ".smsai");
        withLock(dir, { command: "smsai usage report" }, (lock) => {
          for (const ev of report.budget.events) appendEvent(dir, lock, ev);
        });
      }
    }
    if (values.export) for (const r of report.rows) io.out(JSON.stringify({ run: report.run, tier: report.tier, ...r, estimate_label: "estimate" }));
    else if (values.json) io.out(JSON.stringify(report, null, 2));
    else for (const l of renderUsageReport(report)) io.out(l);
    return report.budget.decision === "pause" ? 1 : 0;
  }

  if (sub === "estimate") {
    if (!values.tier) throw new UsageError("usage: smsai usage estimate --tier <tier> [--json]");
    const rows = tierEstimates(project, values.tier);
    if (!rows) throw new UsageError(`unknown tier "${values.tier}"`);
    if (values.json) io.out(JSON.stringify({ label: "estimate", tier: values.tier, stages: rows }, null, 2));
    else {
      io.out(`estimate (not a bill) for tier ${values.tier}, from recorded runs only:`);
      for (const r of rows) io.out(`  ${r.stage}: ${fmtRange(r)}${r.cost ? `, ${r.cost.low.toFixed(4)}-${r.cost.high.toFixed(4)} cost` : ""} [${r.basis}] ${r.basis === "none" ? "" : r.note}`.trimEnd());
    }
    return 0;
  }

  if (sub !== undefined) throw new UsageError("usage: smsai usage [--session <id>] | usage report --run <id> | usage estimate --tier <tier>");

  // Plain `usage`: the host's session records, unchanged behaviour.
  const r = readProjectUsage(project, readOpts);
  if (!r.available) {
    io.out(values.json ? JSON.stringify(r, null, 2) : `usage: not available: ${r.reason}`);
    return 0;
  }
  const reqs: UsageRequest[] = r.sessions.flatMap((s) => [...(s.main ? [s.main] : []), ...s.subAgents].flatMap((a) => a.requests));
  const cost = estimateCost(tokensByModel(reqs), loadPricing());
  if (values.json) {
    io.out(JSON.stringify({ ...r, cost }, null, 2));
    return 0;
  }
  const show = (t: { input: number | null; output: number | null }): string => `input ${t.input ?? "unknown"}, output ${t.output ?? "unknown"}`;
  for (const s of r.sessions) {
    io.out(`session ${s.sessionId}: ${show(s.tokens)}`);
    for (const a of s.subAgents) io.out(`  sub-agent ${a.agentId}: ${show(a.tokens)}`);
  }
  io.out(`total: ${show(sumTokens(r.sessions.map((s) => s.tokens)))}`);
  io.out(`cost (estimate only${cost.complete ? "" : ", incomplete"}): ${cost.total === null ? "not available" : `${cost.total} ${cost.currency}`}`);
  for (const p of r.problems) io.out(`  note: ${p.kind}: ${p.file}`);
  return 0;
};
