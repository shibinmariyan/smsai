// `smsai commit` and the QA clearance (plan section 3 QA clearance; R1, R22, R35, R55): a small-tier run through the real CLI
// ends in one real local commit on the task branch, and the refusals hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { fixture, git, SAMPLE_PROJECT, type Fx, approvePlan, secretScanRun } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};
const COMMIT = ["commit", "--title", "Add a greeting function", "--summary", "Adds greet().", "--test", "npm test"];
const GOOD = "export const hello = () => 'hello';\nexport const greet = (n) => `hello ${n}`;\n";
const LLD = (id: string): string => `---json\n{"id":"${id}","title":"${id}"}\n---\n## Scope\n\n### In scope\n\n- greeting\n\n## Decisions\n\n- none\n\n## Risks\n\n- none\n\n## Open questions\n\n- none\n`;

interface Started { attempt: string; inputs: Array<{ ref: string; sha256: string }> }
interface Run { fx: Fx; submit(stage: string, over: Record<string, unknown>, prep?: () => Promise<string[]>): Promise<{ code: number; out: string; err: string }> }

/** A small-tier run up to (not including) the security review, with the change staged on a task branch. */
async function toReviews(stageChange = true): Promise<Run> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- lld, implementation, security-review, qa\n");
  // The runner creates the task branch from a clean tree: the generated host files are the user's to commit first.
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  let n = 0;
  const submit: Run["submit"] = async (stage, over, prep) => {
    const s = await fx.json<Started>("stage", "start", stage);
    const checks = prep ? await prep() : undefined; // check runs are made inside the attempt (R61)
    const rec = { schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: checks ?? [], ...over };
    fx.write(`agent-out/h${++n}.json`, JSON.stringify(rec));
    return fx.cli("handoff", "check", `agent-out/h${n}.json`);
  };
  fx.write("docs/lld/LLD-000001.md", LLD("LLD-000001"));
  must(await submit("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] }));
  const lldHash = must(await fx.cli("approval-view", "LLD-000001")).match(/Body hash \(sha256\): ([0-9a-f]{64})/)![1]!;
  must(await fx.cli("approve", "LLD-000001", "--hash", lldHash));
  fx.write("docs/impl/IMPL-000001.md", "---json\n{\"id\":\"IMPL-000001\",\"title\":\"IMPL-000001\"}\n---\n# Implementation\n");
  fx.write("src/index.js", GOOD);
  if (stageChange) git(fx.dir, "add", "src/index.js");
  must(await submit("implementation", { changed_paths: ["src/index.js", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] }));
  return { fx, submit };
}

async function review(run: Run, stage: "security-review" | "qa", id: string): Promise<{ code: number; out: string; err: string }> {
  // The review ends with its report (SEC or QA), which the handoff produces (plan section 3, Documents).
  const [kind, path, rid] = stage === "qa" ? ["qa-report", "docs/qa/QA-000001.md", "QA-000001"] : ["security-report", "docs/security/SEC-000001.md", "SEC-000001"];
  run.fx.write(path, `---json\n{"id":"${rid}","title":"${rid}"}\n---\n# Report\n\n## Round 1\n\npass\n`);
  return run.submit(stage, { outcome: "pass", changed_paths: [path], produced: [{ kind, path }] }, async () => {
    const c = await run.fx.cli("check", "--id", id, "--", "npm", "run", stage === "qa" ? "test" : "lint");
    assert.equal(c.code, 0, c.out + c.err);
    return stage === "qa" ? [id] : [id, secretScanRun(run.fx, `${id}-scan`)];
  });
}

async function cleared(): Promise<Run> {
  const run = await toReviews();
  must(await review(run, "security-review", "sec-1"));
  const qa = must(await review(run, "qa", "qa-1"));
  assert.match(qa, /Clearance recorded for tree/);
  return run;
}

test("R35: the small tier ends in one real local commit on the task branch, with the PR description", async () => {
  const run = await cleared();
  const { fx } = run;
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for acceptance/);
  const before = git(fx.dir, "rev-parse", "main").trim();
  const out = must(await fx.cli(...COMMIT));
  assert.match(out, /Committed [0-9a-f]{40} for T-0001/);
  const sha = git(fx.dir, "rev-parse", "HEAD").trim();
  assert.match(out, new RegExp(sha));
  assert.equal(git(fx.dir, "rev-parse", "main").trim(), before, "the base branch did not move");
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "1");
  // The runner stages what each accepted handoff changed and produced, so the run's documents are committed with the code.
  assert.equal(git(fx.dir, "show", "--name-only", "--format=", "HEAD").trim(), ["docs/impl/IMPL-000001.md", "docs/lld/LLD-000001.md", "docs/qa/QA-000001.md", "docs/security/SEC-000001.md", "src/index.js"].join("\n"));
  const message = git(fx.dir, "log", "-1", "--format=%B").trim();
  assert.match(message, /^Add a greeting function\n\nTask: T-0001\nRun: run-T-0001\nCleared tree: [0-9a-f]{64}$/);
  const pr = readFileSync(join(fx.dir, "docs/PR_DESCRIPTION.md"), "utf8");
  assert.match(pr, /Add a greeting function/);
  assert.match(pr, /`src\/index.js` \(modified\)/);
  assert.match(pr, /\[x\] No secrets added/);
  assert.match(pr, /\[ \] Tested locally/);
  assert.match(git(fx.dir, "status", "--porcelain", "--ignored"), /!! docs\/PR_DESCRIPTION\.md|PR_DESCRIPTION/, "kept out of git by .git/info/exclude");
  // no second commit, and the record names the commit
  const again = await fx.cli(...COMMIT);
  assert.equal(again.code, 1);
  assert.match(again.out, new RegExp(`already made commit ${sha}`));
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "1");
  assert.match(must(await fx.cli("log", "--tail", "50")), /commit\.make/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  const accepted = must(await fx.cli("accept", "T-0001"));
  assert.match(accepted, /accepted; it is now PR open\. Final report: \.smsai\/reports\/run-T-0001\.md/);
  assert.match(must(await fx.cli("tasks")), /PR open/);
  // The final report stays, the run folder is gone, and the branch and the commit are untouched.
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  assert.match(report, /^# Final report: run-T-0001 \(T-0001\)/);
  for (const h of ["What changed", "Documents written", "Verdicts", "Skipped and why", "Open risks", "Settings to add", "Enforcement level of the host", "Usage", "Final tracker"]) assert.match(report, new RegExp(`## ${h}`));
  assert.match(report, new RegExp(`Commit: ${sha} on smsai/T-0001-add-a-greeting-function`));
  assert.match(report, /- src\/index\.js \(implementation\)/);
  assert.match(report, /LLD: docs\/lld\/LLD-000001\.md|lld: docs\/lld\/LLD-000001\.md/);
  assert.match(report, /security-review \(security, attempt [^)]*\): pass/);
  assert.match(report, /qa \(qa, attempt [^)]*\): pass/);
  assert.match(report, /not available on this host/);
  assert.match(report, /\| 4 \| qa \|/);
  assert.match(report, /sec-1: `npm run lint` -> exit 0/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.equal(git(fx.dir, "rev-parse", "HEAD").trim(), sha);
  assert.match(must(await fx.cli("log", "--tail", "50")), /report\.write/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  assert.match(must(await fx.cli("status")), /Nothing is running or waiting|wait/);
});

test("one branch per task: the commit is refused on the base branch and on any branch but the task's", async () => {
  const { fx } = await cleared();
  const branch = git(fx.dir, "branch", "--show-current").trim();
  assert.equal(branch, "smsai/T-0001-add-a-greeting-function");
  git(fx.dir, "switch", "-q", "main");
  const onBase = await fx.cli(...COMMIT);
  assert.equal(onBase.code, 1);
  assert.match(onBase.out, /HEAD is on main, not the task branch smsai\/T-0001-add-a-greeting-function/);
  assert.equal(git(fx.dir, "rev-list", "--count", "main").trim(), "2", "main has only its two earlier commits");
  git(fx.dir, "switch", "-q", "-c", "other");
  const other = await fx.cli(...COMMIT);
  assert.equal(other.code, 1);
  assert.match(other.out, /HEAD is on other/);
  git(fx.dir, "switch", "-q", branch);
  assert.match(must(await fx.cli(...COMMIT)), /Committed/);
});

test("no clearance: a commit before the QA pass is refused, and a QA pass with nothing staged is rejected", async () => {
  const run = await toReviews();
  const early = await run.fx.cli(...COMMIT);
  assert.equal(early.code, 1);
  assert.match(early.out, /There is nothing to commit: task T-0001 is running/);
  // the secret scan of the security review needs something staged (R61): it fails closed on an empty index
  git(run.fx.dir, "reset", "-q");
  const none = await review(run, "security-review", "sec-0");
  assert.equal(none.code, 1);
  assert.match(none.out, /no passing smsai check run|no-evidence|check run/);
  git(run.fx.dir, "add", "src/index.js");
  must(await review(run, "security-review", "sec-1"));
  git(run.fx.dir, "reset", "-q");
  const qa = await review(run, "qa", "qa-1");
  assert.equal(qa.code, 1);
  assert.match(qa.out, /cannot clear the change: nothing is staged/);
  // staging a different tree after the security review means it differs from the one it passed on: the review runs
  // again before QA can start
  writeFileSync(join(run.fx.dir, "src/index.js"), GOOD + "export const bye = () => 'bye';\n");
  git(run.fx.dir, "add", "src/index.js");
  const qa2 = await run.fx.cli("stage", "start", "qa");
  assert.equal(qa2.code, 1);
  assert.match(qa2.out, /security-review \(needs fix\)/);
  assert.equal(git(run.fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0");
});

test("gate 2027-01-01: a file staged during QA after the security pass reopens the security review, and the run completes", async () => {
  const run = await toReviews();
  must(await review(run, "security-review", "sec-1"));
  // QA starts on the reviewed tree, then stages one more test file, so its pass cannot be the clearance.
  const qa = await run.submit("qa", { outcome: "pass", changed_paths: ["docs/qa/QA-000001.md", "test/extra.test.js"], produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }] }, async () => {
    run.fx.write("docs/qa/QA-000001.md", `---json\n{"id":"QA-000001","title":"QA-000001"}\n---\n# Report\n\n## Round 1\n\npass\n`);
    run.fx.write("test/extra.test.js", "// extra\n");
    git(run.fx.dir, "add", "test/extra.test.js");
    const c = await run.fx.cli("check", "--id", "qa-1", "--", "npm", "run", "test");
    assert.equal(c.code, 0, c.out + c.err);
    return ["qa-1"];
  });
  assert.equal(qa.code, 1);
  assert.match(qa.out, /not the tree the Security Reviewer passed on/);
  // The Lead does what the runner says: the security review starts again on the new tree (it used to be refused as done).
  const items = async (): Promise<string[]> => (await run.fx.json<{ items: Array<{ name: string; status: string }> }>("run", "resume")).items.map((i) => `${i.name}:${i.status}`);
  must(await review(run, "security-review", "sec-2"));
  assert.ok((await items()).includes("security-review:done"));
  // The second QA pass lists the test file it added, as every staged path must be listed by an accepted handoff.
  const qa2 = must(await run.submit("qa", { outcome: "pass", changed_paths: ["docs/qa/QA-000001.md", "test/extra.test.js"], produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }] }, async () => {
    const c = await run.fx.cli("check", "--id", "qa-2", "--", "npm", "run", "test");
    assert.equal(c.code, 0, c.out + c.err);
    return ["qa-2"];
  }));
  assert.match(qa2, /Clearance recorded for tree/);
  must(await run.fx.cli(...COMMIT));
  assert.equal(git(run.fx.dir, "rev-list", "--count", "main..HEAD").trim(), "1");
});

test("gate 2027-01-01: a design superseded after a QA finding runs through its stage, and later stages build on the new design only", async () => {
  const run = await toReviews();
  must(await review(run, "security-review", "sec-1"));
  // QA fails with a finding on the design: the Architect owns it, so the runner reopens the lld stage.
  run.fx.write("docs/qa/QA-000001.md", `---json\n{"id":"QA-000001","title":"QA-000001"}\n---\n# Report\n\n## Round 1\n\nfail\n`);
  const qa = await run.submit("qa", { outcome: "fail", findings: [{ id: "F1", summary: "a criterion has no test", owner: "architect" }], changed_paths: ["docs/qa/QA-000001.md"], produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }] }, async () => {
    const c = await run.fx.cli("check", "--id", "qa-0", "--", "npm", "run", "test");
    assert.equal(c.code, 0, c.out + c.err);
    return ["qa-0"];
  });
  must(qa);
  // The Architect writes the superseding LLD in the reopened lld attempt; the user approves it.
  run.fx.write("docs/lld/LLD-000002.md", LLD("LLD-000002").replace('"title":"LLD-000002"}', '"title":"LLD-000002","supersedes":["LLD-000001"]}'));
  must(await run.submit("lld", { changed_paths: ["docs/lld/LLD-000002.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000002.md" }] }));
  const h = must(await run.fx.cli("approval-view", "LLD-000002")).match(/Body hash \(sha256\): ([0-9a-f]{64})/)![1]!;
  must(await run.fx.cli("approve", "LLD-000002", "--hash", h));
  // Implementation was built on the old design: it runs again, pinned to the new design only.
  const impl = await run.fx.json<Started>("stage", "start", "implementation");
  assert.deepEqual(impl.inputs.filter((i) => i.ref.startsWith("docs/lld/")).map((i) => i.ref), ["docs/lld/LLD-000002.md"]);
  must(await run.submit("implementation", { changed_paths: ["src/index.js", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] }));
  must(await review(run, "security-review", "sec-2"));
  assert.match(must(await review(run, "qa", "qa-2")), /Clearance recorded for tree/);
  must(await run.fx.cli(...COMMIT));
  assert.equal(git(run.fx.dir, "rev-list", "--count", "main..HEAD").trim(), "1");
});

test("R1: a change staged after the clearance voids it, the commit is refused and the reviews reopen", async () => {
  const { fx } = await cleared();
  writeFileSync(join(fx.dir, "src/index.js"), GOOD + "export const bye = () => 'bye';\n");
  git(fx.dir, "add", "src/index.js");
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1);
  assert.match(r.out, /the clearance is void/);
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0");
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}running/);
  const items = (await fx.json<{ items: Array<{ name: string; status: string }> }>("run", "resume")).items;
  assert.deepEqual(items.map((i) => i.status), ["done", "done", "needs fix", "needs fix"]);
  const again = await fx.cli(...COMMIT);
  assert.equal(again.code, 1);
  assert.match(again.out, /nothing to commit: task T-0001 is running/);
});

test("R1: an unstaged edit to a tracked file after the clearance refuses the commit without voiding it", async () => {
  const { fx } = await cleared();
  writeFileSync(join(fx.dir, "src/index.js"), GOOD + "// edited after the tests ran\n");
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1);
  assert.match(r.out, /changed but not staged/);
  git(fx.dir, "checkout", "--", "src/index.js");
  git(fx.dir, "add", "src/index.js");
  assert.match(must(await fx.cli(...COMMIT)), /Committed/);
});

test("R22: a planted secret is refused with file, line and kind but never its value", async () => {
  // A secret in a staged file fails the security review's own secret-scan run (R61), so it can only reach the commit through a
  // file outside the cleared tree: the SEC report, written after the review (plan section 3, "What is cleared").
  const run = await cleared();
  const fake = ["AKIA", "IOSFODNN7EXAMPLQ"].join("");
  run.fx.write("docs/security/SEC-000001.md", `---json\n{"id":"SEC-000001","title":"SEC-000001"}\n---\n# Security review\n\nkey = "${fake}"\n`);
  git(run.fx.dir, "add", "docs/security/SEC-000001.md");
  const r = await run.fx.cli(...COMMIT);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /secret finding/);
  assert.match(r.out, /SEC-000001\.md:\d+/);
  assert.ok(!r.out.includes(fake) && !r.err.includes(fake));
  assert.equal(git(run.fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0");
  // and the scan itself catches it before the review when it is in the tree
  const early = await toReviews();
  early.fx.write("src/index.js", `${GOOD}export const key = "${fake}";\n`);
  git(early.fx.dir, "add", "src/index.js");
  const sec = await review(early, "security-review", "sec-1");
  assert.equal(sec.code, 1);
  assert.ok(!sec.out.includes(fake));
});

test("debug code on an added line is refused", async () => {
  const run = await toReviews(false);
  run.fx.write("src/index.js", `${GOOD}console.log("here");\n`);
  git(run.fx.dir, "add", "src/index.js");
  must(await review(run, "security-review", "sec-1"));
  must(await review(run, "qa", "qa-1"));
  const r = await run.fx.cli(...COMMIT);
  assert.equal(r.code, 1);
  assert.match(r.out, /debug-code/);
});

test("the PR description is never committed (commit-path refusal)", async () => {
  const run = await toReviews(false);
  run.fx.write("src/index.js", GOOD);
  mkdirSync(join(run.fx.dir, "docs"), { recursive: true });
  writeFileSync(join(run.fx.dir, "docs/PR_DESCRIPTION.md"), "# x\n");
  git(run.fx.dir, "add", "src/index.js");
  git(run.fx.dir, "add", "-f", "docs/PR_DESCRIPTION.md");
  must(await review(run, "security-review", "sec-1"));
  must(await review(run, "qa", "qa-1"));
  const r = await run.fx.cli(...COMMIT);
  assert.equal(r.code, 1);
  assert.match(r.out, /PR description is never committed/);
  assert.ok(!existsSync(join(run.fx.dir, ".git/hooks/ran")));
});

test("R55: a planted pre-commit hook does not run during the runner's commit", async () => {
  const { fx } = await cleared();
  const hook = join(fx.dir, ".git/hooks/pre-commit");
  writeFileSync(hook, `#!/bin/sh\ntouch "${join(fx.dir, "hook-ran")}"\nexit 1\n`, { mode: 0o755 });
  must(await fx.cli(...COMMIT));
  assert.ok(!existsSync(join(fx.dir, "hook-ran")));
});

test("R35: recovery records a commit that exists but was never recorded, and makes no second commit", async () => {
  const { fx } = await cleared();
  // The runner "died" after committing: the same cleared tree is committed by hand, then commit is called.
  git(fx.dir, "-c", "core.hooksPath=/dev/null", "commit", "-q", "--no-verify", "-m", "interrupted");
  const sha = git(fx.dir, "rev-parse", "HEAD").trim();
  const r = must(await fx.cli(...COMMIT));
  assert.match(r, new RegExp(`Commit ${sha} for T-0001 already existed on smsai/T-0001-add-a-greeting-function`));
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "1");
});

test("regenerating an index or writing the QA report after the clearance does not void it", async () => {
  const { fx } = await cleared();
  fx.write("docs/qa/QA-000001.md", "---json\n{\"id\":\"QA-000001\",\"title\":\"QA\"}\n---\nreport\n");
  must(await fx.cli("reindex"));
  assert.match(must(await fx.cli(...COMMIT)), /Committed/);
});

test("plan section 8 item 18: the commit is refused for a staged change that no accepted handoff lists, and names it", async () => {
  const run = await toReviews();
  const { fx } = run;
  fx.write("src/sneaky.js", "export const sneaky = 1;\n");
  git(fx.dir, "add", "src/sneaky.js");
  must(await review(run, "security-review", "sec-1"));
  must(await review(run, "qa", "qa-1"));
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /listed by no accepted handoff/);
  assert.match(r.out, /src\/sneaky\.js/);
  assert.doesNotMatch(r.out, /src\/index\.js/, "the listed change is not named");
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0", "nothing was committed");
  git(fx.dir, "reset", "-q", "--", "src/sneaky.js");
});

test("plan section 3: a security review or QA handoff without its report is rejected, with a blocked handoff still allowed", async () => {
  const run = await toReviews();
  const r = await run.submit("security-review", { outcome: "pass" }, async () => {
    const c = await run.fx.cli("check", "--id", "sec-x", "--", "npm", "run", "lint");
    assert.equal(c.code, 0, c.out + c.err);
    return ["sec-x", secretScanRun(run.fx, "sec-x-scan")];
  });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /must produce its security-report document/);
});

test("R33 before the commit (plan section 8 item 3): a document citing an id that does not exist after the clearance refuses the commit", async () => {
  const run = await cleared();
  const { fx } = run;
  fx.write("docs/lld/LLD-000002.md", `---json\n{"id":"LLD-000002","title":"x"}\n---\n# L\n\n- BR-GHOST-001\n`);
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /traceability gate failed/);
  assert.match(r.out, /BR-GHOST-001/);
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0", "nothing was committed");
});

test("R39: the commit is refused when the base branch added a different document with the same id", async () => {
  const { fx } = await cleared();
  const wt = tempDir("smsai-wt-");
  git(fx.dir, "worktree", "add", "-q", "--detach", wt, "main");
  mkdirSync(join(wt, "docs/lld"), { recursive: true });
  writeFileSync(join(wt, "docs/lld/LLD-000001.md"), LLD("LLD-000001").replace("greeting", "something else"));
  git(wt, "add", "-A");
  git(wt, "-c", "user.email=a@example.invalid", "-c", "user.name=A", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "other lld");
  git(fx.dir, "branch", "-f", "main", git(wt, "rev-parse", "HEAD").trim());
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /Commit refused: 1 document id\(s\) collide with the base branch, first: LLD-000001 is also a different document on main/);
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0", "nothing was committed");
});

test("m1/smoke 2026-12-20: the runner's staging after a security pass and a staged handoff file do not change the tree QA must match", async () => {
  const run = await toReviews();
  // The security handoff lists a file inside the reviewed tree besides its report: the runner must not stage it after
  // recording the tree the review passed on.
  run.fx.write("docs/security/SEC-000001.md", `---json\n{"id":"SEC-000001","title":"SEC-000001"}\n---\n# Report\n\n## Round 1\n\npass\n`);
  run.fx.write("docs/bugs/notes.md", "notes\n");
  must(await run.submit("security-review", { outcome: "pass", changed_paths: ["docs/security/SEC-000001.md", "docs/bugs/notes.md"], produced: [{ kind: "security-report", path: "docs/security/SEC-000001.md" }] }, async () => {
    const c = await run.fx.cli("check", "--id", "sec-1", "--", "npm", "run", "lint");
    assert.equal(c.code, 0, c.out + c.err);
    return ["sec-1", secretScanRun(run.fx, "sec-1-scan")];
  }));
  assert.doesNotMatch(git(run.fx.dir, "diff", "--cached", "--name-only"), /docs\/bugs\/notes\.md/);
  // A handoff file someone staged (the user's `git add -A`) is the runner's working file, not product.
  run.fx.write("docs/handoffs/qa-att-x.json", "{}\n");
  git(run.fx.dir, "add", "docs/handoffs/qa-att-x.json");
  assert.match(must(await review(run, "qa", "qa-1")), /Clearance recorded for tree/);
});

test("smsai add: an agent stages its own files through the runner, inside its stage's write scope only", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- lld, implementation, security-review, qa\n");
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  const none = await fx.cli("add", "docs/lld/LLD-000001.md");
  assert.equal(none.code, 1);
  assert.match(none.out, /none is open/);
  // stage start names the confirmed check commands exactly as smsai check accepts them; an LLD stage reserves no id
  const started = must(await fx.cli("stage", "start", "lld"));
  assert.match(started, /\n {2}check \(test\): smsai check -- \S/);
  assert.doesNotMatch(started, /document id:/);
  fx.write("docs/lld/LLD-000001.md", LLD("LLD-000001"));
  fx.write("src/index.js", GOOD);
  fx.write("docs/handoffs/lld-x.json", "{}\n");
  const outside = await fx.cli("add", "src/index.js");
  assert.equal(outside.code, 1);
  assert.match(outside.out, /may not write this path/);
  assert.match((await fx.cli("add", ".smsai/tasks.json")).out, /never staged by an agent/);
  assert.match((await fx.cli("add", "docs/handoffs/lld-x.json")).out, /handoff files/);
  assert.equal(git(fx.dir, "diff", "--cached", "--name-only").trim(), "");
  assert.match(must(await fx.cli("add", "docs/lld/LLD-000001.md")), /Staged 1 file\(s\) for lld/);
  assert.equal(git(fx.dir, "diff", "--cached", "--name-only").trim(), "docs/lld/LLD-000001.md");
});
