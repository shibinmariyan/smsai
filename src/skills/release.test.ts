import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../test-support/tmp.ts";
import { releaseCheck, loadDenyList } from "./index.ts";

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "skills");
const copy = (): string => {
  const dir = join(tempDir(), "skills");
  cpSync(SHIPPED, dir, { recursive: true });
  return dir;
};
/** Mark every reference verified so only the seeded problem can fail. */
const verifyAll = (dir: string): void => {
  for (const f of releaseCheck(dir).failures.filter((x) => x.kind === "unverified")) {
    writeFileSync(f.file, readFileSync(f.file, "utf8").replace('"verified": false', '"verified": true'));
  }
};
const kinds = (dir: string, o = {}): string[] => [...new Set(releaseCheck(dir, o).failures.map((f) => f.kind))];

test("R38: the shipped skills pass the release check (every reference verified); an unverified reference fails it", () => {
  const r = releaseCheck(SHIPPED);
  assert.deepEqual(r.failures, []);
  assert.equal(r.ok, true);
  assert.match(r.warnings.join(" "), /no deny list/);
  const dir = copy();
  const ref = join(dir, "stack-python", "references", "fastapi.md");
  writeFileSync(ref, readFileSync(ref, "utf8").replace('"verified": true', '"verified": false'));
  assert.deepEqual(kinds(dir), ["unverified"]);
});

test("after the references are verified the release check passes, and a missing deny list is a warning unless required", () => {
  const dir = copy();
  verifyAll(dir);
  const r = releaseCheck(dir);
  assert.deepEqual(r.failures, []);
  assert.equal(r.ok, true);
  assert.equal(r.denyListChecked, false);
  assert.deepEqual(kinds(dir, { requireDenyList: true }), ["deny-list"]);
});

test("R38: a seeded fake key fails with file and line, and never prints the value", () => {
  const dir = copy();
  verifyAll(dir);
  const file = join(dir, "handoff", "SKILL.md");
  const text = readFileSync(file, "utf8");
  const key = "AKIA" + "ABCDEFGHIJKLMNOP";
  writeFileSync(file, text + `\nexample: ${key}\n`);
  const r = releaseCheck(dir);
  assert.deepEqual([...new Set(r.failures.map((f) => f.kind))], ["secret"]);
  const f = r.failures[0]!;
  assert.equal(f.file, "handoff/SKILL.md");
  assert.equal(f.line, text.split("\n").length + 1);
  assert.ok(!JSON.stringify(r).includes(key));
});

test("a validator error fails the release check", () => {
  const dir = copy();
  verifyAll(dir);
  const file = join(dir, "bug-report", "SKILL.md");
  writeFileSync(file, readFileSync(file, "utf8").replace('"version": "0.1.0"', '"version": "one"'));
  assert.deepEqual(kinds(dir), ["validator"]);
});

test("R38: a deny-list term or pattern fails with file and line but the failure never names the entry's text", () => {
  const dir = copy();
  verifyAll(dir);
  const file = join(dir, "bug-report", "SKILL.md");
  writeFileSync(file, readFileSync(file, "utf8") + "\nOwned by Zorblax Corp, mail ops@zorblax.example\n");
  const list = join(tempDir(), "deny.json");
  writeFileSync(list, JSON.stringify({ schema: 1, terms: ["zorblax corp"], patterns: ["[a-z]+@zorblax\\.example"] }));
  const r = releaseCheck(dir, { denyListPath: list });
  assert.equal(r.ok, false);
  assert.equal(r.denyListChecked, true);
  assert.deepEqual(r.failures.map((f) => f.message.replace(/^.*: matches /, "")), ["deny-list entry terms[0]", "deny-list entry patterns[0]"]);
  assert.ok(!JSON.stringify(r).toLowerCase().includes("zorblax"));
  // whole words only
  writeFileSync(list, JSON.stringify({ schema: 1, terms: ["zorb"] }));
  assert.equal(releaseCheck(dir, { denyListPath: list }).ok, true);
});

test("an unreadable or malformed deny list is a failure, not a pass", () => {
  const dir = copy();
  verifyAll(dir);
  assert.deepEqual(kinds(dir, { denyListPath: join(tempDir(), "missing.json") }), ["deny-list"]);
  const bad = join(tempDir(), "bad.json");
  mkdirSync(dirname(bad), { recursive: true });
  writeFileSync(bad, '{"schema":1,"patterns":["("]}');
  assert.throws(() => loadDenyList(bad), /not a valid regular expression/);
  assert.deepEqual(kinds(dir, { denyListPath: bad }), ["deny-list"]);
});
