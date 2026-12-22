import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serializeDocument } from "../docs/frontmatter.ts";
import { createHash } from "node:crypto";
import { approvePlan, fixture, git, SAMPLE_PROJECT, type Fx } from "./fixture.ts";
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

async function initialised(): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  return fx;
}
const factsHash = async (fx: Fx): Promise<string> => (await fx.json<{ sha256: string }>("init", "--scan")).sha256;

async function confirm(fx: Fx): Promise<void> {
  must(await fx.cli("init", "--confirm", "--hash", await factsHash(fx)));
  // Confirming the source folders changes the generated settings (decision M1-3); sync writes them.
  must(await fx.cli("sync"));
}

/** The runner creates the task branch only from a clean tree: the user commits what setup generated first. */
function commitAll(fx: Fx): void {
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
}

const doc = (id: string, body: string): string => serializeDocument({ id, title: id }, body);

test("init: a task before confirmation waits; --confirm needs the exact hash and moves the task on", async () => {
  const fx = await initialised();
  const t = await fx.cli("tasks", "add", "add a greeting endpoint");
  must(t);
  assert.match(t.out, /waiting for init/);
  const bad = await fx.cli("init", "--confirm", "--hash", "0".repeat(64));
  assert.equal(bad.code, 1);
  assert.match(bad.out, /not the current/);
  assert.equal((await fx.cli("init", "--confirm")).code, 2);
  must(await fx.cli("init", "--confirm", "--hash", await factsHash(fx)));
  assert.match((await fx.cli("tasks")).out, /T-0001 {2}planning/);
  assert.match((await fx.cli("status")).out, /Nothing is running|wait/);
});

test("refusals print the catalog text and exit 1; usage errors exit 2", async () => {
  const fx = await initialised();
  await confirm(fx);
  must(await fx.cli("tasks", "add", "change something"));
  const PLAN = "# Plan\n- lld, implementation, security-review, qa\n";
  const hash = sha256(PLAN);
  // a plan the runner never stored is refused before anything else
  const unstored = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash);
  assert.equal(unstored.code, 1);
  assert.match(unstored.out, /No plan is stored/);
  // stored and shown by the approval view (stdin), which moves the task to waiting for approval; not approved yet
  must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  assert.equal(readFileSync(join(fx.dir, ".smsai/plans", `${hash}.md`), "utf8"), PLAN);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for approval/);
  const r2 = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash);
  assert.equal(r2.code, 1);
  assert.match(r2.out, /Nothing starts before approval/);
  // approve without a shown view is refused
  const wrong = await fx.cli("approve", "plan", "T-0001", "--hash", "f".repeat(64), "--tier", "small");
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /never shown at this hash/);
  must(await fx.cli("approve", "plan", "T-0001", "--hash", hash, "--tier", "small"));
  // unconfirmed command for check, unknown stage, a decision command that is not ours
  assert.equal((await fx.cli("check", "--", "rm", "-rf", "x")).code, 1);
  commitAll(fx);
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  const skipMandatory = await fx.cli("skip", "qa", "--reason", "no time");
  assert.equal(skipMandatory.code, 1);
  assert.match(skipMandatory.out, /qa is mandatory and cannot be skipped/);
  const skipped = await fx.cli("stage", "start", "implementation");
  assert.equal(skipped.code, 1);
  assert.match(skipped.out, /lld/);
  assert.equal((await fx.cli("approve", "BRD-000001")).code, 2);
});

interface Started { attempt: string; inputs: Array<{ ref: string; sha256: string }> }

test("a small-tier run through the CLI: lld, implementation, security-review, qa with real checks", async () => {
  const fx = await initialised();
  await confirm(fx);
  must(await fx.cli("tasks", "add", "add a greeting endpoint"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- lld, implementation, security-review, qa\n");
  commitAll(fx);
  const start = must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  assert.match(start, /Run run-T-0001 started for T-0001 on the small tier with 4 stages/);
  assert.match(start, /branch: smsai\/T-0001-add-a-greeting-endpoint \(from main\)/);
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "smsai/T-0001-add-a-greeting-endpoint");

  let n = 0;
  const submit = async (stage: string, over: Record<string, unknown>, prep?: () => Promise<string[]>): Promise<string> => {
    const s = await fx.json<Started & { ok: boolean }>("stage", "start", stage);
    assert.ok(s.ok, stage);
    const checks = prep ? await prep() : []; // check runs are made inside the attempt (R61)
    const rec = {
      schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: [], outcome: "done",
      findings: [], blockers: [], injection_flags: [], citations: [], check_runs: checks, ...over,
    };
    const rel = `agent-out/h${++n}.json`;
    fx.write(rel, JSON.stringify(rec));
    return must(await fx.cli("handoff", "check", rel));
  };

  // lld: a document the user must approve before implementation
  fx.write("docs/lld/LLD-000001.md", doc("LLD-000001", "## Scope\n\n### In scope\n\n- greeting\n\n## Decisions\n\n- none\n\n## Risks\n\n- none\n\n## Open questions\n\n- none\n"));
  const lld = await submit("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] });
  assert.match(lld, /awaiting approval: docs\/lld\/LLD-000001\.md/);
  const blocked = await fx.cli("stage", "start", "implementation");
  assert.equal(blocked.code, 1);
  assert.match(blocked.out, /not approved/);
  const lldView = must(await fx.cli("approval-view", "LLD-000001"));
  assert.match(lldView, /Approval view: LLD-000001/);
  const lldHash = lldView.match(/Body hash \(sha256\): ([0-9a-f]{64})/)![1]!;
  must(await fx.cli("approve", "LLD-000001", "--hash", lldHash));
  assert.match(readFileSync(join(fx.dir, "docs/lld/LLD-000001.md"), "utf8"), /"approved"/);

  // implementation
  fx.write("docs/impl/IMPL-000001.md", doc("IMPL-000001", "# Implementation\n"));
  await submit("implementation", { changed_paths: ["src/index.js", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] });

  // The change is staged before the reviews: the clearance names the staged tree (plan section 3, QA clearance).
  fx.write("src/index.js", "export const hello = () => 'hello';\nexport const greet = (n) => `hello ${n}`;\n");
  git(fx.dir, "add", "src/index.js");

  // security-review and qa cite real `smsai check` runs of confirmed commands
  // each review ends with its report, which the handoff produces (plan section 3, Documents)
  const report = (id: string) => `---json\n{"id":"${id}","title":"${id}"}\n---\n# Report\n\n## Round 1\n\npass\n`;
  fx.write("docs/security/SEC-000001.md", report("SEC-000001"));
  await submit("security-review", { outcome: "pass", changed_paths: ["docs/security/SEC-000001.md"], produced: [{ kind: "security-report", path: "docs/security/SEC-000001.md" }] }, async () => {
    const c1 = await fx.cli("check", "--id", "sec-1", "--", "npm", "run", "lint");
    assert.equal(c1.code, 0, c1.out + c1.err);
    const scan = await fx.cli("check", "--secret-scan", "--id", "sec-scan");
    assert.equal(scan.code, 0, scan.out + scan.err);
    assert.match(scan.out, /check sec-scan: passed/);
    assert.equal((await fx.cli("check", "--secret-scan", "--", "npm", "test")).code, 2, "the scan runs no command");
    return ["sec-1", "sec-scan"];
  });
  fx.write("docs/qa/QA-000001.md", report("QA-000001"));
  const qa = await submit("qa", { outcome: "pass", changed_paths: ["docs/qa/QA-000001.md"], produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }] }, async () => {
    const c2 = await fx.cli("check", "--id", "qa-1", "--", "npm", "run", "test");
    assert.equal(c2.code, 0, c2.out + c2.err);
    return ["qa-1"];
  });
  assert.match(qa, /qa: passed/);
  assert.match(qa, /Clearance recorded for tree/);
  assert.match(must(await fx.cli("tasks")), /waiting for acceptance/);
  const st = must(await fx.cli("status"));
  assert.match(st, /4 of 4 rows finished/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  assert.match(must(await fx.cli("doctor")), /doctor: ok/);
});

test("a handoff that cites a check that was never run is refused with the catalog text", async () => {
  const fx = await initialised();
  await confirm(fx);
  must(await fx.cli("tasks", "add", "x"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "plan\n");
  commitAll(fx);
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  const s = await fx.json<Started>("stage", "start", "lld");
  writeFileSync(join(fx.dir, "bad.json"), JSON.stringify({ schema: 1, attempt: s.attempt, inputs: [], changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [] }));
  const r = await fx.cli("handoff", "check", "bad.json");
  assert.equal(r.code, 1);
  assert.ok(r.out.length > 0);
});

test("question add, reindex, approval-view of a document and pr-doc", async () => {
  const fx = await initialised();
  const q = await fx.cli("question", "add", "Which auth library?", "--priority", "blocker", "--blocks", "lld");
  assert.equal(q.code, 0, q.out + q.err);
  assert.match(q.out, /Q-001 added/);
  fx.write("docs/brd/BRD-000001.md", doc("BRD-000001", "## Scope\n\n- x\n"));
  must(await fx.cli("reindex"));
  assert.match(readFileSync(join(fx.dir, "docs/brd/index.md"), "utf8"), /BRD-000001/);
  const pr = await fx.cli("pr-doc", "--title", "Add greeting", "--summary", "s", "--test", "npm test", "--base", "main", "--output", "pr.md");
  assert.equal(pr.code, 0, pr.out + pr.err);
});

test("usage reports not available when Claude Code left no records", async () => {
  const fx = await initialised();
  const r = await fx.cli("usage", "--records-root", join(fx.dir, "none"));
  assert.equal(r.code, 0);
  assert.match(r.out, /not available/);
});
