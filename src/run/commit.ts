// `smsai commit` (plan section 2 item 7, section 3 QA clearance, section 8 items 3, 12 and 20): the runner's one local
// commit per task. It refuses unless the QA clearance exists and the staged tree is exactly the cleared tree, runs the
// commit gate (paths, secrets, debug code), commits with hooks off, records the commit against the clearance, and writes
// the PR description. Nothing is pushed. A change after the clearance voids it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { loadRunState, recordTransition, type RunState } from "../core/tracker.ts";
import { MANDATORY_STAGES } from "../config/index.ts";
import { commitGate, findCommitForClearance, type Refusal as GateRefusal } from "../gates/commit-gate.ts";
import { writePrDescription } from "../gates/pr-description.ts";
import { currentBranch, GitError, tryRevParse, trialMerge } from "../git/git.ts";
import { loadLedger, saveLedger, type Clearance } from "./attempts.ts";
import { currentTree, projectLayout } from "./clearance.ts";
import { withRunner, type RunnerContext, type Runtime } from "./context.ts";
import { loadRun, type Loaded } from "./engine.ts";
import { msg } from "./messages.ts";
import { activeRunTask, applyTaskEvent, loadTasks } from "./tasks.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";

export interface CommitInput {
  /** One imperative line of about 72 characters about the behaviour change: the commit subject and the PR title. */
  title: string;
  summary: string;
  howToTest: string;
  /** Local base branch for the PR description; default: the base branch in the project facts. */
  base?: string;
  ticket?: string;
  notes?: string;
  typeOfChange?: readonly string[];
}

export interface Committed {
  sha: string;
  tree: string;
  /** Project-relative path of the PR description, or why it was not written. */
  pr: string;
  warnings: string[];
}

const oneLine = (s: string, n = 200): string => s.replace(/[\r\n]+/g, " ").slice(0, n);

function factsBase(projectDir: string): string | null {
  try {
    const f = JSON.parse(readFileSync(join(projectDir, ".smsai", "facts.json"), "utf8")) as { git?: { baseBranch?: { value?: string } | null } };
    return f.git?.baseBranch?.value ?? null;
  } catch {
    return null;
  }
}

/** Paths SMSAI generated and listed in `generated.lock` (project-relative); never committed by the runner. */
function generatedLockPaths(projectDir: string): string[] {
  try {
    const l = JSON.parse(readFileSync(join(projectDir, ".smsai", "generated.lock"), "utf8")) as { files?: Array<{ path?: string }> };
    return (l.files ?? []).map((f) => f.path).filter((p): p is string => typeof p === "string" && !p.startsWith("/"));
  } catch {
    return [];
  }
}

/** The run's recorded sequence: every row finished, reviews passed, nothing mandatory skipped (plan section 8 item 3). */
function sequenceProblems(state: RunState): string[] {
  const out: string[] = [];
  for (const i of state.items) {
    if (i.status === "skipped") {
      if (MANDATORY_STAGES.includes(i.name)) out.push(`${i.name} is mandatory and was skipped`);
    } else if (i.status !== "done") out.push(`${i.name} is ${i.status}`);
    else if (i.kind === "review" && i.verdict !== "pass") out.push(`${i.name} has no passing verdict`);
  }
  for (const m of ["security-review", "qa"]) {
    if (state.items.some((i) => i.name === m) && !state.items.some((i) => i.name === m && i.status === "done" && i.verdict === "pass")) {
      if (!out.some((o) => o.startsWith(`${m} `))) out.push(`${m} has no passing verdict`);
    }
  }
  return out;
}

/** The PR description after the commit; a failure here never undoes the commit. */
function writePr(rt: Runtime, input: CommitInput, warnings: string[]): string {
  const repo = rt.ctx.projectDir;
  const base = input.base ?? factsBase(repo);
  if (!base) return "not written: no base branch is known (pass --base)";
  if (!tryRevParse(repo, base)) return `not written: base branch ${oneLine(base, 60)} does not exist locally`;
  let merge = "";
  try {
    const t = trialMerge(repo, base, "HEAD");
    merge = t.clean ? `Local trial merge into ${base}: clean (a local check; the remote may have moved).` : `Local trial merge into ${base}: conflicts in ${t.conflicts.join(", ")} (a local check).`;
  } catch {
    merge = `Local trial merge into ${base}: could not run.`;
  }
  try {
    const r = writePrDescription({
      repo, title: input.title, summary: input.summary, howToTest: input.howToTest, base,
      notes: [input.notes ?? "", merge].filter(Boolean).join("\n\n"),
      // Marked from evidence: the commit gate just passed its secret and debug-code scans. "Tested locally" stays unticked.
      checklist: { "no debug code": true, "no secrets": true },
      ...(input.ticket ? { ticket: input.ticket } : {}), ...(input.typeOfChange ? { typeOfChange: input.typeOfChange } : {}),
    });
    warnings.push(...r.warnings);
    return r.path.startsWith(`${repo}/`) ? r.path.slice(repo.length + 1) : r.path;
  } catch (e) {
    return `not written: ${oneLine((e as Error).message, 120)}`;
  }
}

function record(rt: Runtime, loaded: Loaded, clearance: Clearance, sha: string, branch: string, input: CommitInput, recovered: boolean): Ok<Committed> {
  const ledger = loadLedger(loaded.runDir);
  ledger.clearance = { ...(ledger.clearance ?? clearance), commit: { sha, at: rt.now.toISOString(), branch } };
  saveLedger(loaded.runDir, ledger);
  appendEvent(rt.smsaiDir, rt.lock, { event: recovered ? "commit.recover" : "commit.make", run: ledger.run, task: loaded.task.id, outcome: "committed", detail: { sha, tree: clearance.tree_hash.slice(0, 16), branch } }, rt.now);
  const warnings: string[] = [];
  const pr = writePr(rt, input, warnings);
  const base = { sha, tree: clearance.tree_hash, pr, warnings };
  return recovered
    ? { ok: true, message: msg("commit.recovered", { sha, task: loaded.task.id, branch }), ...base }
    : { ok: true, message: msg("commit.made", { sha, task: loaded.task.id, pr }), ...base };
}

const gateProblems = (refusals: readonly GateRefusal[], findings: ReadonlyArray<{ file: string; line: number; kind: string }>): Problem[] => [
  ...refusals.map((r) => ({ code: r.code, message: r.detail, ...(r.paths?.length ? { at: r.paths.slice(0, 5).join(", ") } : {}) })),
  ...findings.map((f) => ({ code: "secret", at: `${f.file}:${f.line}`, message: f.kind })),
];

/** A change after the clearance voids it: the clearance is marked, the reviews reopen, the task runs again. */
function voidClearance(rt: Runtime, loaded: Loaded, reason: string): void {
  const ledger = loadLedger(loaded.runDir);
  if (ledger.clearance) ledger.clearance.voided = { at: rt.now.toISOString(), reason };
  delete ledger.security_tree;
  saveLedger(loaded.runDir, ledger);
  for (const name of ["security-review", "qa"]) {
    const row = loadRunState(loaded.runDir).items.find((i) => i.name === name && i.status === "done");
    if (row) recordTransition(rt.smsaiDir, rt.lock, loaded.runDir, { type: "reopen", n: row.n, reason: "the staged tree changed after the clearance" }, rt.now);
  }
  applyTaskEvent(rt, loaded.task.id, "clearance-voided");
  appendEvent(rt.smsaiDir, rt.lock, { event: "clearance.void", run: ledger.run, task: loaded.task.id, outcome: "voided", detail: { reason: oneLine(reason, 120) } }, rt.now);
}

export function commitTask(ctx: RunnerContext, input: CommitInput): Ok<Committed> | Refusal {
  if (!input.title.trim() || /[\r\n]/.test(input.title)) return refuse(msg("commit.refused.gate", { first: "the title must be one non-empty line" }), [{ code: "title", at: "--title", message: "one non-empty line" }]);
  return withRunner(ctx, (rt) => {
    const repo = ctx.projectDir;
    const active = activeRunTask(loadTasks(rt.smsaiDir));
    if (!active?.run) return refuse(msg("commit.refused.state", { reason: "no run is active" }));
    if (active.status !== "waiting for acceptance") return refuse(msg("commit.refused.state", { reason: `task ${active.id} is ${active.status}; the commit waits for the QA clearance` }));
    const loaded = loadRun(rt, active.run);
    if ("ok" in loaded) return loaded;
    const clearance = loadLedger(loaded.runDir).clearance;
    if (!clearance || clearance.voided) return refuse(msg("commit.refused.no-clearance", { run: active.run }));
    if (clearance.commit) return refuse(msg("commit.refused.already", { run: active.run, sha: clearance.commit.sha }));

    try {
      // Recovery first: the runner may have stopped after committing but before recording it (no second commit, R35).
      const branch = currentBranch(repo);
      if (!branch) return refuse(msg("commit.refused.state", { reason: "HEAD is not on a branch" }));
      const baseRef = input.base ?? factsBase(repo);
      const found = findCommitForClearance({ repo, branch, ...(baseRef && tryRevParse(repo, baseRef) ? { base: baseRef } : {}), clearedTreeHash: clearance.tree_hash, exclusions: clearance.exclusions });
      if (found) return record(rt, loaded, clearance, found, branch, input, true);

      const problems = sequenceProblems(loaded.state);
      if (problems.length > 0) return refuse(msg("commit.refused.sequence", { run: active.run, first: problems[0]! }), problems.map((m) => ({ code: "sequence", message: m })));

      const tree = currentTree(repo, clearance.exclusions);
      if (!tree.ok && tree.kind === "unstaged") return refuse(msg("commit.refused.gate", { first: tree.reason }), [{ code: "unstaged", message: tree.reason }]);

      const layout = projectLayout(repo);
      mkdirSync(join(loaded.runDir, "empty-hooks"), { recursive: true });
      const messageFile = join(loaded.runDir, "commit-message.txt");
      writeFileSync(messageFile, `${input.title.trim()}\n\nTask: ${active.id}\nRun: ${active.run}\nCleared tree: ${clearance.tree_hash}\n`);
      const gate = commitGate({
        repo, clearedTreeHash: clearance.tree_hash, exclusions: clearance.exclusions, mode: layout.mode,
        generatedLockPaths: generatedLockPaths(repo), ...(layout.mode === "local" ? { localDocsDir: layout.docs } : {}),
        messageFile, emptyHooksDir: join(loaded.runDir, "empty-hooks"),
      });
      if (!gate.ok) {
        const probs = gateProblems(gate.refusals, gate.findings);
        if (gate.refusals.some((r) => r.code === "tree-hash-mismatch")) {
          voidClearance(rt, loaded, "the staged tree is not the cleared tree");
          return refuse(msg("commit.refused.voided"), probs);
        }
        return refuse(msg("commit.refused.gate", { first: oneLine(gate.refusals[0]!.detail) }), probs);
      }
      return record(rt, loaded, clearance, gate.sha, branch, input, false);
    } catch (e) {
      if (e instanceof GitError) return refuse(msg("commit.refused.git", { detail: oneLine(e.message) }));
      throw e;
    }
  });
}
