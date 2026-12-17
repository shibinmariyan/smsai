// `smsai commit` (plan section 2 item 7, section 3 QA clearance, section 8 items 3, 12 and 20): the runner's one local
// commit per task. It refuses unless the QA clearance exists and the staged tree is exactly the cleared tree, runs the
// commit gate (paths, secrets, debug code), commits with hooks off, records the commit against the clearance, and writes
// the PR description. Nothing is pushed. A change after the clearance voids it.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { loadRunState, recordTransition, type RunState } from "../core/tracker.ts";
import { MANDATORY_STAGES } from "../config/index.ts";
import { commitGate, findCommitForClearance, type Refusal as GateRefusal } from "../gates/commit-gate.ts";
import { writePrDescription } from "../gates/pr-description.ts";
import { baseAddedDocs } from "../git/base-docs.ts";
import { detectCollisions } from "../documents/index.ts";
import { currentBranch, GitError, stagedAddedLines, stagedFiles, tryRevParse, trialMerge } from "../git/git.ts";
import { excluder } from "../gates/tree-hash.ts";
import { safeRelative } from "./inputs.ts";
import { loadLedger, saveLedger, type Clearance } from "./attempts.ts";
import { confirmedFacts } from "./branch.ts";
import { checkSmall } from "./trivial.ts";
import { currentTree, projectLayout } from "./clearance.ts";
import { withRunner, type RunnerContext, type Runtime } from "./context.ts";
import { loadRun, type Loaded } from "./engine.ts";
import { msg } from "./messages.ts";
import { branchProblems, protectedPathProblems } from "../policy/kinds.ts";
import { activeRunTask, applyTaskEvent, loadTasks } from "./tasks.ts";
import { staleDependencies } from "./gating.ts";
import { traceProblems } from "./trace.ts";
import { bugHook, bugProblems, linksFromRun } from "./bug-hooks.ts";
import { commitPersonalWarnings } from "./personal.ts";
import { prepareSecretScan, showFindings } from "./secrets.ts";
import type { RunnerMessage } from "./messages.ts";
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
  /** R36: the runner could not record `fixed` for the bug linked to the task; the commit stands. */
  bugNote?: RunnerMessage;
}

const oneLine = (s: string, n = 200): string => s.replace(/[\r\n]+/g, " ").slice(0, n);

/** The base branch the user confirmed (facts count only while their confirmation matches). */
const factsBase = (projectDir: string): string | null => confirmedFacts(projectDir).base;

/** Paths SMSAI generated and listed in `generated.lock` (project-relative); never committed by the runner. */
function generatedLockPaths(projectDir: string): string[] {
  try {
    const l = JSON.parse(readFileSync(join(projectDir, ".smsai", "generated.lock"), "utf8")) as { files?: Array<{ path?: string }> };
    return (l.files ?? []).map((f) => f.path).filter((p): p is string => typeof p === "string" && !p.startsWith("/"));
  } catch {
    return [];
  }
}

/** Every path the run's accepted handoffs list: `changed_paths` and the documents they `produced`. */
export function listedPaths(runDir: string): Set<string> {
  const out = new Set<string>();
  const dir = join(runDir, "handoffs");
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    try {
      const r = JSON.parse(readFileSync(join(dir, f), "utf8")) as { changed_paths?: unknown; produced?: unknown };
      const add = (p: unknown): void => {
        const n = typeof p === "string" ? safeRelative(p) : null;
        if (n) out.add(n);
      };
      if (Array.isArray(r.changed_paths)) r.changed_paths.forEach(add);
      if (Array.isArray(r.produced)) r.produced.forEach((d) => add((d as { path?: unknown })?.path));
    } catch {
      /* an unreadable record lists nothing; the integrity check reports it */
    }
  }
  return out;
}

/**
 * Staged paths that no accepted handoff lists (plan section 8 item 18). Paths the runner writes itself are not an
 * agent's claim and are left out: the document indexes and the SEC and QA reports (the clearance exclusions) and the
 * question register. The PR description is refused by the commit gate, as are paths in `generated.lock` and under `.smsai/` are refused by the commit gate, not here.
 */
export function unlistedStaged(repo: string, runDir: string, exclusions: readonly string[], docs: string): string[] {
  const listed = listedPaths(runDir);
  const runnerOwned = excluder([...exclusions, `${docs}open-questions.md`, `${docs}PR_DESCRIPTION.md`, "docs/PR_DESCRIPTION.md"]);
  return stagedFiles(repo).filter((p) => !listed.has(p) && !runnerOwned(p) && !p.startsWith(".smsai/") && !generatedLockPaths(repo).includes(p));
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
function writePr(rt: Runtime, input: CommitInput, warnings: string[], trivial: boolean): string {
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
      notes: [trivial ? "trivial: no security review, no QA clearance (the runner gates passed)." : "", input.notes ?? "", merge].filter(Boolean).join("\n\n"),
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
  const pr = writePr(rt, input, warnings, clearance.kind === "runner-gates");
  warnings.push(...commitPersonalWarnings(rt.ctx.projectDir, sha)); // R5: file and line only, never a refusal
  // R36: the commit moves the linked bug to fixed, with where the work is (task branch, documents).
  const bugNote = ledger.tier === "bug" ? bugHook(rt, loaded.task.id, "fixed", linksFromRun(ledger, branch)).note : undefined;
  const base = { sha, tree: clearance.tree_hash, pr, warnings, ...(bugNote ? { bugNote } : {}) };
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
  const trivial = ledger.clearance?.kind === "runner-gates";
  for (const name of trivial ? ["implementation"] : ["security-review", "qa"]) {
    const row = loadRunState(loaded.runDir).items.find((i) => i.name === name && i.status === "done");
    if (row) recordTransition(rt.smsaiDir, rt.lock, loaded.runDir, { type: "reopen", n: row.n, reason: trivial ? "the staged tree changed after the runner gates" : "the staged tree changed after the clearance" }, rt.now);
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
    const ledger0 = loadLedger(loaded.runDir);
    const clearance = ledger0.clearance;
    const trivial = ledger0.tier === "trivial";
    if (!clearance || clearance.voided || (trivial && clearance.kind !== "runner-gates")) {
      return trivial ? refuse(msg("commit.refused.no-gates", { run: active.run })) : refuse(msg("commit.refused.no-clearance", { run: active.run }));
    }
    if (clearance.commit) return refuse(msg("commit.refused.already", { run: active.run, sha: clearance.commit.sha }));

    try {
      // Recovery first: the runner may have stopped after committing but before recording it (no second commit, R35).
      const branch = currentBranch(repo);
      if (!branch) return refuse(msg("commit.refused.state", { reason: "HEAD is not on a branch" }));
      // One branch per task: the commit goes on the run's task branch and never on the base branch.
      const confirmedBase = factsBase(repo);
      if ((ledger0.branch && branch !== ledger0.branch.name) || branch === confirmedBase || branch === ledger0.branch?.base) {
        return refuse(msg("commit.refused.branch", { current: oneLine(branch, 80), branch: ledger0.branch?.name ?? "(the task branch)" }));
      }
      // Branch rules of the policy layers apply to the branch the commit goes on, as they did when it was made.
      const broken = ctx.policyLayers ? branchProblems(ctx.policyLayers(), branch) : [];
      if (broken.length > 0) return refuse(msg("commit.refused.branch-rule", { branch: oneLine(branch, 80), first: oneLine(broken[0]!, 200) }), broken.map((m) => ({ code: "branch-rule", at: branch, message: m })));
      const baseRef = input.base ?? confirmedBase;
      const found = findCommitForClearance({ repo, branch, ...(baseRef && tryRevParse(repo, baseRef) ? { base: baseRef } : {}), clearedTreeHash: clearance.tree_hash, exclusions: clearance.exclusions });
      if (found) return record(rt, loaded, clearance, found, branch, input, true);

      if (trivial) {
        const small = checkSmall(repo, clearance.exclusions, rt.ctx.trivialMaxFiles);
        if (small.problems.length > 0) return refuse(msg("commit.refused.not-small", { first: oneLine(small.problems[0]!, 160) }), small.problems.map((m) => ({ code: "not-small", message: m })));
      }
      // E3 (R32): a document the run depends on that is void or built on a superseded parent is not committed on.
      const stale = staleDependencies(ctx, ledger0);
      if (stale.length > 0) return refuse(msg("commit.refused.stale-documents", { first: oneLine(stale[0]!.message, 200) }), stale);
      const problems = sequenceProblems(loaded.state);
      if (problems.length > 0) return refuse(msg("commit.refused.sequence", { run: active.run, first: problems[0]! }), problems.map((m) => ({ code: "sequence", message: m })));

      // R36: the bug files agree with the runner's record before anything is committed.
      const bugs = bugProblems(rt);
      if (bugs.length > 0) return refuse(msg("commit.refused.bugs", { count: bugs.length, first: oneLine(`${bugs[0]!.at ?? ""}: ${bugs[0]!.message}`, 200) }), bugs);

      // R39: a document id that the base branch has used for a different file since this branch forked is not committed.
      // Committed mode only (local-mode documents are never committed); needs a base branch that exists locally.
      const docsLayout = projectLayout(repo);
      if (docsLayout.mode === "committed" && baseRef && tryRevParse(repo, baseRef)) {
        const collisions = detectCollisions(join(repo, docsLayout.docs), baseAddedDocs(repo, baseRef, docsLayout.docs));
        if (collisions.length > 0) {
          const c = collisions[0]!;
          return refuse(
            msg("commit.refused.id-collision", { count: collisions.length, first: `${c.id} is also a different document on ${oneLine(baseRef, 60)}`, action: c.action === "renumber-local" ? "it is unapproved, so it is renumbered after the user confirms" : "it is approved and keeps its number, so the user decides what happens to the other" }),
            collisions.slice(0, 20).map((x) => ({ code: "id-collision", at: x.id, message: `also a different document on ${oneLine(baseRef, 60)}; ${x.action}` })),
          );
        }
      }

      // R33 again before the commit (plan section 8 item 3): the QA phase, with the clearing QA attempt's own check runs; the
      // trivial tier has no QA attempt, so only the "unknown id" phase applies.
      const qa = trivial ? undefined : ledger0.attempts.find((a) => a.id === clearance.attempt);
      const qaRec = qa?.handoff ? (JSON.parse(readFileSync(join(loaded.runDir, qa.handoff), "utf8")) as { check_runs?: string[] }) : undefined;
      const trace = traceProblems({ projectDir: repo, runDir: loaded.runDir, stage: trivial ? "implementation" : "qa", attempt: clearance.attempt, checkRuns: qaRec?.check_runs ?? [] });
      if (trace.length > 0) return refuse(msg("commit.refused.trace", { count: trace.length, first: oneLine(trace[0]!.message, 200) }), trace);

      const unlisted = unlistedStaged(repo, loaded.runDir, clearance.exclusions, projectLayout(repo).docs);
      if (unlisted.length > 0) {
        return refuse(msg("commit.refused.unlisted", { count: unlisted.length, paths: unlisted.length > 5 ? `${unlisted.slice(0, 5).join(", ")} and ${unlisted.length - 5} more` : unlisted.join(", ") }), unlisted.slice(0, 20).map((p) => ({ code: "unlisted", at: p, message: "staged, but no accepted handoff lists it" })));
      }
      const tree = currentTree(repo, clearance.exclusions);
      if (!tree.ok && tree.kind === "unstaged") return refuse(msg("commit.refused.gate", { first: tree.reason }), [{ code: "unstaged", message: tree.reason }]);

      const layout = projectLayout(repo);
      mkdirSync(join(loaded.runDir, "empty-hooks"), { recursive: true });
      const messageFile = join(loaded.runDir, "commit-message.txt");
      writeFileSync(messageFile, trivial
        ? `${input.title.trim()}\n\nTask: ${active.id}\nRun: ${active.run}\nTier: trivial (runner gates only: no security review, no QA clearance)\nGated tree: ${clearance.tree_hash}\n`
        : `${input.title.trim()}\n\nTask: ${active.id}\nRun: ${active.run}\nCleared tree: ${clearance.tree_hash}\n`);
      // The secret scan's user side: the project's added patterns and the user's approved false-positive marks.
      const scan = prepareSecretScan(ctx.secrets, stagedAddedLines(repo));
      if (!scan.ok) return refuse(msg("run.refused.secret-rules", { count: scan.problems.length, first: oneLine(`${scan.problems[0]!.at ?? ""}: ${scan.problems[0]!.message}`, 200) }), scan.problems);
      const gate = commitGate({
        ...(scan.userRules.length > 0 ? { userRules: scan.userRules } : {}), falsePositives: scan.marks,
        repo, clearedTreeHash: clearance.tree_hash, exclusions: clearance.exclusions, mode: layout.mode,
        generatedLockPaths: generatedLockPaths(repo), ...(layout.mode === "local" ? { localDocsDir: layout.docs } : {}),
        messageFile, emptyHooksDir: join(loaded.runDir, "empty-hooks"),
        ...(ctx.policyLayers ? { policyPathHit: (path: string) => protectedPathProblems(ctx.policyLayers!(), [path])[0]?.reason ?? null } : {}),
      });
      if (!gate.ok) {
        // The user is shown each open finding and how to mark a false positive; that view is what `approve secret` counts.
        const probs = [...gateProblems(gate.refusals, gate.findings), ...showFindings(ctx.secrets, gate.findings)];
        if (gate.refusals.some((r) => r.code === "tree-hash-mismatch")) {
          voidClearance(rt, loaded, trivial ? "the staged tree is not the tree the runner gates passed on" : "the staged tree is not the cleared tree");
          return trivial ? refuse(msg("commit.refused.voided-gates"), probs) : refuse(msg("commit.refused.voided"), probs);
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
