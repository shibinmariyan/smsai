// R21: database read results never outlive the stage that asked for them; the runner removes them at stage end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDirOf } from "./context.ts";
import { fixture, lldDone, startRun } from "./r-gaps-support.ts";

test("R21: at the end of a stage its db-read results are removed; another stage's stay", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  const runDir = runDirOf(fx.ctx, run);
  mkdirSync(join(runDir, "db-requests"), { recursive: true });
  mkdirSync(join(runDir, "db-results"), { recursive: true });
  writeFileSync(join(runDir, "db-requests/Q-1.json"), JSON.stringify({ id: "Q-1", stage: "lld" }));
  writeFileSync(join(runDir, "db-requests/Q-2.json"), JSON.stringify({ id: "Q-2", stage: "qa" }));
  writeFileSync(join(runDir, "db-results/Q-1.csv"), "a\n");
  writeFileSync(join(runDir, "db-results/Q-2.csv"), "a\n");
  lldDone(fx, run);
  assert.equal(existsSync(join(runDir, "db-results/Q-1.csv")), false);
  assert.equal(existsSync(join(runDir, "db-results/Q-2.csv")), true);
});
