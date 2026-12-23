import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkClaudeCodeSettings, DECISION_COMMANDS, riskOf, ruleCoversCommand } from "./settings-check.ts";
import { tempDir } from "../../test-support/tmp.ts";

const ASK = [
  "Bash(smsai approve:*)", "Bash(smsai skip:*)", "Bash(smsai accept:*)", "Bash(smsai init --confirm:*)", "Bash(smsai db-read:*)",
  "Bash(smsai upgrade:*)", "Bash(smsai skill:*)", "Bash(smsai rule:*)", "Bash(smsai policy add:*)", "Bash(smsai policy remove:*)",
  "Bash(smsai bug event:*)", "Bash(smsai bug set:*)", "Bash(smsai bug adopt:*)", "Bash(smsai init)",
];
const ALLOW = ["Bash(npm test)", "Bash(smsai status)", "Bash(smsai check:*)"];

function project(settings: object, local?: object, user?: object): { project: string; home: string; managed: string } {
  const project = tempDir();
  const home = tempDir();
  if (user) {
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify(user));
  }
  mkdirSync(join(project, ".claude"));
  writeFileSync(join(project, ".claude", "settings.json"), JSON.stringify(settings));
  if (local) writeFileSync(join(project, ".claude", "settings.local.json"), JSON.stringify(local));
  return { project, home, managed: join(home, "no-managed.json") };
}

const SANDBOX = { enabled: true, allowUnsandboxedCommands: false, excludedCommands: ["smsai:*"] };
const good = { permissions: { allow: ALLOW, ask: ASK, deny: ["Read(./.env)"], defaultMode: "default" }, sandbox: SANDBOX };
const run = (p: ReturnType<typeof project>, generatedAllow: string[] | undefined = ALLOW, runStartAllow?: string[]) =>
  checkClaudeCodeSettings({ projectDir: p.project, homeDir: p.home, managedPath: p.managed,
    ...(generatedAllow ? { generatedAllow } : {}), ...(runStartAllow ? { runStartAllow } : {}) });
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

test("R9: the dangerouslyDisableSandbox escape must be closed (H-09d)", () => {
  assert.ok(rules(run(project({ ...good, sandbox: { enabled: true, excludedCommands: ["smsai:*"] } }))).includes("sandbox-escape-open"));
  assert.ok(rules(run(project(good, { sandbox: { allowUnsandboxedCommands: true } }))).includes("sandbox-escape-open"));
  assert.ok(!rules(run(project(good))).includes("sandbox-escape-open"));
});

test("R9: only the runner may be excluded from the sandbox, in either observed form", () => {
  assert.deepEqual(rules(run(project({ ...good, sandbox: { ...SANDBOX, excludedCommands: ["smsai *"] } }))), []);
  assert.ok(rules(run(project({ ...good, sandbox: { ...SANDBOX, excludedCommands: ["smsai:*", "npm:*"] } }))).includes("excluded-command"));
  // Exclusions merge across files: one added in the user's own settings counts too.
  assert.ok(rules(run(project(good, undefined, { sandbox: { excludedCommands: ["node:*"] } }))).includes("excluded-command"));
  // The bare name did not exclude "smsai-probe status" in the probe, so it is not accepted as the runner's entry.
  const bare = rules(run(project({ ...good, sandbox: { ...SANDBOX, excludedCommands: ["smsai"] } })));
  assert.ok(bare.includes("excluded-command") && bare.includes("runner-not-excluded"));
  assert.ok(rules(run(project({ ...good, sandbox: { enabled: true, allowUnsandboxedCommands: false } }))).includes("runner-not-excluded"));
});

test("R9: a local file turning the sandbox off wins over the project file", () => {
  assert.ok(rules(run(project(good, { sandbox: { enabled: false } }))).includes("sandbox-off"));
});

test("bypassPermissions stops the run", () => {
  assert.ok(rules(run(project(good, { permissions: { defaultMode: "bypassPermissions" } }))).includes("bypass-permissions"));
});

test("R29: an 'always allow' for a decision command stops the run", () => {
  const r = run(project(good, { permissions: { allow: ["Bash(smsai approve:*)"] } }));
  assert.deepEqual(rules(r), ["decision-allowed"]);
  assert.equal(r.ok, false);
});

test("R29: a decision command missing from the ask list stops the run", () => {
  const r = run(project({ ...good, permissions: { ...good.permissions, ask: ASK.filter((a) => !a.includes("db-read")) } }));
  assert.deepEqual(r.findings.filter((f) => f.rule === "decision-not-asked").map((f) => f.message.split('"')[1]), ["smsai db-read Q-1"]);
});

test("R44: an allow rule added during the run stops it", () => {
  const p = project(good, { permissions: { allow: ["Bash(npm run test)"] } });
  assert.deepEqual(rules(run(p, ALLOW, ALLOW)), ["allow-added"]);
  assert.equal(run(p, ALLOW, [...ALLOW, "Bash(npm run test)"]).ok, true, "the same rule present at run start is personal");
});

test("R44: a hand edit to the generated project file stops the run", () => {
  const r = run(project({ ...good, permissions: { ...good.permissions, allow: [...ALLOW, "Bash(npm run build)"] } }));
  assert.deepEqual(rules(r), ["allow-not-generated"]);
});

test("review M6: harmless personal rules only warn", () => {
  const r = run(project(good, { permissions: { allow: ["Bash(npm run build)"] } }, { permissions: { allow: ["Bash(git log:*)", "Read(~/notes/**)"] } }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.findings.map((f) => [f.severity, f.rule]), [["warn", "personal-allow"]]);
  assert.match(r.findings[0]!.message, /^3 personal/);
});

test("review M6: risky personal rules stop the run", () => {
  const wide = run(project(good, undefined, { permissions: { allow: ["Bash"] } }));
  assert.equal(wide.ok, false);
  assert.ok(rules(wide).every((x) => x === "decision-allowed"), "a bare Bash rule is reported as allowing decision commands");
  for (const rule of ["Bash(git push:*)", "Bash(npm run:*)", "Bash(curl:*)", "WebFetch", "WebFetch(domain:example.com)", "mcp__github__create_issue",
    "Edit", "Edit(/.git/**)", "Write(//etc/**)", "Edit(/.env)"]) {
    const r = run(project(good, undefined, { permissions: { allow: [rule] } }));
    assert.deepEqual(rules(r), ["allow-risky"], rule);
  }
  assert.equal(riskOf("Edit(/src/**)"), null);
  assert.equal(riskOf("Bash(npm test:*)"), null);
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

test("R18: an allow rule that lets agents read secret files stops the run; templates and source reads pass", () => {
  for (const rule of ["Read(./.env)", "Read(.env.local)", "Read(config/credentials.json)", "Read(keys/id_rsa)", "Read(**/*.pem)"]) {
    assert.ok(riskOf(rule), rule);
  }
  for (const rule of ["Read(./.env.example)", "Read(src/**)", "Read", "Grep(src/**)"]) assert.equal(riskOf(rule), null, rule);
  const r = run(project({ ...good, permissions: { ...good.permissions, allow: [...ALLOW, "Read(./.env)"] } }), [...ALLOW, "Read(./.env)"]);
  assert.ok(rules(r).includes("allow-risky"));
});
