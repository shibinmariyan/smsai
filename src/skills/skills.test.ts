import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "../test-support/tmp.ts";
import { estimateTokens, loadSkills, unverifiedReferences, validateSkills } from "./index.ts";

const SHIPPED = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "skills");
const copy = (): string => {
  const dir = tempDir();
  cpSync(SHIPPED, join(dir, "skills"), { recursive: true });
  return join(dir, "skills");
};
const errors = (dir: string): string => validateSkills(dir).filter((i) => i.severity === "error").map((i) => `${i.file}: ${i.message}`).join("\n");
const edit = (file: string, from: string | RegExp, to: string): void => {
  const text = readFileSync(file, "utf8");
  assert.notEqual(text.replace(from, to), text, "edit changed nothing");
  writeFileSync(file, text.replace(from, to));
};

test("the shipped skills have no errors", () => {
  assert.equal(errors(SHIPPED), "");
  const { skills, issues } = loadSkills(SHIPPED);
  assert.deepEqual(issues, []);
  assert.equal(skills.length >= 30, true);
});

test("estimateTokens is chars/4 rounded up", () => {
  assert.equal(estimateTokens("abcde"), 2);
});

test("handoff is the only always_on skill, and a second one is an error", () => {
  const dir = copy();
  edit(join(dir, "brd", "SKILL.md"), '"owner": "smsai",', '"owner": "smsai", "always_on": true, "always_on_cost": "x",');
  assert.match(errors(dir), /only "handoff" may be always_on/);
});

test("handoff must stay always_on and record its cost", () => {
  const dir = copy();
  edit(join(dir, "handoff", "SKILL.md"), /\s*"always_on_cost": "[^"]*",/, "");
  assert.match(errors(dir), /must record its cost/);
});

test("a reference listed but missing, and a reference file not listed, are errors", () => {
  const dir = copy();
  edit(join(dir, "stack-python", "SKILL.md"), '"flask",', '"flask",\n    "ghost",');
  rmFile(join(dir, "stack-python", "references", "django.md"));
  writeFileSync(join(dir, "stack-python", "references", "extra.md"), readFileSync(join(SHIPPED, "stack-python", "references", "flask.md"), "utf8").replace('"flask"', '"extra"'));
  const e = errors(dir);
  assert.match(e, /"ghost" is listed .* does not exist/);
  assert.match(e, /"django" is listed/);
  assert.match(e, /extra\.md: reference file is not listed/);
});

test("reference verified must be a boolean", () => {
  const dir = copy();
  edit(join(dir, "stack-python", "references", "fastapi.md"), /"verified": (true|false)/, '"verified": "no"');
  assert.match(errors(dir), /fastapi\.md: "verified" must be a boolean/);
});

test("an oversize body and an oversize reference are errors; the message says estimated", () => {
  const dir = copy();
  writeFileSync(join(dir, "brd", "SKILL.md"), readFileSync(join(dir, "brd", "SKILL.md"), "utf8") + "x".repeat(8100));
  writeFileSync(join(dir, "stack-python", "references", "flask.md"), readFileSync(join(dir, "stack-python", "references", "flask.md"), "utf8") + "x".repeat(12100));
  const e = errors(dir);
  assert.match(e, /brd\/SKILL\.md: body is about \d+ estimated tokens/);
  assert.match(e, /flask\.md: reference is about \d+ estimated tokens/);
});

test("description rules: must start with Use (error), Use when is preferred (warning); size outside the target is only a warning", () => {
  const dir = copy();
  edit(join(dir, "brd", "SKILL.md"), /"description": "Use when/, '"description": "When');
  assert.match(errors(dir), /must start with "Use"/);
  const d2 = copy();
  edit(join(d2, "brd", "SKILL.md"), /"description": "[^"]*"/, '"description": "Use when x."');
  assert.equal(errors(d2), "");
  assert.equal(validateSkills(d2).some((i) => i.severity === "warning" && /description is about/.test(i.message)), true);
});

test("name must match the folder; a bad front matter is reported with its path", () => {
  const dir = copy();
  edit(join(dir, "brd", "SKILL.md"), '"name": "brd"', '"name": "other"');
  writeFileSync(join(dir, "web-seo", "SKILL.md"), "no front matter\n");
  const e = errors(dir);
  assert.match(e, /brd\/SKILL\.md: "name" is "other"/);
  assert.match(e, /web-seo\/SKILL\.md:1:1/);
});

test("unverifiedReferences lists references whose verified is not true", () => {
  const dir = copy();
  // the fixture sets its own state: fastapi unverified, whatever the shipped templates say today
  const fastapi = join(dir, "stack-python", "references", "fastapi.md");
  writeFileSync(fastapi, readFileSync(fastapi, "utf8").replace('"verified": true', '"verified": false'));
  const all = unverifiedReferences(dir);
  assert.ok(all.some((r) => r.skill === "stack-python" && r.reference === "fastapi"), "fixture: fastapi starts unverified");
  edit(join(dir, "stack-python", "references", "fastapi.md"), '"verified": false', '"verified": true');
  const after = unverifiedReferences(dir);
  assert.equal(after.length, all.length - 1);
  assert.equal(after.some((r) => r.skill === "stack-python" && r.reference === "fastapi"), false);
  assert.equal(typeof all.find((r) => r.reference === "fastapi")!.note, "string");
});

test("a missing folder and a skill folder without SKILL.md are errors", () => {
  const dir = tempDir();
  assert.match(errors(join(dir, "none")), /does not exist/);
  mkdirSync(join(dir, "x"));
  assert.match(errors(dir), /no SKILL\.md/);
});

import { rmSync } from "node:fs";
function rmFile(f: string): void {
  rmSync(f);
}
