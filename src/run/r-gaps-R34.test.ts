// R34: "Developers never change the design or the QA Engineer's tests, and IMPL history can't be rewritten."
// Plan test: "A developer edits an LLD and a QA Engineer test: both are refused or flagged. A design-change request stops the task at
// *needs design* until the Architect updates the LLD and the user approves. Rewriting an earlier IMPL entry fails the stage."
import { test } from "node:test";
import assert from "node:assert/strict";
import { serializeDocument } from "../docs/frontmatter.ts";
import { approveDoc, doc, fixture, IMPL, lldDone, must, record, refused, runStage, startRun, submit } from "./r-gaps-support.ts";
import { stageStart } from "./index.ts";

test("R34: a developer handoff that edited the approved LLD is refused (its pinned hash no longer matches)", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  const s = must(stageStart(fx.ctx, run, "implementation"));
  fx.write(lld, doc("LLD-1") + "a developer's edit\n");
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), IMPL));
  refused(r, "handoff.rejected.inputs-changed");
});

test("R34: a developer handoff that changes the QA Engineer's test specification is refused or flagged", { todo: "R34: a dev-1 handoff listing docs/tests/TS-1.md (the QA Engineer's file; dev-1 writable_paths is **) is accepted with no flag" }, () => {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  fx.write("docs/tests/TS-1.md", doc("TS-1"));
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  const s = must(stageStart(fx.ctx, run, "implementation", { agent: "dev-1" }));
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { ...IMPL, changed_paths: [...IMPL.changed_paths, "docs/tests/TS-1.md"] }));
  assert.ok(!r.ok || /flag|owner|not yours|QA/i.test(r.message.text), `accepted: ${r.message.text}`);
});

test("R34: a handoff that says the design is wrong stops the task at *needs design*", { todo: "R34: the runner has no needs-design outcome or status; `needs design` exists only as wording in the IMPL template and the developer cards" }, () => {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  const s = must(stageStart(fx.ctx, run, "implementation"));
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { ...IMPL, outcome: "needs-design" as never }));
  assert.equal(r.ok, true, r.message.text);
  assert.match(JSON.stringify(r), /needs design/i);
});

test("R34: rewriting an earlier IMPL entry in a later round fails the stage", { todo: "R34: a second implementation round that rewrites the earlier IMPL entry is accepted (no append-only check on IMPL)" }, async () => {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  const implText = (round1: string): string => serializeDocument({ id: "IMPL-1" }, `# IMPL\n\n## Round 1\n\n${round1}\n`);
  fx.write("docs/impl/IMPL-1.md", implText("added greet()"));
  must(runStage(fx, run, "implementation", IMPL));
  // the reviewer sends the work back
  const { runWithChecks, SEC } = await import("./r-gaps-support.ts");
  const bad = must(await runWithChecks(fx, run, "security-review", { outcome: "fail", findings: [{ id: "F1", summary: "bug", owner: "dev-1" }] }, SEC));
  assert.equal(bad.message.id, "handoff.verdict-fail");
  fx.write("docs/impl/IMPL-1.md", implText("nothing was wrong (history rewritten)") + "\n## Round 2\n\nfix\n");
  const again = runStage(fx, run, "implementation", IMPL);
  assert.equal(again.ok, false, "the rewritten IMPL history was accepted");
});
