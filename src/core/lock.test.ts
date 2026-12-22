import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { acquireLock, LockBusyError, withLock } from "./lock.ts";
import { tempDir } from "../test-support/tmp.ts";

test("the lock is exclusive and released", () => {
  const dir = tempDir();
  const lock = acquireLock(dir, { command: "a" });
  assert.equal(JSON.parse(readFileSync(join(dir, "lock"), "utf8")).pid, process.pid);
  assert.throws(() => acquireLock(dir, { command: "b", timeoutMs: 50, pollMs: 10 }), LockBusyError);
  lock.release();
  assert.equal(existsSync(join(dir, "lock")), false);
  acquireLock(dir, { command: "c" }).release();
});

test("a busy lock names its holder", () => {
  const dir = tempDir();
  const lock = acquireLock(dir, { command: "smsai stage start" });
  assert.throws(() => acquireLock(dir, { command: "b", timeoutMs: 20, pollMs: 5 }), (e: unknown) => {
    assert.ok(e instanceof LockBusyError);
    assert.match(e.message, /smsai stage start/);
    return true;
  });
  lock.release();
});

test("a lock whose process is gone is taken over and reported", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "lock"), JSON.stringify({ pid: 999_999_999, started: "2026-01-01T00:00:00.000Z", command: "old" }));
  const lock = acquireLock(dir, { command: "new", isAlive: () => false });
  assert.equal(lock.tookOver?.command, "old");
  lock.release();
});

test("an unreadable lock is stale only once it is old", () => {
  const dir = tempDir();
  const path = join(dir, "lock");
  writeFileSync(path, "");
  assert.throws(() => acquireLock(dir, { command: "x", timeoutMs: 30, pollMs: 5, unreadableStaleMs: 60_000 }), LockBusyError);
  const old = new Date(Date.now() - 120_000);
  utimesSync(path, old, old);
  const lock = acquireLock(dir, { command: "x", unreadableStaleMs: 60_000 });
  assert.equal(lock.tookOver?.command, "unreadable lock file");
  lock.release();
});

test("release does not remove a lock someone else now holds", () => {
  const dir = tempDir();
  const lock = acquireLock(dir, { command: "a" });
  writeFileSync(join(dir, "lock"), JSON.stringify({ pid: 1, started: "other", command: "b" }));
  lock.release();
  assert.equal(existsSync(join(dir, "lock")), true);
});

test("withLock releases on error", () => {
  const dir = tempDir();
  assert.throws(() => withLock(dir, { command: "a" }, () => { throw new Error("boom"); }), /boom/);
  assert.equal(existsSync(join(dir, "lock")), false);
});

test("review: a slow taker never removes the fresh lock a first taker created", () => {
  const dir = tempDir();
  const path = join(dir, "lock");
  // Both takers saw this stale lock.
  writeFileSync(path, JSON.stringify({ pid: 999_999_999, started: "old", command: "dead" }));
  const first = acquireLock(dir, { command: "first", isAlive: (pid) => pid !== 999_999_999 });
  assert.equal(first.tookOver?.command, "dead");
  // The second taker still believes the holder is dead, but the lock is now the first taker's.
  assert.throws(() => acquireLock(dir, { command: "second", timeoutMs: 50, pollMs: 5, isAlive: (pid) => pid !== 999_999_999 }), LockBusyError);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).command, "first");
  first.release();
});

test("review: a takeover file left by a crashed taker expires", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "lock"), JSON.stringify({ pid: 999_999_999, started: "old", command: "dead" }));
  writeFileSync(join(dir, "lock.takeover"), "");
  const old = new Date(Date.now() - 120_000);
  utimesSync(join(dir, "lock.takeover"), old, old);
  const lock = acquireLock(dir, { command: "x", isAlive: () => false, unreadableStaleMs: 60_000 });
  assert.equal(lock.tookOver?.command, "dead");
  lock.release();
});
