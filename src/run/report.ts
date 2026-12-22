// The final report (plan section 1 item 8, section 2 "Kept after the run", section 9 item 7): written by the runner, from
// the run's own records, when a task is accepted or aborted. The run folder is removed afterwards; the report and the
// audit log stay. Nothing in it is taken from an agent's say-so except what a handoff record states, and it says so.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { isPreExisting, readBaseline } from "../gates/baseline.ts";
import { writeFileAtomic } from "../core/json-file.ts";
import { renderTracker, type RunState } from "../core/tracker.ts";
import type { RunLedger } from "./attempts.ts";
import type { ControlRecord } from "./handoff.ts";
import type { Task } from "./tasks.ts";

export interface ReportExtras {
  mode: "committed" | "local";
  /** One entry per host the project is set up for. */
  enforcement: Array<{ host: string; level: "enforced" | "partly enforced" | "not enforced" | "unknown"; note: string }>;
  /** Lines already formatted: tokens and an estimated cost, or "not available on this host: <why>". */
  usage: string[];
  /** Still-open entries of the questions register. */
  openQuestions: string[];
  /** Approvals of the run and the seconds from view to approval (plan section 3, "Measure it"). */
  approvals?: string[];
}

export type ReportOutcome = "accepted" | "aborted";

export const reportRel = (run: string): string => `.smsai/reports/${run}.md`;

function readHandoff(runDir: string, rel: string | undefined): ControlRecord | null {
  if (!rel) return null;
  try {
    return JSON.parse(readFileSync(join(runDir, rel), "utf8")) as ControlRecord;
  } catch {
    return null;
  }
}

interface CheckLine { id: string; argv: string; exit: string }
function readChecks(runDir: string): CheckLine[] {
  const dir = join(runDir, "checks");
  if (!existsSync(dir)) return [];
  const out: CheckLine[] = [];
  for (const f of readDirSafe(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as { id: string; argv: string[]; exitCode: number; timedOut?: boolean; spawnError?: string | null };
      const pre = !r.spawnError && !r.timedOut && r.exitCode !== 0 && isPreExisting(runDir, r.argv);
      out.push({ id: r.id, argv: r.argv.join(" "), exit: `${r.spawnError ? "could not start" : r.timedOut ? "timed out" : `exit ${r.exitCode}`}${pre ? " (pre-existing: also failed on the base commit)" : ""}` });
    } catch {
      out.push({ id: f.replace(/\.json$/, ""), argv: "(unreadable record)", exit: "unknown" });
    }
  }
  return out;
}
function readDirSafe(d: string): string[] {
  try {
    return readdirSync(d).sort();
  } catch {
    return [];
  }
}

const bullets = (list: string[], none: string): string[] => (list.length > 0 ? list.map((l) => `- ${l}`) : [none]);

export interface ReportInput {
  runDir: string;
  state: RunState;
  ledger: RunLedger;
  task: Task;
  outcome: ReportOutcome;
  at: Date;
  extras: ReportExtras;
}

export function renderReport(i: ReportInput): string {
  const { ledger, state, task, extras } = i;
  const records = ledger.attempts.map((a) => ({ a, rec: readHandoff(i.runDir, a.handoff) })).filter((x): x is { a: typeof x.a; rec: ControlRecord } => x.rec !== null);
  const commit = ledger.clearance?.commit;
  const trivial = ledger.tier === "trivial";

  // The first lines carry what the reader must not miss (plan: trivial K3, local-only mode, instructed host).
  const first: string[] = [];
  if (trivial) first.push("trivial: no security review, no QA clearance");
  if (extras.mode === "local") first.push("local-only: setup not reviewed by the team");
  for (const e of extras.enforcement) {
    if (e.level === "enforced") continue;
    first.push(`${e.host}: ${e.level === "unknown" ? "enforcement could not be checked"
      : e.level === "partly enforced" ? "partly enforced: the host's rules decide which tool calls run, but it has no sandbox, so an allowed command (tests, the runner) runs with your rights"
      : "controls are instructions only on this host (not enforced)"}`);
  }

  const changed = new Map<string, string[]>();
  for (const { a, rec } of records) for (const p of rec.changed_paths) (changed.get(p) ?? changed.set(p, []).get(p)!).push(a.stage);
  const verdicts = records.filter((r) => r.rec.outcome === "pass" || r.rec.outcome === "fail").map(({ a, rec }) =>
    `${a.stage} (${a.agent}, attempt ${a.id}): ${rec.outcome}${rec.findings.length ? `; findings ${rec.findings.map((f) => `${f.id}${f.owner ? ` -> ${f.owner}` : ""}`).join(", ")}` : ""}${rec.check_runs.length ? `; check runs ${rec.check_runs.join(", ")}` : ""}`);
  const gates = ledger.clearance?.kind === "runner-gates" ? ledger.clearance.gates : undefined;
  if (gates) {
    verdicts.push(`runner gates (trivial tier, tree ${ledger.clearance!.tree_hash.slice(0, 12)}): passed ${gates.passed.join(", ")}${gates.absent.length ? `; no confirmed command, so not run: ${gates.absent.join(", ")}` : ""}`);
  } else if (ledger.clearance && !ledger.clearance.voided) {
    verdicts.push(`QA clearance for tree ${ledger.clearance.tree_hash.slice(0, 12)} (${ledger.clearance.files} file(s))`);
  } else if (ledger.clearance?.voided) {
    verdicts.push(`clearance voided: ${ledger.clearance.voided.reason}`);
  }
  const skipped = [
    ...state.items.filter((x) => x.status === "skipped").map((x) => `${x.name} waived: ${x.reason ?? "no reason recorded"}`),
    ...ledger.omitted.map((o) => `${o.stage} not planned: ${o.reason}`),
    ...(i.outcome === "aborted" ? state.items.filter((x) => x.status !== "done" && x.status !== "skipped").map((x) => `${x.name} not finished (${x.status}${x.reason ? `: ${x.reason}` : ""}): the task was aborted`) : []),
  ];
  const risks = [
    ...(trivial ? ["the change was not reviewed for security and not cleared by QA (trivial tier)"] : []),
    ...(i.outcome === "accepted" && !commit ? ["accepted with no commit recorded by the runner"] : []),
    ...(commit ? ['the PR description leaves "Tested locally" unticked for the user'] : []),
    ...records.filter((r) => r.rec.outcome === "pass" && r.rec.findings.length > 0).flatMap(({ a, rec }) => rec.findings.map((f) => `${a.stage} passed with finding ${f.id}: ${f.summary}`)),
    ...records.filter((r) => r.rec.outcome === "done" && r.a.stage === "implementation" && r.rec.check_runs.length === 0).map(({ a }) => `${a.stage} (${a.agent}, attempt ${a.id}) cited no check run: anything it says about tests passing is reported, not observed`),
    ...records.flatMap(({ a, rec }) => rec.blockers.map((b) => `${a.stage} reported a blocker: ${b.summary}`)),
    ...records.filter((r) => r.rec.injection_flags.length > 0).map(({ a, rec }) => `${a.stage} flagged ${rec.injection_flags.length} possible injection(s) (shown to the user before acceptance)`),
    ...state.items.filter((x) => x.status === "blocked").map((x) => `${x.name} is blocked: ${x.reason ?? ""}`),
    ...extras.openQuestions.map((q) => `open question ${q}`),
    ...(ledger.personal_data ?? []).map((r) => `personal data warning (${r.kind}) at ${r.file}:${r.line} (${r.stage}, attempt ${r.attempt}); the value is not shown`),
  ];
  const checks = readChecks(i.runDir);
  const base = readBaseline(i.runDir);
  const baseline = !base ? ["not recorded for this run"] : base.status === "no suite" ? ["not runnable: the project has no suite on record; nothing is reported as passed"] : [
    `\`${base.argv.join(" ")}\` on the base commit: ${base.status === "not runnable" ? `not runnable${base.note ? ` (${base.note})` : ""}` : base.status === "failed" ? `failed (exit ${base.exitCode}); the same failure later is pre-existing, not new` : base.status}`,
  ];
  const tokens = state.items.reduce((n, x) => n + (x.tokens ?? 0), 0);

  return [
    ...(first.length ? [...first, ""] : []),
    `# Final report: ${ledger.run} (${task.id})`,
    "",
    `- Outcome: ${i.outcome}${i.outcome === "aborted" ? " (the agents' changes, the task branch and any commit were left in place)" : ""} at ${i.at.toISOString()}`,
    `- Request: ${task.request.split("\n")[0]}`,
    `- Tier: ${ledger.tier}; plan hash ${ledger.plan_hash.slice(0, 12)}`,
    `- Task branch: ${ledger.branch ? `${ledger.branch.name} (from ${ledger.branch.base}${ledger.branch.created ? "" : "; the run started on it"})` : "not recorded"}`,
    `- Commit: ${commit ? `${commit.sha} on ${commit.branch}; nothing is pushed` : "none"}`,
    "",
    "## What changed",
    ...bullets([...changed].map(([p, stages]) => `${p} (${[...new Set(stages)].join(", ")})`), "no changed paths were reported in accepted handoffs"),
    "",
    "## Documents written",
    ...bullets(ledger.produced.map((d) => `${d.kind}: ${d.path} (${d.stage})`), "none"),
    "",
    "## Verdicts",
    ...bullets(verdicts, "no review ran"),
    "",
    "## User skills",
    ...bullets(
      [
        ...(ledger.user_skills ?? []).filter((u) => u.status === "ok").map((u) => `${u.name} loaded for ${u.roles.join(", ")}`),
        ...(ledger.user_skills ?? []).filter((u) => u.status !== "ok").map((u) => `${u.name} not loaded: ${u.status === "changed" ? "its files changed since it was added (hash differs from smsai.json)" : u.status === "incompatible" ? `it needs SMSAI ${u.requires ?? "(unreadable range)"}, which this is not (requires_smsai)` : "its files are missing"}`),
      ],
      "no user skills were added",
    ),
    "",
    "## Rules and policies not loaded (requires_smsai)",
    ...bullets(
      (ledger.incompatible ?? []).filter((i) => i.kind !== "skill").map((i) => `${i.kind === "policy" ? `${i.name} policy file` : `${i.kind} ${i.name}`} (${i.file}) needs SMSAI ${i.requires}: ${i.kind === "policy" ? "its allow entries were not loaded; its deny entries still applied" : "not loaded"}`),
      "none",
    ),
    "",
    "## Skipped and why",
    ...bullets(skipped, "nothing was skipped"),
    "",
    "## Open risks",
    ...bullets(risks, "none recorded"),
    "",
    "## Settings to add",
    "- none recorded: the runner has no record of new settings; check the IMPL documents and the environment template",
    "",
    "## Enforcement level of the host",
    ...extras.enforcement.map((e) => `- ${e.host}: ${e.level}${e.note ? ` (${e.note})` : ""}`),
    `- mode: ${extras.mode}`,
    "",
    "## Approvals",
    ...bullets(extras.approvals ?? [], "not recorded"),
    "",
    "## Usage",
    ...bullets(extras.usage, "not available on this host"),
    ...(tokens > 0 ? [`- tokens recorded by the tracker: ${tokens}`] : []),
    "",
    "## Baseline suite (run at run start, on the base commit)",
    ...bullets(baseline, "not recorded"),
    "",
    "## Observed check runs",
    "Only `smsai check` runs are observed evidence; anything else an agent says it ran is reported, not observed.",
    ...bullets(checks.map((c) => `${c.id}: \`${c.argv}\` -> ${c.exit}`), "none"),
    "",
    "## Final tracker",
    "",
    renderTracker(state).trimEnd(),
    "",
  ].join("\n");
}

/** Write `.smsai/reports/<run>.md` (replacing an earlier write of the same run) and return its project-relative path. */
export function writeFinalReport(projectDir: string, i: ReportInput): string {
  const rel = reportRel(i.ledger.run);
  const file = join(projectDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic(file, renderReport(i));
  return rel;
}

/** Remove one run folder: only a real folder directly under `<smsai>/runs/`, never a link, never anything else. */
export function removeRunFolder(smsaiDir: string, runDir: string): boolean {
  if (!existsSync(runDir)) return false;
  if (lstatSync(runDir).isSymbolicLink() || !lstatSync(runDir).isDirectory()) return false;
  const runsRoot = join(realpathSync(smsaiDir), "runs");
  const real = realpathSync(runDir);
  if (dirname(real) !== runsRoot || real.split(sep).length < 2) return false;
  rmSync(real, { recursive: true, force: true });
  return true;
}
