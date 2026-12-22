import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReadQuery, checkReadRequest, maskLiterals, maskRows, queryMatchesRequest, type DbProfile } from "./db-read.ts";

test("R21: single read statements pass", () => {
  for (const q of ["SELECT id, status FROM orders LIMIT 100", "select 1;", "EXPLAIN SELECT * FROM t", "SHOW TABLES", "PRAGMA table_info(orders)", "SELECT 'a;b' AS x", "SELECT * FROM t -- note"]) {
    assert.deepEqual(checkReadQuery(q).problems, [], q);
  }
});

test("R21: writes, two statements, EXPLAIN ANALYZE and SELECT INTO are rejected", () => {
  for (const q of ["UPDATE orders SET status = 'x'", "SELECT 1; DROP TABLE t", "DELETE FROM t", "EXPLAIN ANALYZE SELECT 1", "SELECT * INTO copy FROM t", "INSERT INTO t VALUES (1)", "WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x", "", "SELECT 'oops"]) {
    assert.equal(checkReadQuery(q).ok, false, q);
  }
});

test("the audit form of a query has its literals masked", () => {
  assert.equal(maskLiterals("SELECT id FROM users WHERE email = 'a@b.example' AND age > 30"), "SELECT id FROM users WHERE email = ? AND age > ?");
  assert.ok(!checkReadQuery("SELECT 1 WHERE x = 'secret-value'").masked.includes("secret-value"));
});

const profile: DbProfile = { name: "staging-readonly", read_only: true, environment: "staging" };
const req = { id: "Q-1", profile: "staging-readonly", query: "SELECT id FROM orders", columns: ["id"], why: "row shape for backfill" };

test("a request needs a read-only profile; production is off unless the user's own config allows it", () => {
  assert.equal(checkReadRequest(req, profile).ok, true);
  assert.equal(checkReadRequest(req, profile).rowLimit, 100);
  assert.equal(checkReadRequest(req, { ...profile, read_only: false }).ok, false);
  assert.equal(checkReadRequest(req, null).ok, false);
  const prod: DbProfile = { ...profile, environment: "production" };
  assert.equal(checkReadRequest(req, prod).ok, false);
  const on = checkReadRequest(req, { ...prod, allow_production_reads: true });
  assert.deepEqual([on.ok, on.warnings.length], [true, 1]);
  assert.equal(checkReadRequest(req, { ...prod, allow_production_reads: true }, { fromRepository: true }).ok, false);
});

test("a request without a reason, columns or with a bad row limit is refused; the query must match the request", () => {
  assert.equal(checkReadRequest({ ...req, why: "" }, profile).ok, false);
  assert.equal(checkReadRequest({ ...req, columns: [] }, profile).ok, false);
  assert.equal(checkReadRequest({ ...req, row_limit: 0 }, profile).ok, false);
  assert.equal(queryMatchesRequest(req.query, " SELECT id FROM orders "), true);
  assert.equal(queryMatchesRequest(req.query, "SELECT * FROM orders"), false);
});

test("marked columns are masked and rows are capped", () => {
  assert.deepEqual(maskRows(["id", "Email"], [["1", "a@x"], ["2", "b@x"], ["3", "c@x"]], ["email"], 2), [["1", "***"], ["2", "***"]]);
});
