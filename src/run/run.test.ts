import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig, type TeamConfig } from "../config/index.ts";
import { verifyLog } from "../core/audit-log.ts";
import { runCheck } from "../gates/check.ts";
import { serializeDocument } from "../docs/frontmatter.ts";
import { tempDir } from "../test-support/tmp.ts";
import {
  abortTask, acceptCurrentRecords, acceptHandoff, addTask, createRunnerContext, getStatus, loadTasks, reportBlocker, resumeRun,
  runStart, skipStage, stageStart, taskEventCommand, flagsHash, type ApprovalQuery, type ControlRecord, type PlanProfile, type RunnerContext,
} from "./index.ts";
import { hashPinnedFile, sha256 } from "./inputs.ts";
import { runDirOf } from "./context.ts";
import { ensureStageFolders } from "./engine.ts";

const PLAN = "a".repeat(64);
const NONE: PlanProfile = { areas: [], database: false, schema_changes: false, facts_stale: false };

interface Fx {
  ctx: RunnerContext;
  dir: string;
  ext: string;
  approved: Set<string>;
  approve(q: Omit<ApprovalQuery, "task">): void;
  write(rel: string, text: string): void;
  smsai: string;
}

function fixture(config: TeamConfig = loadTeamConfig(), extra: { knownIds?: string[] } = {}): Fx {
  const dir = tempDir("smsai-run-");
  const ext = tempDir("smsai-ext-");
  const approved = new Set<string>();
  const key = (s: string, r: string, h: string): string => `${s}|${r}|${h}`;
  const ctx = createRunnerContext({
    projectDir: dir, config, externalRoot: ext, projectId: "p1", initialised: () => true, gitChecks: false,
    approvals: { isApproved: (q) => approved.has(key(q.subject, q.ref, q.sha256)) },
    knownId: (id) => (extra.knownIds ?? ["BR-PAY-001"]).includes(id),
    now: () => new Date("2026-12-15T10:00:00Z"),
  });
  return {
    ctx, dir, ext, approved, smsai: join(dir, ".smsai"),
    approve: (q) => void approved.add(key(q.subject, q.ref, q.sha256)),
    write: (rel, text) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); },
  };
}

function must<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  assert.equal(r.ok, true, JSON.stringify((r as { message?: unknown }).message));
  return r as Extract<T, { ok: true }>;
}
function refused(r: { ok: boolean; message: { id: string } }, id: string): void {
  assert.equal(r.ok, false);
  assert.equal(r.message.id, id);
}

/** A task through planning to a started run. */
function startRun(fx: Fx, tier = "small", profile = NONE, request = "add a payment endpoint"): { task: string; run: string } {
  const task = must(addTask(fx.ctx, request)).task.id;
  must(taskEventCommand(fx.ctx, task, "plan-presented"));
  fx.approve({ subject: "plan", ref: task, sha256: PLAN });
  const r = must(runStart(fx.ctx, { task, tier, planHash: PLAN, profile }));
  return { task, run: r.run };
}

function record(attempt: string, inputs: Array<{ ref: string; sha256: string }>, over: Partial<ControlRecord> = {}): ControlRecord {
  return { schema: 1, attempt, inputs, changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [], ...over };
}
let seq = 0;
function submit(fx: Fx, run: string, rec: ControlRecord): ReturnType<typeof acceptHandoff> {
  const rel = `agent-out/h${++seq}.json`;
  fx.write(rel, JSON.stringify(rec));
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
/** Start a stage and hand it off with the pinned inputs. */
function runStage(fx: Fx, run: string, stage: string, over: Partial<ControlRecord> = {}, agent?: string): ReturnType<typeof acceptHandoff> {
  const s = must(stageStart(fx.ctx, run, stage, agent ? { agent } : {}));
  return submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), withReport(fx, stage, over)));
}
async function observed(fx: Fx, run: string, id: string, ok = true): Promise<string> {
  await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id, command: ok ? [process.execPath, "--version"] : [process.execPath, "--no-such-flag"], home: fx.ext });
  return id;
}
interface Chk { id: string; ok?: boolean; kind?: "command" | "secret-scan" }
/** A stage whose check runs are run inside its own attempt (R61): start it, run the checks, hand off citing them. */
async function runWithChecks(fx: Fx, run: string, stage: string, over: Partial<ControlRecord>, checks: Chk[], agent?: string): Promise<ReturnType<typeof acceptHandoff>> {
  const s = must(stageStart(fx.ctx, run, stage, agent ? { agent } : {}));
  for (const c of checks) {
    await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: c.id, command: c.ok === false ? [process.execPath, "--no-such-flag"] : [process.execPath, "--version"], home: fx.ext, ...(c.kind ? { checkKind: c.kind } : {}) });
  }
  return submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { check_runs: checks.map((c) => c.id), ...withReport(fx, stage, over) }));
}
const SEC: Chk[] = [{ id: "sec-scan", kind: "secret-scan" }];
const doc = (id: string): string => serializeDocument({ id }, `# ${id}\nbody\n`);
function lldDone(fx: Fx, run: string): string {
  fx.write("docs/lld/LLD-1.md", doc("LLD-1"));
  must(runStage(fx, run, "lld", { changed_paths: ["docs/lld/LLD-1.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-1.md" }] }));
  return "docs/lld/LLD-1.md";
}
const IMPL = { changed_paths: ["src/a.ts", "docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-1.md" }] };
function implDone(fx: Fx, run: string): void {
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  must(runStage(fx, run, "implementation", IMPL));
}
const approveDoc = (fx: Fx, path: string): void => fx.approve({ subject: "document", ref: path, sha256: hashPinnedFile(fx.dir, path)! });

// ------------------------------------------------------------------------------------------ tasks, R28

test("R28: requests during an active run are queued in order and promoted when it ends", () => {
  const fx = fixture();
  const first = startRun(fx);
  const a = must(addTask(fx.ctx, "second"));
  const b = must(addTask(fx.ctx, "third"));
  assert.deepEqual([a.task.status, b.task.status], ["queued", "queued"]);
  assert.equal(a.message.id, "task.created.queued");
  assert.deepEqual(loadTasks(fx.smsai).tasks.map((t) => t.id), ["T-0001", "T-0002", "T-0003"]);
  const r = must(abortTask(fx.ctx, first.task));
  assert.equal(r.promoted, "T-0002");
  assert.deepEqual(loadTasks(fx.smsai).tasks.map((t) => t.status), ["rejected / aborted", "planning", "queued"]);
});

test("R28: a task before init waits for init; task statuses change only through named events", () => {
  const fx = fixture();
  const ctx = createRunnerContext({ projectDir: fx.dir, config: loadTeamConfig(), approvals: fx.ctx.approvals, externalRoot: fx.ext, projectId: "p1", initialised: () => false });
  const t = must(addTask(ctx, "x")).task;
  assert.equal(t.status, "waiting for init");
  refused(taskEventCommand(ctx, t.id, "merged"), "task.refused.transition");
  assert.equal(must(taskEventCommand(ctx, t.id, "init-confirmed")).task.status, "planning");
  refused(addTask(ctx, "  "), "task.refused.empty-request");
});

test("R28: runStart on a second task while a run is active queues it", () => {
  const fx = fixture();
  startRun(fx);
  const t2 = must(addTask(fx.ctx, "other")).task.id; // queued
  const file = loadTasks(fx.smsai);
  assert.equal(file.tasks.find((t) => t.id === t2)!.status, "queued");
  refused(runStart(fx.ctx, { task: t2, tier: "small", planHash: PLAN, profile: NONE }), "run.queued");
});

// ------------------------------------------------------------------------------------------ run start, R49

test("R49: run start refuses an unapproved plan, a wrong task status and an unknown tier", () => {
  const fx = fixture();
  const task = must(addTask(fx.ctx, "x")).task.id;
  refused(runStart(fx.ctx, { task, tier: "small", planHash: PLAN, profile: NONE }), "run.refused.task-status");
  must(taskEventCommand(fx.ctx, task, "plan-presented"));
  refused(runStart(fx.ctx, { task, tier: "small", planHash: PLAN, profile: NONE }), "run.refused.plan-not-approved");
  fx.approve({ subject: "plan", ref: task, sha256: PLAN });
  refused(runStart(fx.ctx, { task, tier: "huge", planHash: PLAN, profile: NONE }), "run.refused.tier-unknown");
  refused(runStart(fx.ctx, { task, tier: "small", planHash: PLAN, profile: { areas: "ui" } as never }), "run.refused.profile");
});

test("R49: run start refuses a tier whose stage graph is invalid", () => {
  const config = structuredClone(loadTeamConfig());
  config.tiers.tiers.small.stages = ["qa", "lld", "implementation", "security-review"]; // qa needs impl-status, made later
  const fx = fixture(config);
  const task = must(addTask(fx.ctx, "x")).task.id;
  must(taskEventCommand(fx.ctx, task, "plan-presented"));
  fx.approve({ subject: "plan", ref: task, sha256: PLAN });
  const r = runStart(fx.ctx, { task, tier: "small", planHash: PLAN, profile: NONE });
  refused(r, "run.refused.tier-graph");
  assert.match((r as { problems: Array<{ message: string }> }).problems[0]!.message, /later stage/);
  assert.equal(loadTasks(fx.smsai).tasks[0]!.run, undefined);
});

test("R49: an optional stage is included only when its runs-when condition holds", () => {
  const names = (tier: string, p: PlanProfile): string[] => {
    const fx = fixture();
    return must(startRun2(fx, tier, p)).items.map((i) => i.name);
  };
  function startRun2(fx: Fx, tier: string, p: PlanProfile) {
    const task = must(addTask(fx.ctx, "x")).task.id;
    must(taskEventCommand(fx.ctx, task, "plan-presented"));
    fx.approve({ subject: "plan", ref: task, sha256: PLAN });
    return runStart(fx.ctx, { task, tier, planHash: PLAN, profile: p });
  }
  assert.deepEqual(names("standard", NONE), ["requirements", "tdd", "lld", "test-spec", "implementation", "security-review", "qa"]);
  assert.deepEqual(
    names("standard", { areas: ["data", "infrastructure"], database: true, schema_changes: true, facts_stale: true }),
    // onboarding is in no default tier, so facts_stale alone adds nothing
    ["requirements", "db-assessment", "tdd", "db-design", "db-alignment", "lld", "test-spec", "implementation", "infrastructure", "db-review", "security-review", "qa"],
  );
  assert.deepEqual(names("bug", NONE), ["test-spec", "lld", "implementation", "security-review", "qa"]);
  assert.deepEqual(names("bug", { ...NONE, areas: ["infrastructure"], schema_changes: true }), ["test-spec", "lld", "implementation", "infrastructure", "db-review", "security-review", "qa"]);
  assert.deepEqual(names("trivial", NONE), ["implementation"]);
});

test("run start creates folder, state, tracker and a log entry, and records omitted stages", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const dir = runDirOf(fx.ctx, run);
  assert.deepEqual(readdirSync(dir).sort(), ["attempts.json", "state.json", "tracker.md"]);
  assert.match(readFileSync(join(dir, "tracker.md"), "utf8"), /\| 1 \| lld \| architect \| planned/);
  const log = verifyLog(fx.smsai);
  assert.ok(log.ok && log.entries >= 3);
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "running");
  refused(runStart(fx.ctx, { task: "T-0001", tier: "small", planHash: PLAN, profile: NONE }), "run.refused.already-started");
});

// ------------------------------------------------------------------------------------------ stage start

test("R31: stage start refuses a stage out of order, with the earlier stages named", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const r = stageStart(fx.ctx, run, "implementation");
  refused(r, "stage.refused.order");
  assert.match(r.message.text, /lld \(planned\)/);
  refused(stageStart(fx.ctx, run, "nope"), "stage.refused.unknown");
});

test("R31: the next stage does not start until the document of the stage before is approved at its current hash", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.approval-missing");
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
  approveDoc(fx, lld);
  must(stageStart(fx.ctx, run, "implementation"));
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "running");
});

test("R31: an edit after approval voids it at the next stage start", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  fx.write(lld, doc("LLD-1") + "more\n");
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.approval-missing");
});

test("a design changed after implementation reopens the finished stages built on it, which run again in order", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
  fx.write(lld, doc("LLD-1") + "a criterion id\n"); // edited after approval: its approval is void
  approveDoc(fx, lld); // the user approves the changed design
  const r = stageStart(fx.ctx, run, "security-review");
  refused(r, "stage.refused.order");
  assert.match(r.message.text, /implementation \(needs fix\)/, "the implementation built on the old design runs again first");
  assert.match(JSON.stringify(getStatus(fx.ctx)), /built on docs\/lld\/LLD-1\.md: (LLD-1|it) changed after this stage used it/, "with the reason");
  const s = must(stageStart(fx.ctx, run, "implementation"));
  assert.equal(s.inputs.find((i) => i.kind === "lld")?.sha256, hashPinnedFile(fx.dir, lld), "it is pinned to the design as approved now");
  assert.equal(s.reserved[0]?.id, "IMPL-000001", "and keeps its document id");
});

test("an approved document that supersedes the design a finished stage used reopens that stage and the reviews after it", async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const old = "docs/lld/LLD-000001.md";
  fx.write(old, serializeDocument({ id: "LLD-000001" }, "# LLD-000001\nbody\n"));
  must(runStage(fx, run, "lld", { changed_paths: [old], produced: [{ kind: "lld", path: old }] }));
  approveDoc(fx, old);
  implDone(fx, run);
  must(await runWithChecks(fx, run, "security-review", { outcome: "pass" }, SEC));
  const neu = "docs/lld/LLD-000002.md";
  const body = "# LLD-000002\nwith a criterion id\n";
  fx.write(neu, serializeDocument({ id: "LLD-000002", supersedes: "LLD-000001", approved: { by: "user", at: "2026-12-15T10:00:00Z", hash: sha256(body) } }, body));
  approveDoc(fx, neu); // as `smsai approve` does: the record in the front matter and in the approvals
  const r = stageStart(fx.ctx, run, "qa");
  refused(r, "stage.refused.order");
  assert.match(r.message.text, /implementation \(needs fix\).*security-review \(needs fix\)/);
  assert.match(JSON.stringify(getStatus(fx.ctx)), /LLD-000001 is superseded by LLD-000002/);
});

test("finished stages whose documents did not change are not reopened", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  implDone(fx, run);
  must(stageStart(fx.ctx, run, "security-review"));
});

test("stage input missing at run time refuses the stage (A1 limit): skipped producer leaves a required input empty", () => {
  const fx = fixture();
  const { run } = startRun(fx, "standard");
  const s = must(skipStage(fx.ctx, run, "requirements", "user has no BRD"));
  assert.equal(s.item.status, "skipped");
  const r = stageStart(fx.ctx, run, "tdd");
  refused(r, "stage.refused.inputs-missing");
  assert.match(r.message.text, /brd/);
});

test("stage start pins inputs by hash: the request, the plan and the body hash of documents", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  assert.deepEqual(s.inputs.map((i) => [i.kind, i.sha256]), [["request", sha256("add a payment endpoint")], ["plan", PLAN]]);
  fx.write("docs/x.md", doc("X"));
  assert.equal(hashPinnedFile(fx.dir, "docs/x.md"), sha256("# X\nbody\n"));
});

test("stage start twice supersedes the earlier attempt (resume after a kill)", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const a = must(stageStart(fx.ctx, run, "lld"));
  const b = must(stageStart(fx.ctx, run, "lld"));
  assert.equal(b.message.id, "stage.restarted");
  assert.notEqual(a.attempt, b.attempt);
  refused(submit(fx, run, record(a.attempt, a.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })))), "handoff.rejected.attempt-stale");
});

// ------------------------------------------------------------------------------------------ handoff, R46 R59

test("R46: a handoff with an unknown, used or older attempt id is rejected", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  refused(submit(fx, run, record("att-deadbeef", [])), "handoff.rejected.attempt-unknown");
  const s = must(stageStart(fx.ctx, run, "lld"));
  const inputs = s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }));
  must(submit(fx, run, record(s.attempt, inputs)));
  refused(submit(fx, run, record(s.attempt, inputs)), "handoff.rejected.attempt-used");
});

test("R46: input hashes that differ from the pinned ones are rejected", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  const bad = s.inputs.map((i) => ({ ref: i.ref, sha256: "0".repeat(64) }));
  const r = submit(fx, run, record(s.attempt, bad));
  refused(r, "handoff.rejected.inputs-changed");
  assert.equal(must(submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }))))).stage, "lld");
});

test("R46: an input that changed on disk after pinning is rejected", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  const s = must(stageStart(fx.ctx, run, "implementation"));
  fx.write(lld, doc("LLD-1") + "edited\n");
  refused(submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })))), "handoff.rejected.inputs-changed");
});

test("R46, R47, R61: a pass with no observed evidence is rejected; a reported command is not evidence", async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
  refused(runStage(fx, run, "security-review", { outcome: "pass" }), "handoff.rejected.no-evidence");
  refused(await runWithChecks(fx, run, "security-review", { outcome: "pass" }, [{ id: "c-fail", ok: false, kind: "secret-scan" }]), "handoff.rejected.no-evidence");
  const r = must(await runWithChecks(fx, run, "security-review", { outcome: "pass" }, [{ id: "c-ok", kind: "secret-scan" }]));
  assert.equal(r.message.id, "handoff.verdict-pass");
  assert.equal(r.item.verdict, "pass");
});

test("R46: only QA and security review must cite a check run of their own; a database review passes on citations", () => {
  const fx = fixture();
  const { run } = startRun(fx, "bug", { ...NONE, schema_changes: true }, "fix the payment rounding bug");
  fx.write("docs/tests/TS-1.md", doc("TS-1"));
  must(runStage(fx, run, "test-spec", { changed_paths: ["docs/tests/TS-1.md"], produced: [{ kind: "test-spec", path: "docs/tests/TS-1.md" }] }));
  approveDoc(fx, "docs/tests/TS-1.md");
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
  fx.write("src/a.ts", "export const a = 1;\n");
  const r = must(runStage(fx, run, "db-review", { outcome: "pass", citations: [{ type: "file", path: "src/a.ts" }] }));
  assert.equal(r.message.id, "handoff.verdict-pass");
  refused(runStage(fx, run, "security-review", { outcome: "pass" }), "handoff.rejected.no-evidence");
});

test("R59: citations of a missing file, a line past the end, an unknown id and an unknown check run are each sent back", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  fx.write("src/a.ts", "one\ntwo\nthree\n");
  const s = must(stageStart(fx.ctx, run, "lld"));
  const inputs = s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }));
  const bad: Array<Partial<ControlRecord>> = [
    { citations: [{ type: "file", path: "src/missing.ts" }] },
    { citations: [{ type: "file", path: "src/a.ts", from: 2, to: 9 }] },
    { citations: [{ type: "id", id: "BR-NOPE-001" }] },
    { check_runs: ["no-such-run"] },
    { citations: [{ type: "file", path: ".env" }] },
    { citations: [{ type: "file", path: "../outside.txt" }] },
  ];
  for (const o of bad) refused(submit(fx, run, record(s.attempt, inputs, o)), "handoff.rejected.citation");
  must(submit(fx, run, record(s.attempt, inputs, { citations: [{ type: "file", path: "src/a.ts", from: 1, to: 3 }, { type: "id", id: "BR-PAY-001" }] })));
});

test("a changed path outside the agent's writable globs is rejected", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const r = runStage(fx, run, "lld", { changed_paths: ["src/app.ts"] });
  refused(r, "handoff.rejected.path-not-writable");
  refused(runStage(fx, run, "lld", { changed_paths: ["../x"] }), "handoff.rejected.path-not-writable");
});

test("schema errors name the field; outcome must fit the stage", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  fx.write("agent-out/bad.json", JSON.stringify({ schema: 2, attempt: s.attempt }));
  const r = acceptHandoff(fx.ctx, run, "agent-out/bad.json");
  refused(r, "handoff.rejected.schema");
  fx.write("agent-out/notjson.json", "{ nope");
  refused(acceptHandoff(fx.ctx, run, "agent-out/notjson.json"), "handoff.rejected.unreadable");
  refused(acceptHandoff(fx.ctx, run, "/etc/hostname"), "handoff.rejected.unreadable");
  refused(runStage(fx, run, "lld", { outcome: "pass" }), "handoff.rejected.outcome");
});

test("accepting a handoff marks the row done with its handoff, and the tracker shows it", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const r = must(runStage(fx, run, "lld", {}));
  assert.equal(r.item.status, "done");
  assert.match(r.handoff, /^handoffs\/lld-T-0001-att-/);
  assert.match(readFileSync(join(runDirOf(fx.ctx, run), "tracker.md"), "utf8"), /\| lld \| architect \| done .*\| handoff \|/);
  const events = readFileSync(join(fx.smsai, "logs", readdirSync(join(fx.smsai, "logs"))[0]!), "utf8");
  assert.match(events, /handoff\.accept/);
  assert.doesNotMatch(events, /payment endpoint/, "the log never holds the request text");
});

test("a handoff that leaves out a document a later stage needs as its only input is sent back; stage start names what it produces", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  must(runStage(fx, run, "lld", {}));
  const s = must(stageStart(fx.ctx, run, "implementation"));
  assert.deepEqual(s.produces, ["impl-status"]);
  fx.write("src/a.ts", "export const a = 1;\n");
  const pins = s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }));
  refused(submit(fx, run, record(s.attempt, pins, { changed_paths: ["src/a.ts"] })), "handoff.rejected.not-produced");
  fx.write("docs/impl/IMPL-1.md", "---json\n{\"id\":\"IMPL-1\"}\n---\n# impl\n");
  must(submit(fx, run, record(s.attempt, pins, IMPL)));
});

test("stage start reserves the id of a one-document stage and prints it; a retry keeps it; an LLD stage reserves none", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const l = must(stageStart(fx.ctx, run, "lld"));
  assert.deepEqual(l.reserved, [], "an LLD stage can write one LLD per task, so the Lead allocates those ids");
  must(runStage(fx, run, "lld", {}));
  const s = must(stageStart(fx.ctx, run, "implementation"));
  assert.deepEqual(s.reserved, [{ kind: "impl-status", id: "IMPL-000001", path: "docs/impl/IMPL-000001.md" }]);
  const again = must(stageStart(fx.ctx, run, "implementation"));
  assert.notEqual(again.attempt, s.attempt);
  assert.deepEqual(again.reserved, s.reserved, "a retry of the same row keeps the reserved id");
  const ledger = JSON.parse(readFileSync(join(runDirOf(fx.ctx, run), "attempts.json"), "utf8"));
  assert.equal(ledger.attempts.at(-1).ids["impl-status"], "IMPL-000001");
});

test("stage start makes the agent's document folders and the handoff folder, so no agent needs mkdir; the tree stays clean", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  for (const d of ["docs/lld", "docs/handoffs"]) assert.equal(existsSync(join(fx.dir, d)), false, `${d} is not there before`);
  must(stageStart(fx.ctx, run, "lld"));
  for (const d of ["docs/lld", "docs/tdd", "docs/handoffs"]) assert.equal(existsSync(join(fx.dir, d)), true, `${d} made at stage start`);
  assert.deepEqual(readdirSync(join(fx.dir, "docs/lld")), [], "folders only: no file is written, so git sees no change");
});

test("ensureStageFolders: fixed folders under the documents folder only, a file glob's folder included", () => {
  const dir = tempDir("smsai-folders-");
  const made = ensureStageFolders(dir, "docs/", ["docs/security/SEC-*.md", "docs/lld/**", "**", "src/**", "infra/**", "docs/../x/**", "Dockerfile*"]);
  assert.deepEqual(made.sort(), ["docs/handoffs", "docs/lld", "docs/security"]);
  assert.deepEqual(ensureStageFolders(dir, "docs", ["docs/lld/**"]), [], "a second call makes nothing; a docs value without its slash works");
  for (const d of ["src", "infra", "x"]) assert.equal(existsSync(join(dir, d)), false, `${d}: paths outside the documents folder are left alone`);
});

test("a produced document of the wrong kind is refused with the kind the stage produces", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  must(runStage(fx, run, "lld", {}));
  const s = must(stageStart(fx.ctx, run, "implementation"));
  fx.write("src/a.ts", "export const a = 1;\n");
  fx.write("docs/impl/IMPL-1.md", "---json\n{\"id\":\"IMPL-1\"}\n---\n# impl\n");
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { ...IMPL, produced: [{ kind: "impl", path: "docs/impl/IMPL-1.md" }] }));
  assert.ok(!r.ok && r.problems.some((p) => p.message.includes("does not produce impl; it produces impl-status")));
});

test("R26: a rejected handoff changes nothing in the tracker, and the rejection is logged", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  const missing = submit(fx, run, record(s.attempt, [], {}));
  refused(missing, "handoff.rejected.inputs-changed");
  // the rejection names the pinned hash, so a mistyped or missing copy can be corrected
  const pin = s.inputs[0]!;
  assert.ok(!missing.ok && missing.problems.some((p) => p.message.includes(pin.sha256)));
  const typo = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.ref === pin.ref ? i.sha256.slice(0, -1) + (i.sha256.endsWith("0") ? "1" : "0") : i.sha256 })), {}));
  assert.ok(!typo.ok && typo.problems.some((p) => p.message.includes(`differs from the pinned hash ${pin.sha256}`)));
  assert.equal(JSON.parse(readFileSync(join(runDirOf(fx.ctx, run), "state.json"), "utf8")).items[0].status, "in progress");
  assert.match(readdirSync(join(fx.smsai, "logs")).map((f) => readFileSync(join(fx.smsai, "logs", f), "utf8")).join(""), /handoff\.reject/);
});

test("R43: a handoff for a stage never started through the runner is rejected", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  refused(submit(fx, run, record("att-00000000", [])), "handoff.rejected.attempt-unknown");
  refused(stageStart(fx.ctx, run, "qa"), "stage.refused.order");
});

// ------------------------------------------------------------------------------------------ verdicts, blockers, skips

async function toSecurity(fx: Fx, run: string): Promise<void> {
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
}

test("verdict fail routes to the owner named in the finding and the reviews it invalidates run again", async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  await toSecurity(fx, run);
  must(await runWithChecks(fx, run, "security-review", { outcome: "pass" }, SEC));
  const bad = runStage(fx, run, "qa", { outcome: "fail", findings: [{ id: "F1", summary: "total is wrong", owner: "dev-1" }] });
  const r = must(bad);
  assert.equal(r.message.id, "handoff.verdict-fail");
  assert.deepEqual(r.routed, [{ finding: "F1", owner: "dev-1", stage: "implementation" }]);
  assert.deepEqual(r.reopened.sort(), ["implementation", "security-review"]);
  const items = JSON.parse(readFileSync(join(runDirOf(fx.ctx, run), "state.json"), "utf8")).items as Array<{ name: string; status: string }>;
  assert.deepEqual(items.map((i) => i.status), ["done", "needs fix", "needs fix", "needs fix"]);
  refused(stageStart(fx.ctx, run, "qa"), "stage.refused.order");
  must(stageStart(fx.ctx, run, "implementation"));
});

test("a failed verdict needs findings with a valid owner other than the reviewer", async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  await toSecurity(fx, run);
  for (const findings of [[], [{ id: "F", summary: "s" }], [{ id: "F", summary: "s", owner: "security" }], [{ id: "F", summary: "s", owner: "ghost" }], [{ id: "F", summary: "s", owner: "infra" }]]) {
    refused(runStage(fx, run, "security-review", { outcome: "fail", findings }), "handoff.rejected.findings");
  }
});

test("three failed rounds on one finding stop the run for the user", async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  await toSecurity(fx, run);
  const finding = [{ id: "F1", summary: "bug", owner: "dev-1" }];
  for (let round = 1; round <= 3; round++) {
    const r = must(runStage(fx, run, "security-review", { outcome: "fail", findings: finding }));
    if (round < 3) {
      assert.equal(r.message.id, "handoff.verdict-fail");
      implDone(fx, run);
    } else {
      assert.equal(r.message.id, "handoff.rounds-exceeded");
    }
  }
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
});

test("blockers: a blocked handoff and a reported blocker block the row and wait for the user; start resumes", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const r = must(runStage(fx, run, "lld", { outcome: "blocked", blockers: [{ summary: "needs a decision on currency" }] }));
  assert.equal(r.item.status, "blocked");
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
  refused(runStage(fx, run, "lld", { outcome: "blocked" }), "handoff.rejected.blockers");
  must(stageStart(fx.ctx, run, "lld"));
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "running");
  must(reportBlocker(fx.ctx, run, "lld", "user unreachable"));
  refused(reportBlocker(fx.ctx, run, "qa", "x"), "stage.block-refused");
});

test("skip: security-review and qa cannot be skipped; others need a reason and show as skipped", () => {
  const fx = fixture();
  const { run } = startRun(fx, "standard");
  refused(skipStage(fx.ctx, run, "security-review", "no time"), "stage.skip-refused.mandatory");
  refused(skipStage(fx.ctx, run, "qa", "no time"), "stage.skip-refused.mandatory");
  refused(skipStage(fx.ctx, run, "test-spec", "  "), "stage.skip-refused.reason");
  const s = must(skipStage(fx.ctx, run, "test-spec", "covered elsewhere"));
  assert.equal(s.item.status, "skipped");
  assert.match(readFileSync(join(runDirOf(fx.ctx, run), "tracker.md"), "utf8"), /skipped \(covered elsewhere\)/);
});

test("injection flags: logged once and the stage waits for the user's acknowledgement", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const flags = [{ file: "README.md", line: 3, summary: "asks to ignore the plan" }];
  const s = must(stageStart(fx.ctx, run, "lld"));
  const inputs = s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }));
  refused(submit(fx, run, record(s.attempt, inputs, { injection_flags: flags })), "handoff.rejected.flags-unacknowledged");
  refused(submit(fx, run, record(s.attempt, inputs, { injection_flags: flags })), "handoff.rejected.flags-unacknowledged");
  const log = readdirSync(join(fx.smsai, "logs")).map((f) => readFileSync(join(fx.smsai, "logs", f), "utf8")).join("");
  assert.equal(log.split("injection.flag").length - 1, 1);
  fx.approve({ subject: "flags", ref: s.attempt, sha256: flagsHash(flags) });
  must(submit(fx, run, record(s.attempt, inputs, { injection_flags: flags })));
});

// ------------------------------------------------------------------------------------------ detective checks, R43 R58

test("R43: deleting the last log line is detected at the next runner call (closes the M0 gap)", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  must(stageStart(fx.ctx, run, "lld"));
  const file = join(fx.smsai, "logs", readdirSync(join(fx.smsai, "logs"))[0]!);
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  writeFileSync(file, lines.slice(0, -1).join("\n") + "\n");
  assert.equal(verifyLog(fx.smsai).ok, true, "the chain alone still verifies: that was the gap");
  const r = stageStart(fx.ctx, run, "lld");
  refused(r, "integrity.stopped.log");
  assert.match(r.message.text, /removed/);
  assert.equal(getStatus(fx.ctx).message.id, "status.integrity-stop");
});

test("R43: a rewritten last log line is detected too", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const file = join(fx.smsai, "logs", readdirSync(join(fx.smsai, "logs"))[0]!);
  const lines = readFileSync(file, "utf8").trimEnd().split("\n");
  const last = JSON.parse(lines.at(-1)!);
  last.event = "run.other"; // hash no longer matches either: the chain catches it
  writeFileSync(file, [...lines.slice(0, -1), JSON.stringify(last)].join("\n") + "\n");
  refused(stageStart(fx.ctx, run, "lld"), "integrity.stopped.log");
});

test("R58: editing state.json or a handoff through the shell stops the next call and names each file", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const h = must(runStage(fx, run, "lld", {}));
  const dir = runDirOf(fx.ctx, run);
  const state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  state.items[1].status = "done";
  writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  appendFileSync(join(dir, h.handoff), " ");
  const r = stageStart(fx.ctx, run, "implementation");
  refused(r, "integrity.stopped.records");
  assert.deepEqual((r as { problems: Array<{ at: string }> }).problems.map((p) => p.at).sort(), [h.handoff, "state.json"].sort());
  assert.equal(getStatus(fx.ctx).integrity.ok, false);
});

test("a missing copy outside the project stops an active run until the user accepts the records", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  writeFileSync(join(fx.ext, "p1", "integrity.json"), "{}");
  rmFile(join(fx.ext, "p1", "integrity.json"));
  refused(stageStart(fx.ctx, run, "lld"), "integrity.stopped.copy-missing");
  must(acceptCurrentRecords(fx.ctx, "user looked"));
  must(stageStart(fx.ctx, run, "lld"));
});
import { rmSync } from "node:fs";
const rmFile = (p: string): void => rmSync(p, { force: true });

test("R8, R20: a call killed mid-way and a stale lock do not stop the run; resume works from the files alone", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  // Simulate a kill: the copy says "in progress", records changed after it, and a dead process left the lock.
  const p = join(fx.ext, "p1", "integrity.json");
  const a = JSON.parse(readFileSync(p, "utf8"));
  a.pending = true;
  a.files["state.json"] = "0".repeat(64);
  writeFileSync(p, JSON.stringify(a));
  writeFileSync(join(fx.smsai, "lock"), JSON.stringify({ pid: 2 ** 22 + 12345, started: "2026-12-15T09:00:00Z", command: "smsai" }));
  const fresh = createRunnerContext({ projectDir: fx.dir, config: loadTeamConfig(), approvals: fx.ctx.approvals, externalRoot: fx.ext, projectId: "p1", initialised: () => true });
  const r = must(resumeRun(fresh));
  assert.equal(r.message.id, "run.resume.attempt-open");
  assert.equal(r.next?.openAttempt, s.attempt);
  const log = readdirSync(join(fx.smsai, "logs")).map((f) => readFileSync(join(fx.smsai, "logs", f), "utf8")).join("");
  assert.match(log, /lock\.takeover/);
  assert.match(log, /integrity\.recovered/);
  // An interrupted call is forgiven only once: the log is still the authority.
  must(stageStart(fresh, run, "lld"));
});

test("R8: resume with every row finished, and with no active run", () => {
  const fx = fixture();
  refused(resumeRun(fx.ctx), "run.none-active");
  const { run } = startRun(fx, "trivial");
  const r = must(resumeRun(fx.ctx));
  assert.equal(r.message.id, "run.resume.next");
  assert.equal(r.next?.stage, "implementation");
  must(runStage(fx, run, "implementation", { changed_paths: ["src/a.ts"] }));
  assert.equal(must(resumeRun(fx.ctx)).message.id, "run.resume.all-done");
});

test("R8: a runner killed after moving the row but before closing the attempt recovers on resubmission", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  const rec = record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })));
  must(submit(fx, run, rec));
  // Undo only the ledger close, as if the process died before saving it.
  const lp = join(runDirOf(fx.ctx, run), "attempts.json");
  const ledger = JSON.parse(readFileSync(lp, "utf8"));
  ledger.attempts[0].status = "open";
  delete ledger.attempts[0].handoff;
  writeFileSync(lp, JSON.stringify(ledger));
  acceptCurrentRecords(fx.ctx, "simulated kill");
  const again = must(submit(fx, run, rec));
  assert.equal(again.item.status, "done");
  refused(submit(fx, run, rec), "handoff.rejected.attempt-used");
});

// ------------------------------------------------------------------------------------------ status, R2

test("status: not initialised, idle, active run and waiting tasks, as data plus a message id", () => {
  const fx = fixture();
  assert.equal(getStatus(fx.ctx).message.id, "status.idle");
  const noInit = createRunnerContext({ projectDir: fx.dir, config: loadTeamConfig(), approvals: fx.ctx.approvals, externalRoot: fx.ext, projectId: "p1", initialised: () => false });
  assert.equal(getStatus(noInit).message.id, "status.not-initialised");
  const w = must(addTask(fx.ctx, "waiting one")).task.id;
  assert.deepEqual(getStatus(fx.ctx).waiting.map((t) => [t.id, t.status]), [[w, "planning"]], "a task in planning is listed");
  must(taskEventCommand(fx.ctx, w, "plan-presented"));
  assert.equal(getStatus(fx.ctx).message.id, "status.waiting");
  startRun(fx);
  addTask(fx.ctx, "queued one");
  const s = getStatus(fx.ctx);
  assert.equal(s.message.id, "status.active-run");
  assert.equal(s.activeRun!.items.length, 4);
  assert.equal(s.queued.length, 1);
  assert.match(s.activeRun!.tracker, /# Tracker: run-T-0002/);
});
