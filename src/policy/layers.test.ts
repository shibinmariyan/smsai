import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, flatten, policyHash, type Layer, type PolicyFile } from "./layers.ts";

const f = (allow: PolicyFile["allow"], deny?: PolicyFile["deny"]): PolicyFile => ({ schema: 1, allow, deny });
const e = (pattern: string) => ({ pattern, reason: "t" });

test("order: core protections beat every allow, including an approved project allow", () => {
  const layers: Layer[] = [{ name: "project", policy: f({ commands: [e("git push *")], write_paths: [e("src/**")] }), approved: () => true }];
  const d = decide(layers, { kind: "commands", value: "git push origin main" });
  assert.equal(d.decision, "deny");
  assert.equal(d.layer, "core");
  assert.equal(decide(layers, { kind: "write_paths", value: ".github/workflows/ci.yml" }).layer, "core");
  assert.equal(decide(layers, { kind: "read_paths", value: ".env" }).layer, "core");
});

test("order: an explicit deny from any layer beats an allow; the layer is named", () => {
  const layers: Layer[] = [
    { name: "organisation", policy: f(undefined, { write_paths: [e("backend/legal/**")] }) },
    { name: "pack", policy: f({ write_paths: [e("backend/**")] }) },
  ];
  const d = decide(layers, { kind: "write_paths", value: "backend/legal/a.md" });
  assert.deepEqual([d.decision, d.layer], ["deny", "organisation"]);
  assert.deepEqual([decide(layers, { kind: "write_paths", value: "backend/x.ts" }).decision, decide(layers, { kind: "write_paths", value: "other/x.ts" }).layer], ["allow", "default"]);
});

test("a project allow is a request: it applies only when this user approved it (R52, teammate still denied)", () => {
  const policy = f({ commands: [e("npm run e2e")] });
  const id = flatten(policy)[0]!.id;
  const mine: Layer[] = [{ name: "project", policy, approved: (x) => x.id === id }];
  const teammate: Layer[] = [{ name: "project", policy, approved: () => false }];
  assert.equal(decide(mine, { kind: "commands", value: "npm run e2e" }).decision, "allow");
  const d = decide(teammate, { kind: "commands", value: "npm run e2e" });
  assert.equal(d.decision, "deny");
  assert.deepEqual(d.pending, [id]);
});

test("the policy hash changes with any entry and ignores file order", () => {
  const a = policyHash([{ name: "project", policy: f({ commands: [e("npm test"), e("npm run lint")] }) }]);
  const b = policyHash([{ name: "project", policy: f({ commands: [e("npm run lint"), e("npm test")] }) }]);
  const c = policyHash([{ name: "project", policy: f({ commands: [e("npm test")] }) }]);
  assert.equal(a, b);
  assert.notEqual(a, c);
});
