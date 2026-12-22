// Plan section 8, core protection P1, at run start: production credentials in the environment and a real-looking value in
// an environment template each refuse the start (names, files and lines only, never values).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { databaseUrlHost, productionEnvNames } from "../gates/env-check.ts";
import { started, must } from "./g2-support.ts";
import { git } from "./fixture.ts";

test("production env: remote database URLs, well-known cloud secrets and production-named secrets; local ones and plain names pass", () => {
  assert.deepEqual(productionEnvNames({
    DATABASE_URL: "postgres://app:pw@db.prod.example.com:5432/app",
    LOCAL_DB: "postgresql://app:pw@localhost/app",
    COMPOSE_DB: "mysql://root:pw@db:3306/app",
    MONGO: "mongodb+srv://u:p@cluster0.abcd.mongodb.net/x",
    AWS_SECRET_ACCESS_KEY: "x",
    PROD_API_TOKEN: "x",
    PRODUCT_NAME: "widgets",
    PROD_REGION: "eu",
    EMPTY_PROD_KEY: "",
    PATH: "/usr/bin",
  }), ["AWS_SECRET_ACCESS_KEY", "DATABASE_URL", "MONGO", "PROD_API_TOKEN"]);
  assert.equal(databaseUrlHost("jdbc:postgresql://db.example.com:5432/x"), "db.example.com");
  assert.equal(databaseUrlHost("redis://[::1]:6379"), "[::1]");
  assert.equal(databaseUrlHost("https://example.com"), null);
});

test("run start refuses while the environment holds a remote database URL, naming the variable and never its value", async () => {
  const { fx, plan } = await started("small", false);
  fx.env["DATABASE_URL"] = "postgres://app:Hk29dLq8@db.prod.example.com/app";
  const r = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan);
  assert.notEqual(r.code, 0);
  assert.match(r.out + r.err, /production credentials or a remote database URL/);
  assert.match(r.out + r.err, /DATABASE_URL/);
  assert.ok(!(r.out + r.err).includes("Hk29dLq8"), "the value is never shown");
  delete fx.env["DATABASE_URL"];
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan));
});

test("run start refuses while a template holds a real-looking value; the shown approve secret line lets it start", async () => {
  const { fx, plan } = await started("small", false);
  writeFileSync(join(fx.dir, ".env.example"), "API_KEY=changeme\nAPI_TOKEN=q8Zr2LmN4vX7pK1sT9wB3yH6\n");
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "template");
  const r = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan);
  assert.notEqual(r.code, 0);
  const text = r.out + r.err;
  assert.match(text, /environment template holds a real-looking value/);
  assert.match(text, /\.env\.example:2/);
  assert.ok(!text.includes("q8Zr2LmN4vX7pK1sT9wB3yH6"), "the value is never shown");
  const line = /smsai approve secret (\S+) --hash ([0-9a-f]{64})/.exec(text);
  assert.ok(line, text);
  const ap = await fx.cli("approve", "secret", line[1]!, "--hash", line[2]!);
  assert.equal(ap.code, 0, ap.out + ap.err);
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan));
});
