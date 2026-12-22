// Budget checks by the runner (plan section 9, items 3 and R7): after each accepted step and before an attempt is issued.
// Soft caps: the check runs when the runner has control, so a step can overshoot. The numbers come from `src/usage`;
// this file only decides what the runner does with them: write the audit events, and stop the run on a pause.
import { appendEvent } from "../core/audit-log.ts";
import { loadRunState } from "../core/tracker.ts";
import { BudgetConfigError, buildUsageReport, checkBudgets, loadPricing, runCounts, type BudgetReport } from "../usage/index.ts";
import { loadLedger } from "./attempts.ts";
import type { Runtime } from "./context.ts";
import { msg, type RunnerMessage } from "./messages.ts";

export interface BudgetNote {
  decision: "warn" | "pause";
  lines: string[];
  message: RunnerMessage;
}

/**
 * Check the run's budgets. `pendingStart` names a stage whose attempt is about to be issued: the counted fallback limits
 * include that start. Returns null when nothing is configured, or everything is within its limits.
 */
export function checkRunBudgets(rt: Runtime, run: string, runDir: string, pendingStart?: string): BudgetNote | null {
  const ctx = rt.ctx;
  if (!ctx.budgets) return null;
  let report: BudgetReport;
  try {
    const budgets = ctx.budgets();
    if (Object.keys(budgets).length === 0) return null;
    const records = ctx.usageRecords ? ctx.usageRecords() : { available: false as const, reason: "the host's usage records are not read here" };
    report = buildUsageReport({ runDir, records, pricing: loadPricing(), budgets, now: rt.now }).budget;
    if (report.mode === "fallback" && pendingStart !== undefined) {
      const counts = runCounts(loadLedger(runDir), loadRunState(runDir).items, rt.now);
      counts.agentStarts[pendingStart] = (counts.agentStarts[pendingStart] ?? 0) + 1;
      report = checkBudgets(budgets, null, counts, run);
    }
  } catch (e) {
    if (!(e instanceof BudgetConfigError)) throw e;
    // A budget the runner cannot read is not "no budget": it stops, and `smsai doctor` names the field.
    const lines = [`the budgets in .smsai/smsai.json are not valid: ${e.message}`];
    appendEvent(rt.smsaiDir, rt.lock, { event: "budget.pause", run, detail: { reason: "invalid budgets config" } }, rt.now);
    return { decision: "pause", lines, message: msg("run.paused.budget", { run, lines: lines.join("; ") }) };
  }
  for (const ev of report.events) appendEvent(rt.smsaiDir, rt.lock, ev, rt.now);
  if (report.decision === "ok") return null;
  const lines = report.lines;
  return report.decision === "pause"
    ? { decision: "pause", lines, message: msg("run.paused.budget", { run, lines: lines.join("; ") }) }
    : { decision: "warn", lines, message: msg("run.budget-warning", { run, lines: lines.join("; ") }) };
}
