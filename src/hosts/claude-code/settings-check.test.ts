import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkClaudeCodeSettings, DECISION_COMMANDS, ruleCoversCommand } from "./settings-check.ts";
import { tempDir } from "../../test-support/tmp.ts";

const ASK = [
  "Bash(smsai approve:*)", "Bash(smsai skip:*)", "Bash(smsai accept:*)", "Bash(smsai init --confirm:*)", "Bash(smsai db-read:*)",
  "Bash(smsai upgrade:*)", "Bash(smsai skill:*)", "Bash(smsai rule:*)", "Bash(smsai policy add:*)", "Bash(smsai policy remove:*)",
];
const ALLOW = ["Bash(npm test)", "Bash(smsai status)", "Bash(smsai check:*)"];

function project(settings: object, local?: object): { project: string; home: string; managed: string } {
  const project = tempDir();
  const home = tempDir();
  mkdirSync(join(project, ".claude"));
  writeFileSync(join(project, ".claude", "settings.json"), JSON.stringify(settings));
  if (local) writeFileSync(join(project, ".claude", "settings.local.json"), JSON.stringify(local));
  return { project, home, managed: join(home, "no-managed.json") };
}

const good = { permissions: { allow: ALLOW, ask: ASK, deny: ["Read(./.env)"], defaultMode: "default" }, sandbox: { enabled: true } };
const run = (p: ReturnType<typeof project>, generatedAllow: string[] | undefined = ALLOW) =>
  checkClaudeCodeSettings({ projectDir: p.project, homeDir: p.home, managedPath: p.managed, ...(generatedAllow ? { generatedAllow } : {}) });
const rules = (r: ReturnType<typeof run>) => r.findings.map((f) => f.rule);

test("generated settings pass", () => {
  const r = run(project(good));
  assert.deepEqual(r.findings, []);
  assert.equal(r.level, "enforced");
});

test("R9: missing settings or sandbox off stop the run", () => {
  const p = { project: tempDir(), home: tempDir(), managed: "/nonexistent" };
  assert.ok(rules(run(p)).includes("settings-missing"));
  assert.ok(rules(run(project({ ...good, sandbox: { enabled: false } }))).includes("sandbox-off"));
  assert.ok(rules(run(project({ permissions: good.permissions }))).includes("sandbox-off"));
});

test("R9: a local file turning the sandbox off wins over the project file", () => {
  assert.ok(rules(run(project(good, { sandbox: { enabled: false } }))).includes("sandbox-off"));
});

test("bypassPermissions stops the run", () => {
  assert.ok(rules(run(project(good, { permissions: { defaultMode: "bypassPermissions" } }))).includes("bypass-permissions"));
});

test("R29: an 'always allow' for a decision command stops the run", () => {
  const r = run(project(good, { permissions: { allow: ["Bash(smsai approve:*)"] } }));
  assert.ok(rules(r).includes("decision-allowed"));
  assert.ok(rules(r).includes("allow-added"));
  assert.equal(r.ok, false);
});

test("R29: a decision command missing from the ask list stops the run", () => {
  const r = run(project({ ...good, permissions: { ...good.permissions, ask: ASK.filter((a) => !a.includes("db-read")) } }));
  assert.deepEqual(r.findings.filter((f) => f.rule === "decision-not-asked").map((f) => f.message.split('"')[1]), ["smsai db-read Q-1"]);
});

test("R44: any allow rule SMSAI didn't generate stops the run", () => {
  const r = run(project(good, { permissions: { allow: ["Bash(npm install:*)"] } }));
  assert.deepEqual(rules(r), ["allow-added"]);
});

test("wide allow rules cover decision commands", () => {
  for (const rule of ["Bash", "Bash(*)", "Bash(smsai:*)", "Bash(smsai *)"]) {
    assert.ok(DECISION_COMMANDS.some((c) => ruleCoversCommand(rule, c)), rule);
  }
  assert.equal(ruleCoversCommand("Bash(smsai status)", "smsai approve R-1"), false);
  assert.equal(ruleCoversCommand("Bash(npm test:*)", "npm testx"), false);
  assert.equal(ruleCoversCommand("Bash(npm test:*)", "npm test -- --watch"), true);
});

test("a malformed settings file stops the run with its position", () => {
  const p = project(good);
  writeFileSync(join(p.project, ".claude", "settings.local.json"), '{"permissions": {,}}');
  const r = run(p);
  const f = r.findings.find((x) => x.rule === "settings-unreadable");
  assert.match(f!.message, /settings\.local\.json:1:\d+/);
});
