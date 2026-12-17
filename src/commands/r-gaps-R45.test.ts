// R45: "An approval is used once, for the exact request it names."
// Plan test: "Replay an approval, approve a plan changed after it was shown, use another run's request, and approve after a policy
// change: each is refused."
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { must, started } from "./g2-support.ts";

const hashOf = (out: string): string => out.match(/sha256\): ([0-9a-f]{64})/)![1]!;

test("R45: an approval of a plan the runner never showed at that hash (a plan changed after it was shown) is refused", async () => {
  const { fx } = await started("small", false);
  const shown = await fx.cliIn("# plan A\n", "approval-view", "plan", "T-0001");
  assert.equal(shown.code, 0);
  const changed = (await import("node:crypto")).createHash("sha256").update("# plan A, changed afterwards\n").digest("hex");
  const r = await fx.cli("approve", "plan", "T-0001", "--hash", changed, "--tier", "small");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /never shown at this hash/);
});

test("R45: another task's approval cannot be used for this task's request", async () => {
  const { fx, plan } = await started("small");
  must(await fx.cli("tasks", "add", "a second request"));
  const r = await fx.cli("approve", "plan", "T-0002", "--hash", plan, "--tier", "small");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /never shown at this hash/);
});

test("R45: replaying an approval already used by a started run is refused", { todo: "R45: `smsai approve plan T-0001 --hash <same>` after the run started returns exit 0 (Approved plan ...) again; the approval is not consumed" }, async () => {
  const { fx, plan } = await started("small");
  const r = await fx.cli("approve", "plan", "T-0001", "--hash", plan, "--tier", "small");
  assert.equal(r.code, 1, r.out);
});

test("R45: approving after a policy change since the view is refused", { todo: "R45: `smsai approve plan` succeeds after .smsai/policy.json changed between approval-view and approve; the approval is not bound to the policy it was shown under" }, async () => {
  const { fx } = await started("small", false);
  const v = await fx.cliIn("# plan C\n", "approval-view", "plan", "T-0001");
  const h = hashOf(v.out);
  writeFileSync(join(fx.dir, ".smsai/policy.json"), JSON.stringify({ schema: 1, deny: { write_paths: [{ pattern: "legal/**", reason: "legal owns it" }] } }));
  const r = await fx.cli("approve", "plan", "T-0001", "--hash", h, "--tier", "small");
  assert.equal(r.code, 1, r.out);
});
