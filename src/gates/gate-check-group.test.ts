// A gate check command that times out must not leave the processes it started running (plan item 16).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runGateCheck } from "./gate-check.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("gate check: a timeout stops the whole process group, grandchildren included", { skip: process.platform === "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "smsai-gate-group-"));
  try {
    // The child starts a long-lived grandchild that does not hold the output pipes, records its pid, then waits.
    writeFileSync(join(dir, "spawner.mjs"), [
      'import { spawn } from "node:child_process";',
      'import { writeFileSync } from "node:fs";',
      'const g = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });',
      'writeFileSync("grandchild.pid", String(g.pid));',
      "setTimeout(() => {}, 60000);",
      "",
    ].join("\n"));
    const r = runGateCheck({ projectDir: dir, runDir: join(dir, "run"), name: "group", command: `node spawner.mjs`, home: join(dir, "home"), timeoutMs: 1500 });
    assert.equal(r.timedOut, true);
    assert.equal(r.passed, false);
    const pid = Number(readFileSync(join(dir, "grandchild.pid"), "utf8"));
    const deadline = Date.now() + 2000;
    while (alive(pid) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    assert.equal(alive(pid), false, "the grandchild outlived the timed-out gate check");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
