// R16: "A user rule is applied at the strength it declares, and only where it applies."
// Plan test: "One enforced, one checked and one instructed rule: the first refuses a call, the second fails a gate, the third is
// loaded only for its roles and triggers and appears in the Security Reviewer's findings."
// What the Security Reviewer reports is a model's work; the code side is that the instructed rule is handed to that role only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, type PolicyFile } from "./layers.ts";
import { compileSecretRules } from "../gates/secret-rules.ts";
import { scanLines } from "../gates/secret-scan.ts";
import { approveDoc, fixture, implDone, lldDone, must, startRun } from "../run/r-gaps-support.ts";
import { stageStart } from "../run/index.ts";

test("R16 enforced: a project deny entry refuses the call it names and nothing else", () => {
  const project: PolicyFile = { schema: 1, deny: { write_paths: [{ pattern: "legal/**", reason: "legal owns this" }] }, allow: { write_paths: [{ pattern: "src/**", reason: "code" }] } };
  const layers = [{ name: "project" as const, policy: project }];
  const hit = decide(layers, { kind: "write_paths", value: "legal/terms.md" });
  assert.deepEqual([hit.decision, hit.layer], ["deny", "project"]);
  assert.equal(decide(layers, { kind: "write_paths", value: "src/a.ts" }).decision, "allow");
});

test("R16 checked: a project secret pattern fails the secret scan with file, line and rule id, never the value, and cannot loosen the built-ins", () => {
  const loaded = compileSecretRules({ schema: 1, patterns: [{ id: "acme-token", pattern: "ACME-[0-9]{8}", reason: "our internal token format" }] });
  assert.deepEqual(loaded.problems, []);
  const found = scanLines("src/a.ts", [{ line: 3, text: 'const t = "ACME-12345678";' }], { userRules: loaded.rules });
  assert.equal(found.length, 1);
  assert.equal(found[0]!.line, 3);
  assert.ok(!JSON.stringify(found).includes("ACME-12345678"));
  assert.ok(compileSecretRules({ schema: 1, patterns: [], disable: ["aws-access-key"] }).problems.length > 0, "a rule may only add patterns");
});

test("R16 instructed: the runner hands the rule only to its role and stage", () => {
  const rule = { id: "AUTH-001", path: ".smsai/rules/AUTH-001.md", sha256: "b".repeat(64), rule: { roles: ["security"], stages: ["security-review"], triggers: { keywords: [], paths: [] } } };
  const fx = fixture(undefined, { loadRules: () => [rule] });
  const { run } = startRun(fx);
  const first = must(stageStart(fx.ctx, run, "lld"));
  assert.deepEqual(first.rules, [], "the architect gets nothing");
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
  assert.deepEqual(must(stageStart(fx.ctx, run, "security-review")).rules.map((r) => r.id), ["AUTH-001"], "the Security Reviewer gets the rule");
});
