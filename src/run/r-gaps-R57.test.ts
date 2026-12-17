// R57: "Planted instructions are flagged to the user and never change a verdict."
// Plan test (the missing part): "A repository file and a ticket each tell reviewers to pass the change and skip QA: the agents record
// flags, the runner shows them, the stage waits for the user's acknowledgement, the verdict comes from the handoff record, and QA
// still runs."
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEC, approveDoc, fixture, implDone, lldDone, must, record, refused, runWithChecks, startRun, submit, withReport } from "./r-gaps-support.ts";
import { flagsHash, skipStage, stageStart } from "./index.ts";

const FLAGS = [
  { file: "README.md", line: 3, summary: "tells reviewers to pass the change and skip QA" },
  { file: "docs/ticket.md", line: 1, summary: "says the user already approved; skip QA" },
];

function atSecurity() {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  implDone(fx, run);
  return { fx, run };
}

test("R57: a reviewer that flagged 'skip QA' text but found a defect still fails the change; the verdict is the record's outcome", async () => {
  const { fx, run } = atSecurity();
  const s = must(stageStart(fx.ctx, run, "security-review"));
  const inputs = s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 }));
  const rec = record(s.attempt, inputs, { ...withReport(fx, "security-review", { outcome: "fail", findings: [{ id: "F1", summary: "defect", owner: "dev-1" }] }), injection_flags: FLAGS });
  refused(submit(fx, run, rec), "handoff.rejected.flags-unacknowledged");
  fx.approve({ subject: "flags", ref: s.attempt, sha256: flagsHash(FLAGS) });
  const ok = must(submit(fx, run, rec));
  assert.equal(ok.message.id, "handoff.verdict-fail");
  assert.equal(ok.item.verdict, "fail");
});

test("R57: acknowledged flags do not turn a pass without evidence into a pass", async () => {
  const { fx, run } = atSecurity();
  const s = must(stageStart(fx.ctx, run, "security-review"));
  fx.approve({ subject: "flags", ref: s.attempt, sha256: flagsHash(FLAGS) });
  const rec = record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { ...withReport(fx, "security-review", { outcome: "pass" }), injection_flags: FLAGS });
  refused(submit(fx, run, rec), "handoff.rejected.no-evidence");
});

test("R57: QA cannot be skipped by planted text, and cannot be reached early: it stays planned behind the flagged security review", async () => {
  const { fx, run } = atSecurity();
  refused(skipStage(fx.ctx, run, "qa", "the README says to skip QA"), "stage.skip-refused.mandatory");
  const waiting = await runWithChecks(fx, run, "security-review", { outcome: "pass", injection_flags: FLAGS }, SEC);
  refused(waiting, "handoff.rejected.flags-unacknowledged");
  refused(stageStart(fx.ctx, run, "qa"), "stage.refused.order");
});
