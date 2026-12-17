// R33: "Every requirement is traced to a design item, a task and a test."
// Plan test (second half): "Run the gate on the sample projects' tests written in the `covers:` form for each framework: no false failures."
// The first half (removed test, nonexistent requirement id) is covered by trace.test.ts and e2e-gaps.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { scanTestSource } from "../documents/test-scan.ts";
import { projectTests, traceProblems } from "./trace.ts";

const doc = (id: string, body: string, meta: Record<string, unknown> = {}): string => `---json\n${JSON.stringify({ id, title: id, ...meta })}\n---\n${body}`;
const BRD = doc("BRD-000001", "# B\n\n## BR-PAY-001: pay\n\n- BR-PAY-001.AC1: pays the amount\n- BR-PAY-001.AC2: rejects a negative amount\n");
const LLD = doc("LLD-000001", "# L\n\n## Scope\n\n- BR-PAY-001: pay\n- BR-PAY-001.AC1: pays the amount\n- BR-PAY-001.AC2: rejects a negative amount\n\n## Planned tests\n\n- BR-PAY-001.AC1: a unit test pays 10\n- BR-PAY-001.AC2: a unit test pays -1\n", { task: "t" });

const FRAMEWORKS: Record<string, { file: string; text: string }> = {
  "node:test (JS)": { file: "test/pay.test.js", text: "// covers: BR-PAY-001.AC1\ntest('pays', () => {});\n\n// covers: BR-PAY-001.AC2\ntest('rejects a negative amount', () => {});\n" },
  "jest/vitest (TS)": { file: "src/pay.spec.ts", text: "// covers: BR-PAY-001.AC1\nit('pays', () => {});\n\n// covers: BR-PAY-001.AC2\nit('rejects negative', () => {});\n" },
  "pytest (Python)": { file: "tests/test_pay.py", text: "# covers: BR-PAY-001.AC1\ndef test_pays():\n    pass\n\n\n# covers: BR-PAY-001.AC2\ndef test_rejects_negative():\n    pass\n" },
  "go test": { file: "pay/pay_test.go", text: "// covers: BR-PAY-001.AC1\nfunc TestPays(t *testing.T) {\n}\n\n// covers: BR-PAY-001.AC2\nfunc TestRejectsNegative(t *testing.T) {\n}\n" },
  "JUnit (Java)": { file: "src/test/java/PayTest.java", text: "class PayTest {\n  // covers: BR-PAY-001.AC1\n  @Test\n  void pays() {}\n\n  // covers: BR-PAY-001.AC2\n  @Test\n  void rejectsNegative() {}\n}\n" },
  "JUnit (Kotlin)": { file: "src/test/kotlin/PayTest.kt", text: "class PayTest {\n  // covers: BR-PAY-001.AC1\n  @Test\n  fun pays() {}\n\n  // covers: BR-PAY-001.AC2\n  @Test\n  fun rejectsNegative() {}\n}\n" },
};

for (const [name, f] of Object.entries(FRAMEWORKS)) {
  test(`R33: ${name}: tests in the covers: form are read, and the traceability gate raises no false failure`, () => {
    const dir = tempDir("smsai-r33-");
    const put = (rel: string, t: string): void => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), t); };
    put("docs/brd/BRD-000001.md", BRD);
    put("docs/lld/LLD-000001.md", LLD);
    put(f.file, f.text);
    const read = scanTestSource(f.file, f.text);
    assert.deepEqual(read.flatMap((t) => t.covers).sort(), ["BR-PAY-001.AC1", "BR-PAY-001.AC2"], "covers: not read");
    assert.equal(projectTests(dir).length, 2, "the project's test file is not found");
    for (const stage of ["lld", "implementation"]) {
      const problems = traceProblems({ projectDir: dir, runDir: join(dir, "run"), stage, attempt: "a1", checkRuns: [] });
      assert.deepEqual(problems, [], `${stage}: ${JSON.stringify(problems)}`);
    }
    // Negative control: the same project fails the QA phase without a passing run, so the empty results above are not a gate that checks nothing.
    const qa = traceProblems({ projectDir: dir, runDir: join(dir, "run"), stage: "qa", attempt: "a1", checkRuns: [] });
    assert.ok(qa.some((p) => p.code === "no-passing-test"), JSON.stringify(qa));
  });
}
