import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyTransition, createRun, loadRunState, recordTransition, TrackerError, type RunState } from "./tracker.ts";
import { verifyLog } from "./audit-log.ts";
import { acquireLock } from "./lock.ts";
import { tempDir } from "../test-support/tmp.ts";

const now = new Date("2026-12-14T10:02:00Z");
const base: RunState = {
  schema: 1,
  run: "r1",
  task: "T-0007",
  items: [
    { n: 3, name: "tdd", kind: "stage", agent: "architect", status: "planned" },
    { n: 11, name: "security-review", kind: "review", agent: "security", status: "planned" },
  ],
};
const exists = (p: string) => p === "handoffs/ok.json";

test("done needs an existing handoff (R26)", () => {
  const s = applyTransition(base, { type: "start", n: 3 }, now, exists);
  assert.throws(() => applyTransition(s, { type: "handoff", n: 3, handoff: "handoffs/missing.json" }, now, exists), /not found/);
  const done = applyTransition(s, { type: "handoff", n: 3, handoff: "handoffs/ok.json", tokens: 41_000 }, now, exists);
  assert.equal(done.items[0]!.status, "done");
  assert.equal(base.items[0]!.status, "planned", "the input state is not changed");
});

test("a stage can't be done without having started", () => {
  assert.throws(() => applyTransition(base, { type: "handoff", n: 3, handoff: "handoffs/ok.json" }, now, exists), TrackerError);
});

test("a review finishes only with a verdict; fail means needs fix with a cycle", () => {
  let s = applyTransition(base, { type: "start", n: 11 }, now, exists);
  assert.throws(() => applyTransition(s, { type: "handoff", n: 11, handoff: "handoffs/ok.json" }, now, exists), /verdict/);
  s = applyTransition(s, { type: "verdict", n: 11, handoff: "handoffs/ok.json", verdict: "fail" }, now, exists);
  assert.equal(s.items[1]!.status, "needs fix");
  assert.equal(s.items[1]!.cycle, 1);
  s = applyTransition(s, { type: "start", n: 11 }, now, exists);
  s = applyTransition(s, { type: "verdict", n: 11, handoff: "handoffs/ok.json", verdict: "pass" }, now, exists);
  assert.equal(s.items[1]!.status, "done");
});

test("skip, block and wait need a reason", () => {
  for (const type of ["skip", "wait"] as const) {
    assert.throws(() => applyTransition(base, { type, n: 3, reason: " " }, now, exists), /reason/);
  }
  const s = applyTransition(base, { type: "start", n: 3 }, now, exists);
  assert.throws(() => applyTransition(s, { type: "block", n: 3, reason: "" }, now, exists), /reason/);
});

test("a killed stage stays in progress and can resume or be blocked (R26)", () => {
  const s = applyTransition(base, { type: "start", n: 3 }, now, exists);
  const later = new Date("2026-12-14T11:00:00Z");
  const resumed = applyTransition(s, { type: "start", n: 3 }, later, exists);
  assert.equal(resumed.items[0]!.started, now.toISOString(), "resuming keeps the first start time");
  assert.equal(applyTransition(s, { type: "block", n: 3, reason: "killed" }, later, exists).items[0]!.status, "blocked");
});

test("recordTransition writes state, tracker.md and the log", () => {
  const smsai = tempDir();
  const runDir = join(smsai, "runs", "r1");
  const lock = acquireLock(smsai, { command: "test" });
  createRun(smsai, lock, runDir, base, now);
  mkdirSync(join(runDir, "handoffs"));
  writeFileSync(join(runDir, "handoffs", "tdd.json"), "{}");
  recordTransition(smsai, lock, runDir, { type: "start", n: 3 }, now);
  recordTransition(smsai, lock, runDir, { type: "handoff", n: 3, handoff: "handoffs/tdd.json", tokens: 41_000 }, now);
  assert.equal(loadRunState(runDir).items[0]!.status, "done");
  assert.match(readFileSync(join(runDir, "tracker.md"), "utf8"), /\| 3 \| tdd \| architect \| done \| 10:02 \| 10:02 \| 41k \| handoff \|/);
  const log = verifyLog(smsai);
  assert.equal(log.ok, true);
  assert.equal(log.entries, 3);
  assert.throws(() => recordTransition(smsai, lock, runDir, { type: "handoff", n: 11, handoff: "handoffs/tdd.json" }, now), TrackerError);
  assert.equal(verifyLog(smsai).entries, 3, "a refused transition writes no log entry");
  lock.release();
});

test("a hand-edited state with an unknown status is refused", () => {
  const smsai = tempDir();
  const runDir = join(smsai, "runs", "r1");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "state.json"), JSON.stringify({ ...base, items: [{ ...base.items[0], status: "passed" }] }));
  assert.throws(() => loadRunState(runDir), /unknown status/);
});

test("reopen sends a done row back to needs fix with its reason, and clears its result", () => {
  let s = applyTransition(base, { type: "start", n: 3 }, now, exists);
  s = applyTransition(s, { type: "handoff", n: 3, handoff: "handoffs/ok.json" }, now, exists);
  s = applyTransition(s, { type: "reopen", n: 3, reason: "fix F1" }, now, exists);
  const row = s.items[0]!;
  assert.deepEqual([row.status, row.reason, row.handoff, row.finished], ["needs fix", "fix F1", undefined, undefined]);
  assert.throws(() => applyTransition(base, { type: "reopen", n: 3, reason: "x" }, now, exists), /can't reopen/);
  assert.equal(applyTransition(s, { type: "start", n: 3, agent: "dev-2" }, now, exists).items[0]!.agent, "dev-2");
});
