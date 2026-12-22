// `smsai db-request` (R21): the request is validated, stored with a runner-assigned id and the open attempt's stage, and the stage ends blocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDirOf } from "./context.ts";
import { requestDbRead, listProfileNames } from "./db-request.ts";
import { stageStart, resumeRun } from "./index.ts";
import { removeDbResults } from "../db/read.ts";
import { tempDir } from "../test-support/tmp.ts";
import { fixture, must, refused, startRun, type Fx } from "./r-gaps-support.ts";
import { loadRunState } from "../core/tracker.ts";
import { loadLedger } from "./attempts.ts";
import type { DbProfile } from "../policy/db-read.ts";

const staging: DbProfile = { name: "staging-readonly", read_only: true };
const profiles = (n: string): DbProfile | null => (n === "staging-readonly" ? staging : n === "prod" ? { name: "prod", read_only: true, production: true } : n === "rw" ? { name: "rw", read_only: false } : null);
const good = { profile: "staging-readonly", query: "SELECT id, status FROM orders", columns: ["id", "status"], why: "need status counts for the backfill" };

function setup(): { fx: Fx; run: string; attempt: string } {
  const fx = fixture();
  const { run } = startRun(fx);
  const s = must(stageStart(fx.ctx, run, "lld"));
  return { fx, run, attempt: s.attempt };
}
const draft = (fx: Fx, body: unknown, rel = "agent-out/db-request-1.json"): string => { fx.write(rel, JSON.stringify(body)); return rel; };

test("db-request: a valid draft is stored as Q-1 with the open attempt's stage, and the stage ends blocked", () => {
  const { fx, run } = setup();
  const r = must(requestDbRead(fx.ctx, run, { file: draft(fx, { ...good, query: "SELECT id, status FROM orders WHERE email = 'a@b.invalid'" }), loadProfile: profiles }));
  assert.deepEqual([r.request, r.stage, r.message.id], ["Q-1", "lld", "db-request.blocked"]);
  const stored = JSON.parse(readFileSync(join(runDirOf(fx.ctx, run), "db-requests/Q-1.json"), "utf8"));
  assert.equal(stored.id, "Q-1");
  assert.equal(stored.stage, "lld");
  assert.match(stored.query, /a@b\.invalid/); // the request keeps the exact query the user approves; the log keeps its masked shape
  const runDir = runDirOf(fx.ctx, run);
  assert.equal(loadRunState(runDir).items.find((i) => i.name === "lld")!.status, "blocked");
  assert.ok(loadLedger(runDir).attempts.every((a) => a.status !== "open"));
  const log = readdirSync(join(fx.smsai, "logs")).map((f) => readFileSync(join(fx.smsai, "logs", f), "utf8")).join("");
  assert.match(log, /"event":"db\.request"/);
  assert.doesNotMatch(log, /a@b\.invalid/);
  // a second request gets the next id
  must(stageStart(fx.ctx, run, "lld"));
  assert.equal(must(requestDbRead(fx.ctx, run, { file: draft(fx, good, "agent-out/b.json"), loadProfile: profiles })).request, "Q-2");
});

test("db-request: the stage can start again after the request, and removal at stage end finds the request's stage", () => {
  const { fx, run } = setup();
  must(requestDbRead(fx.ctx, run, { file: draft(fx, good), loadProfile: profiles }));
  const again = must(stageStart(fx.ctx, run, "lld"));
  assert.ok(again.attempt);
  assert.deepEqual(removeDbResults(runDirOf(fx.ctx, run), "lld"), []);
  assert.equal(resumeRun(fx.ctx).ok, true);
});

test("db-request: the agent cannot choose the id or the stage; unknown fields and a bad shape are refused", () => {
  const { fx, run } = setup();
  for (const extra of [{ id: "Q-9" }, { stage: "qa" }, { nope: 1 }]) {
    refused(requestDbRead(fx.ctx, run, { file: draft(fx, { ...good, ...extra }), loadProfile: profiles }), "db-request.refused.schema");
  }
  refused(requestDbRead(fx.ctx, run, { file: draft(fx, [1]), loadProfile: profiles }), "db-request.refused.schema");
  refused(requestDbRead(fx.ctx, run, { file: draft(fx, { ...good, columns: "id" }), loadProfile: profiles }), "db-request.refused.schema");
  assert.equal(existsSync(join(runDirOf(fx.ctx, run), "db-requests")), false);
});

test("db-request: a write statement, two statements, a bad limit, and a missing, writable or production profile are refused before the user sees anything", () => {
  const { fx, run } = setup();
  const cases: Array<Record<string, unknown>> = [
    { query: "DELETE FROM orders" }, { query: "SELECT 1; SELECT 2" }, { row_limit: 0 }, { row_limit: 99999999 },
    { profile: "nope" }, { profile: "rw" }, { profile: "prod" }, { columns: [] },
  ];
  for (const c of cases) {
    const r = requestDbRead(fx.ctx, run, { file: draft(fx, { ...good, ...c }), loadProfile: profiles });
    refused(r, "db-request.refused.rejected");
  }
  assert.equal(existsSync(join(runDirOf(fx.ctx, run), "db-requests")), false);
  assert.equal(loadRunState(runDirOf(fx.ctx, run)).items.find((i) => i.name === "lld")!.status, "in progress");
});

test("db-request: no open attempt, a draft under .smsai/, outside the project, missing or not JSON are refused", () => {
  const fx = fixture();
  const { run } = startRun(fx);
  refused(requestDbRead(fx.ctx, run, { file: draft(fx, good), loadProfile: profiles }), "db-request.refused.no-attempt");
  must(stageStart(fx.ctx, run, "lld"));
  for (const file of [draft(fx, good, ".smsai/x.json"), "agent-out/missing.json", "../outside.json", "/etc/passwd"]) {
    refused(requestDbRead(fx.ctx, run, { file, loadProfile: profiles }), "db-request.refused.unreadable");
  }
  fx.write("agent-out/bad.json", "{not json");
  refused(requestDbRead(fx.ctx, run, { file: "agent-out/bad.json", loadProfile: profiles }), "db-request.refused.unreadable");
});

test("db-request: profile names come from the folder listing; only valid file names, sorted", () => {
  const dir = tempDir("smsai-db-");
  assert.deepEqual(listProfileNames(join(dir, "none")), []);
  for (const f of ["b.json", "a.json", "notes.txt", ".hidden.json", "bad name.json"]) fx0(dir, f);
  assert.deepEqual(listProfileNames(dir), ["a", "b"]);
});
function fx0(dir: string, f: string): void { writeFileSync(join(dir, f), '{"env":{"PGPASSWORD":"must-not-be-read"}}'); }
