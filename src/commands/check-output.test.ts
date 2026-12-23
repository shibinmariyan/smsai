// `smsai check` shows the staged tree it ran on, so QA and Security name the cleared tree without running git (Codex
// pass-rate 2026-12-23: a QA agent ran `git write-tree` for the hash, and `.git` is read-only in Codex's sandbox).
import { test } from "node:test";
import assert from "node:assert/strict";
import { printCheck } from "./misc.ts";
import type { CheckResult } from "../gates/check.ts";

function result(treeHash?: string): CheckResult {
  return { record: { exitCode: 0, timedOut: false, truncated: false, outputPath: "/x/out.txt", argv: ["npm", "test"], ...(treeHash ? { treeHash } : {}) }, tail: "" } as unknown as CheckResult;
}

test("check output names the staged tree when the run recorded one, as text and as JSON", () => {
  const out: string[] = [];
  const io = { out: (s: string) => out.push(s), err: () => {} } as never;
  printCheck(io, false, "chk-001", result("a".repeat(40)), "/x");
  assert.deepEqual(out, ["check chk-001: passed", `  staged tree: ${"a".repeat(40)}`]);
  out.length = 0;
  printCheck(io, true, "chk-002", result("b".repeat(40)), "/x");
  assert.equal(JSON.parse(out[0]!).treeHash, "b".repeat(40));
  out.length = 0;
  printCheck(io, false, "chk-003", result(), "/x");
  assert.deepEqual(out, ["check chk-003: passed"]);
});
