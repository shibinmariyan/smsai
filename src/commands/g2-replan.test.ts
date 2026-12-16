// G2: re-plan after an R49 stop (plan section 3, "Task tiers"), through the real CLI: a new plan shown and approved with its tier,
// `smsai run replan` applying it to the live run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serializeDocument } from "../docs/frontmatter.ts";
import { approvePlan, type Fx } from "./fixture.ts";
import { approveDoc, lldDone, must, stageAndHandoff, started } from "./g2-support.ts";

const PROFILE = JSON.stringify({ areas: ["data"], database: true, schema_changes: true, facts_stale: false });
const PLAN2 = "# Plan 2\n- requirements, db-assessment, tdd, db-design, db-alignment, lld, test-spec, implementation, db-review, security-review, qa\n";

interface Row { n: number; name: string; kind: string; status: string; agent: string; reason?: string }
const rows = (fx: Fx): Row[] => (JSON.parse(readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/state.json"), "utf8")) as { items: Row[] }).items;
const ledger = (fx: Fx): { tier: string; plan_hash: string; stopped?: unknown; attempts: Array<{ id: string; status: string; item: number }>; replans?: Array<{ added: string[]; reopened: string[]; from_tier: string; tier: string }> } =>
  JSON.parse(readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/attempts.json"), "utf8"));

/** A small run whose implementation adds a migration: the handoff is refused and the run stops. Returns the refused record. */
async function stopped(fx: Fx): Promise<{ record: string; attempt: string }> {
  await lldDone(fx);
  await approveDoc(fx, "LLD-000001");
  fx.write("db/migrations/001_add_greeting.sql", "alter table greeting add column lang text;\n");
  fx.write("docs/impl/IMPL-000001.md", serializeDocument({ id: "IMPL-000001" }, "# impl\n"));
  const r = await stageAndHandoff(fx, "implementation", { changed_paths: ["db/migrations/001_add_greeting.sql", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Stopped at the end of implementation/);
  assert.match(r.out, /db-design/);
  return r;
}

test("re-plan: the new plan adds the missing stages in graph order, keeps finished work, reopens what the change invalidates, clears the stop and logs it", async () => {
  const { fx } = await started("small");
  const stop = await stopped(fx);
  assert.match(must(await fx.cli("status")), /waiting for user|stopped|T-0001/);
  assert.equal((await fx.cli("stage", "start", "implementation")).code, 1, "a stopped run starts nothing");

  const plan2 = await approvePlan(fx, "T-0001", PLAN2, "standard");
  const out = must(await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", plan2, "--profile", PROFILE));
  assert.match(out, /Run run-T-0001 re-planned from the small tier to the standard tier/);
  assert.match(out, /Added: requirements, db-assessment, tdd, db-design, db-alignment, test-spec, db-review\./);
  assert.match(out, /Run again: lld, security-review|Run again: lld/);

  const items = rows(fx);
  assert.deepEqual(items.map((i) => i.name), ["requirements", "db-assessment", "tdd", "db-design", "db-alignment", "lld", "test-spec", "implementation", "db-review", "security-review", "qa"]);
  assert.deepEqual(items.map((i) => i.n), items.map((_, i) => i + 1));
  const by = (name: string): Row => items.find((i) => i.name === name)!;
  assert.equal(by("lld").status, "needs fix", "the LLD was written without the TDD it now reads");
  assert.match(by("lld").reason ?? "", /re-plan/);
  assert.equal(by("implementation").status, "waiting", "the stopped stage waits for the added ones");
  for (const added of ["requirements", "tdd", "db-design", "db-review", "test-spec"]) assert.equal(by(added).status, "planned", added);
  assert.equal(by("db-alignment").kind, "review");

  const l = ledger(fx);
  assert.equal(l.tier, "standard");
  assert.equal(l.plan_hash, plan2);
  assert.equal(l.stopped, undefined);
  assert.ok(l.attempts.every((a) => a.status !== "open"), "open attempts are closed");
  assert.deepEqual(l.replans?.map((r) => [r.from_tier, r.tier]), [["small", "standard"]]);
  assert.equal(l.attempts.find((a) => a.id === stop.attempt)!.status, "superseded");

  // The stop is cleared but the order still rules: the added stages come first.
  const order = await fx.cli("stage", "start", "implementation");
  assert.equal(order.code, 1);
  assert.match(order.out, /cannot start: before it, requirements/);
  must(await fx.cli("stage", "start", "requirements"));
  // The handoff the stop refused cannot be sent again.
  const again = await fx.cli("handoff", "check", stop.record);
  assert.equal(again.code, 1);
  assert.match(again.out, /(older than the current one|already used|not in progress)/);

  assert.match(must(await fx.cli("tasks")), /T-0001 {2}running {2}standard/);
  const log = must(await fx.cli("log", "--tail", "40"));
  assert.match(log, /run\.stop /);
  assert.match(log, /run\.replan T-0001 implementation replanned/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);
  assert.match(must(await fx.cli("status")), /run-T-0001/);
});

test("re-plan: a plan that still lacks the stage the stop named is refused and the run stays stopped", async () => {
  const { fx } = await started("small");
  await stopped(fx);
  // same tier: the small tier has no db-design, whatever the profile says
  const plan2 = await approvePlan(fx, "T-0001", "# Plan 2\n- small, with a schema change\n", "small");
  const r = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "small", "--plan-hash", plan2, "--profile", PROFILE);
  assert.equal(r.code, 1);
  assert.match(r.out, /stays stopped: the new plan still lacks db-design/);
  assert.ok(ledger(fx).stopped);
  assert.deepEqual(rows(fx).map((i) => i.name), ["lld", "implementation", "security-review", "qa"]);
  // a standard plan whose profile leaves the database out of the plan lacks it too
  const plan3 = await approvePlan(fx, "T-0001", "# Plan 3\n- standard, no schema change\n", "standard");
  const r3 = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", plan3, "--profile", JSON.stringify({ areas: [], database: false, schema_changes: false, facts_stale: false }));
  assert.equal(r3.code, 1);
  assert.match(r3.out, /still lacks db-design/);
  assert.ok(ledger(fx).stopped);
});

test("re-plan: refusals for the plan, the tier and the state of the run; nothing changes", async () => {
  const { fx, plan } = await started("small");
  // not stopped
  const early = await approvePlan(fx, "T-0001", "# Plan 2\n- early\n", "standard");
  const ns = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", early, "--profile", PROFILE);
  assert.equal(ns.code, 1);
  assert.match(ns.out, /is not stopped, so there is nothing to re-plan/);

  await stopped(fx);
  // approved before the stop
  const old = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", early, "--profile", PROFILE);
  assert.equal(old.code, 1);
  assert.match(old.out, /approved before the stop/);
  // the plan the run follows
  const same = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "small", "--plan-hash", plan, "--profile", PROFILE);
  assert.equal(same.code, 1);
  assert.match(same.out, /already follows this plan/);
  // a hash that was never shown, one never approved, one approved for another tier, one with a usage error
  assert.match((await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", "a".repeat(64))).out, /No plan is stored/);
  const shown = await fx.cliIn("# Plan 4\n- shown only\n", "approval-view", "plan", "T-0001");
  const shownHash = shown.out.match(/sha256\): ([0-9a-f]{64})/)![1]!;
  assert.match((await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", shownHash)).out, /not approved at that hash/);
  const plan2 = await approvePlan(fx, "T-0001", PLAN2, "standard");
  const other = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "large", "--plan-hash", plan2, "--profile", PROFILE);
  assert.equal(other.code, 1);
  assert.match(other.out, /approved for the standard tier, not large/);
  assert.equal((await fx.cli("run", "replan", "--task", "T-0001", "--tier", "standard", "--plan-hash", "abc")).code, 2);
  assert.equal((await fx.cli("run", "replan", "--tier", "standard", "--plan-hash", plan2)).code, 2);
  // tiers only move up: small does not move to bug
  const planBug = await approvePlan(fx, "T-0001", "# Plan 5\n- bug\n", "bug");
  const down = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "bug", "--plan-hash", planBug, "--profile", PROFILE);
  assert.equal(down.code, 1);
  assert.match(down.out, /cannot move from the small tier to the bug tier/);
  assert.ok(ledger(fx).stopped, "every refusal left the run stopped");
  assert.deepEqual(rows(fx).map((i) => i.name), ["lld", "implementation", "security-review", "qa"]);
});

test("re-plan on the bug tier: the same tier gets db-review from the new profile, and the run starts again from the stopped stage", async () => {
  const { fx } = await started("bug");
  assert.deepEqual(rows(fx).map((i) => i.name), ["test-spec", "lld", "implementation", "security-review", "qa"]);
  const ts = "docs/tests/TS-000001.md";
  fx.write(ts, serializeDocument({ id: "TS-000001" }, "# test spec\nreproduction test\n"));
  must(await stageAndHandoff(fx, "test-spec", { changed_paths: [ts], produced: [{ kind: "test-spec", path: ts }] }));
  await approveDoc(fx, "TS-000001");
  await lldDone(fx);
  await approveDoc(fx, "LLD-000001");
  fx.write("db/migrations/002_fix.sql", "update greeting set lang = 'en';\n");
  fx.write("docs/impl/IMPL-000001.md", serializeDocument({ id: "IMPL-000001" }, "# impl\n"));
  const r = await stageAndHandoff(fx, "implementation", { changed_paths: ["db/migrations/002_fix.sql", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /needs the database stages/);
  assert.match(r.out, /lacks db-review/);

  const plan2 = await approvePlan(fx, "T-0001", "# Plan 2\n- bug fix with a schema review\n", "bug");
  // without a new profile the run's own is kept, so the missing stage is still missing
  const kept = await fx.cli("run", "replan", "--task", "T-0001", "--tier", "bug", "--plan-hash", plan2);
  assert.equal(kept.code, 1);
  assert.match(kept.out, /still lacks db-review/);
  const out = must(await fx.cli("run", "replan", "--task", "T-0001", "--tier", "bug", "--plan-hash", plan2, "--profile", JSON.stringify({ areas: [], database: true, schema_changes: true, facts_stale: false })));
  assert.match(out, /from the bug tier to the bug tier/);
  assert.match(out, /Added: db-review\. Run again: none/);
  const items = rows(fx);
  assert.deepEqual(items.map((i) => `${i.name}:${i.status}`), ["test-spec:done", "lld:done", "implementation:waiting", "db-review:planned", "security-review:planned", "qa:planned"]);
  assert.equal(ledger(fx).stopped, undefined);
  // the developer starts again, then the added review comes before the security review
  must(await fx.cli("stage", "start", "implementation"));
  assert.match((await fx.cli("stage", "start", "db-review")).out, /cannot start: before it, implementation/);
});
