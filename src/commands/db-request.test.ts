// `smsai db-request` through the real CLI (R21): profile names only, the stored request, the blocked stage, and the approval path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RUNNER_ALLOW, ASK } from "../hosts/claude-code/settings.ts";
import { fixture, git, SAMPLE_PROJECT, approvePlan, type Fx } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};
const homeOf = (fx: Fx): string => fx.env["SMSAI_HOME"]!;
function profile(fx: Fx, name: string, body: object): void {
  mkdirSync(join(homeOf(fx), "db"), { recursive: true });
  writeFileSync(join(homeOf(fx), "db", `${name}.json`), JSON.stringify(body));
}

async function started(): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- a plan\n", "small");
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  return fx;
}

test("db-request --profiles lists names only, never contents", async () => {
  const fx = fixture();
  assert.match(must(await fx.cli("db-request", "--profiles")), /No database profiles/);
  profile(fx, "staging-readonly", { client: "psql", read_only: true, env: { PGPASSWORD: "hunter2-secret" } });
  profile(fx, "analytics", { client: "mysql", read_only: true });
  const out = must(await fx.cli("db-request", "--profiles"));
  assert.equal(out.trim(), "analytics\nstaging-readonly");
  assert.doesNotMatch(out, /hunter2|psql|PGPASSWORD/);
  assert.deepEqual(JSON.parse(must(await fx.cli("db-request", "--profiles", "--json"))), { profiles: ["analytics", "staging-readonly"] });
});

test("db-request: stores the request, blocks the stage, and the user's approval path (db-read) is the existing one", async () => {
  const fx = await started();
  must(await fx.cli("stage", "start", "lld"));
  profile(fx, "staging-readonly", { client: "sqlite3", read_only: true, args: ["/nonexistent.db"], env: { SECRET: "hunter2-secret" } });
  fx.write("agent-out/db-request-1.json", JSON.stringify({ profile: "staging-readonly", query: "SELECT id FROM orders", columns: ["id"], why: "row shapes for the backfill" }));
  const out = must(await fx.cli("db-request", "agent-out/db-request-1.json"));
  assert.match(out, /lld is blocked: database read request Q-1 \(profile staging-readonly\) waits for the user/);
  assert.doesNotMatch(out, /hunter2/);
  assert.ok(existsSync(join(fx.dir, ".smsai/runs/run-T-0001/db-requests/Q-1.json")));
  const shown = must(await fx.cli("db-request", "show", "Q-1"));
  assert.match(shown, /query: SELECT id FROM orders/);
  assert.match(shown, /The read policy accepts this request/);
  assert.match(shown, /smsai db-read Q-1 --query/);
  assert.doesNotMatch(shown, /hunter2|nonexistent/);
  // the stage is blocked, so the tracker says so
  assert.match(must(await fx.cli("status")), /blocked/);
  // before the user's db-read nothing was read
  assert.equal(existsSync(join(fx.dir, ".smsai/runs/run-T-0001/db-results")), false);
  assert.equal((await fx.cli("db-request", "show", "Q-9")).code, 1);
});

test("db-request: a refused draft stores nothing and exits 1; a missing profile is named in the refusal", async () => {
  const fx = await started();
  must(await fx.cli("stage", "start", "lld"));
  fx.write("agent-out/bad.json", JSON.stringify({ profile: "nope", query: "SELECT 1", columns: ["a"], why: "x" }));
  const r = await fx.cli("db-request", "agent-out/bad.json");
  assert.equal(r.code, 1);
  assert.match(r.out, /no connection profile named "nope"/);
  assert.equal(existsSync(join(fx.dir, ".smsai/runs/run-T-0001/db-requests")), false);
  fx.write("agent-out/w.json", JSON.stringify({ profile: "nope", query: "DROP TABLE a", columns: ["a"], why: "x" }));
  assert.equal((await fx.cli("db-request", "agent-out/w.json")).code, 1);
});

test("db-request is allowed to the agent; db-read stays on the ask list and out of the allow list", () => {
  assert.ok(RUNNER_ALLOW.includes("Bash(smsai db-request:*)"));
  assert.ok(!RUNNER_ALLOW.some((a) => a.includes("db-read")));
  assert.ok(ASK.some((a) => a.includes("smsai db-read")));
  assert.ok(!ASK.some((a) => a.includes("db-request")));
});
