// R21: the db-read core with an injected client runner (no database needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { invocationFor, performDbRead, removeDbResults, resultPath, type ClientInvocation, type StoredProfile } from "./read.ts";

const profile: StoredProfile = { name: "stg", read_only: true, client: "psql", args: ["-h", "db.example.invalid"], env: { PGPASSWORD: "s3cret-value" }, masked_columns: ["email"] };
const QUERY = "SELECT id, email FROM users WHERE id > 5";

function setup(req: Record<string, unknown> = {}): string {
  const runDir = tempDir("smsai-db-");
  mkdirSync(join(runDir, "db-requests"), { recursive: true });
  writeFileSync(join(runDir, "db-requests/Q-1.json"), JSON.stringify({ id: "Q-1", profile: "stg", query: QUERY, columns: ["id", "email"], why: "shape", stage: "qa", ...req }));
  return runDir;
}
const rows = (n: number): string => "id,email\n" + Array.from({ length: n }, (_, i) => `${i},u${i}@x.invalid`).join("\n") + "\n";

test("R21: an approved read writes the capped, masked result and returns no rows or credentials", async () => {
  const runDir = setup();
  let seen: ClientInvocation | undefined;
  const r = await performDbRead({ runDir, requestId: "Q-1", query: QUERY, loadProfile: () => profile, runClient: async (inv) => { seen = inv; return { code: 0, stdout: rows(250), stderr: "", truncated: false, timedOut: false }; } });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.rows, 100);
  assert.ok(r.truncated);
  assert.equal(r.maskedQuery, "SELECT id, email FROM users WHERE id > ?");
  const csv = readFileSync(resultPath(runDir, "Q-1"), "utf8").split("\n");
  assert.equal(csv.length, 102);
  assert.equal(csv[1], "0,***");
  assert.match(seen!.env["PGOPTIONS"]!, /default_transaction_read_only=on/);
  assert.doesNotMatch(JSON.stringify(r), /s3cret-value|db\.example/);
});

test("R21: a --query that differs from the request, an unknown request, a write request and a non-read-only profile run nothing", async () => {
  const never = async (): Promise<never> => { throw new Error("client must not run"); };
  const go = (runDir: string, id: string, query: string, p: StoredProfile | null = profile) => performDbRead({ runDir, requestId: id, query, loadProfile: () => p, runClient: never });
  assert.equal((await go(setup(), "Q-1", "SELECT 2")).ok, false);
  assert.equal((await go(setup(), "Q-9", QUERY)).ok, false);
  assert.equal((await go(setup({ query: "UPDATE users SET a = 1" }), "Q-1", "UPDATE users SET a = 1")).ok, false);
  assert.equal((await go(setup(), "Q-1", QUERY, { ...profile, read_only: false })).ok, false);
  assert.equal((await go(setup(), "../x", QUERY)).ok, false);
});

test("R21: a client failure returns a status line, not the client's error text", async () => {
  const r = await performDbRead({ runDir: setup(), requestId: "Q-1", query: QUERY, loadProfile: () => profile, runClient: async () => ({ code: 2, stdout: "", stderr: "connection to s3cret-value failed", truncated: false, timedOut: false }) });
  assert.ok(!r.ok);
  assert.doesNotMatch(JSON.stringify(r), /s3cret-value/);
});

test("R21: result files are removed when the requesting stage ends, and only that stage's", async () => {
  const runDir = setup();
  mkdirSync(join(runDir, "db-results"), { recursive: true });
  writeFileSync(join(runDir, "db-results/Q-1.csv"), "a\n");
  writeFileSync(join(runDir, "db-requests/Q-2.json"), JSON.stringify({ id: "Q-2", stage: "lld" }));
  writeFileSync(join(runDir, "db-results/Q-2.csv"), "a\n");
  assert.deepEqual(removeDbResults(runDir, "qa"), ["Q-1.csv"]);
  assert.ok(existsSync(join(runDir, "db-results/Q-2.csv")));
});

test("R21: each supported client is invoked read-only", () => {
  assert.ok(invocationFor({ ...profile, client: "sqlite3", args: ["app.db"] }, "SELECT 1").args.includes("-readonly"));
  assert.ok(invocationFor({ ...profile, client: "mysql" }, "SELECT 1").args.some((a) => /TRANSACTION READ ONLY/.test(a)));
});
