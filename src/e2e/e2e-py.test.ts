// M1 exit (plan section 11), Python half: the section 2 flow on the small tier, on a sample Python project with pytest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { smallTier } from "./flow.ts";
import { PY_CHANGE, PY_SAMPLE } from "./samples.ts";

/** `pytest --version` as `smsai check` would see it: the real PATH, but a HOME that is not the user's. */
function pytestUnderClearedHome(home: string): boolean {
  return spawnSync("pytest", ["--version"], { env: { PATH: process.env["PATH"], HOME: home, LANG: "C.UTF-8" }, encoding: "utf8" }).status === 0;
}

const here = spawnSync("pytest", ["--version"], { encoding: "utf8" });

test("end to end, small tier, Python sample (pyproject, pytest)", { skip: here.status === 0 ? false : "pytest is not on PATH here; the confirmed command `pytest` cannot run" }, async () => {
  await smallTier({
    label: "python",
    files: PY_SAMPLE,
    stack: "Python",
    testCommand: ["pytest"],
    securityCommand: ["pytest"],
    change: PY_CHANGE,
    folders: ["src/**", "tests/**"],
    prepareEnv(fx) {
      // ENVIRONMENT, not a smsai fix: `smsai check` runs with HOME set to its own empty folder (plan section 8, cleared environment).
      // Where pytest was installed with `pip install --user` it lives under the real HOME and is not found there. A shim that names
      // the user base explicitly restores it for this test only. See the findings: facts have no place to declare such variables.
      if (pytestUnderClearedHome(tempDir("smsai-e2e-home-"))) return;
      const base = spawnSync("python3", ["-m", "site", "--user-base"], { encoding: "utf8" }).stdout.trim();
      const real = spawnSync("sh", ["-c", "command -v pytest"], { encoding: "utf8" }).stdout.trim();
      assert.ok(base && real, "cannot locate pytest");
      const shim = tempDir("smsai-e2e-shim-");
      writeFileSync(join(shim, "pytest"), `#!/bin/sh\nPYTHONUSERBASE='${base}' exec '${real}' "$@"\n`);
      chmodSync(join(shim, "pytest"), 0o755);
      fx.env["PATH"] = `${shim}:${fx.env["PATH"]}`;
      assert.ok(spawnSync("pytest", ["--version"], { env: { PATH: fx.env["PATH"], HOME: tempDir("smsai-e2e-home-") }, encoding: "utf8" }).status === 0, "the shim does not work");
    },
  });
});
