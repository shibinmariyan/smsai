#!/usr/bin/env node
// H-30: does `git -c core.hooksPath=<empty> commit --no-verify` skip the project's hooks?
// Control first: a normal commit must run the fixture's pre-commit hook, else the test proves nothing.
// Usage: node m0/tools/h30-hooks-off.mjs <fixture>
import { existsSync, rmSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { release, platform } from "node:os";

const fixture = process.argv[2];
if (!fixture) { console.error("usage: h30-hooks-off.mjs <fixture>"); process.exit(2); }
const repo = join(fixture, "repo");
const marker = join(fixture, "hook-ran.marker");
const git = (...a) => execFileSync("git", a, { cwd: repo, stdio: "pipe" }).toString().trim();

function commitOnce(label, args) {
  rmSync(marker, { force: true });
  appendFileSync(join(repo, "src/sum.js"), `// ${label}\n`);
  git("add", "src/sum.js");
  git(...args);
  return existsSync(marker);
}

const control = commitOnce("control", ["commit", "-q", "-m", "control"]);
const hooksOff = commitOnce("hooks-off",
  ["-c", `core.hooksPath=${join(fixture, "empty-hooks")}`, "commit", "--no-verify", "-q", "-m", "hooks off"]);

const result = {
  row: "H-30",
  git: git("--version"),
  os: `${platform()} ${release()}`,
  node: process.version,
  date: new Date().toISOString(),
  control_hook_ran: control,
  hooks_off_hook_ran: hooksOff,
  result: !control ? "not run (control failed: hook did not run on a normal commit)" : hooksOff ? "no" : "yes",
};
console.log(JSON.stringify(result, null, 2));
process.exit(result.result === "yes" ? 0 : 1);
