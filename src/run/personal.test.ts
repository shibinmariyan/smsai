// R5 at `smsai commit`: a warning (file and line, never the value), for the commit's own in-scope files only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { commitPersonalWarnings } from "./personal.ts";

const g = (dir: string, ...a: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8" });

test("R5: the commit warning names file and line, never the value, and covers only docs, fixtures and handoffs", () => {
  const dir = tempDir("smsai-pd-");
  g(dir, "init", "-q");
  mkdirSync(join(dir, "tests/fixtures"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "tests/fixtures/users.json"), '{\n  "mail": "jane.roe@corp-example.com"\n}\n');
  writeFileSync(join(dir, "src/a.ts"), "export const owner = 'someone@corp-example.com';\n");
  g(dir, "add", "-A");
  g(dir, "commit", "-q", "-m", "x");
  const sha = g(dir, "rev-parse", "HEAD").trim();
  const w = commitPersonalWarnings(dir, sha);
  const text = w.join("\n");
  assert.match(text, /tests\/fixtures\/users\.json:2 email/);
  assert.doesNotMatch(text, /jane\.roe|corp-example/);
  assert.doesNotMatch(text, /src\/a\.ts/);
});

test("R5: no personal data, no warning; a git failure is not an error", () => {
  const dir = tempDir("smsai-pd-");
  g(dir, "init", "-q");
  writeFileSync(join(dir, "README.md"), "hello\n");
  g(dir, "add", "-A");
  g(dir, "commit", "-q", "-m", "x");
  assert.deepEqual(commitPersonalWarnings(dir, g(dir, "rev-parse", "HEAD").trim()), []);
  assert.deepEqual(commitPersonalWarnings(dir, "0".repeat(40)), []);
});
