// R4: "An unreadable or unparseable file fails safe and is reported, never skipped."
// Plan test: "Make a changed file unreadable; the stage stops with a clear message."
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { approveDoc, doc, fixture, IMPL, lldDone, must, record, startRun, submit } from "./r-gaps-support.ts";
import { stageStart } from "./index.ts";

function atImplementation() {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  return { fx, run };
}

test("R4: a handoff that lists a changed file the runner cannot read is refused, naming the file", { todo: "R4: a handoff listing an unreadable changed file (mode 000) is accepted (handoff.accepted-reported)" }, () => {
  const { fx, run } = atImplementation();
  fx.write("src/a.ts", "export const a = 1;\n");
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  chmodSync(join(fx.dir, "src/a.ts"), 0);
  try {
    const s = must(stageStart(fx.ctx, run, "implementation"));
    const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), IMPL));
    assert.equal(r.ok, false, "the stage must stop, not accept");
    assert.match(r.message.text, /src\/a\.ts/);
  } finally {
    chmodSync(join(fx.dir, "src/a.ts"), 0o644);
  }
});

test("R4: a produced document whose front matter cannot be parsed is refused, naming the file", { todo: "R4: an impl-status document with unparseable front matter is accepted (handoff.accepted-reported)" }, () => {
  const { fx, run } = atImplementation();
  fx.write("src/a.ts", "export const a = 1;\n");
  fx.write("docs/impl/IMPL-1.md", "---json\n{bad\n---\n# broken\n");
  const s = must(stageStart(fx.ctx, run, "implementation"));
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), IMPL));
  assert.equal(r.ok, false, "the stage must stop, not accept");
  assert.match(r.message.text, /IMPL-1\.md/);
});

test("R4: a produced document that does not exist is refused (not skipped)", () => {
  const { fx, run } = atImplementation();
  const s = must(stageStart(fx.ctx, run, "implementation"));
  const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), IMPL));
  assert.equal(r.ok, false);
});
