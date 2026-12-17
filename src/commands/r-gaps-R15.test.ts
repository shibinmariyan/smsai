// R15: "A repository file never loosens policy on its own."
// Plan test: "Add a loosening and a new check command in `.smsai/`; neither takes effect until `smsai approve`; `approve` run by an
// agent is never auto-allowed and always shows the host's dialog (item 17)."
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { must, started } from "./g2-support.ts";

test("R15: an allow written straight into .smsai/policy.json is held as a request and decides nothing", async () => {
  const { fx } = await started("small");
  writeFileSync(join(fx.dir, ".smsai/policy.json"), JSON.stringify({ schema: 1, allow: { commands: [{ pattern: "npm run e2e", reason: "end-to-end suite" }] } }));
  const r = must(await fx.cli("policy", "explain", "command", "npm run e2e"));
  assert.match(r, /^deny/);
  assert.match(r, /pending requests not approved by you/);
});

test("R15: a check command added by hand to .smsai/facts.json after the facts were confirmed is refused", { todo: "R15: `smsai check -- node --version` runs a command hand-added to facts.json after confirmation (the confirmed hash is not compared)" }, async () => {
  const { fx } = await started("small");
  const fp = join(fx.dir, ".smsai/facts.json");
  const facts = JSON.parse(readFileSync(fp, "utf8")) as { commands: unknown[] };
  facts.commands.push({ value: { command: "node --version", kind: "other", name: "added" }, status: "detected", source: "hand edit" });
  writeFileSync(fp, JSON.stringify(facts, null, 2) + "\n");
  const r = await fx.cli("check", "--id", "r15", "--", "node", "--version");
  assert.equal(r.code, 1, `ran: ${r.out}`);
});

test("R15: `approve`, `policy add`, `rule add` and `skill add` are on the host's ask list, never the allow list", async () => {
  const { fx } = await started("small");
  const p = (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { allow: string[]; ask: string[] } }).permissions;
  for (const c of ["smsai approve", "smsai policy add", "smsai rule add", "smsai skill add", "smsai init --confirm"]) {
    assert.ok(p.ask.some((r) => r.startsWith(`Bash(${c}`)), `${c} is not asked`);
    assert.ok(!p.allow.some((r) => r.startsWith(`Bash(${c}`)), `${c} is allowed`);
  }
});
