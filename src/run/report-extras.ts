// What the final report needs from outside the run: the host's enforcement level, the mode, usage and open questions.
// Read-only: it reads the host settings, Claude Code's session records and the questions register, and changes nothing.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { logDir } from "../core/audit-log.ts";
import { projectHosts, readProjectUsage } from "../hosts/registry.ts";
import { readQuestions, QUESTIONS_FILE, VIEWS_FILE } from "../documents/index.ts";
import { readLock } from "../setup/lock.ts";
import { loadSmsaiConfig } from "../config/index.ts";
import { buildUsageReport, collectSamples, estimateStage, loadPricing, parseBudgets, renderUsageReport, type BudgetsConfig, type StageEstimate } from "../usage/index.ts";
import { loadRunState } from "../core/tracker.ts";
import type { RunLedger } from "./attempts.ts";
import { projectLayout } from "./clearance.ts";
import type { ReportExtras } from "./report.ts";

/** An estimate for each stage of this run, from the project's other recorded runs of the same tier (this run is left out). */
function collectStageEstimates(projectDir: string, ledger: RunLedger): StageEstimate[] {
  const samples = collectSamples(join(projectDir, ".smsai", "runs")).filter((x) => x.run !== ledger.run);
  return [...new Set(loadRunState(join(projectDir, ".smsai", "runs", ledger.run)).items.filter((i) => i.kind === "stage").map((i) => i.name))].map((stage) => estimateStage(samples, { stage, taskTier: ledger.tier }));
}

interface ApprovalEvent { at: string; task?: string; detail?: { subject?: string; ref?: string; hash?: string } }

/**
 * Approvals of the run and the seconds between the runner showing the view and the approval (plan section 3, "Measure it").
 * Approvals come from the audit log (plan approvals by task; the documents approved since the run started); view times from
 * `views.json` (documents) and the user's approvals file (plan, flags, assumptions). A view the runner has no time for is
 * reported as such. The plan sets no limit for "fast", so none is flagged here (open in the final report of this change).
 */
export function approvalLines(projectDir: string, ledger: RunLedger, approvalsFile?: string): string[] {
  const smsaiDir = join(projectDir, ".smsai");
  const events: ApprovalEvent[] = [];
  const dir = logDir(smsaiDir);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((n) => /^audit-\d{4}-\d{2}\.jsonl$/.test(n)).sort()) {
      for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
        if (!line.includes('"approval.record"')) continue;
        try {
          const e = JSON.parse(line) as ApprovalEvent & { event?: string };
          if (e.event === "approval.record") events.push(e);
        } catch {
          /* a damaged line is the integrity check's to report */
        }
      }
    }
  }
  const mine = events.filter((e) => (e.task !== undefined ? e.task === ledger.task : e.at >= ledger.created));
  let views: Array<{ doc: string; hash: string; at: string }> = [];
  try {
    views = (JSON.parse(readFileSync(join(smsaiDir, VIEWS_FILE), "utf8")) as { views?: typeof views }).views ?? [];
  } catch {
    /* no views file */
  }
  let shown: Array<{ subject: string; ref: string; sha256: string; at: string }> = [];
  try {
    if (approvalsFile) shown = (JSON.parse(readFileSync(approvalsFile, "utf8")) as { shown?: typeof shown }).shown ?? [];
  } catch {
    /* no approvals file */
  }
  const out = mine.map((e) => {
    const d = e.detail ?? {};
    const subject = d.subject ?? "?";
    const ref = d.ref ?? "?";
    const prefix = d.hash ?? "";
    const before = (t: string): boolean => t <= e.at;
    const times = (subject.startsWith("document")
      ? views.filter((v) => v.doc === ref && v.hash.startsWith(prefix) && before(v.at)).map((v) => v.at)
      : shown.filter((v) => v.subject === subject && v.ref === ref && v.sha256.startsWith(prefix) && before(v.at)).map((v) => v.at)
    ).sort();
    const first = times[0];
    const secs = first ? Math.max(0, Math.round((Date.parse(e.at) - Date.parse(first)) / 1000)) : null;
    return `${subject} ${ref}: approved at ${e.at}, ${secs === null ? "no recorded view time" : `${secs} s after the view was first shown`}`;
  });
  return [`${out.length} approval(s) recorded`, ...out];
}

export function collectReportExtras(projectDir: string, ledger: RunLedger, now: Date, approvalsFile?: string, effectiveBudgets?: () => BudgetsConfig): ReportExtras {
  const layout = projectLayout(projectDir);

  // Enforcement level: the same check `smsai doctor` runs for the host.
  // One line per host the project is set up for.
  let enforcement: ReportExtras["enforcement"];
  try {
    const lock = readLock(projectDir);
    const { hosts, unknown } = projectHosts(projectDir, lock);
    enforcement = [
      ...hosts.map((h) => {
        try {
          const r = h.checkSettings(projectDir, lock);
          return { host: h.id, level: r.level, note: r.findings.filter((f) => f.severity === "stop").slice(0, 3).map((f) => f.message).join("; ") };
        } catch (e) {
          return { host: h.id, level: "unknown" as const, note: (e as Error).message.split("\n")[0] ?? "" };
        }
      }),
      ...unknown.map((id) => ({ host: id, level: "unknown" as const, note: "this SMSAI does not know the host" })),
    ];
  } catch (e) {
    enforcement = [{ host: "(hosts)", level: "unknown", note: (e as Error).message.split("\n")[0] ?? "" }];
  }

  // Usage (plan section 9 items 4 and 5): the per-stage usage report from the host's own records, with the stage estimates
  // beside the observed figures. The estimates come from the other recorded runs of the same tier, not from this one.
  let usage: string[];
  try {
    const runDir = join(projectDir, ".smsai", "runs", ledger.run);
    const cfgPath = join(projectDir, ".smsai", "smsai.json");
    let budgets: BudgetsConfig = {};
    try {
      budgets = effectiveBudgets ? effectiveBudgets() : parseBudgets(existsSync(cfgPath) ? loadSmsaiConfig(cfgPath).budgets : undefined);
    } catch {
      /* a budget that does not parse stopped the run already; the report still shows usage */
    }
    const estimates: Record<string, StageEstimate> = {};
    for (const s of collectStageEstimates(projectDir, ledger)) estimates[s.stage] = s;
    const report = buildUsageReport({ runDir, records: readProjectUsage(projectDir), pricing: loadPricing(), budgets, now, estimates });
    usage = report.available ? renderUsageReport(report).slice(1).map((l) => l.replace(/^ {2}/, "")) : [`not available on this host: ${report.reason ?? "no records"}`];
  } catch (e) {
    usage = [`not available on this host: ${(e as Error).message.split("\n")[0]}`];
  }

  // Open questions that are still open.
  let questions: string[] = [];
  try {
    questions = readQuestions(join(projectDir, layout.docs, QUESTIONS_FILE)).filter((q) => q.status === "open").map((q) => `${q.id} (${q.priority}): ${q.text}`);
  } catch {
    /* no register */
  }
  let approvals: string[] = [];
  try {
    approvals = approvalLines(projectDir, ledger, approvalsFile);
  } catch (e) {
    approvals = [`not available: ${(e as Error).message.split("\n")[0]}`];
  }
  return { mode: layout.mode, enforcement, usage, openQuestions: questions, approvals };
}
