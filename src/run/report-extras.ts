// What the final report needs from outside the run: the host's enforcement level, the mode, usage and open questions.
// Read-only: it reads the host settings, Claude Code's session records and the questions register, and changes nothing.
import { join } from "node:path";
import { checkClaudeCodeSettings } from "../hosts/claude-code/settings-check.ts";
import { readQuestions, QUESTIONS_FILE } from "../documents/index.ts";
import { readLock } from "../setup/lock.ts";
import { attributeUsage, estimateCost, loadPricing, readClaudeCodeUsage, type Tokens } from "../usage/index.ts";
import type { RunLedger } from "./attempts.ts";
import { projectLayout } from "./clearance.ts";
import type { ReportExtras } from "./report.ts";

const num = (n: number | null): string => (n === null ? "unknown" : String(n));
const tok = (t: Tokens): string => `input ${num(t.input)}, output ${num(t.output)}, cache read ${num(t.cacheRead)}, cache write ${num(t.cacheWrite)}`;

export function collectReportExtras(projectDir: string, ledger: RunLedger, now: Date): ReportExtras {
  const layout = projectLayout(projectDir);

  // Enforcement level: the same check `smsai doctor` runs for the host.
  let enforcement: ReportExtras["enforcement"] = { host: "claude-code", level: "unknown", note: "the host settings could not be checked" };
  try {
    const lock = readLock(projectDir);
    const generatedAllow = lock?.entries.filter((e) => e.path.join(".") === "permissions.allow").map((e) => e.value as string);
    const userAllowAtSetup = lock?.jsonFiles.flatMap((j) => j.userAllow ?? []) ?? [];
    const r = checkClaudeCodeSettings({ projectDir, ...(generatedAllow ? { generatedAllow } : {}), userAllowAtSetup });
    enforcement = { host: "claude-code", level: r.level, note: r.findings.filter((f) => f.severity === "stop").slice(0, 3).map((f) => f.message).join("; ") };
  } catch (e) {
    enforcement = { host: "claude-code", level: "unknown", note: (e as Error).message.split("\n")[0] ?? "" };
  }

  // Usage: Claude Code's own records, attributed to the run's time window.
  let usage: string[];
  try {
    const records = readClaudeCodeUsage(projectDir);
    if (!records.available) usage = [`not available on this host: ${records.reason}`];
    else {
      const a = attributeUsage(records, [{ id: ledger.run, start: ledger.created, end: now.toISOString() }]);
      if ("available" in a) usage = [`not available on this host: ${a.reason}`];
      else {
        const w = a.windows[0]!;
        const cost = estimateCost(w.byModel, loadPricing());
        usage = [
          `${w.requestCount} request(s) in the run's time window: ${tok(w.tokens)}`,
          `estimated cost (an estimate, never a bill${cost.complete ? "" : "; incomplete"}): ${cost.total === null ? "not available" : `${cost.total} ${cost.currency}`}`,
          ...(a.untimed.requestCount > 0 ? [`${a.untimed.requestCount} request(s) had no timestamp and are not counted`] : []),
        ];
      }
    }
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
  return { mode: layout.mode, enforcement, usage, openQuestions: questions };
}
