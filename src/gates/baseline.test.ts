// R47 baseline: the run-start suite run, its record, and the pre-existing label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { runCheck, verifyCheckEvidence } from "./check.ts";
import { isPreExisting, readBaseline, runBaseline } from "./baseline.ts";

const NODE = process.execPath;
const at = new Date("2026-12-17T10:00:00Z");
const suite = (command: string[], timeoutMs?: number) => ({ command, home: tempDir(), cwd: tempDir(), ...(timeoutMs ? { timeoutMs } : {}) });

test("baseline: each outcome is recorded with its own status", () => {
  const dir = tempDir();
  assert.equal(runBaseline(dir, suite([NODE, "-e", "0"]), at).status, "passed");
  assert.equal(runBaseline(dir, suite([NODE, "-e", "process.exit(3)"]), at).status, "failed");
  assert.equal(runBaseline(dir, suite(["definitely-not-a-program-xyz"]), at).status, "not runnable");
  assert.equal(runBaseline(dir, suite([NODE, "-e", "setInterval(()=>{},1000)"], 300), at).status, "timed out");
  const none = runBaseline(dir, null, at);
  assert.equal(none.status, "no suite");
  assert.equal(readBaseline(dir)?.status, "no suite");
});

test("baseline: a suite that needs a shell is not runnable, never passed", () => {
  const dir = tempDir();
  const r = runBaseline(dir, { command: "npm test && echo done", home: tempDir() }, at);
  assert.equal(r.status, "not runnable");
});

test("baseline: output is kept in baseline.log", () => {
  const dir = tempDir();
  runBaseline(dir, suite([NODE, "-e", "console.log('FAILED-TEST-X');process.exit(1)"]), at);
  assert.match(readFileSync(join(dir, "baseline.log"), "utf8"), /FAILED-TEST-X/);
});

test("pre-existing: only a failing run of the same argv, and only when the baseline failed", async () => {
  const dir = tempDir();
  const failing = [NODE, "-e", "process.exit(1)"];
  const run = (id: string, command: string[]) => runCheck({ projectDir: dir, runDir: dir, id, home: dir, command });
  await run("same", failing);
  await run("other", [NODE, "-e", "process.exit(2)"]);
  assert.equal(verifyCheckEvidence(dir, "same").preExisting, undefined, "no baseline yet");
  runBaseline(dir, suite(failing), at);
  const same = verifyCheckEvidence(dir, "same");
  assert.equal(same.preExisting, true);
  assert.match(same.reason!, /pre-existing/);
  assert.equal(verifyCheckEvidence(dir, "other").preExisting, undefined);
  assert.equal(isPreExisting(dir, failing), true);
});

test("pre-existing: a baseline that passed labels nothing", async () => {
  const dir = tempDir();
  runBaseline(dir, suite([NODE, "-e", "0"]), at);
  await runCheck({ projectDir: dir, runDir: dir, id: "f", home: dir, command: [NODE, "-e", "0"] });
  assert.equal(isPreExisting(dir, [NODE, "-e", "0"]), false);
});
