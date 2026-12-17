// R21: "A database read happens only after the user approves it, and no agent ever sees the credentials."
// Plan test: "An agent requests a read: nothing runs until the user approves `smsai db-read` in the host's dialog or runs it in a
// terminal; a `db-read` whose `--query` differs from the request is refused; no output contains the profile or credentials; a request
// with `UPDATE` or two statements is rejected; the result has at most the row limit with marked columns masked; the audit log has the
// query with literals masked and the row count but no rows; the result file is gone after the stage that requested it ends."
// Statement checks, masking and request checks are in db-read.test.ts; this file covers the approval gate and the command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, SAMPLE_PROJECT } from "../commands/fixture.ts";
import { checkCommandAllow } from "./check.ts";
import { checkReadQuery, maskRows, DEFAULT_ROW_LIMIT } from "./db-read.ts";

test("R21: `smsai db-read` is on the host's ask list (a dialog), never on the allow list", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const p = (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { allow: string[]; ask: string[] } }).permissions;
  assert.ok(p.ask.includes("Bash(smsai db-read:*)"));
  assert.ok(!p.allow.some((r) => r.includes("db-read")));
});

test("R21: no allowlist entry can allow `smsai db-read` or a database client", () => {
  for (const c of ["smsai db-read *", "smsai db-read", "psql *", "mysql *", "sqlite3 app.db"]) assert.notDeepEqual(checkCommandAllow(c), [], c);
});

test("R21: the default row limit is 100 and rows beyond it are cut", () => {
  assert.equal(DEFAULT_ROW_LIMIT, 100);
  const rows = Array.from({ length: 250 }, (_, i) => [String(i), `u${i}@x`]);
  assert.equal(maskRows(["id", "email"], rows, ["email"], DEFAULT_ROW_LIMIT).length, 100);
});

test("R21: UPDATE and two statements are rejected before anything runs", () => {
  for (const q of ["UPDATE t SET a = 1", "SELECT 1; SELECT 2"]) assert.equal(checkReadQuery(q).ok, false, q);
});

test("R21: `smsai db-read` exists and refuses a query that differs from the approved request", { todo: "R21: `smsai db-read` is not a CLI command (unknown command, exit 2); the approval gate, the --query comparison, the audit row count and result-file removal have no implementation to run" }, async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const r = await fx.cli("db-read", "--request", "Q-000001", "--query", "SELECT 1");
  assert.notEqual(r.code, 2, `unknown command: ${r.err}`);
  assert.equal(r.code, 1);
  assert.match(r.out + r.err, /request|approv/i);
});
