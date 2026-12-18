// F2: the runner stores the plan it shows (by hash) and the plan approval carries the tier; through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { fixture, git, SAMPLE_PROJECT, snapshot, type Fx } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};
const PLAN = "# Plan\n- lld, implementation, security-review, qa\n";
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

async function ready(): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  return fx;
}
const start = (fx: Fx, hash: string, tier: string) => fx.cli("run", "start", "--task", "T-0001", "--tier", tier, "--plan-hash", hash);

test("the approval view stores the plan text under .smsai/plans/<sha256>.md and starts a run from the hash, with the tree still clean", async () => {
  const fx = await ready();
  const out = must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  assert.match(out, new RegExp(`Plan hash \\(sha256\\): ${sha(PLAN)}`));
  assert.equal(readFileSync(join(fx.dir, ".smsai/plans", `${sha(PLAN)}.md`), "utf8"), PLAN);
  assert.deepEqual(git(fx.dir, "status", "--porcelain").split("\n").filter((l) => l && !l.includes(".smsai/")), [], "storing the plan touches nothing outside .smsai/");
  must(await fx.cli("approve", "plan", "T-0001", "--hash", sha(PLAN), "--tier", "small"));
  assert.match(must(await start(fx, sha(PLAN), "small")), /started for T-0001 on the small tier/);
});

test("the plan can be passed in --text (one simple command, so the host runs it outside the sandbox); it stores and hashes the same text, and an empty --text is refused", async () => {
  const fx = await ready();
  const out = must(await fx.cli("approval-view", "plan", "T-0001", "--text", PLAN));
  assert.match(out, new RegExp(`Plan hash \\(sha256\\): ${sha(PLAN)}`));
  assert.equal(readFileSync(join(fx.dir, ".smsai/plans", `${sha(PLAN)}.md`), "utf8"), PLAN);
  const empty = await fx.cli("approval-view", "plan", "T-0001", "--text", "  ");
  assert.equal(empty.code, 2);
  assert.match(empty.out + empty.err, /--text was empty/);
});

test("run start refuses a hash the runner never stored, a stored but unapproved plan, and an empty or missing plan on stdin", async () => {
  const fx = await ready();
  const unstored = await start(fx, "a".repeat(64), "small");
  assert.equal(unstored.code, 1);
  assert.match(unstored.out, /No plan is stored/);
  assert.equal((await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", "abc")).code, 2);
  assert.equal((await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan", "plan.md")).code, 2, "--plan <file> is gone");
  assert.equal((await fx.cliIn("  \n", "approval-view", "plan", "T-0001")).code, 2);
  must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  const unapproved = await start(fx, sha(PLAN), "small");
  assert.equal(unapproved.code, 1);
  assert.match(unapproved.out, /Nothing starts before approval|approved/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
});

test("approve plan refuses a hash that was not shown even when a plan is stored; a plan edited on disk is not accepted at its hash", async () => {
  const fx = await ready();
  must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  assert.equal((await fx.cli("approve", "plan", "T-0001", "--hash", sha("other\n"), "--tier", "small")).code, 1);
  // a second task's plan cannot ride on the first task's view
  const r = await fx.cli("approve", "plan", "T-0002", "--hash", sha(PLAN), "--tier", "small");
  assert.equal(r.code, 1);
  assert.match(r.out, /never shown at this hash/);
  fx.write(".smsai/plans/" + sha(PLAN) + ".md", "tampered\n");
  must(await fx.cli("approve", "plan", "T-0001", "--hash", sha(PLAN), "--tier", "small"));
  const s = await start(fx, sha(PLAN), "small");
  assert.equal(s.code, 1);
  assert.match(s.out, /No plan is stored/);
});

test("the tier is part of the approval: every plan approval names it, another tier is refused, an unknown tier is a usage error", async () => {
  const fx = await ready();
  must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  assert.equal((await fx.cli("approve", "plan", "T-0001", "--hash", sha(PLAN), "--tier", "huge")).code, 2);
  assert.equal((await fx.cli("approve", "BRD-000001", "--hash", sha(PLAN), "--tier", "small")).code, 2);
  must(await fx.cli("approve", "plan", "T-0001", "--hash", sha(PLAN), "--tier", "small"));
  const other = await start(fx, sha(PLAN), "standard");
  assert.equal(other.code, 1);
  assert.match(other.out, /approved for the small tier, not standard/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  must(await start(fx, sha(PLAN), "small"));

  const fx2 = await ready();
  must(await fx2.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  const noTier = await fx2.cli("approve", "plan", "T-0001", "--hash", sha(PLAN));
  assert.equal(noTier.code, 2, "a plan approval without a tier is a usage error");
  assert.match(noTier.out + noTier.err, /needs --tier/);
  must(await fx2.cli("approve", "plan", "T-0001", "--hash", sha(PLAN), "--tier", "trivial"));
  assert.equal((await start(fx2, sha(PLAN), "small")).code, 1, "a plan approved for trivial cannot start on another tier");
  must(await start(fx2, sha(PLAN), "trivial"));
});

test("plans accumulate by hash and nothing else under .smsai/plans", async () => {
  const fx = await ready();
  must(await fx.cliIn(PLAN, "approval-view", "plan", "T-0001"));
  must(await fx.cliIn(PLAN + "- more\n", "approval-view", "plan", "T-0001"));
  assert.deepEqual(readdirSync(join(fx.dir, ".smsai/plans")).sort(), [sha(PLAN) + ".md", sha(PLAN + "- more\n") + ".md"].sort());
  void snapshot;
});
