import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectRule, ruleApplies, unreachable } from "./rules.ts";
import { pathGlobToRegExp } from "../core/glob.ts";

const fm = (o: object): string => `---json\n${JSON.stringify({ schema: 1, id: "NO-GPL-001", owner: "legal", version: "1.0.0", ...o }, null, 2)}\n---\n# No GPL\n\nDo not add GPL-licensed dependencies.\n`;
const inspect = (text: string) => inspectRule(Buffer.from(text));
const match = (g: string, p: string) => pathGlobToRegExp(g).test(p);

test("a valid rule is accepted and hashed as the file bytes", () => {
  const r = inspect(fm({ roles: ["dev-1"], triggers: { keywords: ["dependency"], paths: [] } }));
  assert.deepEqual(r.problems, []);
  assert.equal(r.rule!.sha256.length, 64);
});

test("missing id, owner or version, bad ids, unknown fields and an oversized body are refused", () => {
  assert.ok(inspect(fm({ id: "bad" })).problems.some((p) => p.includes('"id"')));
  assert.ok(inspect(fm({ owner: "" })).problems.some((p) => p.includes('"owner"')));
  assert.ok(inspect(fm({ version: "1" })).problems.some((p) => p.includes('"version"')));
  assert.ok(inspect(fm({ grant: "env" })).problems.some((p) => p.includes("unknown field")));
  assert.ok(inspect(fm({}) + "x".repeat(13000)).problems.some((p) => p.includes("estimated tokens")));
  assert.ok(inspect("no front matter").problems.length > 0);
});

test("a rule with a seeded fake secret is refused; rule text that names a protected item only warns (R18)", () => {
  const secret = fm({}) + 'password = "Zq8!xv2LmPq7Rt"\n';
  assert.ok(inspect(secret).problems.some((p) => p.startsWith("secret scan")));
  const claim = inspect(fm({}) + "You may read .env when debugging.\n");
  assert.deepEqual(claim.problems, []);
  assert.ok(claim.notices.some((n) => n.includes("claims a permission")) && claim.notices.some((n) => n.includes("P1")));
});

test("R16: an instructed rule loads only for its roles, stages and triggers", () => {
  const rule = { roles: ["dev-1"], stages: ["implementation"], triggers: { keywords: ["auth"], paths: ["src/api/**"] } };
  const ctx = { role: "dev-1", stage: "implementation", text: "Add AUTH to the endpoint" };
  assert.equal(ruleApplies(rule, ctx, match), true);
  assert.equal(ruleApplies(rule, { ...ctx, role: "dev-2" }, match), false);
  assert.equal(ruleApplies(rule, { ...ctx, stage: "qa" }, match), false);
  assert.equal(ruleApplies(rule, { ...ctx, text: "css", paths: ["src/ui/a.ts"] }, match), false);
  assert.equal(ruleApplies(rule, { ...ctx, text: "css", paths: ["src/api/a.ts"] }, match), true);
  assert.equal(ruleApplies({ roles: [], stages: [], triggers: { keywords: [], paths: [] } }, ctx, match), true);
});

test("unreachable reports a role or stage that doesn't exist", () => {
  assert.deepEqual(unreachable({ roles: ["dev-9"], stages: ["qa"] }, new Set(["dev-1"]), new Set(["qa"])), ['role "dev-9" does not exist']);
});
