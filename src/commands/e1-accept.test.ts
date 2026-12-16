// `smsai accept` and `smsai abort` write the final report and remove the run folder (plan section 1 item 8, section 2 "Kept after the
// run", section 9 item 7), through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { projectSlug } from "../usage/index.ts";
import { fixture, git, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

async function started(tier = "small"): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  fx.write(".smsai/plan.md", "# Plan\n- a plan\n");
  const hash = must(await fx.cli("approval-view", "plan", "T-0001", "--file", ".smsai/plan.md")).match(/sha256\): ([0-9a-f]{64})/)![1]!;
  must(await fx.cli("approve", "plan", "T-0001", "--hash", hash));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", tier, "--plan", ".smsai/plan.md"));
  return fx;
}

test("abort: the final report is written, the run folder is removed, and the branch and the agents' files stay", async () => {
  const fx = await started();
  const records = tempDir("smsai-claude-");
  fx.env["CLAUDE_CONFIG_DIR"] = records;
  const dir = join(records, "projects", projectSlug(fx.dir));
  mkdirSync(dir, { recursive: true });
  const line = (id: string, input: number, output: number): string =>
    JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), sessionId: "s1", message: { id, model: "claude-test-model", usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  writeFileSync(join(dir, "s1.jsonl"), `${line("m1", 100, 20)}\n${line("m2", 50, 5)}\n`);
  fx.write("src/wip.js", "export const wip = 1;\n"); // an agent's file, left in the working tree
  const out = must(await fx.cli("abort", "T-0001"));
  assert.match(out, /Task T-0001 was aborted\. The agents' changes, the task branch and any commit stay\. Final report: \.smsai\/reports\/run-T-0001\.md/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "smsai/T-0001-add-a-greeting-function");
  assert.ok(existsSync(join(fx.dir, "src/wip.js")));
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  assert.match(report, /Outcome: aborted/);
  assert.match(report, /Commit: none/);
  assert.match(report, /lld not finished \(planned\): the task was aborted/);
  assert.match(report, /2 request\(s\) in the run's time window: input 150, output 25/);
  assert.match(report, /no price for this model|estimated cost/);
  assert.match(report, /## Enforcement level of the host\n- claude-code: (enforced|not enforced)/);
  assert.match(report, /\| 1 \| lld \|/);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}rejected \/ aborted/);
  assert.match(must(await fx.cli("log", "--tail", "50")), /run\.abort/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  must(await fx.cli("status"));
});

test("abort of a task that has no run keeps the short message and writes no report", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("tasks", "add", "something"));
  assert.match(must(await fx.cli("abort", "T-0001")), /Task T-0001 was aborted\. The agents' changes stay in the working tree\./);
  assert.ok(!existsSync(join(fx.dir, ".smsai/reports")));
});

test("accept refuses a task that is not waiting for acceptance and writes nothing", async () => {
  const fx = await started();
  const r = await fx.cli("accept", "T-0001");
  assert.equal(r.code, 1);
  assert.match(r.out, /Task T-0001 is running; the event accepted does not apply/);
  assert.ok(existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.ok(!existsSync(join(fx.dir, ".smsai/reports")));
  const unknown = await fx.cli("accept", "T-0099");
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, /There is no task T-0099/);
});

test("accept finishes a cut-off accept: a run folder left behind a PR-open task with its report is removed", async () => {
  const fx = await started("trivial");
  fx.write("src/index.js", "export const hello = () => 'hello!';\n");
  git(fx.dir, "add", "src/index.js");
  for (const [id, script] of [["lint-1", "lint"], ["test-1", "test"]] as const) must(await fx.cli("check", "--id", id, "--", "npm", "run", script));
  const s = await fx.json<{ attempt: string; inputs: Array<{ ref: string; sha256: string }> }>("stage", "start", "implementation");
  fx.write("agent-out/h.json", JSON.stringify({ schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: ["src/index.js"], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: ["lint-1", "test-1"] }));
  must(await fx.cli("handoff", "check", "agent-out/h.json"));
  must(await fx.cli("commit", "--title", "Fix the greeting", "--summary", "s", "--test", "npm test"));
  must(await fx.cli("accept", "T-0001"));
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  mkdirSync(join(fx.dir, ".smsai/runs/run-T-0001"), { recursive: true });
  writeFileSync(join(fx.dir, ".smsai/runs/run-T-0001/leftover.txt"), "x");
  const again = must(await fx.cli("accept", "T-0001"));
  assert.match(again, /accepted; it is now PR open/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.ok(existsSync(join(fx.dir, ".smsai/reports/run-T-0001.md")));
});
