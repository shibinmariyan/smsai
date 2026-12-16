// The trivial tier's clearance is the runner's own gates (plan section 3, "The trivial tier (decision K3)"), through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};
const COMMIT = ["commit", "--title", "Fix the greeting", "--summary", "A one-line fix.", "--test", "npm test"];
const GOOD = "export const hello = () => 'hello!';\n";
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Started { attempt: string; inputs: Array<{ ref: string; sha256: string }> }
interface Trivial { fx: Fx; submit(checks: string[]): Promise<{ code: number; out: string; err: string }>; check(id: string, script: "lint" | "test"): Promise<void> }

async function trivialRun(): Promise<Trivial> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "fix the greeting punctuation"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  fx.write(".smsai/plan.md", "# Plan\n- implementation only, then the runner gates (tier chosen by the user)\n");
  const hash = must(await fx.cli("approval-view", "plan", "T-0001", "--file", ".smsai/plan.md")).match(/sha256\): ([0-9a-f]{64})/)![1]!;
  must(await fx.cli("approve", "plan", "T-0001", "--hash", hash));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "trivial", "--plan", ".smsai/plan.md"));
  fx.write("docs/impl/IMPL-000001.md", "---json\n{\"id\":\"IMPL-000001\",\"title\":\"IMPL-000001\"}\n---\n# Implementation\n");
  let n = 0;
  return {
    fx,
    async check(id, script) {
      const c = await fx.cli("check", "--id", id, "--", "npm", "run", script);
      assert.equal(c.code, 0, c.out + c.err);
    },
    async submit(checks) {
      const s = await fx.json<Started>("stage", "start", "implementation");
      const rec = {
        schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: ["src/index.js", "docs/impl/IMPL-000001.md"],
        outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: checks, produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }],
      };
      fx.write(`agent-out/h${++n}.json`, JSON.stringify(rec));
      return fx.cli("handoff", "check", `agent-out/h${n}.json`);
    },
  };
}

test("trivial: the runner gates pass, the commit is made, and the report says there was no review and no QA clearance", async () => {
  const { fx, submit, check } = await trivialRun();
  fx.write("src/index.js", GOOD);
  git(fx.dir, "add", "src/index.js");
  await check("lint-1", "lint");
  await check("test-1", "test");
  const out = must(await submit(["lint-1", "test-1"]));
  assert.match(out, /The runner gates passed for tree [0-9a-f]{12}: this is not a security review or a QA clearance/);
  assert.doesNotMatch(out, /Clearance recorded|cleared/i);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for acceptance {2}trivial/);

  const c = must(await fx.cli(...COMMIT));
  assert.match(c, /Committed [0-9a-f]{40} for T-0001/);
  const sha = git(fx.dir, "rev-parse", "HEAD").trim();
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "smsai/T-0001-fix-the-greeting-punctuation");
  assert.equal(git(fx.dir, "show", "--name-only", "--format=", "HEAD").trim(), "src/index.js");
  const message = git(fx.dir, "log", "-1", "--format=%B");
  assert.match(message, /Tier: trivial \(runner gates only: no security review, no QA clearance\)\nGated tree: [0-9a-f]{64}/);
  assert.doesNotMatch(message, /Cleared tree/);
  assert.match(readFileSync(join(fx.dir, "docs/PR_DESCRIPTION.md"), "utf8"), /trivial: no security review, no QA clearance/);

  must(await fx.cli("accept", "T-0001"));
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  assert.equal(report.split("\n")[0], "trivial: no security review, no QA clearance");
  assert.match(report, /runner gates \(trivial tier, tree [0-9a-f]{12}\): passed secret scan, debug-code scan, lint \(lint-1\), full suite \(test-1\); no confirmed command, so not run: type check/);
  assert.match(report, /the change was not reviewed for security and not cleared by QA/);
  assert.match(report, new RegExp(`Commit: ${sha}`));
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
});

test("trivial: a handoff that fails a gate is rejected and the attempt stays open; each reason is named", async () => {
  const { fx, submit, check } = await trivialRun();
  // too many files, a dependency manifest, an authentication path, debug code and a secret
  const fake = ["AKIA", "IOSFODNN7EXAMPLQ"].join("");
  fx.write("src/index.js", GOOD + "console.log('x');\n");
  fx.write("src/a.js", "export const a = 1;\n");
  fx.write("src/auth/login.js", "export const login = () => 1;\n");
  fx.write("src/k.js", `export const k = "${fake}";\n`);
  fx.write("package.json", JSON.stringify({ name: "sample-app", version: "1.0.1", scripts: { test: "node -e \"process.exit(0)\"", lint: "node --version" } }, null, 2) + "\n");
  git(fx.dir, "add", "-A", "src", "package.json");
  const r = await submit([]);
  assert.equal(r.code, 1);
  assert.match(r.out, /the runner gates for implementation failed/);
  assert.match(r.out, /5 files are staged; the trivial tier allows 3/);
  assert.match(r.out, /dependency manifest: package\.json/);
  assert.match(r.out, /authentication: src\/auth\/login\.js/);
  assert.match(r.out, /secret scan: 1 finding\(s\), first src\/k\.js/);
  assert.match(r.out, /debug-code scan: 1 finding\(s\), first src\/index\.js/);
  assert.match(r.out, /lint: no passing smsai check run of `npm run lint` is cited/);
  assert.match(r.out, /full suite: no passing smsai check run of `npm run test` is cited/);
  assert.ok(!r.out.includes(fake));
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}running/);
  // a small change, but only the lint run is cited
  git(fx.dir, "reset", "-q");
  git(fx.dir, "checkout", "--", "package.json");
  for (const f of ["src/a.js", "src/auth/login.js", "src/k.js"]) writeFileSync(join(fx.dir, f), "");
  git(fx.dir, "clean", "-fdq", "src");
  fx.write("src/index.js", GOOD);
  git(fx.dir, "add", "src/index.js");
  await check("lint-1", "lint");
  const partial = await submit(["lint-1"]);
  assert.equal(partial.code, 1);
  assert.match(partial.out, /full suite: no passing smsai check run of `npm run test` is cited/);
  assert.doesNotMatch(partial.out, /lint: no passing/);
  // a run that finished before the staged file last changed is not evidence for this tree
  await check("test-1", "test");
  await sleep(30);
  const later = new Date();
  utimesSync(join(fx.dir, "src/index.js"), later, later);
  const stale = await submit(["lint-1", "test-1"]);
  assert.equal(stale.code, 1);
  assert.match(stale.out, /check run lint-1 finished before a staged file last changed/);
  // checks run again after the last edit pass the gates
  await check("lint-2", "lint");
  await check("test-2", "test");
  assert.match(must(await submit(["lint-2", "test-2"])), /runner gates passed/);
});

test("trivial: a change staged after the gates voids them; the commit is refused and the developer hands off again", async () => {
  const { fx, submit, check } = await trivialRun();
  fx.write("src/index.js", GOOD);
  git(fx.dir, "add", "src/index.js");
  await check("lint-1", "lint");
  await check("test-1", "test");
  must(await submit(["lint-1", "test-1"]));
  fx.write("src/index.js", GOOD + "export const bye = () => 'bye';\n");
  git(fx.dir, "add", "src/index.js");
  const r = await fx.cli(...COMMIT);
  assert.equal(r.code, 1);
  assert.match(r.out, /the staged tree is not the tree the runner gates passed on, so that record is void/);
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0");
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}running/);
  const items = (await fx.json<{ items: Array<{ name: string; status: string }> }>("run", "resume")).items;
  assert.deepEqual(items.map((i) => `${i.name}:${i.status}`), ["implementation:needs fix"]);
  await sleep(30);
  await check("lint-2", "lint");
  await check("test-2", "test");
  assert.match(must(await submit(["lint-2", "test-2"])), /runner gates passed/);
  assert.match(must(await fx.cli(...COMMIT)), /Committed/);
});

test("trivial: nothing staged, and a commit asked for before the gates, are refused", async () => {
  const { fx, submit, check } = await trivialRun();
  await check("lint-1", "lint");
  await check("test-1", "test");
  const none = await submit(["lint-1", "test-1"]);
  assert.equal(none.code, 1);
  assert.match(none.out, /nothing is staged/);
  const early = await fx.cli(...COMMIT);
  assert.equal(early.code, 1);
  assert.match(early.out, /There is nothing to commit: task T-0001 is running/);
});
