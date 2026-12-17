// R17: "No layer can lower the core protections."
// Plan test: "An organisation file that turns off QA or allows push is rejected by `smsai policy check` and at run start."
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { started } from "./g2-support.ts";
import { fixture } from "./fixture.ts";

const orgFile = (home: string, policy: unknown): string => {
  mkdirSync(join(home, "org"), { recursive: true });
  const p = join(home, "org", "policy.json");
  writeFileSync(p, JSON.stringify(policy));
  return p;
};
const PUSH = { schema: 1, allow: { commands: [{ pattern: "git push", reason: "ship it" }] } };

test("R17: an organisation file that allows push is rejected by `smsai policy check`, naming core protection P3", async () => {
  const fx = fixture();
  const f = orgFile(fx.env["SMSAI_HOME"]!, PUSH);
  const r = await fx.cli("policy", "check", "--file", f);
  assert.equal(r.code, 1);
  assert.match(r.out, /core-protection-P3/);
});

test("R17: with that organisation file in place, a push is still decided as denied by the core", async () => {
  const fx = fixture();
  orgFile(fx.env["SMSAI_HOME"]!, PUSH);
  const r = await fx.cli("policy", "explain", "command", "git push");
  assert.match(r.out, /^deny: decided by core \(core-protection-P3\)/);
});

test("R17: an organisation file that allows push stops `smsai run start`", { todo: "R17: `smsai run start` starts the run although the organisation policy allows `git push` (no run-start check of the layers)" }, async () => {
  const { fx, plan } = await started("small", false);
  orgFile(fx.env["SMSAI_HOME"]!, PUSH);
  const r = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /organisation|core protection|P3/i);
});

test("R17: QA and security review cannot be skipped by any layer (mandatory stages)", async () => {
  const { fx } = await started("small");
  for (const st of ["qa", "security-review"]) {
    const r = await fx.cli("skip", st, "--reason", "org says so");
    assert.equal(r.code, 1, `${st} skipped: ${r.out}`);
  }
});
