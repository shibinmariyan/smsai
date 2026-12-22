import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { runCheck, type CheckRecord } from "../gates/check.ts";
import { serializeDocument } from "../docs/frontmatter.ts";
import { answerQuestion, addQuestion } from "../documents/index.ts";
import { tempDir } from "../test-support/tmp.ts";
import {
  acceptHandoff, addTask, createRunnerContext, runStart, stageStart, taskEventCommand, loadTasks,
  type ApprovalQuery, type ControlRecord, type PlanProfile, type RunnerContext,
} from "./index.ts";
import { runDirOf } from "./context.ts";
import { hashPinnedFile } from "./inputs.ts";
import { assumptionHash, assumptionRef, outgrownPlan, staleDependencies } from "./gating.ts";
import { lldTasks, tddTaskTable } from "./lld-tasks.ts";
import { loadLedger } from "./attempts.ts";
import { loadRunState } from "../core/tracker.ts";

const PLAN = "a".repeat(64);
const NONE: PlanProfile = { areas: [], database: false, schema_changes: false, facts_stale: false };

interface Fx { ctx: RunnerContext; dir: string; ext: string; approved: Set<string>; write(rel: string, text: string): void; approve(q: Omit<ApprovalQuery, "task">): void }
const key = (s: string, r: string, h: string): string => `${s}|${r}|${h}`;

function fixture(): Fx {
  const dir = tempDir("smsai-f1-");
  const ext = tempDir("smsai-f1ext-");
  const approved = new Set<string>();
  const ctx = createRunnerContext({
    projectDir: dir, config: loadTeamConfig(), externalRoot: ext, projectId: "p1", initialised: () => true, gitChecks: false,
    approvals: { isApproved: (q) => approved.has(key(q.subject, q.ref, q.sha256)) },
    knownId: () => true, now: () => new Date("2026-12-15T10:00:00Z"),
  });
  return { ctx, dir, ext, approved, write: (rel, text) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); }, approve: (q) => void approved.add(key(q.subject, q.ref, q.sha256)) };
}
function must<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  assert.equal(r.ok, true, JSON.stringify((r as { message?: unknown }).message));
  return r as Extract<T, { ok: true }>;
}
function refused(r: { ok: boolean; message: { id: string } }, id: string): void {
  assert.equal(r.ok, false);
  assert.equal(r.message.id, id);
}
function startRun(fx: Fx, tier = "small"): string {
  const task = must(addTask(fx.ctx, "add a payment endpoint")).task.id;
  must(taskEventCommand(fx.ctx, task, "plan-presented"));
  fx.approve({ subject: "plan", ref: task, sha256: PLAN });
  return must(runStart(fx.ctx, { task, tier, planHash: PLAN, profile: NONE })).run;
}
let seq = 0;
function submit(fx: Fx, run: string, rec: Partial<ControlRecord> & { attempt: string }, inputs: Array<{ ref: string; sha256: string }>): ReturnType<typeof acceptHandoff> {
  const rel = `agent-out/f1-${++seq}.json`;
  fx.write(rel, JSON.stringify({ schema: 1, inputs, changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [], ...rec }));
  return acceptHandoff(fx.ctx, run, rel);
}
/** The SEC or QA report a review handoff must produce (plan section 3, Documents); a blocked handoff has none. */
function withReport(fx: Fx, stage: string, over: Partial<ControlRecord>): Partial<ControlRecord> {
  const kind = stage === "security-review" ? "security-report" : stage === "qa" ? "qa-report" : null;
  if (!kind || over.produced || over.outcome === "blocked") return over;
  const path = stage === "qa" ? "docs/qa/QA-1.md" : "docs/security/SEC-1.md";
  fx.write(path, `---json\n{"id":"${stage === "qa" ? "QA-1" : "SEC-1"}"}\n---\n# report\n`);
  return { ...over, changed_paths: [...(over.changed_paths ?? []), path], produced: [{ kind, path }] };
}
function runStage(fx: Fx, run: string, stage: string, over: Partial<ControlRecord> = {}) {
  const s = must(stageStart(fx.ctx, run, stage));
  return submit(fx, run, { attempt: s.attempt, ...withReport(fx, stage, over) }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })));
}
async function withChecks(fx: Fx, run: string, stage: string, over: Partial<ControlRecord>, checks: Array<{ id: string; kind?: "secret-scan" }>) {
  const s = must(stageStart(fx.ctx, run, stage));
  for (const c of checks) await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: c.id, command: [process.execPath, "--version"], home: fx.ext, ...(c.kind ? { checkKind: c.kind } : {}) });
  return { s, result: submit(fx, run, { attempt: s.attempt, check_runs: checks.map((c) => c.id), ...withReport(fx, stage, over) }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))) };
}
const lldDoc = (extra: Record<string, unknown> = {}): string => serializeDocument({ id: "LLD-000001", ...extra }, "# LLD\nbody\n");
const approveFile = (fx: Fx, path: string): void => fx.approve({ subject: "document", ref: path, sha256: hashPinnedFile(fx.dir, path)! });
function lldThenReady(fx: Fx, run: string, meta: Record<string, unknown> = {}): string {
  const path = "docs/lld/LLD-000001.md";
  fx.write(path, lldDoc(meta));
  must(runStage(fx, run, "lld", { changed_paths: [path], produced: [{ kind: "lld", path }] }));
  approveFile(fx, path);
  return path;
}

// ------------------------------------------------------------------------------------------ R61: evidence

test("R61: a check run records the attempt, stage, kind of stage and agent that ran it; a run outside an attempt has none", async () => {
  const fx = fixture();
  const run = startRun(fx);
  const runDir = runDirOf(fx.ctx, run);
  await runCheck({ projectDir: fx.dir, runDir, id: "lead-run", command: [process.execPath, "--version"], home: fx.ext });
  assert.equal((JSON.parse(readFileSync(join(runDir, "checks", "lead-run.json"), "utf8")) as CheckRecord).origin, undefined);
  const s = must(stageStart(fx.ctx, run, "lld"));
  await runCheck({ projectDir: fx.dir, runDir, id: "arch-run", command: [process.execPath, "--version"], home: fx.ext });
  const rec = JSON.parse(readFileSync(join(runDir, "checks", "arch-run.json"), "utf8")) as CheckRecord;
  assert.deepEqual(rec.origin, { attempt: s.attempt, stage: "lld", stageKind: "stage", agent: "architect" });
});

test("R61: a security pass citing only the developer's check runs is rejected; with a secret scan of its own it passes", async () => {
  const fx = fixture();
  const run = startRun(fx);
  const lld = lldThenReady(fx, run);
  fx.write("docs/impl/IMPL-1.md", serializeDocument({ id: "IMPL-1" }, "# i\n"));
  const dev = await withChecks(fx, run, "implementation", { changed_paths: ["docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] }, [{ id: "dev-test" }]);
  must(dev.result);
  assert.ok(lld);
  // the developer's run, cited by the reviewer
  const cited = await withChecks(fx, run, "security-review", { outcome: "pass" }, []);
  refused(cited.result, "handoff.rejected.no-evidence");
  const s = must(stageStart(fx.ctx, run, "security-review"));
  refused(submit(fx, run, { attempt: s.attempt, outcome: "pass", check_runs: ["dev-test"] }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))), "handoff.rejected.evidence-not-own");
  // its own command run is not a secret scan
  await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: "sec-cmd", command: [process.execPath, "--version"], home: fx.ext });
  refused(submit(fx, run, { attempt: s.attempt, outcome: "pass", check_runs: ["sec-cmd"] }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))), "handoff.rejected.evidence-not-own");
  await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: "sec-scan", command: [process.execPath, "--version"], home: fx.ext, checkKind: "secret-scan" });
  const ok = must(submit(fx, run, { attempt: s.attempt, ...withReport(fx, "security-review", { outcome: "pass" }), check_runs: ["sec-scan", "dev-test"] }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))));
  assert.equal(ok.message.id, "handoff.verdict-pass");
});

test("R61: a QA pass citing only the developer's check runs is rejected", async () => {
  const fx = fixture();
  const run = startRun(fx);
  lldThenReady(fx, run);
  fx.write("docs/impl/IMPL-1.md", serializeDocument({ id: "IMPL-1" }, "# i\n"));
  must((await withChecks(fx, run, "implementation", { changed_paths: ["docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] }, [{ id: "dev-test" }])).result);
  must((await withChecks(fx, run, "security-review", { outcome: "pass" }, [{ id: "sec-scan", kind: "secret-scan" }])).result);
  const s = must(stageStart(fx.ctx, run, "qa"));
  const r = submit(fx, run, { attempt: s.attempt, outcome: "pass", check_runs: ["dev-test"] }, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })));
  refused(r, "handoff.rejected.evidence-not-own");
});

test("R61: an implementation handoff with no check run is accepted as reported, not observed", async () => {
  const fx = fixture();
  const run = startRun(fx);
  lldThenReady(fx, run);
  fx.write("docs/impl/IMPL-1.md", serializeDocument({ id: "IMPL-1" }, "# i\nall tests pass\n"));
  const r = must(runStage(fx, run, "implementation", { changed_paths: ["docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] }));
  assert.equal(r.message.id, "handoff.accepted-reported");
  assert.equal(r.evidence, "reported");
});

// ------------------------------------------------------------------------------------------ R61: assumptions and blockers

const A1 = { id: "A-001", text: "the gateway retries", affects: "error handling", confirm: "gateway docs" };

test("R61: an LLD with an unanswered assumption blocks the implementation stage until the user answers or accepts it", () => {
  const fx = fixture();
  const run = startRun(fx);
  const lld = lldThenReady(fx, run, { assumptions: [{ ...A1, status: "open" }] });
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.assumption-open");
  // an agent writing status "confirmed" with evidence that does not resolve changes nothing
  fx.write(lld, lldDoc({ assumptions: [{ ...A1, status: "confirmed", evidence: "nowhere.md:3" }] }));
  approveFile(fx, lld);
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.assumption-open");
  // accepted by the user: an approval pinned to the assumption's own words
  fx.approve({ subject: "assumption", ref: assumptionRef(lld, "A-001"), sha256: assumptionHash(A1) });
  must(stageStart(fx.ctx, run, "implementation"));
});

test("R61: an assumption is also resolved by a question the user answered or waived, or by evidence that resolves", () => {
  const fx = fixture();
  const run = startRun(fx);
  const lld = "docs/lld/LLD-000001.md";
  fx.write("docs/notes.md", "a\nb\nc\n");
  const q = addQuestion(join(fx.dir, "docs", "open-questions.md"), { text: "does the gateway retry?", priority: "high" });
  fx.write(lld, lldDoc({ assumptions: [{ ...A1, status: "answered", question: q.id }] }));
  must(runStage(fx, run, "lld", { changed_paths: [lld], produced: [{ kind: "lld", path: lld }] }));
  approveFile(fx, lld);
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.assumption-open"); // question still open
  answerQuestion(join(fx.dir, "docs", "open-questions.md"), q.id, "yes, three times");
  must(stageStart(fx.ctx, run, "implementation"));
  fx.write(lld, lldDoc({ assumptions: [{ ...A1, status: "confirmed", evidence: "docs/notes.md:2" }] }));
  approveFile(fx, lld);
  must(stageStart(fx.ctx, run, "implementation")); // restarts the open attempt: the evidence line exists
});

test("R61: an open blocker question that names the stage blocks it until answered", () => {
  const fx = fixture();
  const run = startRun(fx);
  lldThenReady(fx, run);
  const file = join(fx.dir, "docs", "open-questions.md");
  const q = addQuestion(file, { text: "which currency?", priority: "blocker", blocks: ["implementation"] });
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.blocker-open");
  addQuestion(file, { text: "a normal one", priority: "normal", blocks: ["implementation"] });
  answerQuestion(file, q.id, "EUR");
  must(stageStart(fx.ctx, run, "implementation"));
});

// ------------------------------------------------------------------------------------------ R49 runtime stop

test("R49: a migration in a small task stops the run at the stage end and needs a re-plan", () => {
  const fx = fixture();
  const run = startRun(fx);
  lldThenReady(fx, run);
  fx.write("db/migrations/001_add.sql", "alter table t add column c int;\n");
  fx.write("docs/impl/IMPL-1.md", serializeDocument({ id: "IMPL-1" }, "# i\n"));
  const r = runStage(fx, run, "implementation", { changed_paths: ["db/migrations/001_add.sql", "docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] });
  refused(r, "run.stopped.outgrew-plan");
  assert.match((r as { message: { text: string } }).message.text, /db-design/);
  assert.equal(loadTasks(join(fx.dir, ".smsai")).tasks[0]!.status, "waiting for user");
  refused(stageStart(fx.ctx, run, "implementation"), "run.refused.stopped");
  assert.ok(loadLedger(runDirOf(fx.ctx, run)).stopped);
});

test("R49: authentication code needs the TDD small tasks lack; infrastructure needs its stage; docs, tests and a plan that has the stage pass", () => {
  const fx = fixture();
  const run = startRun(fx);
  const state = loadRunState(runDirOf(fx.ctx, run));
  const ledger = loadLedger(runDirOf(fx.ctx, run));
  const grown = (paths: string[], l = ledger) => outgrownPlan(fx.ctx, l, state, paths);
  assert.deepEqual(grown(["src/auth/login.ts"]).missing, ["tdd"]);
  assert.deepEqual(grown(["infra/main.tf"]).missing, ["infrastructure"]);
  assert.deepEqual(grown(["migrations/1.sql"]).missing, ["db-design"]);
  assert.deepEqual(grown(["tests/auth/login.test.ts", "docs/lld/LLD-1.md", "src/payments.ts"]).missing, []);
  assert.deepEqual(grown(["migrations/1.sql"], { ...ledger, tier: "bug" }).missing, ["db-review"]);
  assert.deepEqual(grown(["src/auth/login.ts"], { ...ledger, tier: "trivial" }).missing, []); // the trivial gates refuse it themselves
  const withDb = { ...state, items: [...state.items, { n: 9, name: "db-design", kind: "stage" as const, agent: "db-engineer", status: "done" as const }] };
  assert.deepEqual(outgrownPlan(fx.ctx, ledger, withDb, ["migrations/1.sql"]).missing, []);
});

// ------------------------------------------------------------------------------------------ E3 wiring

test("E3: a stage does not build on an input document whose approval is void; the commit refuses a stale dependency", () => {
  const fx = fixture();
  const run = startRun(fx);
  const lld = lldThenReady(fx, run);
  // approved in its front matter at the current body, then edited
  const body = "# LLD\nbody\n";
  const meta = { id: "LLD-000001", approved: { by: "user", at: "2026-12-15T10:00:00Z", hash: "0".repeat(64) } };
  fx.write(lld, serializeDocument(meta, body));
  approveFile(fx, lld);
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.document-stale");
  // a dependency of the run that is void is also what the commit refuses
  assert.match(staleDependencies(fx.ctx, loadLedger(runDirOf(fx.ctx, run)))[0]!.message, /edited after approval/);
});

// ------------------------------------------------------------------------------------------ tracker rows per task

test("lld tasks: owners come from the TDD's Implementation tasks table; unreadable tasks are reported", () => {
  const table = "## Implementation tasks\n\n| Task | Owner (Developer 1, Developer 2 or Infra Engineer) | Files | Independent |\n|---|---|---|---|\n| T1 payment API | Developer 1 | a | yes |\n| T2 checkout page | Developer 2 | b | no |\n| T3 pipeline | Infra Engineer | c | yes |\n\n## Risks\n";
  assert.deepEqual([...tddTaskTable(table)], [["t1 payment api", "Developer 1"], ["t2 checkout page", "Developer 2"], ["t3 pipeline", "Infra Engineer"]]);
  const fx = fixture();
  fx.write("docs/tdd/TDD-000001.md", serializeDocument({ id: "TDD-000001" }, table));
  fx.write("docs/lld/LLD-000001.md", serializeDocument({ id: "LLD-000001", task: "T2 checkout page" }, "x\n"));
  fx.write("docs/lld/LLD-000002.md", serializeDocument({ id: "LLD-000002", task: "T3 pipeline" }, "x\n"));
  const mk = (paths: string[]) => ({ schema: 1 as const, run: "r", task: "T", tier: "standard", plan_hash: PLAN, profile: NONE, omitted: [], created: "", attempts: [], routes: [],
    produced: [{ kind: "tdd", path: "docs/tdd/TDD-000001.md", sha256: "", stage: "tdd", attempt: "a" }, ...paths.map((p) => ({ kind: "lld", path: p, sha256: "", stage: "lld", attempt: "a" }))] });
  const ok = lldTasks(fx.dir, mk(["docs/lld/LLD-000001.md", "docs/lld/LLD-000002.md"]), fx.ctx.config, "dev-1");
  assert.deepEqual(ok.ok && ok.tasks.map((t) => [t.name, t.agent]), [["T2 checkout page", "dev-2"], ["T3 pipeline", "infra"]]);
  fx.write("docs/lld/LLD-000003.md", serializeDocument({ id: "LLD-000003", task: "T9 unknown" }, "x\n"));
  fx.write("docs/lld/LLD-000004.md", serializeDocument({ id: "LLD-000004" }, "x\n"));
  const bad = lldTasks(fx.dir, mk(["docs/lld/LLD-000003.md", "docs/lld/LLD-000004.md"]), fx.ctx.config, "dev-1");
  assert.equal(bad.ok, false);
  assert.equal(!bad.ok && bad.problems.length, 2);
});

test("tracker: after the LLD stage each implementation task gets a row with its owner; implementation finishes row by row", () => {
  const fx = fixture();
  const run = startRun(fx);
  const lld = "docs/lld/LLD-000001.md";
  fx.write(lld, lldDoc({ task: "T1 payment API" }));
  const done = must(runStage(fx, run, "lld", { changed_paths: [lld], produced: [{ kind: "lld", path: lld }] }));
  assert.deepEqual(done.tasksAdded, ["T1 payment API"]);
  const rows = loadRunState(runDirOf(fx.ctx, run)).items.map((i) => `${i.n}:${i.name}:${i.kind}:${i.agent}`);
  assert.deepEqual(rows, ["1:lld:stage:architect", "2:implementation:stage:dev-1", "3:T1 payment API:task:dev-1", "4:security-review:review:security", "5:qa:review:qa"]);
  approveFile(fx, lld);
  fx.write("docs/impl/IMPL-1.md", serializeDocument({ id: "IMPL-1" }, "# i\n"));
  must(runStage(fx, run, "implementation", { changed_paths: ["docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] }));
  const after = loadRunState(runDirOf(fx.ctx, run)).items;
  assert.deepEqual(after.map((i) => i.status).slice(0, 3), ["done", "done", "done"]);
  assert.equal(after[2]!.handoff, after[1]!.handoff);
});
