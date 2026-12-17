// R47: "No clearance claims evidence it doesn't have."
// Plan test: "A project with a failing test on the base, one with no suite, a hanging test, and a reproduction test that fails for
// another reason: none is reported as passed; each shows pre-existing, not runnable, timed out or not reproduced."
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTeamConfig } from "../config/index.ts";
import { runCheck } from "../gates/check.ts";
import { tempDir } from "../test-support/tmp.ts";
import { approveDoc, fixture, implDone, lldDone, must, record, refused, startRun, submit, withReport } from "./r-gaps-support.ts";
import { failedRuns } from "./bug-hooks.ts";
import { runDirOf } from "./context.ts";
import { stageStart } from "./index.ts";

type Case = { id: string; command: string[]; label: RegExp };
const CASES: Case[] = [
  { id: "base-fail", command: [process.execPath, "--no-such-flag"], label: /pre-existing|already fail|fails on the base/i },
  { id: "no-suite", command: ["definitely-not-a-program-xyz"], label: /not runnable/i },
  { id: "hang", command: [process.execPath, "-e", "setInterval(()=>{},1000)"], label: /timed out/i },
];

for (const c of CASES) {
  test(`R47: ${c.id}: a pass citing that run is refused (never reported as passed)`, async () => {
    const fx = fixture();
    const { run } = startRun(fx);
    approveDoc(fx, lldDone(fx, run));
    implDone(fx, run);
    const s = must(stageStart(fx.ctx, run, "security-review"));
    await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: c.id, command: c.command, home: fx.ext, timeoutMs: 300, checkKind: "secret-scan" });
    const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { check_runs: [c.id], ...withReport(fx, "security-review", { outcome: "pass" }) }));
    refused(r, "handoff.rejected.no-evidence");
  });
}

for (const c of CASES) {
  test(`R47: ${c.id}: the refusal says why (${c.label.source})`, async () => {
    // The run-start baseline runs the project's suite on the base commit; for "base-fail" that suite is the failing command itself.
    const fx = c.id === "base-fail" ? fixture(loadTeamConfig(), { baselineSuite: () => ({ command: c.command, home: tempDir() }) }) : fixture();
    const { run } = startRun(fx);
    approveDoc(fx, lldDone(fx, run));
    implDone(fx, run);
    const s = must(stageStart(fx.ctx, run, "security-review"));
    await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: c.id, command: c.command, home: fx.ext, timeoutMs: 300, checkKind: "secret-scan" });
    const r = submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { check_runs: [c.id], ...withReport(fx, "security-review", { outcome: "pass" }) }));
    assert.equal(r.ok, false);
    assert.match(JSON.stringify((r as { problems?: unknown }).problems ?? r.message), c.label);
  });
}

test("R47: a reproduction run that exits non-zero counts as reproduced; one that timed out or could not start does not", async () => {
  const dir = tempDir();
  const mk = (id: string, command: string[], timeoutMs?: number) => runCheck({ projectDir: dir, runDir: dir, id, home: dir, command, ...(timeoutMs ? { timeoutMs } : {}) });
  await mk("fails", [process.execPath, "-e", "process.exit(1)"]);
  await mk("hangs", [process.execPath, "-e", "setInterval(()=>{},1000)"], 300);
  await mk("missing", ["definitely-not-a-program-xyz"]);
  await mk("passes", [process.execPath, "-e", "0"]);
  assert.deepEqual(failedRuns(dir, ["fails", "hangs", "missing", "passes", "never-run"]), ["fails"]);
});
