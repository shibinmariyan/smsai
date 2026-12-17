// Personal-data warnings in a handoff step (plan section 8 item 15; R5): the handoff record and its Markdown body, and the
// changed files of the step that are docs, test fixtures or handoffs. A warning never blocks; it is logged (file, line and
// kind only), kept in the ledger for the final report, and returned as a note.
import { appendEvent } from "../core/audit-log.ts";
import { git } from "../git/git.ts";
import { formatPersonalFindings, inScope, loadPersonalRules, scanPersonalFiles, type PersonalFinding } from "../gates/personal-data.ts";
import { projectLayout } from "./clearance.ts";
import type { RunLedger } from "./attempts.ts";
import type { Runtime } from "./context.ts";
import { msg, type RunnerMessage } from "./messages.ts";

/** What the final report lists: where, never what. */
export interface PersonalRecord { stage: string; attempt: string; file: string; line: number; kind: string }

export function scanStep(rt: Runtime, handoffFiles: readonly string[], changed: readonly string[]): PersonalFinding[] {
  const layout = projectLayout(rt.ctx.projectDir);
  const docsDir = layout.docs.replace(/\/+$/, "");
  const files = [...new Set([...handoffFiles, ...changed.filter((p) => inScope(p, { docsDir }))])];
  const rules = loadPersonalRules(rt.ctx.projectDir).rules;
  return scanPersonalFiles(rt.ctx.projectDir, files, { nationalIds: rules }).findings;
}

/** Record the warnings in the ledger (replacing an earlier scan of the same attempt) and the audit log; return the note. */
export function recordPersonal(rt: Runtime, ledger: RunLedger, stage: string, agent: string, attempt: string, findings: readonly PersonalFinding[]): RunnerMessage | undefined {
  ledger.personal_data = [...(ledger.personal_data ?? []).filter((r) => r.attempt !== attempt), ...findings.map((f) => ({ stage, attempt, file: f.file, line: f.line, kind: f.kind }))];
  if (findings.length === 0) return undefined;
  appendEvent(rt.smsaiDir, rt.lock, { event: "personal-data.warning", run: ledger.run, task: ledger.task, stage, agent, detail: { attempt, count: findings.length, first: `${findings[0]!.file}:${findings[0]!.line} ${findings[0]!.kind}`.slice(0, 160) } }, rt.now);
  return msg("handoff.personal-data", { count: findings.length, first: `${findings[0]!.file}:${findings[0]!.line} (${findings[0]!.kind})` });
}

/** Warnings for `smsai commit` (R5): the commit's own in-scope files (docs, fixtures, handoffs), as `file:line kind`. Never the value; never a refusal. */
export function commitPersonalWarnings(projectDir: string, sha: string): string[] {
  try {
    const names = git(projectDir, ["diff-tree", "--root", "--no-commit-id", "--name-only", "--diff-filter=ACMR", "-r", sha]).split("\n").filter(Boolean);
    const docsDir = projectLayout(projectDir).docs.replace(/\/+$/, "");
    const files = names.filter((p) => inScope(p, { docsDir }));
    const found = scanPersonalFiles(projectDir, files, { nationalIds: loadPersonalRules(projectDir).rules }).findings;
    return found.length === 0 ? [] : [`personal data (a warning; the commit was made): ${found.length} place(s)`, ...formatPersonalFindings(found).map((l) => `  ${l}`)];
  } catch {
    return []; // a warning class: an unreadable file or git failure never stops the commit
  }
}
