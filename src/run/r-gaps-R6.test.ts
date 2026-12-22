// R6: "Two code-writing tasks never change the same file at once."
// Plan test: "Start a second code-writing stage while one runs; it waits or is refused (in v2, one agent writes at a time, K2)."
import { test } from "node:test";
import assert from "node:assert/strict";
import { acquireLock, LockBusyError } from "../core/lock.ts";
import { approveDoc, fixture, lldDone, must, record, refused, startRun, submit } from "./r-gaps-support.ts";
import { stageStart } from "./index.ts";

function atImplementation() {
  const fx = fixture();
  const { run } = startRun(fx);
  approveDoc(fx, lldDone(fx, run));
  return { fx, run };
}

test("R6: while implementation runs, a later code-writing or review stage is refused", () => {
  const { fx, run } = atImplementation();
  must(stageStart(fx.ctx, run, "implementation"));
  for (const stage of ["security-review", "qa"]) refused(stageStart(fx.ctx, run, stage), "stage.refused.order");
});

test("R6: a second Developer started on the running stage replaces the first attempt; only one attempt can ever hand off", () => {
  const { fx, run } = atImplementation();
  const first = must(stageStart(fx.ctx, run, "implementation", { agent: "dev-1" }));
  const second = must(stageStart(fx.ctx, run, "implementation", { agent: "dev-2" }));
  assert.equal(second.message.id, "stage.restarted");
  refused(submit(fx, run, record(first.attempt, first.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })))), "handoff.rejected.attempt-stale");
});

test("R6: a runner command that finds the lock held by a live process is refused, not run in parallel", () => {
  const { fx, run } = atImplementation();
  const held = acquireLock(fx.smsai, { command: "other agent" });
  try {
    assert.throws(() => acquireLock(fx.smsai, { command: "second writer", timeoutMs: 200, pollMs: 20 }), LockBusyError);
    // The runner itself, driven through its own entry point, must not slip past the held lock either.
    let outcome: unknown;
    try {
      outcome = stageStart(fx.ctx, run, "implementation");
    } catch (e) {
      outcome = e;
    }
    assert.ok(outcome instanceof Error || (outcome as { ok: boolean }).ok === false, "a stage started while another writer holds the lock");
  } finally {
    held.release();
  }
});
