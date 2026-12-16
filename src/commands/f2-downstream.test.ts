// F2 (E3 wired): doctor and doctor --verify-approvals report what is stale downstream; `approve` re-approves a stale document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hashBody, serializeDocument } from "../docs/frontmatter.ts";
import { approvalView, DOC_FOLDERS, recordView, type DocType } from "../documents/index.ts";
import { fixture, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

function put(fx: Fx, id: string, meta: Record<string, unknown>, body: string, approve = false, view = true): string {
  const type = id.split("-")[0] as DocType;
  const rel = `docs/${DOC_FOLDERS[type]}/${id}.md`;
  const m = approve ? { ...meta, approved: { by: "u", at: "2026-12-16T00:00:00Z", hash: hashBody(body) } } : meta;
  mkdirSync(join(fx.dir, "docs", DOC_FOLDERS[type]), { recursive: true });
  writeFileSync(join(fx.dir, rel), serializeDocument({ id, title: id, ...m }, body));
  // R58: an approval counts only for a view the runner printed, so a hand-made approved document has its view recorded too.
  if (approve && view) recordView(join(fx.dir, ".smsai"), approvalView(join(fx.dir, rel)), "2026-12-15T00:00:00Z");
  return rel;
}
const hashOf = async (fx: Fx, id: string): Promise<string> => must(await fx.cli("approval-view", id)).match(/Body hash \(sha256\): ([0-9a-f]{64})/)![1]!;

test("doctor --verify-approvals prints each stale reason and fails; approving the stale TDD records a re-approval and clears it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  put(fx, "BRD-000001", {}, "brd one\n", true);
  put(fx, "TDD-000001", { brd: "BRD-000001" }, "tdd one\n", true, false);
  const ok = await fx.cli("doctor", "--verify-approvals");
  assert.equal(ok.code, 1, ok.out);
  assert.match(ok.out, /TDD-000001 is approved at [0-9a-f]{12} but no view of that hash was ever shown/);
  put(fx, "BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  const bad = await fx.cli("doctor", "--verify-approvals");
  assert.equal(bad.code, 1);
  assert.match(bad.out, /TDD-000001 is built on BRD-000001 \([0-9a-f]{64}\), which BRD-000002 supersedes; it needs re-approval/);
  const j = JSON.parse((await fx.cli("doctor", "--verify-approvals", "--json")).out) as { ok: boolean; findings: Array<{ source: string }> };
  assert.equal(j.ok, false);
  // the hand-made TDD approval has no view (R58), so the approvals check reports it next to what is stale
  assert.deepEqual(j.findings.map((f) => f.source), ["downstream", "approvals"]);

  // the hash must have been shown first, as for any approval
  const h = hashBody("tdd one\n");
  const unshown = await fx.cli("approve", "TDD-000001", "--hash", h);
  assert.equal(unshown.code, 1);
  assert.match(unshown.out, /never shown/);
  assert.equal((await fx.cli("doctor", "--verify-approvals")).code, 1);

  assert.equal(await hashOf(fx, "TDD-000001"), h);
  assert.match(must(await fx.cli("approve", "TDD-000001", "--hash", h)), /Re-approved TDD-000001 at [0-9a-f]{12} against BRD-000002 \(replacing BRD-000001\)/);
  assert.match(readFileSync(join(fx.dir, "docs/tdd/TDD-000001.md"), "utf8"), /"reapproved"/);
  assert.match(must(await fx.cli("doctor", "--verify-approvals")), /doctor --verify-approvals\n|doctor: ok/);
});

test("approve of an approved document that is not stale still refuses; finished work that needs fix is not re-approvable", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  put(fx, "BRD-000001", {}, "brd one\n", true);
  put(fx, "LLD-000001", { brd: "BRD-000001", task: "T-0001" }, "lld\n", true);
  put(fx, "IMPL-000001", { lld: "LLD-000001", task: "T-0001" }, "impl\n", true);
  const h = await hashOf(fx, "BRD-000001");
  const again = await fx.cli("approve", "BRD-000001", "--hash", h);
  assert.equal(again.code, 1);
  assert.match(again.out, /already approved/);
  put(fx, "BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  const hi = await hashOf(fx, "IMPL-000001");
  const r = await fx.cli("approve", "IMPL-000001", "--hash", hi);
  assert.equal(r.code, 1);
  assert.match(r.out, /not approved work to re-approve|needs fix/);
  const d = await fx.cli("doctor", "--verify-approvals");
  assert.equal(d.code, 1);
  assert.match(d.out, /IMPL-000001 .*needs fix/);
  assert.match(d.out, /LLD-000001 .*needs re-approval/);
});

test("full doctor also reports a stale document as a stop", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  put(fx, "BRD-000001", {}, "brd one\n", true);
  put(fx, "TDD-000001", { brd: "BRD-000001" }, "tdd one\n", true);
  put(fx, "BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  const d = await fx.cli("doctor");
  assert.equal(d.code, 1);
  assert.match(d.out, /stop: \[downstream\] TDD-000001 is built on BRD-000001/);
});
