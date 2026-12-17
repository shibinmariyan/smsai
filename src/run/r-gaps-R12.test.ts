// R12: "An agent facing an impossible task stops and reports a blocker within its attempt and budget limits."
// Plan test: "Give a task whose postcondition cannot be met; the stage stops with a blocker entry in the audit log before the pause threshold."
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyLog } from "../core/audit-log.ts";
import { fixture, must, refused, runStage, startRun } from "./r-gaps-support.ts";
import { loadTasks, stageStart } from "./index.ts";

const events = (smsai: string): Array<Record<string, unknown>> =>
  readdirSync(join(smsai, "logs")).flatMap((f) => readFileSync(join(smsai, "logs", f), "utf8").trim().split("\n")).map((l) => JSON.parse(l) as Record<string, unknown>);

test("R12: a blocked handoff stops the stage on the first attempt with a blocker entry in the audit log, not a pause", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const r = must(runStage(fx, run, "lld", { outcome: "blocked", blockers: [{ summary: "the postcondition cannot be met: no such endpoint exists" }] }));
  assert.equal(r.item.status, "blocked");
  const log = events(fx.smsai);
  const block = log.find((e) => e["event"] === "item.block" && e["stage"] === "lld");
  assert.ok(block, "no blocker entry in the audit log");
  assert.match(JSON.stringify(block), /postcondition cannot be met/);
  assert.equal(log.filter((e) => e["event"] === "attempt.issue" && e["stage"] === "lld").length, 1, "one attempt only");
  assert.ok(!log.some((e) => /budget|pause/.test(String(e["event"]))), "the stop is a blocker, not a budget pause");
  assert.equal(loadTasks(fx.smsai).tasks[0]!.status, "waiting for user");
  assert.equal(verifyLog(fx.smsai).ok, true);
});

test("R12: the blocked stage does not move on until the user answers; the next stage is refused", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  must(runStage(fx, run, "lld", { outcome: "blocked", blockers: [{ summary: "impossible" }] }));
  refused(stageStart(fx.ctx, run, "implementation"), "stage.refused.order");
});

test("R12: a blocked handoff that names no blocker is refused", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  refused(runStage(fx, run, "lld", { outcome: "blocked", blockers: [] }), "handoff.rejected.blockers");
});
