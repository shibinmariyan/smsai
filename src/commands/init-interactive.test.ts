// Bare `smsai init` at a terminal: scan, show the facts, ask the person to confirm, then sync and doctor (beta.5).
// Without a terminal it behaves as `init --scan`; host rules treat bare init as the user's decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { main } from "../cli.ts";
import { fixture, SAMPLE_PROJECT } from "./fixture.ts";
import { ASK } from "../hosts/claude-code/settings.ts";
import { bashPatterns } from "../hosts/opencode/config.ts";
import { userDecision } from "../mcp/server.ts";
import { CONFIRMED_PATH } from "./common.ts";

async function inProject<T>(dir: string, f: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(dir);
  try { return await f(); } finally { process.chdir(before); }
}
async function runInit(dir: string, answer: string | null, asked: string[] = []): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await inProject(dir, () => main(["init"], (s) => lines.push(s), (s) => lines.push(s), process.env, () => "", answer === null ? undefined : (q) => (asked.push(q), answer)));
  return { code, out: lines.join("\n") };
}

test("bare init at a terminal: shows the facts, asks, and on yes confirms, syncs and runs doctor", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const asked: string[] = [];
  const r = await runInit(fx.dir, "y", asked);
  assert.equal(r.code, 0, r.out);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /Confirm them \[y\/N\]/);
  assert.match(r.out, /test command:/);
  assert.match(r.out, /Facts confirmed/);
  assert.match(r.out, /doctor/);
  assert.match(r.out, /Ready\./);
  assert.ok(existsSync(join(fx.dir, CONFIRMED_PATH)));
  // A second bare init does not rescan confirmed facts.
  const again = await runInit(fx.dir, "y");
  assert.match(again.out, /already confirmed/);
});

test("bare init: any answer but yes confirms nothing and names the confirm command", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  for (const answer of ["", "n", "no", "maybe"]) {
    const r = await runInit(fx.dir, answer);
    assert.equal(r.code, 0);
    assert.match(r.out, /Not confirmed/);
    assert.match(r.out, /smsai init --confirm --hash [0-9a-f]{64}/);
    assert.equal(existsSync(join(fx.dir, CONFIRMED_PATH)), false);
  }
});

test("bare init without a terminal (an agent's shell, a pipe) only scans, and never asks or confirms", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const r = await fx.cli("init"); // a child process with piped stdio: no terminal
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /next: the user confirms with `smsai init --confirm --hash/);
  assert.equal(existsSync(join(fx.dir, CONFIRMED_PATH)), false);
  const direct = await runInit(fx.dir, null);
  assert.equal(existsSync(join(fx.dir, CONFIRMED_PATH)), false, direct.out);
});

test("bare init is a user decision on every host; init --scan and --refresh stay open to agents", () => {
  // Claude Code (and OpenCode, which reuses the list): an exact ask rule, not a prefix.
  assert.ok(ASK.includes("Bash(smsai init)"));
  assert.ok(!ASK.includes("Bash(smsai init:*)"));
  assert.deepEqual(bashPatterns("Bash(smsai init)"), ["smsai init"]);
  // Codex and Copilot reach the runner through the MCP tool, which refuses decisions.
  assert.equal(userDecision(["init"]), "smsai init");
  assert.equal(userDecision(["init", "--scan"]), null);
  assert.equal(userDecision(["init", "--refresh"]), null);
  assert.equal(userDecision(["init", "--confirm", "--hash", "x"]), "smsai init --confirm");
});
