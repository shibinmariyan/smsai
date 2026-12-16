// The section 2 flow on the small tier, shared by the Python and the JS/TS sample.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Agents, commitAll, doc, fixture, git, must, refused, sha, type Fx } from "./harness.ts";

export interface Sample {
  label: string;
  files: Record<string, string>;
  stack: string;
  /** The confirmed commands the scan must find, as the exact `smsai check` command lines. */
  testCommand: string[];
  /** A confirmed command the Security Reviewer runs (a lint when the project has one, else the tests). */
  securityCommand: string[];
  change: { path: string; after: string; testPath: string; test: string };
  /** The folders `init --scan` must propose for developer writes. */
  folders: string[];
  /** Adjust the environment of the CLI processes (for example the PATH) before anything runs. */
  prepareEnv?: (fx: Fx) => void;
}

const LLD = (id: string): string => doc(
  { id, title: "Add a greeting function", task: "Add a greeting function" },
  [
    "# Add a greeting function",
    "",
    "## Scope",
    "",
    "### In scope",
    "",
    "- a `greet(name)` function that returns `hello <name>`",
    "",
    "### Out of scope",
    "",
    "- everything else",
    "",
    "## Criteria",
    "",
    "- REQ-1: greet('Ada') returns 'hello Ada'",
    "",
    "## Planned tests",
    "",
    "- REQ-1: a unit test calls greet('Ada') and compares the result",
    "",
    "## Decisions",
    "",
    "- none",
    "",
    "## Risks",
    "",
    "- none",
    "",
    "## Open questions",
    "",
    "- none",
    "",
  ].join("\n"),
);

export interface Ctx {
  fx: Fx;
  agents: Agents;
  branch: string;
}

/** Steps 1 to 5 of the flow: setup, init, sync, the task, the approved plan, `run start`. */
export async function bootstrap(sample: Sample, tier: string, stages: string[], planText: string, request: string, profile?: Record<string, unknown>): Promise<Ctx> {
  const fx = fixture(sample.files);
  sample.prepareEnv?.(fx);
  const agents = new Agents(fx);

  // 1. setup (committed mode) with the user's consent for the instructions block
  const setup = must(await fx.cli("setup", "--consent-instructions"), "setup");
  assert.match(setup, /create CLAUDE\.md block instructions/);
  assert.match(readFileSync(join(fx.dir, "CLAUDE.md"), "utf8"), /@\.smsai\/agents\/lead\.md/);
  assert.ok(existsSync(join(fx.dir, ".claude/agents/smsai-lead.md")));
  const sm = JSON.parse(readFileSync(join(fx.dir, ".smsai/smsai.json"), "utf8")) as { mode?: string };
  assert.equal(sm.mode ?? "committed", "committed");
  commitAll(fx, "setup smsai");

  // 2. init: scan, then the user confirms what was shown (by hash)
  const scan = must(await fx.cli("init", "--scan"), "init --scan");
  assert.match(scan, new RegExp(`stack: ${sample.stack}`));
  const facts = JSON.parse(readFileSync(join(fx.dir, ".smsai/facts.json"), "utf8")) as { commands: Array<{ value: { command: string } }>; sourceFolders: Array<{ value: string }> };
  assert.ok(facts.commands.some((c) => c.value.command === sample.testCommand.join(" ")), JSON.stringify(facts.commands));
  assert.deepEqual(facts.sourceFolders.map((f) => f.value).sort(), [...sample.folders].sort());
  const factsHash = (await fx.json<{ sha256: string }>("init", "--scan")).sha256;
  refused(await fx.cli("init", "--confirm", "--hash", "0".repeat(64)), /./);
  assert.match(must(await fx.cli("init", "--confirm", "--hash", factsHash), "init --confirm"), /Facts confirmed/);

  // 3. sync adds the developer write rules, doctor is clean, the user commits the host files
  assert.match(must(await fx.cli("sync"), "sync"), /Write\(\.\/src\/\*\*\)/);
  assert.match(must(await fx.cli("doctor"), "doctor"), /doctor: ok/);
  commitAll(fx, "smsai: confirmed facts and sync");
  assert.equal(sha(fx, "status", "--porcelain", "--untracked-files=no"), "");

  // 4. the task and its plan
  assert.match(must(await fx.cli("tasks", "add", request)), /Task T-0001 saved/);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}planning/);
  const planHash = await agents.approvePlan("T-0001", planText, tier);
  // BUG: neither `approval-view plan` nor `approve plan` moves the task to "waiting for approval", and the Lead card never names
  // `smsai task <id> --event plan-presented`; `run start` then refuses ("Task T-0001 is planning"). The test sends the event itself.
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}planning/);
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for approval/);

  // 5. run start: branch, run folder, tracker
  const started = must(await fx.cli("run", "start", "--task", "T-0001", "--tier", tier, "--plan-hash", planHash, ...(profile ? ["--profile", JSON.stringify(profile)] : [])), "run start");
  assert.match(started, new RegExp(tier));
  const tracker = readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/tracker.md"), "utf8");
  for (const st of stages) assert.match(tracker, new RegExp(`\\| ${st} \\|`));
  assert.equal([...tracker.matchAll(/^\| \d+ \| ([a-z-]+) \|/gm)].length, stages.length, "the tracker has one row per stage of the approved plan");
  const branch = sha(fx, "branch", "--show-current");
  assert.match(branch, /^smsai\/T-0001-add-a-greeting-function/);
  assert.ok(existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}running/);

  return { fx, agents, branch };
}

/** Small tier: the LLD stage (the user approves the LLD), then everything else through `finish`. */
export async function smallTier(sample: Sample): Promise<{ fx: Fx; commit: string; branch: string }> {
  const ctx = await bootstrap(
    sample, "small", ["lld", "implementation", "security-review", "qa"],
    "# Plan\n- lld (Architect): the criteria\n- implementation (Developer 1)\n- security-review, qa\n- skipped: requirements, tdd, test-spec (small tier)\n",
    "add a greeting function",
  );
  const { fx, agents } = ctx;

  // 6. lld: the document, the handoff, the user's approval before the next stage starts
  fx.write("docs/lld/LLD-000001.md", LLD("LLD-000001"));
  const lld = await agents.stage("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] });
  must(lld.handoff, "lld handoff");
  const lldRow = (await fx.json<{ items: Array<{ name: string; status: string }> }>("run", "resume")).items.map((i) => `${i.name}:${i.status}`);
  assert.deepEqual(lldRow, ["lld:done", "implementation:planned", "Add a greeting function:planned", "security-review:planned", "qa:planned"]);
  const early = await fx.cli("stage", "start", "implementation");
  assert.equal(early.code, 1, "implementation must not start before the LLD is approved");
  await agents.approveDoc("LLD-000001");

  const done = await finish(ctx, sample, { taskRow: "Add a greeting function", prior: ["lld:done"], docs: ["docs/lld"], lld: "LLD-000001", committed: ["docs/lld/LLD-000001.md"], title: "Add a greeting function" });
  return { fx, commit: done.commit, branch: ctx.branch };
}

export interface FinishOpts {
  /** Row name the LLD task gets in the tracker. */
  taskRow: string;
  /** Rows (`name:status`) before the implementation stage, in order, then the implementation rows follow. */
  prior: string[];
  /** Document folders staged with the code. */
  docs: string[];
  lld: string;
  /** Documents (beyond IMPL, SEC, QA and the code) the commit must contain. */
  committed: string[];
  title: string;
}

/** Steps 7 to 12: implementation, staging, security review, QA clearance, `smsai commit`, accept. */
export async function finish(ctx: Ctx, sample: Sample, o: FinishOpts): Promise<{ commit: string }> {
  const { fx, agents } = ctx;
  // 7. implementation: the code, its test, the developer's own check runs, staged for the reviews
  const impl = await agents.stage("implementation", {
    changed_paths: [sample.change.path, sample.change.testPath, "docs/impl/IMPL-000001.md"],
    produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }],
  }, async () => {
    fx.write(sample.change.path, sample.change.after);
    fx.write(sample.change.testPath, sample.change.test);
    fx.write("docs/impl/IMPL-000001.md", doc({ id: "IMPL-000001", title: "Implementation", lld: o.lld }, "# Implementation\n\nAdded greet and its test.\n"));
    const c = await fx.cli("check", "--id", "dev-tests", "--", ...sample.testCommand);
    assert.equal(c.code, 0, c.out + c.err);
    return ["dev-tests"];
  });
  must(impl.handoff, "implementation handoff");
  assert.match(impl.handoff.out, /accepted/i);
  const afterImpl = (await fx.json<{ items: Array<{ name: string; status: string }> }>("run", "resume")).items.map((i) => `${i.name}:${i.status}`);
  assert.deepEqual(afterImpl, [...o.prior, "implementation:done", `${o.taskRow}:done`, "security-review:planned", "qa:planned"]);

  // 8. the user (or the Lead) stages the change before the reviews; the runner never stages
  git(fx.dir, "add", sample.change.path, sample.change.testPath, ...o.docs, "docs/impl");
  const staged = sha(fx, "diff", "--cached", "--name-only").split("\n").sort();
  assert.deepEqual(staged, ["docs/impl/IMPL-000001.md", ...o.committed, sample.change.path, sample.change.testPath].sort());

  // 9. security review: its own runs (a confirmed command and the secret scan of the staged files), the SEC report, the verdict
  const sec = await agents.stage("security-review", {
    outcome: "pass",
    changed_paths: ["docs/security/SEC-000001.md"],
    produced: [{ kind: "security-report", path: "docs/security/SEC-000001.md" }],
  }, async () => {
    fx.write("docs/security/SEC-000001.md", doc({ id: "SEC-000001", title: "Security review", lld: [o.lld] }, "# Security review\n\n## Round 1\n\n### Findings\n\nnone\n\n### Verdict\n\npass\n"));
    const c = await fx.cli("check", "--id", "sec-cmd", "--", ...sample.securityCommand);
    assert.equal(c.code, 0, c.out + c.err);
    const scan = must(await fx.cli("check", "--secret-scan", "--id", "sec-scan"), "secret scan");
    assert.match(scan, /no findings/);
    return ["sec-cmd", "sec-scan"];
  });
  must(sec.handoff, "security handoff");
  assert.match(sec.handoff.out, /security-review: passed/);

  // 10. QA: its own run of the full suite at the staged tree, then the clearance
  const qa = await agents.stage("qa", {
    outcome: "pass",
    changed_paths: ["docs/qa/QA-000001.md"],
    produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }],
  }, async () => {
    fx.write("docs/qa/QA-000001.md", doc({ id: "QA-000001", title: "QA", lld: [o.lld] }, "# QA\n\n## Round 1\n\n### Verdict\n\npass\n"));
    const c = await fx.cli("check", "--id", "qa-tests", "--", ...sample.testCommand);
    assert.equal(c.code, 0, c.out + c.err);
    return ["qa-tests"];
  });
  must(qa.handoff, "qa handoff");
  assert.match(qa.handoff.out, /Clearance recorded for tree [0-9a-f]{12}/);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for acceptance/);

  // 11. the runner's commit: one local commit on the task branch, the PR description, nothing pushed
  git(fx.dir, "add", "docs/security", "docs/qa");
  const baseBefore = sha(fx, "rev-parse", "main");
  const out = must(await fx.cli("commit", "--title", o.title, "--summary", "Adds greet(name).", "--test", sample.testCommand.join(" ")), "commit");
  const commit = sha(fx, "rev-parse", "HEAD");
  assert.match(out, new RegExp(`Committed ${commit} for T-0001`));
  assert.equal(sha(fx, "rev-parse", "main"), baseBefore, "the base branch did not move");
  assert.equal(sha(fx, "rev-list", "--count", "main..HEAD"), "1");
  assert.deepEqual(sha(fx, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), [
    "docs/impl/IMPL-000001.md", ...o.committed, "docs/qa/QA-000001.md", "docs/security/SEC-000001.md", sample.change.path, sample.change.testPath,
  ].sort());
  assert.match(sha(fx, "log", "-1", "--format=%B"), new RegExp(`^${o.title}\\n\\nTask: T-0001\nRun: run-T-0001\nCleared tree: [0-9a-f]{64}$`));
  const pr = readFileSync(join(fx.dir, "docs/PR_DESCRIPTION.md"), "utf8");
  assert.match(pr, new RegExp(o.title));
  assert.match(pr, new RegExp(sample.change.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(sha(fx, "remote"), "", "nothing is pushed: the repository has no remote");

  // 12. the user accepts; the final report stays, the run folder goes, the log chain holds, doctor is clean
  assert.match(must(await fx.cli("accept", "T-0001")), /accepted; it is now PR open\. Final report: \.smsai\/reports\/run-T-0001\.md/);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}PR open/);
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  for (const h of ["What changed", "Documents written", "Verdicts", "Skipped and why", "Open risks", "Settings to add", "Enforcement level of the host", "Usage", "Final tracker"]) assert.match(report, new RegExp(`## ${h}`));
  assert.match(report, new RegExp(`Commit: ${commit}`));
  assert.match(report, new RegExp(`\\| ${o.taskRow} \\|[^\\n]*done`));
  assert.match(report, /security-review \(security, attempt [^)]*\): pass/);
  assert.match(report, /qa \(qa, attempt [^)]*\): pass/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")), "the run folder is gone");
  assert.equal(sha(fx, "rev-parse", "HEAD"), commit, "accept changed nothing in git");
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  assert.match(must(await fx.cli("doctor")), /doctor: ok/);
  return { commit };
}
