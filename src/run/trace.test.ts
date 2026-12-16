// R33 at stage ends (plan section 3): the phases the runner picks, and the QA phase's "ran and passed" evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCheck } from "../gates/check.ts";
import { tempDir } from "../test-support/tmp.ts";
import { passingTestsOf, phaseFor, projectTests, traceProblems } from "./trace.ts";

const doc = (id: string, type: "BRD" | "LLD", body: string, meta: Record<string, unknown> = {}): string => `---json\n${JSON.stringify({ id, title: id, ...meta })}\n---\n${body}`;
function project(): { dir: string; write(rel: string, text: string): void } {
  const dir = tempDir("smsai-trace-");
  return { dir, write: (rel, text) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); } };
}

test("R33: the phase is chosen by the stage", () => {
  assert.deepEqual(["lld", "test-spec", "qa", "implementation", "tdd"].map(phaseFor), ["lld", "test-spec", "qa", "any", "any"]);
});

test("R33: tests are read from the project's test files, node_modules excluded, skipped ones set aside", () => {
  const p = project();
  p.write("test/a.test.js", "// covers: BR-PAY-001.AC1\ntest('pays', () => {});\ntest.skip('later', () => {});\n");
  p.write("node_modules/x/b.test.js", "test('vendor', () => {});\n");
  p.write("tests/test_b.py", "def test_two():\n    pass\n");
  const tests = projectTests(p.dir);
  assert.deepEqual(tests.map((t) => `${t.file}::${t.name}`).sort(), ["test/a.test.js::pays", "tests/test_b.py::test_two"]);
  assert.deepEqual(tests.find((t) => t.name === "pays")!.covers, ["BR-PAY-001.AC1"]);
});

test("R33: the LLD phase refuses an LLD citing an id that does not exist, and a requirement the LLDs leave out", () => {
  const p = project();
  p.write("docs/brd/BRD-000001.md", doc("BRD-000001", "BRD", "# B\n\n## BR-PAY-001: pay\n\n- BR-PAY-001.AC1: pays\n"));
  p.write("docs/lld/LLD-000001.md", doc("LLD-000001", "LLD", "# L\n\n## Scope\n\n- BR-GHOST-001\n", { task: "t" }));
  const found = traceProblems({ projectDir: p.dir, runDir: join(p.dir, "run"), stage: "lld", attempt: "a1", checkRuns: [] });
  assert.ok(found.some((f) => f.code === "unknown-id" && f.message.includes("BR-GHOST-001")), JSON.stringify(found));
  assert.ok(found.some((f) => f.code === "no-lld-item" && f.message.includes("BR-PAY-001")), JSON.stringify(found));
});

test("R33: QA clears a criterion only when a test citing it passed in the attempt's own run of a confirmed test command", async () => {
  const p = project();
  const runDir = join(p.dir, ".smsai", "runs", "r1");
  p.write("docs/brd/BRD-000001.md", doc("BRD-000001", "BRD", "# B\n\n## BR-PAY-001: pay\n\n- BR-PAY-001.AC1: pays\n"));
  p.write("test/pay.test.js", "// covers: BR-PAY-001.AC1\ntest('pays', () => {});\n");
  const node = process.execPath;
  const facts = { commands: [{ value: { kind: "test", command: `${node} --version` } }], git: {} };
  const bytes = JSON.stringify(facts);
  p.write(".smsai/facts.json", bytes);
  const { createHash } = await import("node:crypto");
  p.write(".smsai/facts-confirmed.json", JSON.stringify({ facts_sha256: createHash("sha256").update(bytes).digest("hex") }));
  const input = { projectDir: p.dir, runDir, stage: "qa", attempt: "a1" };

  // no run at all: the criterion has a test, but none passed
  const none = traceProblems({ ...input, checkRuns: [] });
  assert.deepEqual(none.map((f) => f.code), ["no-passing-test"]);
  assert.match(none[0]!.message, /BR-PAY-001\.AC1/);

  // a passing run of a command that is not the confirmed test command does not count
  await runCheck({ projectDir: p.dir, runDir, id: "other", command: [node, "-e", "0"], home: p.dir, stamp: { origin: { attempt: "a1", stage: "qa", stageKind: "review", agent: "qa" } } });
  assert.equal(traceProblems({ ...input, checkRuns: ["other"] }).length, 1);

  // the attempt's own run of the confirmed test command counts; another attempt's does not
  await runCheck({ projectDir: p.dir, runDir, id: "theirs", command: [node, "--version"], home: p.dir, stamp: { origin: { attempt: "dev", stage: "implementation", stageKind: "stage", agent: "dev-1" } } });
  assert.equal(traceProblems({ ...input, checkRuns: ["theirs"] }).length, 1);
  await runCheck({ projectDir: p.dir, runDir, id: "mine", command: [node, "--version"], home: p.dir, stamp: { origin: { attempt: "a1", stage: "qa", stageKind: "review", agent: "qa" } } });
  assert.deepEqual(traceProblems({ ...input, checkRuns: ["mine"] }), []);
  assert.deepEqual(passingTestsOf(p.dir, runDir, ["mine"], "a1", projectTests(p.dir)).map((t) => t.name), ["pays"]);

  // remove the test for the criterion: the gate fails with its id
  p.write("test/pay.test.js", "test('pays', () => {});\n");
  const gone = traceProblems({ ...input, checkRuns: ["mine"] });
  assert.deepEqual(gone.map((f) => f.code), ["no-test"]);
  assert.match(gone[0]!.message, /BR-PAY-001\.AC1/);
});
