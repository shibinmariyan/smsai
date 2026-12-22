import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { hashBody, serializeDocument } from "../docs/frontmatter.ts";
import { checkDownstream, downstreamOf, gateDocument, loadDocuments, staleApprovals, verifyApprovals, writeReapproval, DOC_FOLDERS, type DocType } from "../documents/index.ts";

function project() {
  const docs = join(tempDir(), "docs");
  const put = (id: string, meta: Record<string, unknown>, body: string, approve = false): string => {
    const type = id.split("-")[0] as DocType;
    mkdirSync(join(docs, DOC_FOLDERS[type]), { recursive: true });
    const p = join(docs, DOC_FOLDERS[type], `${id}.md`);
    const m = approve ? { ...meta, approved: { by: "u", at: "2026-12-16T00:00:00Z", hash: hashBody(body) } } : meta;
    writeFileSync(p, serializeDocument({ id, title: id, ...m }, body));
    return p;
  };
  const load = () => loadDocuments(docs).docs;
  return { docs, put, load };
}

function tree(p: ReturnType<typeof project>) {
  p.put("BRD-000001", {}, "brd one\n", true);
  p.put("TDD-000001", { brd: "BRD-000001" }, "tdd one\n", true);
  p.put("LLD-000001", { tdd: "TDD-000001", brd: "BRD-000001", task: "T-0001" }, "lld one\n", true);
  p.put("TS-000001", { lld: "LLD-000001" }, "ts one\n", true);
  p.put("IMPL-000001", { lld: "LLD-000001", task: "T-0001" }, "impl\n");
  p.put("BRD-000050", {}, "unrelated brd\n", true);
  p.put("TDD-000050", { brd: "BRD-000050" }, "unrelated tdd\n", true);
}

test("downstreamOf: follows brd, tdd, lld links transitively and leaves unrelated documents out", () => {
  const p = project();
  tree(p);
  assert.deepEqual(downstreamOf(p.load(), "BRD-000001").map((d) => d.id), ["IMPL-000001", "LLD-000001", "TDD-000001", "TS-000001"]);
  assert.deepEqual(downstreamOf(p.load(), "TDD-000050").map((d) => d.id), []);
});

test("R32: an approved superseding BRD sends the TDD, LLDs and test specs for re-approval and marks work needs fix", () => {
  const p = project();
  tree(p);
  assert.deepEqual(staleApprovals(p.load()), []);
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  const s = staleApprovals(p.load());
  assert.deepEqual(s.map((x) => [x.id, x.action]), [["IMPL-000001", "needs-fix"], ["LLD-000001", "re-approve"], ["TDD-000001", "re-approve"], ["TS-000001", "re-approve"]]);
  const tdd = s.find((x) => x.id === "TDD-000001")!;
  assert.equal(tdd.parent, "BRD-000001");
  assert.equal(tdd.parentHash, hashBody("brd one\n"));
  assert.equal(tdd.supersededBy, "BRD-000002");
  assert.equal(s.find((x) => x.id === "IMPL-000001")!.task, "T-0001");
  assert.ok(!s.some((x) => x.id.endsWith("000050")));
  const c = checkDownstream(p.docs);
  assert.equal(c.ok, false);
  assert.deepEqual(c.reapprove, ["LLD-000001", "TDD-000001", "TS-000001"]);
  assert.deepEqual(c.needsFix.map((x) => [x.id, x.task]), [["IMPL-000001", "T-0001"]]);
  assert.equal(gateDocument(p.load(), "TDD-000001").ok, false);
  assert.equal(gateDocument(p.load(), "BRD-000002").ok, true);
});

test("R32: a superseding BRD that is not approved, or whose approval is void, changes nothing downstream", () => {
  const p = project();
  tree(p);
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "draft\n");
  assert.deepEqual(staleApprovals(p.load()), []);
  const f = p.put("BRD-000002", { supersedes: "BRD-000001" }, "approved\n", true);
  writeFileSync(f, readFileSync(f, "utf8").replace("approved\n", "edited later\n"));
  assert.deepEqual(staleApprovals(p.load()).map((x) => [x.id, x.kind]), [["BRD-000002", "approval-void"]]);
});

test("R32: editing an approved document voids its approval, found from the repository alone", () => {
  const p = project();
  tree(p);
  const f = join(p.docs, "brd/BRD-000001.md");
  writeFileSync(f, readFileSync(f, "utf8").replace("brd one", "brd one, edited"));
  const s = staleApprovals(p.load());
  assert.deepEqual(s.map((x) => [x.id, x.kind, x.action]), [["BRD-000001", "approval-void", "re-approve"]]);
  assert.equal(s[0]!.approvedHash, hashBody("brd one\n"));
  assert.equal(s[0]!.currentHash, hashBody("brd one, edited\n"));
  assert.equal(verifyApprovals(p.docs).problems[0]!.id, "BRD-000001");
  assert.equal(checkDownstream(p.docs).ok, false);
  assert.equal(gateDocument(p.load(), "BRD-000001").ok, false);
});

test("R32: a chain of supersedes marks the documents built on every superseded link, and dead documents are skipped", () => {
  const p = project();
  tree(p);
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  p.put("TDD-000002", { brd: "BRD-000002", supersedes: "TDD-000001" }, "tdd two\n", true);
  p.put("LLD-000002", { tdd: "TDD-000002", brd: "BRD-000002", task: "T-0002" }, "lld two\n", true);
  // TDD-000001 is superseded whole: its LLD-000001 is still reported (it is live work), TDD-000001 itself is not.
  let s = staleApprovals(p.load());
  assert.ok(!s.some((x) => x.id === "TDD-000001"));
  assert.ok(s.some((x) => x.id === "LLD-000001"));
  assert.ok(!s.some((x) => x.id === "TDD-000002" || x.id === "LLD-000002"));
  p.put("BRD-000003", { supersedes: "BRD-000002" }, "brd three\n", true);
  s = staleApprovals(p.load());
  const by = (id: string) => s.filter((x) => x.id === id).map((x) => `${x.parent}<-${x.supersededBy}`);
  assert.deepEqual(by("TDD-000002"), ["BRD-000002<-BRD-000003"]);
  assert.deepEqual(by("LLD-000002"), ["BRD-000002<-BRD-000003"]);
  assert.deepEqual(by("LLD-000001"), ["BRD-000001<-BRD-000002", "TDD-000001<-TDD-000002"]);
});

test("R32: re-approving against the superseder clears the item, and an edit afterwards brings it back", () => {
  const p = project();
  tree(p);
  p.put("BRD-000002", { supersedes: "BRD-000001" }, "brd two\n", true);
  const f = join(p.docs, "tdd/TDD-000001.md");
  assert.throws(() => writeReapproval(f, "BRD-000001", "BRD-000002", { by: "u", at: "t" }, "0".repeat(64)));
  writeReapproval(f, "BRD-000001", "BRD-000002", { by: "u", at: "t" }, hashBody("tdd one\n"));
  assert.ok(!staleApprovals(p.load()).some((x) => x.id === "TDD-000001"));
  assert.equal(verifyApprovals(p.docs).ok, true);
  writeFileSync(f, readFileSync(f, "utf8").replace("tdd one", "tdd one!"));
  assert.deepEqual(staleApprovals(p.load()).filter((x) => x.id === "TDD-000001").map((x) => x.kind).sort(), ["approval-void", "parent-superseded"]);
});

test("partial supersede is reported as partial; an unapproved downstream draft is only a review", () => {
  const p = project();
  tree(p);
  p.put("TDD-000009", { brd: "BRD-000001" }, "draft tdd\n");
  p.put("BRD-000002", { supersedes: [{ id: "BRD-000001", sections: ["2"] }] }, "brd two\n", true);
  const s = staleApprovals(p.load());
  assert.equal(s.find((x) => x.id === "TDD-000001")!.partial, true);
  assert.deepEqual(s.find((x) => x.id === "TDD-000009") && [s.find((x) => x.id === "TDD-000009")!.action, s.find((x) => x.id === "TDD-000009")!.wasApproved], ["review", false]);
});
