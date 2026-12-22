// `smsai dependency check` and the generated Claude Code hook (R60). Lookups are canned; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tempDir } from "../test-support/tmp.ts";
import { dependency, setDependencyLookup } from "./dependency.ts";
import { DEPENDENCY_HOOK_SCRIPT } from "../hosts/claude-code/dependency-hook.ts";

const io = (): { out: string[]; io: Parameters<typeof dependency>[1] } => {
  const out: string[] = [];
  return { out, io: { out: (l) => out.push(l), err: (l) => out.push(l), env: {} } };
};

test("R60: with no approved design, a named package is refused; a usage error exits via UsageError", () => {
  const dir = tempDir("smsai-dep-");
  setDependencyLookup(() => ({ exitCode: 0, stdout: "1.0.0\n", stderr: "" }));
  const t = io();
  assert.equal(dependency(["check", "--project", dir, "--", "npm", "install", "left-padder"], t.io), 1);
  assert.match(t.out.join("\n"), /refused not-in-design/);
  assert.throws(() => dependency(["check"], io().io), /usage/);
});

test("R60: a non-install command passes", () => {
  const t = io();
  assert.equal(dependency(["check", "--project", tempDir("smsai-dep-"), "--", "ls"], t.io), 0);
  assert.match(t.out.join("\n"), /not a package install/);
});

test("R60 hook (format verified by probe K-04; logic here with a stand-in runner): the generated script blocks a refused install and passes others", () => {
  const dir = tempDir("smsai-hook-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  // a stand-in runner: refuses any install naming "evil"
  writeFileSync(join(bin, "smsai"), '#!/bin/sh\ncase "$*" in *evil*) echo "refused not-in-design: evil"; exit 1;; esac\nexit 0\n');
  chmodSync(join(bin, "smsai"), 0o755);
  const script = join(dir, "hook.mjs");
  writeFileSync(script, DEPENDENCY_HOOK_SCRIPT);
  const run = (command: string): number | null =>
    spawnSync(process.execPath, [script], { input: JSON.stringify({ tool_input: { command } }), env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8" }).status;
  assert.equal(run("npm install evil"), 2);
  assert.equal(run("cd x && pip install evil==1"), 2);
  assert.equal(run("bash -c 'cargo add evil'"), 2);
  assert.equal(run("echo $(npm install evil)"), 2);
  assert.equal(run("npm install lodash"), 0);
  assert.equal(run("ls -la"), 0);
  assert.equal(spawnSync(process.execPath, [script], { input: "not json", encoding: "utf8" }).status, 2, "fails closed");
});
