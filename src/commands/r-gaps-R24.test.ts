// R24: "No task work starts on an existing project before its facts are confirmed, and the task is not lost."
// Plan test (code paths only; the dialogs and the Lead's chat are host checks): a task asked after setup only waits for init and starts no
// run; `smsai init --confirm` accepts only the hash of the facts shown and is on the host's ask list; with the ask rule removed the run
// refuses to start; after the user confirms, the task continues without being retyped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, SAMPLE_PROJECT } from "./fixture.ts";
import { must, started } from "./g2-support.ts";

test("R24: a task asked before init is saved as waiting for init; no run starts; after the user's confirm it is planning, not retyped", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  assert.match(must(await fx.cli("tasks", "add", "add a greeting function")), /waiting for init/);
  const early = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", "a".repeat(64));
  assert.equal(early.code, 1);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for init {2}add a greeting function/);
  must(await fx.cli("init", "--scan"));
  const hash = (await fx.json<{ sha256: string }>("init", "--scan")).sha256;
  must(await fx.cli("init", "--confirm", "--hash", hash));
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}planning {2}add a greeting function/);
});

test("R24: `init --confirm` accepts only the hash of the facts the user was shown, and the host asks before running it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  const bad = await fx.cli("init", "--confirm", "--hash", "0".repeat(64));
  assert.equal(bad.code, 1);
  assert.match(bad.out, /not the current/);
  const p = (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { allow: string[]; ask: string[] } }).permissions;
  assert.ok(p.ask.includes("Bash(smsai init --confirm:*)"));
  assert.ok(!p.allow.some((r) => r.includes("init --confirm")));
});

test("R24: with the ask rule for `init --confirm` removed, `smsai doctor` reports the host as not enforcing it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  const f = join(fx.dir, ".claude/settings.json");
  const s = JSON.parse(readFileSync(f, "utf8")) as { permissions: { ask: string[] } };
  s.permissions.ask = s.permissions.ask.filter((r) => !r.includes("init --confirm"));
  writeFileSync(f, JSON.stringify(s, null, 2));
  const d = await fx.cli("doctor");
  assert.equal(d.code, 1);
  assert.match(d.out, /not enforced/);
  assert.match(d.out, /init --confirm/);
});

test("R24: with the ask rule removed (and committed), `smsai run start` refuses to start", { todo: "R24: `run start` does not check that the ask rule for decision commands is present (the plan: the run refuses to start)" }, async () => {
  const { fx, plan } = await started("small", false);
  const f = join(fx.dir, ".claude/settings.json");
  const s = JSON.parse(readFileSync(f, "utf8")) as { permissions: { ask: string[] } };
  s.permissions.ask = s.permissions.ask.filter((r) => !r.includes("init --confirm"));
  writeFileSync(f, JSON.stringify(s, null, 2));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "drop ask rule");
  const r = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ask|enforce|dialog|settings/i);
});
