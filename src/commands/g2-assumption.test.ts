// G2: the user accepts an assumption of an LLD (R61, plan section 3), through the real CLI: `approval-view <document>` lists each
// assumption with its hash, `smsai approve assumption <path>#<A-id> --hash <h>` records the acceptance, and the stage that builds on it starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assumptionHash } from "../run/gating.ts";
import { approveDoc, lldDone, must, started } from "./g2-support.ts";

const A1 = { id: "A-001", text: "the greeting table already has a lang column", affects: "the query in the greeting module", confirm: "read db/schema.sql", status: "open" };
const A2 = { id: "A-002", text: "names are at most 40 characters", affects: "the input check", confirm: "ask the user", status: "open" };
const PATH = "docs/lld/LLD-000001.md";
const h = (a: typeof A1): string => assumptionHash(a);

test("an open assumption blocks the next stage; the view lists it with its hash; the user's acceptance, pinned to its words, lets the stage start", async () => {
  const { fx } = await started("small");
  await lldDone(fx, { assumptions: [A1, A2] });
  // nothing was shown yet: an acceptance for a hash the runner never printed counts for nothing
  const unshown = await fx.cli("approve", "assumption", `${PATH}#A-001`, "--hash", h(A1));
  assert.equal(unshown.code, 1);
  assert.match(unshown.out, /was never shown at this hash/);

  const view = must(await fx.cli("approval-view", "LLD-000001"));
  assert.match(view, /Assumptions \(R61/);
  assert.match(view, /A-001 \[declared open\]: the greeting table already has a lang column/);
  assert.match(view, /affects: the query in the greeting module/);
  assert.match(view, new RegExp(`accept: smsai approve assumption ${PATH}#A-001 --hash ${h(A1)}`));
  assert.match(view, new RegExp(`accept: smsai approve assumption ${PATH}#A-002 --hash ${h(A2)}`));
  const json = JSON.parse(must(await fx.cli("approval-view", "LLD-000001", "--json"))) as { assumptions: Array<{ id: string; ref: string; hash: string }> };
  assert.deepEqual(json.assumptions.map((a) => [a.id, a.ref, a.hash]), [["A-001", `${PATH}#A-001`, h(A1)], ["A-002", `${PATH}#A-002`, h(A2)]]);

  await approveDoc(fx, "LLD-000001");
  const blocked = await fx.cli("stage", "start", "implementation");
  assert.equal(blocked.code, 1);
  assert.match(blocked.out, /2 assumption\(s\) in its inputs are still open/);

  // a wrong hash, an unknown id, an unknown document and a malformed reference
  assert.match((await fx.cli("approve", "assumption", `${PATH}#A-001`, "--hash", "b".repeat(64))).out, /now has hash/);
  assert.match((await fx.cli("approve", "assumption", `${PATH}#A-009`, "--hash", h(A1))).out, /has no assumption A-009/);
  assert.match((await fx.cli("approve", "assumption", "docs/lld/none.md#A-001", "--hash", h(A1))).out, /There is no document/);
  assert.equal((await fx.cli("approve", "assumption", "A-001", "--hash", h(A1))).code, 2);
  assert.equal((await fx.cli("approve", "assumption", `../x.md#A-001`, "--hash", h(A1))).code, 2);

  assert.match(must(await fx.cli("approve", "assumption", `${PATH}#A-001`, "--hash", h(A1))), /Accepted assumption A-001 of docs\/lld\/LLD-000001\.md/);
  // the view shows an accepted assumption as accepted, with no accept line; the other one still waits
  const after = must(await fx.cli("approval-view", "LLD-000001"));
  assert.match(after, /A-001 \[accepted by the user\]: the greeting table already has a lang column/);
  assert.doesNotMatch(after, new RegExp(`accept: smsai approve assumption ${PATH}#A-001 `));
  assert.match(after, new RegExp(`accept: smsai approve assumption ${PATH}#A-002 --hash ${h(A2)}`));
  const one = await fx.cli("stage", "start", "implementation");
  assert.equal(one.code, 1);
  assert.match(one.out, /1 assumption\(s\) in its inputs are still open/);
  assert.match(one.out, /A-002/);
  must(await fx.cli("approve", "assumption", `${PATH}#A-002`, "--hash", h(A2)));
  must(await fx.cli("stage", "start", "implementation"));
  assert.match(must(await fx.cli("log", "--tail", "40")), /approval\.record/);
  assert.match(must(await fx.cli("log", "--verify")), /chain intact/);

  // the acceptance is for these words: edit the assumption and the stage no longer starts
  const file = join(fx.dir, PATH);
  writeFileSync(file, readFileSync(file, "utf8").replace("names are at most 40 characters", "names are at most 400 characters"));
  const voided = await fx.cli("stage", "start", "implementation");
  assert.equal(voided.code, 1);
  assert.match(voided.out, /assumption A-002 .*400 characters.* is not confirmed, answered or accepted/);
});

test("a document without assumptions prints that, and the assumption command refuses documents that have none", async () => {
  const { fx } = await started("small");
  await lldDone(fx);
  assert.match(must(await fx.cli("approval-view", "LLD-000001")), /Assumptions \(R61[^\n]*\n  \(none declared\)/);
  assert.match((await fx.cli("approve", "assumption", `${PATH}#A-001`, "--hash", h(A1))).out, /has no assumption A-001/);
});
