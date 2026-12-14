import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, snapshot, SAMPLE_PROJECT } from "./fixture.ts";

test("setup, doctor clean, uninstall leaves the tree byte-identical (R23, R53)", async () => {
  const fx = fixture({ ...SAMPLE_PROJECT, "CLAUDE.md": "# Project notes\n\nKeep this.\n", ".claude/settings.json": '{\n  "env": {\n    "SAMPLE": "1"\n  }\n}\n' });
  const before = snapshot(fx.dir);
  const s = await fx.cli("setup", "--consent-instructions");
  assert.equal(s.code, 0, s.out + s.err);
  assert.ok(existsSync(join(fx.dir, ".smsai", "generated.lock")));
  assert.match(readFileSync(join(fx.dir, "CLAUDE.md"), "utf8"), /@\.smsai\/agents\/lead\.md/);
  const d = await fx.cli("doctor");
  assert.equal(d.code, 0, d.out + d.err);
  assert.match(d.out, /doctor: ok/);
  assert.match(d.out, /developer writes come from the folders confirmed at init --confirm \(not built yet\)/);
  const u = await fx.cli("uninstall");
  assert.equal(u.code, 0, u.out + u.err);
  assert.deepEqual(snapshot(fx.dir), before);
});

test("setup --dry-run writes nothing and shows the diff; local mode says the Lead is not wired", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const before = snapshot(fx.dir);
  const dry = await fx.cli("setup", "--dry-run");
  assert.equal(dry.code, 0);
  assert.match(dry.out, /dry run, nothing written/);
  assert.match(dry.out, /create \.claude\/settings\.json/);
  assert.deepEqual(snapshot(fx.dir), before);
  const local = await fx.cli("setup", "--mode", "local");
  assert.equal(local.code, 0, local.out + local.err);
  assert.match(local.out, /the Lead is not wired in local mode \(decision M1-2 pending\)/);
  assert.match(readFileSync(join(fx.dir, ".git", "info", "exclude"), "utf8"), /\.smsai/);
  assert.equal(git(fx.dir, "status", "--porcelain"), "");
  const d = await fx.cli("doctor");
  assert.match(d.out, /not wired in local mode/);
});

test("doctor: a hand edit of a generated file is reported and exits 1; sync with --overwrite restores it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  fx.write(".claude/agents/smsai-qa.md", "edited by hand\n");
  const d = await fx.cli("doctor");
  assert.equal(d.code, 1);
  assert.match(d.out, /smsai-qa\.md.*edited by hand/);
  const s = await fx.cli("sync", "--overwrite", ".claude/agents/smsai-qa.md");
  assert.equal(s.code, 0, s.out + s.err);
  assert.equal((await fx.cli("doctor")).code, 0);
});

test("usage errors exit 2 with one line", async () => {
  const fx = fixture();
  const r = await fx.cli("setup", "--mode", "weird");
  assert.equal(r.code, 2);
  assert.equal(r.err.trim().split("\n").length, 1);
  assert.equal((await fx.cli("nonsense")).code, 2);
});
