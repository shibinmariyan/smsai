// R22: "No secret value is committed in any file, and templates hold placeholders only."
// Plan test: "Seed a fake AWS key in a source file, a password string in a test fixture, and a real-looking token in `.env.example`:
// each fails its gate with file, line and kind but no value, and the Security Reviewer rates it High; a placeholder template and an
// environment lookup pass; ... a user-approved false positive passes until its line changes."
// The rating is a model's work and is not testable here; the instruction that demands it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { formatFindings, scanFiles } from "./secret-scan.ts";

const AWS = "AKIA" + "QWERTYUIOPASDFGH";
const PASS = "Zq8!vN3rT7xLp2Wd";
const TOKEN = "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc";

test("R22: the scan fails the three seeded secrets with file, line and kind, and prints no value", () => {
  const root = tempDir("smsai-r22-");
  const put = (rel: string, t: string): void => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), t); };
  put("src/aws.js", `const key = "${AWS}";\n`);
  put("test/fixture.js", `export const db = { user: "app", password: "${PASS}" };\n`);
  put(".env.example", `STRIPE_KEY=${TOKEN}\n`);
  const { findings } = scanFiles(root, ["src/aws.js", "test/fixture.js", ".env.example"]);
  assert.deepEqual(findings.map((f) => `${f.file}:${f.line}`).sort(), [".env.example:1", "src/aws.js:1", "test/fixture.js:1"]);
  assert.ok(findings.every((f) => f.kind.length > 0));
  const text = JSON.stringify(findings) + formatFindings(findings).join("\n");
  for (const v of [AWS, PASS, TOKEN]) assert.ok(!text.includes(v), "a secret value is in the output");
});

test("R22: a placeholder template and an environment lookup pass the scan", () => {
  const root = tempDir("smsai-r22-");
  const put = (rel: string, t: string): void => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), t); };
  put(".env.example", "DB_PASSWORD=your-password-here\nAPI_KEY=<api key>\nTOKEN=\n");
  put("src/cfg.js", "export const key = process.env.API_KEY;\n");
  assert.deepEqual(scanFiles(root, [".env.example", "src/cfg.js"]).findings, []);
});

test("R22: the Security Reviewer's card rates a committed secret High at least, fails the verdict and forbids printing the value", () => {
  const card = readFileSync(join(import.meta.dirname, "..", "..", "templates", "agents", "security.md"), "utf8");
  assert.match(card, /rated High at least and always fails the verdict/);
  assert.match(card, /Report its file, line and kind, never its value/);
  assert.match(card, /smsai check --secret-scan/);
});

