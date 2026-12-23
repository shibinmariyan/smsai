// A produced document may not live in the handoff folder: that folder is cleared into the run folder when the handoff is
// accepted, so the next stage would find nothing (pass-rate run 2026-12-23-js-060205: security review stuck).
import { test } from "node:test";
import assert from "node:assert/strict";
import { approveDoc, doc, fixture, implDone, lldDone, runStage, startRun } from "./r-gaps-support.ts";

test("a produced document in the handoff folder is refused at handoff, so the next stage cannot be left without its input", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  fx.write("src/a.ts", "export const a = 1;\n");
  fx.write("docs/handoffs/implementation-note.md", doc("IMPL-9"));
  const r = runStage(fx, run, "implementation", { changed_paths: ["src/a.ts", "docs/handoffs/implementation-note.md"], produced: [{ kind: "impl-status", path: "docs/handoffs/implementation-note.md" }] });
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.problems?.some((p) => p.code === "produced" && /handoff folder/.test(p.message)), JSON.stringify(r));
  // The same work with the document in its own folder is accepted.
  implDone(fx, run);
});
