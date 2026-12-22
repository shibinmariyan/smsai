import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AuditEventError, appendEvent, GENESIS, verifyLog } from "./audit-log.ts";
import { acquireLock, type Lock } from "./lock.ts";
import { tempDir } from "../test-support/tmp.ts";

function setup(): { dir: string; lock: Lock; logFile: () => string } {
  const dir = tempDir();
  const lock = acquireLock(dir, { command: "test" });
  return { dir, lock, logFile: () => join(dir, "logs", readdirSync(join(dir, "logs"))[0]!) };
}

test("entries chain from genesis and verify", () => {
  const { dir, lock } = setup();
  const a = appendEvent(dir, lock, { event: "run.start", run: "r1", task: "T-0001" });
  const b = appendEvent(dir, lock, { event: "item.start", run: "r1", stage: "tdd", agent: "architect" });
  assert.equal(a.prev, GENESIS);
  assert.equal(b.prev, a.hash);
  assert.equal(b.seq, 2);
  const r = verifyLog(dir);
  assert.deepEqual(r, { ok: true, entries: 2, head: b.hash, problems: [] });
  lock.release();
});

test("the chain continues across months", () => {
  const { dir, lock } = setup();
  appendEvent(dir, lock, { event: "a" }, new Date("2026-11-30T23:59:00Z"));
  const b = appendEvent(dir, lock, { event: "b" }, new Date("2026-12-01T00:01:00Z"));
  assert.deepEqual(readdirSync(join(dir, "logs")).sort(), ["audit-2026-11.jsonl", "audit-2026-12.jsonl"]);
  assert.equal(b.seq, 2);
  assert.equal(verifyLog(dir).ok, true);
  lock.release();
});

test("an edited entry is detected (R26)", () => {
  const { dir, lock, logFile } = setup();
  appendEvent(dir, lock, { event: "item.verdict", outcome: "needs fix" });
  appendEvent(dir, lock, { event: "commit" });
  const f = logFile();
  writeFileSync(f, readFileSync(f, "utf8").replace('"needs fix"', '"done"'));
  const r = verifyLog(dir);
  assert.equal(r.ok, false);
  assert.match(r.problems[0]!.problem, /hash does not match/);
  lock.release();
});

test("a removed entry is detected", () => {
  const { dir, lock, logFile } = setup();
  for (const e of ["a", "b", "c"]) appendEvent(dir, lock, { event: e });
  const f = logFile();
  const lines = readFileSync(f, "utf8").trim().split("\n");
  writeFileSync(f, [lines[0], lines[2]].join("\n") + "\n");
  assert.ok(verifyLog(dir).problems.some((p) => /does not link/.test(p.problem)));
  lock.release();
});

test("a cut-off last line is reported", () => {
  const { dir, lock, logFile } = setup();
  appendEvent(dir, lock, { event: "a" });
  appendFileSync(logFile(), '{"event":"b"');
  assert.ok(verifyLog(dir).problems.some((p) => /incomplete/.test(p.problem)));
  lock.release();
});

test("contents, output and odd fields are refused", () => {
  const { dir, lock } = setup();
  assert.throws(() => appendEvent(dir, lock, { event: "Bad Event" }), AuditEventError);
  assert.throws(() => appendEvent(dir, lock, { event: "a", detail: { output: "x".repeat(301) } }), AuditEventError);
  assert.throws(() => appendEvent(dir, lock, { event: "a", detail: { output: "line1\nline2" } }), AuditEventError);
  assert.throws(() => appendEvent(dir, lock, { event: "a", tokens: -1 }), AuditEventError);
  lock.release();
});

test("an empty log verifies", () => {
  assert.equal(verifyLog(tempDir()).ok, true);
});

test("verifyLog with an anchor returns the hash at that sequence, so a kept copy of the head can be compared", () => {
  const { dir, lock } = setup();
  const a = appendEvent(dir, lock, { event: "a" });
  appendEvent(dir, lock, { event: "b" });
  assert.equal(verifyLog(dir, 1).anchorHash, a.hash);
  assert.equal(verifyLog(dir, 0).anchorHash, GENESIS);
  assert.equal(verifyLog(dir, 5).anchorHash, null);
  lock.release();
});
