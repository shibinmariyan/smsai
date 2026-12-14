import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { serializeDocument, hashBody } from "../docs/frontmatter.ts";
import {
  addQuestion, allocateId, answerQuestion, approvalView, detectCollisions, isBlocked, lastShownBody, readQuestions, recordView, reindex,
  renderApprovalView, renumberDocument, scanTestSource, traceGate, verifyApprovals, waiveQuestion, wasShown, writeApproval,
} from "./index.ts";
import { DOC_FOLDERS, type DocType } from "./types.ts";

function project() {
  const root = tempDir();
  const docs = join(root, "docs");
  const smsai = join(root, ".smsai");
  mkdirSync(smsai, { recursive: true });
  const put = (id: string, meta: Record<string, unknown>, body: string): string => {
    const type = id.split("-")[0] as DocType;
    const p = join(docs, DOC_FOLDERS[type], `${id}.md`);
    mkdirSync(join(docs, DOC_FOLDERS[type]), { recursive: true });
    writeFileSync(p, serializeDocument({ id, title: `Title of ${id}`, ...meta }, body));
    return p;
  };
  return { root, docs, smsai, put };
}

const BRD_BODY = "# Pay\n\n## In scope\n\n- card payments\n\n## Out of scope\n\n- refunds\n\n## Requirements\n\n- BR-PAY-001: The system shall take a card.\n  - BR-PAY-001.AC1: valid card succeeds\n  - BR-PAY-001.AC2: expired card is refused\n- BR-PAY-002: The system shall email a receipt.\n  - BR-PAY-002.AC1: receipt sent\n";

test("ids: allocation is sequential per type, from disk and the counter file, and never reuses a deleted number", () => {
  const p = project();
  p.put("BRD-000123", {}, "x\n");
  assert.equal(allocateId(p.docs, p.smsai, "BRD"), "BRD-000124");
  assert.equal(allocateId(p.docs, p.smsai, "BRD"), "BRD-000125");
  assert.equal(allocateId(p.docs, p.smsai, "QA"), "QA-000001");
  assert.equal(allocateId(p.docs, p.smsai, "BUG", { reserved: ["BUG-000009"] }), "BUG-000010");
  assert.ok(existsSync(join(p.smsai, "doc-counters.json")));
  // BRD-000124 was never written to disk: the counter still keeps it taken.
  assert.equal(allocateId(p.docs, p.smsai, "BRD"), "BRD-000126");
});

test("R39: the same id on two branches is reported and the newer, unapproved one is renumbered", () => {
  const p = project();
  const local = p.put("BRD-000124", { tdd: "TDD-000031" }, "local body\n");
  p.put("TDD-000031", { brd: "BRD-000124" }, "design\n");
  const base = [{ path: "brd/BRD-000124.md", hash: hashBody("other branch text") }, { path: "qa/QA-000017.md" }];
  const c = detectCollisions(p.docs, base);
  assert.deepEqual(c.map((x) => [x.id, x.action]), [["BRD-000124", "renumber-local"]]);

  const r = renumberDocument(p.docs, p.smsai, "BRD-000124", { reserved: ["BRD-000124"] });
  assert.equal(r.newId, "BRD-000125");
  assert.ok(!existsSync(local));
  assert.match(readFileSync(r.newPath, "utf8"), /"id": "BRD-000125"/);
  assert.deepEqual(r.relinked, ["TDD-000031"]);
  assert.match(readFileSync(join(p.docs, "tdd/TDD-000031.md"), "utf8"), /"brd": "BRD-000125"/);
});

test("R39: an identical file on the base branch is not a collision", () => {
  const p = project();
  const file = p.put("QA-000017", {}, "same\n");
  assert.deepEqual(detectCollisions(p.docs, [{ path: "qa/QA-000017.md", hash: hashBody(readFileSync(file, "utf8")) }]), []);
});

test("R39: an approved document keeps its number", () => {
  const p = project();
  const file = p.put("BRD-000124", {}, "approved body\n");
  writeApproval(file, { by: "user", at: "2026-12-15T10:00:00Z" }, hashBody("approved body\n"));
  assert.deepEqual(detectCollisions(p.docs, [{ path: "brd/BRD-000124.md" }]).map((c) => c.action), ["needs-decision"]);
  assert.throws(() => renumberDocument(p.docs, p.smsai, "BRD-000124"), /keeps its number/);
  assert.ok(existsSync(file));
});

test("indexes: generated per folder with status from supersedes, rebuilt identically by reindex", () => {
  const p = project();
  p.put("BRD-000001", {}, "old\n");
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "new\n");
  p.put("BRD-000003", { supersedes: [{ id: "BRD-000002", sections: ["2"] }] }, "newer | pipe\n");
  const r = reindex(p.docs);
  assert.equal(r.written.length, 1);
  const first = readFileSync(join(p.docs, "brd/index.md"), "utf8");
  assert.match(first, /Do not edit by hand/);
  assert.match(first, /\[BRD-000001\]\(BRD-000001\.md\) \| Title of BRD-000001 \| superseded \|/);
  assert.match(first, /BRD-000002.*partly superseded/);
  assert.match(first, /BRD-000003.*\| active \|/);
  writeFileSync(join(p.docs, "brd/index.md"), "hand edit\n");
  reindex(p.docs);
  assert.equal(readFileSync(join(p.docs, "brd/index.md"), "utf8"), first);
  assert.ok(!existsSync(join(p.docs, "tdd/index.md")));
});

test("R32: an approved document edited afterwards is reported by verifyApprovals, with no run folder", () => {
  const p = project();
  const good = p.put("BRD-000001", {}, "frozen\n");
  const bad = p.put("TDD-000001", {}, "also frozen\n");
  p.put("LLD-000001", {}, "never approved\n");
  writeApproval(good, { by: "user", at: "2026-12-15T10:00:00Z" }, hashBody("frozen\n"));
  writeApproval(bad, { by: "user", at: "2026-12-15T10:00:00Z" }, hashBody("also frozen\n"));
  const ok = verifyApprovals(p.docs);
  assert.deepEqual([ok.ok, ok.checked, ok.approved], [true, 3, 2]);

  writeFileSync(bad, readFileSync(bad, "utf8").replace("also frozen", "also changed"));
  const res = verifyApprovals(p.docs);
  assert.equal(res.ok, false);
  assert.deepEqual(res.problems.map((x) => [x.id, x.kind]), [["TDD-000001", "hash-mismatch"]]);
  assert.equal(res.problems[0]!.expected, hashBody("also frozen\n"));
  assert.equal(res.problems[0]!.actual, hashBody("also changed\n"));
});

test("R32: a malformed approval record is a problem, and a wrong hash cannot be approved", () => {
  const p = project();
  const f = p.put("BRD-000001", { approved: { by: "u" } }, "b\n");
  assert.deepEqual(verifyApprovals(p.docs).problems.map((x) => x.kind), ["malformed-record"]);
  const g = p.put("BRD-000002", {}, "b\n");
  assert.throws(() => writeApproval(g, { by: "u", at: "t" }, "0".repeat(64)), /not the body hash/);
  assert.ok(f);
});

test("approval view: sections, ids, markers, diff, and the record of views", () => {
  const p = project();
  const body = BRD_BODY + "\n## Decisions\n\n- Use hosted checkout\n\n## Risks\n\n- Card fraud\n\n## Open questions\n\n- Q-001 which currencies?\n\n## Notes\n\nA claim [ASSUMPTION] here.\nAnother is [UNKNOWN].\n⚠ To confirm: tax rules\n```\n[ASSUMPTION] in code is ignored? no, still a marker\n```\n";
  const file = p.put("BRD-000001", {}, body);
  const v = approvalView(file);
  assert.deepEqual(v.inScope, ["card payments"]);
  assert.deepEqual(v.outOfScope, ["refunds"]);
  assert.deepEqual(v.decisions, ["Use hosted checkout"]);
  assert.deepEqual(v.risks, ["Card fraud"]);
  assert.deepEqual(v.openQuestions, ["Q-001 which currencies?"]);
  assert.ok(v.ids.includes("BR-PAY-001.AC2") && v.ids.includes("Q-001"));
  assert.deepEqual(v.markers.map((m) => m.marker), ["[ASSUMPTION]", "[UNKNOWN]", "⚠ To confirm", "[ASSUMPTION]"]);
  assert.equal(v.diff, null);
  assert.equal(v.bodyHash, hashBody(body));

  assert.equal(wasShown(p.smsai, "BRD-000001", v.bodyHash), false);
  recordView(p.smsai, v, "2026-12-15T10:00:00Z");
  assert.equal(wasShown(p.smsai, "BRD-000001", v.bodyHash), true);
  assert.equal(wasShown(p.smsai, "BRD-000001", "f".repeat(64)), false);
  assert.equal(lastShownBody(p.smsai, "BRD-000001"), body);

  p.put("BRD-000001", {}, body.replace("- refunds", "- partial refunds").replace("- Card fraud\n", ""));
  const v2 = approvalView(file, lastShownBody(p.smsai, "BRD-000001"));
  assert.deepEqual(v2.diff!.changes.map((c) => `${c.op}${c.text}`), ["-- refunds", "+- partial refunds", "-- Card fraud"]);
  assert.match(renderApprovalView(v2), /Markers to check/);
});

test("open questions: add, answer, waive into an assumption, and blocking", () => {
  const p = project();
  const file = join(p.docs, "open-questions.md");
  const q1 = addQuestion(file, { text: "Which currencies?", priority: "blocker", blocks: ["architect", "BRD-000001"], raisedBy: "analyst" });
  const q2 = addQuestion(file, { text: "Wording | of receipt", priority: "normal" });
  assert.deepEqual([q1.id, q2.id], ["Q-001", "Q-002"]);
  assert.equal(isBlocked(file, "architect").length, 1);
  assert.equal(isBlocked(file, "developer").length, 0);
  assert.equal(isBlocked(file, "BRD-000001")[0]!.id, "Q-001");
  waiveQuestion(file, "Q-001", "Only EUR");
  assert.equal(isBlocked(file, "architect").length, 0);
  answerQuestion(file, "Q-002", "plain text");
  assert.throws(() => answerQuestion(file, "Q-002", "again"), /answered/);
  const qs = readQuestions(file);
  assert.deepEqual(qs.map((q) => q.status), ["waived", "answered"]);
  assert.match(readFileSync(file, "utf8"), /\[Assumption\] Only EUR/);
  assert.match(readFileSync(file, "utf8"), /Wording \\\| of receipt/);
});

test("scan: covers comments above tests, names, annotations; uncited tests are listed", () => {
  const ts = [
    "// covers: BR-PAY-001.AC1, BR-PAY-001.AC2",
    "test('accepts a card', () => {});",
    "",
    "test('BR-PAY-002.AC1 sends receipt', () => {});",
    "",
    "// just a comment",
    "",
    "test('nothing', () => {});",
  ].join("\n");
  const t = scanTestSource("a.test.ts", ts);
  assert.deepEqual(t.map((x) => x.covers), [["BR-PAY-001.AC1", "BR-PAY-001.AC2"], ["BR-PAY-002.AC1"], []]);
  const py = "# covers: BR-PAY-001.AC1\n@pytest.mark.slow\ndef test_card():\n    pass\n\ndef test_BR_PAY_002_AC1():\n    pass\n";
  assert.deepEqual(scanTestSource("t.py", py).map((x) => x.covers), [["BR-PAY-001.AC1"], ["BR-PAY-002.AC1"]]);
  assert.deepEqual(scanTestSource("x_test.go", "func TestBR_PAY_001_AC2(t *testing.T) {}\n").map((x) => x.covers), [["BR-PAY-001.AC2"]]);
  assert.deepEqual(scanTestSource("T.java", "// covers: BR-PAY-001.AC1\n@Test\nvoid pays() {}\n").map((x) => x.covers), [["BR-PAY-001.AC1"]]);
});

function traced() {
  const p = project();
  p.put("BRD-000001", {}, BRD_BODY);
  p.put("TDD-000001", { brd: "BRD-000001" }, "# Design\n");
  return p;
}
const LLD_BODY = "# LLD\n\n## Items\n\n- BR-PAY-001 card flow\n- BR-PAY-001.AC1\n- BR-PAY-001.AC2\n- BR-PAY-002.AC1\n\n## Tests\n\n- BR-PAY-001.AC1 unit\n- BR-PAY-001.AC2 unit\n- BR-PAY-002.AC1 integration\n";

test("R33: a cited id that does not exist fails at every phase, with the id", () => {
  const p = traced();
  p.put("LLD-000001", { brd: "BRD-000001", tdd: "TDD-000001", task: "build", covers: ["BR-PAY-009.AC1"] }, LLD_BODY + "\nAlso BR-PAY-007.\n");
  for (const phase of ["any", "lld", "test-spec", "qa"] as const) {
    const r = traceGate({ docsDir: p.docs, phase });
    const unknown = r.findings.filter((f) => f.code === "unknown-id").map((f) => f.id).sort();
    assert.deepEqual(unknown, ["BR-PAY-007", "BR-PAY-009.AC1"], phase);
    assert.equal(r.ok, false);
  }
});

test("R33: end of lld needs an LLD item, a task and a planned test for every requirement and criterion", () => {
  const p = traced();
  const meta = { brd: "BRD-000001", tdd: "TDD-000001", task: "build" };
  p.put("LLD-000001", meta, LLD_BODY);
  assert.deepEqual(traceGate({ docsDir: p.docs, phase: "lld" }).findings, []);

  // remove the planned test for AC2, drop the item for PAY-002, and the task name
  p.put("LLD-000001", { ...meta, task: "" }, LLD_BODY.replace("- BR-PAY-001.AC2 unit\n", "").replace("- BR-PAY-002.AC1\n", "").replace("- BR-PAY-002.AC1 integration\n", ""));
  const r = traceGate({ docsDir: p.docs, phase: "lld" });
  const got = r.findings.map((f) => `${f.code}:${f.id}`).sort();
  assert.deepEqual(got, [
    "no-lld-item:BR-PAY-002", "no-lld-item:BR-PAY-002.AC1", "no-planned-test:BR-PAY-001.AC2", "no-planned-test:BR-PAY-002",
    "no-planned-test:BR-PAY-002.AC1", "no-task:BR-PAY-001", "no-task:BR-PAY-001.AC1", "no-task:BR-PAY-001.AC2",
  ].sort());
});

test("R33: end of test-spec needs test cases for every criterion", () => {
  const p = traced();
  p.put("TS-000001", { brd: "BRD-000001" }, "## Cases\n\n- TC1 BR-PAY-001.AC1\n- TC2 BR-PAY-001.AC2\n");
  const r = traceGate({ docsDir: p.docs, phase: "test-spec" });
  assert.deepEqual(r.findings.map((f) => [f.code, f.id]), [["no-test-case", "BR-PAY-002.AC1"]]);
});

test("R33: qa needs a test that ran and passed; a test citing nothing is listed, not failed", () => {
  const p = traced();
  const tests = scanTestSource("pay.test.ts", [
    "// covers: BR-PAY-001.AC1",
    "test('a', () => {});",
    "// covers: BR-PAY-001.AC2",
    "test('b', () => {});",
    "test('free', () => {});",
    "// covers: BR-PAY-404.AC1",
    "test('ghost', () => {});",
  ].join("\n"));
  const r = traceGate({ docsDir: p.docs, phase: "qa", tests, passing: [{ name: "a", file: "pay.test.ts" }, { name: "free" }] });
  const got = r.findings.map((f) => `${f.code}:${f.id}`).sort();
  assert.deepEqual(got, ["no-passing-test:BR-PAY-001.AC2", "no-test:BR-PAY-002.AC1", "unknown-id:BR-PAY-404.AC1"]);
  assert.deepEqual(r.uncitedTests.map((t) => t.name), ["free"]);

  const ok = traceGate({
    docsDir: p.docs, phase: "qa",
    tests: scanTestSource("p.test.ts", "// covers: BR-PAY-001.AC1, BR-PAY-001.AC2, BR-PAY-002.AC1\ntest('all', () => {});\ntest('free', () => {});\n"),
    passing: [{ name: "all" }],
  });
  assert.deepEqual(ok.findings, []);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.uncitedTests.map((t) => t.name), ["free"]);
});

test("R33: criteria of a superseded BRD are not required", () => {
  const p = traced();
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "- BR-NEW-001: x\n  - BR-NEW-001.AC1: y\n");
  const r = traceGate({ docsDir: p.docs, phase: "test-spec" });
  assert.deepEqual(r.findings.map((f) => f.id), ["BR-NEW-001.AC1"]);
});
