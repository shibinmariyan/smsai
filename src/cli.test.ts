import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, symlinkSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { main, isEntryPoint } from "./cli.ts";
import { tempDir } from "./test-support/tmp.ts";

async function capture(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, (s) => out.push(s), (s) => err.push(s));
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("policy check: refused entries exit 1 and are listed", async () => {
  const dir = tempDir();
  const file = join(dir, "policy.json");
  writeFileSync(file, JSON.stringify({ schema: 1, allow: { commands: [{ pattern: "bash", reason: "x" }, { pattern: "npm test", reason: "tests" }] } }));
  const r = await capture(["policy", "check", "--file", file]);
  assert.equal(r.code, 1);
  assert.match(r.out, /1 refused/);
  assert.match(r.out, /allow\.commands\[0\]/);
});

test("policy check: a trailing comma names file, line and column (R50)", async () => {
  const dir = tempDir();
  const file = join(dir, "policy.json");
  writeFileSync(file, '{\n  "schema": 1,\n}\n');
  const r = await capture(["policy", "check", "--file", file]);
  assert.equal(r.code, 2);
  assert.match(r.err, /policy\.json:3:\d+/);
});

test("log --verify on an empty folder is ok", async () => {
  const r = await capture(["log", "--verify", "--smsai-dir", tempDir()]);
  assert.equal(r.code, 0);
  assert.match(r.out, /0 entries/);
});

test("doctor without settings is not enforced", async () => {
  const r = await capture(["doctor", "--host", "claude-code", "--project", tempDir()]);
  assert.equal(r.code, 1);
  assert.match(r.out, /not enforced/);
});

test("unknown commands print usage", async () => {
  assert.equal((await capture(["frobnicate"])).code, 2);
  // the installed package's version: 0.0.0 on dev, the release version in a release snapshot
  assert.equal((await capture(["--version"])).out, (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version);
});

test("the command runs when started through an npm-style symlink (node_modules/.bin/smsai), not only by its real path", () => {
  const dir = tempDir();
  const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
  const link = join(dir, "smsai");
  symlinkSync(cli, link);
  assert.equal(isEntryPoint(link, new URL("./cli.ts", import.meta.url).href), true);
  assert.equal(isEntryPoint(join(dir, "other.js"), new URL("./cli.ts", import.meta.url).href), false);
  assert.equal(isEntryPoint(undefined, new URL("./cli.ts", import.meta.url).href), false);
  // End to end: Node reports the module under its real path while argv[1] is the link, as with npm's bin symlinks.
  const r = spawnSync(process.execPath, [link, "--version"], { encoding: "utf8" });
  const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  assert.equal(r.stdout.trim(), version, r.stderr);
  assert.equal(r.status, 0);
});

test("smsai help setup (and setup --help) prints the two commands and the chat-setup steps, with the user's step marked", async () => {
  for (const argv of [["help", "setup"], ["setup", "--help"], ["init", "--help"]]) {
    const lines: string[] = [];
    assert.equal(await main(argv, (s) => lines.push(s)), 0);
    const text = lines.join("\n");
    assert.match(text, /smsai setup --hosts/);
    assert.match(text, /smsai init/);
    assert.match(text, /setup --dry-run/);
    assert.match(text, /The user, never an agent, confirms the facts/);
    assert.match(text, /must not run bare `smsai init`/);
    assert.match(text, /Never commit for them/);
  }
});
