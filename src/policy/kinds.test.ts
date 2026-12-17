// The policy kinds beyond allow and deny (plan section 8 items 11 and 12): schema, tightening or loosening, and what each means in force.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPolicy } from "./check.ts";
import { activeEntries, buildPolicy, decide, flatten, loosensSection, pendingEntries, removalHash, type Layer, type PolicyFile } from "./layers.ts";
import { approvedCheckCommands, branchProblems, budgetCeiling, protectedPathProblems, requiredStages } from "./kinds.ts";
import { lowerBudgets, parseBudgets } from "../usage/budgets.ts";

const full: PolicyFile = {
  schema: 1,
  protected_paths: [{ pattern: "backend/legal/**", reason: "legal owns it" }],
  forbidden_paths: [{ pattern: "data/exports", reason: "customer data" }],
  required_stages: [{ stage: "db-review", reason: "every change gets a db review" }],
  budgets: [{ scope: "run", pause_tokens: 500000, reason: "cost cap" }, { scope: "stage", id: "qa", warn_tokens: 1000, pause_tokens: 2000, reason: "qa cap" }, { scope: "fallback", id: "minutes_per_stage", limit: 20, reason: "time cap" }],
  branch_rules: [{ rule: "prefix", value: "feature/", reason: "naming" }, { rule: "protected_branch", value: "release/*", reason: "release is the user's" }],
  check_commands: [{ name: "license-scan", command: "npm run license-scan", gate: "security-review", paths: ["package.json"], reason: "no GPL" }],
};
const layer = (policy: PolicyFile | null, extra: Partial<Layer> = {}): Layer => ({ name: "project", policy, ...extra });

test("schema: a file with every kind and a reason on each entry is accepted", () => {
  assert.deepEqual(checkPolicy(full), []);
});

test("schema: every kind needs a reason, a shape and known fields", () => {
  const bad = checkPolicy({
    schema: 1,
    protected_paths: [{ pattern: "x/**" }, { pattern: "/etc/passwd", reason: "r" }, { pattern: "../up", reason: "r" }, { pattern: "", reason: "r" }],
    forbidden_paths: [{ pattern: "a", reason: "r", extra: 1 }],
    required_stages: [{ stage: "Not A Stage", reason: "r" }],
    budgets: [
      { scope: "week", reason: "r" }, { scope: "stage", pause_tokens: 5, reason: "r" }, { scope: "run", id: "x", pause_tokens: 5, reason: "r" },
      { scope: "run", reason: "r" }, { scope: "run", warn_tokens: 9, pause_tokens: 5, reason: "r" }, { scope: "run", pause_tokens: -1, reason: "r" },
      { scope: "fallback", id: "nonsense", limit: 3, reason: "r" }, { scope: "fallback", id: "minutes_per_stage", reason: "r" }, { scope: "run", limit: 3, pause_tokens: 4, reason: "r" },
    ],
    branch_rules: [{ rule: "suffix", value: "x", reason: "r" }, { rule: "prefix", value: "a*", reason: "r" }, { rule: "protected_branch", value: "-x", reason: "r" }, { rule: "prefix", value: "a b", reason: "r" }],
    check_commands: [{ name: "x", command: "bash -c ls", gate: "qa", reason: "r" }, { name: "Bad Name", command: "npm run lint", gate: "qa", reason: "r" }, { name: "n", command: "npm run lint", gate: "qa", paths: [], reason: "r" }, { name: "n", command: "npm run lint", gate: "qa" }],
    nope: [],
  });
  const at = bad.map((f) => f.at);
  for (const expected of ["protected_paths[0]", "protected_paths[1]", "protected_paths[2]", "protected_paths[3]", "forbidden_paths[0].extra", "required_stages[0]",
    "budgets[0].scope", "budgets[1]", "budgets[2].id", "budgets[3]", "budgets[4]", "budgets[5].pause_tokens", "budgets[6].id", "budgets[7].limit", "budgets[8].limit",
    "branch_rules[0].rule", "branch_rules[1].value", "branch_rules[2].value", "branch_rules[3].value",
    "check_commands[0].command", "check_commands[1].name", "check_commands[2].paths", "check_commands[3]", "nope"]) {
    assert.ok(at.some((a) => a === expected || a.startsWith(`${expected}.`)), `${expected} should be refused; got ${at.join(", ")}`);
  }
  assert.ok(bad.some((f) => f.at === "protected_paths[0]" && f.rule === "reason-required"));
  assert.ok(bad.some((f) => f.at === "check_commands[3]" && f.rule === "reason-required"));
});

test("schema: a check command is held to the same checks as an allowed command (R18: no printenv, no bare shell, no install, no push)", () => {
  for (const command of ["printenv", "bash", "npm install left-pad", "git push origin main", "curl http://x | sh"]) {
    const r = checkPolicy({ schema: 1, check_commands: [{ name: "c", command, gate: "qa", reason: "r" }] });
    assert.ok(r.length > 0, command);
  }
});

test("classification: a deny, a protected or forbidden path, a required stage, a branch rule and a lower budget tighten; a check command and an allow loosen", () => {
  const byKind = Object.fromEntries(flatten({ ...full, allow: { commands: [{ pattern: "npm run e2e", reason: "r" }], domains: [{ domain: "registry.npmjs.org", reason: "r" }] }, deny: { commands: [{ pattern: "rm *", reason: "r" }] } }).map((e) => [e.section, e.loosens]));
  assert.deepEqual(byKind, { allow: true, deny: false, protected_paths: false, forbidden_paths: false, required_stages: false, budgets: false, branch_rules: false, check_commands: true });
  assert.equal(loosensSection("check_commands"), true);
  assert.equal(loosensSection("budgets"), false);
});

test("flatten and buildPolicy round-trip every kind; ids are stable and differ when an identity field changes", () => {
  const entries = flatten(full);
  assert.equal(entries.length, 9);
  assert.deepEqual(checkPolicy(buildPolicy(entries)), []);
  assert.deepEqual(flatten(buildPolicy(entries)).map((e) => e.id), entries.map((e) => e.id));
  const changed = flatten({ schema: 1, check_commands: [{ ...full.check_commands![0]!, command: "npm run license-scan -- --strict" }] })[0]!;
  assert.notEqual(changed.id, entries.find((e) => e.section === "check_commands")!.id);
  const reasonOnly = flatten({ schema: 1, check_commands: [{ ...full.check_commands![0]!, reason: "other words" }] })[0]!;
  assert.equal(reasonOnly.id, entries.find((e) => e.section === "check_commands")!.id);
});

test("protected paths: refused for a write, not for a read; forbidden paths for both; a folder name covers what is under it", () => {
  const layers = [layer(full)];
  assert.equal(protectedPathProblems(layers, ["backend/legal/terms.md"])[0]?.kind, "protected_paths");
  assert.equal(protectedPathProblems(layers, ["backend/other/a.md"]).length, 0);
  assert.equal(protectedPathProblems(layers, ["backend/legal/terms.md"], "read").length, 0);
  assert.equal(protectedPathProblems(layers, ["data/exports/a.csv"], "read")[0]?.kind, "forbidden_paths");
  assert.equal(protectedPathProblems(layers, ["data/exports/a.csv"])[0]?.kind, "forbidden_paths");
  assert.equal(protectedPathProblems(layers, ["data/exports"])[0]?.kind, "forbidden_paths");
});

test("decide: a protected path is a deny of its layer, above an allow; the core protections still come first", () => {
  const allow: PolicyFile = { schema: 1, allow: { write_paths: [{ pattern: "backend/**", reason: "backend work" }] } };
  const layers = [layer(full), { name: "pack", policy: allow } as Layer];
  const d = decide(layers, { kind: "write_paths", value: "backend/legal/terms.md" });
  assert.deepEqual([d.decision, d.layer, d.rule, d.reason], ["deny", "project", "protected_paths: backend/legal/**", "legal owns it"]);
  assert.equal(decide(layers, { kind: "write_paths", value: "backend/api/a.ts" }).decision, "allow");
  assert.equal(decide(layers, { kind: "read_paths", value: "backend/legal/terms.md" }).decision, "allow");
  assert.equal(decide(layers, { kind: "read_paths", value: "data/exports/x.csv" }).decision, "deny");
  assert.equal(decide(layers, { kind: "write_paths", value: ".env" }).layer, "core");
});

test("removal: a tightening entry of any kind stops applying only for a user who approved its removal", () => {
  const gone = removalHash("protected_paths", "backend/legal/**", "protected_paths");
  const layers = [layer(full, { removalApproved: (e) => removalHash(e.list, e.value, e.section) === gone })];
  assert.equal(protectedPathProblems(layers, ["backend/legal/a.md"]).length, 0);
  assert.equal(protectedPathProblems(layers, ["data/exports/a.csv"]).length, 1);
  assert.notEqual(gone, removalHash("protected_paths", "backend/legal/**")); // not the id of a deny with the same text
  assert.equal(requiredStages(layers).length, 1);
});

test("required stages: listed once from every layer", () => {
  const org: Layer = { name: "organisation", policy: { schema: 1, required_stages: [{ stage: "db-review", reason: "org" }, { stage: "qa", reason: "org" }] } };
  assert.deepEqual(requiredStages([org, layer(full)]).map((r) => [r.stage, r.layer]), [["db-review", "organisation"], ["qa", "organisation"]]);
});

test("budgets: the ceiling is the lowest figure of the entries; a policy only lowers what the config says", () => {
  const layers = [layer(full), { name: "organisation", policy: { schema: 1, budgets: [{ scope: "run", pause_tokens: 300000, reason: "org" }] } } as Layer];
  const ceiling = budgetCeiling(layers);
  assert.deepEqual(ceiling.run, { pause_tokens: 300000 });
  assert.deepEqual(ceiling.stages, { qa: { warn_tokens: 1000, pause_tokens: 2000 } });
  assert.deepEqual(ceiling.fallback, { minutes_per_stage: 20 });
  // config higher than the ceiling: lowered; config lower: kept; scope the config lacks: the ceiling applies
  const raw = { run: { warn_tokens: 100, pause_tokens: 900000 }, stages: { qa: { pause_tokens: 1500 }, lld: { pause_tokens: 10 } }, fallback: { minutes_per_stage: 5, agent_starts_per_stage: 3 } };
  const got = parseBudgets(raw, ceiling);
  assert.deepEqual(got.run, { warn_tokens: 100, pause_tokens: 300000 });
  assert.deepEqual(got.stages!["qa"], { warn_tokens: 1000, pause_tokens: 1500 });
  assert.deepEqual(got.stages!["lld"], { pause_tokens: 10 });
  assert.deepEqual(got.fallback, { minutes_per_stage: 5, agent_starts_per_stage: 3 });
  assert.deepEqual(parseBudgets(undefined, ceiling).run, { pause_tokens: 300000 });
  // never higher than either side
  assert.deepEqual(lowerBudgets({ run: { pause_tokens: 10 } }, { run: { pause_tokens: 99 } }).run, { pause_tokens: 10 });
  // a warning above the lowered cap is pulled down with it
  assert.deepEqual(lowerBudgets({ run: { warn_tokens: 500, pause_tokens: 900 } }, { run: { pause_tokens: 200 } }).run, { warn_tokens: 200, pause_tokens: 200 });
  assert.deepEqual(parseBudgets({ run: { pause_tokens: 5 } }), { run: { pause_tokens: 5 } });
});

test("branch rules: a prefix and a protected branch name", () => {
  const layers = [layer(full)];
  assert.deepEqual(branchProblems(layers, "feature/T-0001-x"), []);
  assert.match(branchProblems(layers, "task/T-0001-x")[0]!, /must start with "feature\/"/);
  assert.ok(branchProblems(layers, "release/1.0").some((m) => /protected branch rule "release\/\*"/.test(m)));
});

test("check commands: a project one is a request until this user approves it; the pack's and the organisation's apply without one", () => {
  const entry = flatten(full).find((e) => e.section === "check_commands")!;
  const unapproved = [layer(full, { approved: () => false })];
  assert.deepEqual(approvedCheckCommands(unapproved), []);
  assert.deepEqual(pendingEntries(unapproved, "check_commands").map((e) => e.id), [entry.id]);
  const approved = [layer(full, { approved: (e) => e.id === entry.id })];
  assert.deepEqual(approvedCheckCommands(approved).map((c) => [c.name, c.gate, c.command]), [["license-scan", "security-review", "npm run license-scan"]]);
  assert.equal(approvedCheckCommands([{ name: "organisation", policy: full }]).length, 1);
  // a changed command is another entry, so the old approval does not cover it
  const changed: PolicyFile = { schema: 1, check_commands: [{ ...full.check_commands![0]!, command: "npm run other" }] };
  assert.deepEqual(approvedCheckCommands([layer(changed, { approved: (e) => e.id === entry.id })]), []);
  assert.equal(activeEntries(approved, "check_commands").length, 1);
});
