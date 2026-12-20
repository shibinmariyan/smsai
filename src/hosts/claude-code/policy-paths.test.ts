// Protected and forbidden paths from the policy files become host deny rules (plan section 8 item 11: "generated into host
// permission and sandbox settings"). The runner keeps enforcing them at handoff and the commit gate; these tests cover the
// host side only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claudeCodeAdapter } from "./adapter.ts";
import { claudeCodeSettings, generatedAllowRules, policyPathDenyRules } from "./settings.ts";
import { checkClaudeCodeSettings } from "./settings-check.ts";
import { defaultSeed, inspectInstall, setupProject, syncProject } from "../../setup/index.ts";
import { loadTeamConfig } from "../../config/load.ts";
import { policyPathPatterns } from "../../policy/kinds.ts";
import { project } from "../../setup/fixture.ts";
import { tempDir } from "../../test-support/tmp.ts";

const AGENTS = loadTeamConfig().agents.agents;
const seed = (): Record<string, string> => ({
  ...defaultSeed(),
  ...Object.fromEntries(AGENTS.map((a) => [`.smsai/agents/${a.id}.md`, `# ${a.name}\n\nCard of ${a.id}.\n`])),
});
const base = { adapters: [claudeCodeAdapter], version: "2.0.0", hosts: ["claude-code"] };
const POLICY = {
  schema: 1,
  protected_paths: [{ pattern: "backend/legal/**", reason: "legal sign-off" }, { pattern: "db/migrations", reason: "DBA only" }],
  forbidden_paths: [{ pattern: "data/customers", reason: "personal data" }],
};
const deny = (dir: string, file = ".claude/settings.json"): string[] =>
  (JSON.parse(readFileSync(join(dir, file), "utf8")) as { permissions: { deny: string[] } }).permissions.deny;

test("item 11: a protected path is denied to Edit and Write; a folder without wildcards also covers its files", () => {
  const r = policyPathDenyRules({ protected: ["backend/legal/**", "db/migrations/"], forbidden: [] });
  assert.deepEqual(r.skipped, []);
  assert.deepEqual(r.rules, [
    "Edit(./backend/legal/**)", "Write(./backend/legal/**)",
    "Edit(./db/migrations)", "Edit(./db/migrations/**)", "Write(./db/migrations)", "Write(./db/migrations/**)",
  ]);
});

test("item 11: a forbidden path is denied to Read as well; reading a protected path is not", () => {
  const r = policyPathDenyRules({ protected: ["docs/contract.md"], forbidden: ["./data/*.csv"] });
  assert.deepEqual(r.rules, ["Read(./data/*.csv)", "Edit(./data/*.csv)", "Write(./data/*.csv)", "Edit(./docs/contract.md)", "Edit(./docs/contract.md/**)", "Write(./docs/contract.md)", "Write(./docs/contract.md/**)"]);
  assert.ok(!r.rules.some((x) => x.startsWith("Read(./docs")));
});

test("item 11: a pattern that cannot be a host rule is skipped and reported, never widened", () => {
  const r = policyPathDenyRules({ protected: ["a(b)/x", "../up", "/abs", "~/home", " "], forbidden: ["$HOME/x"] });
  assert.deepEqual(r.rules, []);
  assert.deepEqual(r.skipped.map((s) => s.pattern), ["$HOME/x", "a(b)/x", "../up", "/abs", "~/home", " "]);
});

test("item 11: the generated settings carry the policy's deny rules and still pass the settings check", () => {
  const g = claudeCodeSettings({ writablePaths: AGENTS.flatMap((a) => a.writable_paths), mode: "committed", pathPolicy: { protected: ["backend/legal/**"], forbidden: ["data/customers"] } });
  const d = g.entries.filter((e) => e.path.join(".") === "permissions.deny").map((e) => e.value);
  for (const r of ["Edit(./backend/legal/**)", "Write(./backend/legal/**)", "Read(./data/customers)", "Read(./data/customers/**)", "Write(./data/customers/**)"]) assert.ok(d.includes(r), r);
  assert.deepEqual(g.skippedPolicyPaths, []);
  // Without a policy the output is unchanged.
  const plain = claudeCodeSettings({ writablePaths: AGENTS.flatMap((a) => a.writable_paths), mode: "committed" });
  assert.equal(plain.entries.length, g.entries.length - 2 - 6);
});

test("item 11: every entry in the file counts, whatever one user approved: the shared settings do not depend on who syncs", () => {
  const removalApproved = () => true;
  const layers = [{ name: "project" as const, policy: POLICY as never, removalApproved }];
  assert.deepEqual(policyPathPatterns(layers), { protected: ["backend/legal/**", "db/migrations"], forbidden: ["data/customers"], readDenied: [] });
});

test("item 11: setup writes the project's policy paths; a later policy change shows as out of date until sync", () => {
  const dir = project();
  const s = seed();
  s[".smsai/policy.json"] = JSON.stringify(POLICY);
  const r = setupProject({ projectDir: dir, mode: "committed", seed: s, ...base });
  assert.equal(r.applied, true, JSON.stringify(r.plan.conflicts));
  const d = deny(dir);
  for (const x of ["Edit(./backend/legal/**)", "Write(./db/migrations/**)", "Read(./data/customers)", "Read(./data/customers/**)"]) assert.ok(d.includes(x), x);
  const generatedAllow = generatedAllowRules(claudeCodeSettings({ writablePaths: AGENTS.flatMap((a) => a.writable_paths), mode: "committed" }));
  const check = checkClaudeCodeSettings({ projectDir: dir, homeDir: tempDir(), managedPath: join(dir, "none.json"), generatedAllow });
  assert.deepEqual(check.findings, []);

  // A new protected path: doctor's install check reports the settings as out of date, and sync adds the rule.
  writeFileSync(join(dir, ".smsai/policy.json"), JSON.stringify({ ...POLICY, protected_paths: [...POLICY.protected_paths, { pattern: "infra/prod", reason: "ops" }] }));
  assert.ok(!deny(dir).includes("Edit(./infra/prod)"));
  assert.ok(inspectInstall({ projectDir: dir, adapters: base.adapters }).findings.some((f) => f.target === '.claude/settings.json permissions.deny "Edit(./infra/prod)"'));
  const y = syncProject({ projectDir: dir, adapters: base.adapters });
  assert.equal(y.applied, true, JSON.stringify(y.plan.conflicts));
  assert.ok(deny(dir).includes("Edit(./infra/prod)"));
  assert.ok(deny(dir).includes("Write(./infra/prod/**)"));
  assert.deepEqual(inspectInstall({ projectDir: dir, adapters: base.adapters }).findings, []);

  // A path that leaves the policy file leaves the settings at the next sync; the user's own deny rules are untouched.
  const file = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8")) as { permissions: { deny: string[] } };
  file.permissions.deny.push("Read(./my-notes/**)");
  writeFileSync(join(dir, ".claude/settings.json"), JSON.stringify(file, null, 2));
  writeFileSync(join(dir, ".smsai/policy.json"), JSON.stringify({ schema: 1, protected_paths: [{ pattern: "infra/prod", reason: "ops" }] }));
  const z = syncProject({ projectDir: dir, adapters: base.adapters });
  assert.equal(z.applied, true, JSON.stringify(z.plan.conflicts));
  assert.ok(!deny(dir).some((x) => x.includes("backend/legal") || x.includes("data/customers") || x.includes("db/migrations")));
  assert.ok(deny(dir).includes("Edit(./infra/prod)"));
  assert.ok(deny(dir).includes("Read(./my-notes/**)"));
});

test("item 11: local mode writes the same rules to settings.local.json", () => {
  const dir = project();
  const s = seed();
  s[".smsai/policy.json"] = JSON.stringify(POLICY);
  const r = setupProject({ projectDir: dir, mode: "local", seed: s, ...base });
  assert.equal(r.applied, true, JSON.stringify(r.plan.conflicts));
  assert.ok(deny(dir, ".claude/settings.local.json").includes("Read(./data/customers/**)"));
});

test("item 11: deny.write_paths and deny.read_paths become host rules too (write: Edit and Write; read: Read only)", () => {
  const policy = { schema: 1, deny: { write_paths: [{ pattern: "infra/prod/**", reason: "ops only" }], read_paths: [{ pattern: "exports", reason: "customer exports" }] } };
  const pp = policyPathPatterns([{ name: "pack", policy: null }, { name: "project", policy: policy as never }]);
  assert.deepEqual(pp, { protected: ["infra/prod/**"], forbidden: [], readDenied: ["exports"] });
  assert.deepEqual(policyPathDenyRules(pp).rules, ["Edit(./infra/prod/**)", "Write(./infra/prod/**)", "Read(./exports)", "Read(./exports/**)"]);
});
