// Bug files: filing, events, the ledger check (R36).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { parseDocument, serializeDocument } from "../docs/frontmatter.ts";
import { verifyLog } from "../core/audit-log.ts";
import { adoptBug, applyBugEvent, BugError, bugEventForTask, addBugTask, createBug, historyLines, listBugs, loadBug, reconcileBugs, setBugFields, setBugLinks, type BugPaths, type NewBug } from "./index.ts";

function proj(): BugPaths {
  const projectDir = tempDir();
  mkdirSync(join(projectDir, ".smsai"), { recursive: true });
  return { projectDir, docsDir: join(projectDir, "docs") };
}
const NEW: NewBug = { title: "Login fails on empty password", severity: "high", steps: ["open login", "submit empty password"], expected: "a validation message", actual: "a 500 page", filedBy: "user" };
const refuses = (fn: () => unknown, code: string): void => assert.throws(fn, (e) => e instanceof BugError && e.code === code);
const rewrite = (path: string, f: (meta: Record<string, unknown>, body: string) => [Record<string, unknown>, string]): void => {
  const d = parseDocument(readFileSync(path, "utf8"), path);
  const [m, b] = f(d.meta, d.body);
  writeFileSync(path, serializeDocument(m, b));
};

test("new: allocates BUG-000001, status new, template fields, history with one line, audit entry", () => {
  const p = proj();
  const a = createBug(p, { ...NEW, suggestedOwner: "dev-1: auth code", ticket: "PAY-12" }, { now: new Date("2026-12-16T10:00:00Z") });
  assert.equal(a.id, "BUG-000001");
  assert.equal(createBug(p, NEW).id, "BUG-000002");
  const b = loadBug(p, a.id)!;
  assert.equal(b.status, "new");
  assert.equal(b.meta["priority"], "");
  assert.equal(b.meta["ticket"], "PAY-12");
  assert.equal(b.meta["suggested_owner"], "dev-1: auth code");
  assert.deepEqual(Object.keys(b.meta["links"] as object).sort(), ["branch", "impl", "lld", "qa", "test"]);
  assert.match(b.body, /### Steps\n\n1\. open login\n2\. submit empty password/);
  assert.match(b.body, /### Environment\n\nnot stated/);
  assert.deepEqual(historyLines(b.body).lines, ["- 2026-12-16T10:00:00.000Z: new (user)"]);
  assert.equal(verifyLog(join(p.projectDir, ".smsai")).ok, true);
});

test("new: refuses a missing field and a bad severity", () => {
  const p = proj();
  refuses(() => createBug(p, { ...NEW, title: " " }), "bug.title");
  refuses(() => createBug(p, { ...NEW, steps: [] }), "bug.steps");
  refuses(() => createBug(p, { ...NEW, actual: "" }), "bug.behaviour");
  refuses(() => createBug(p, { ...NEW, severity: "urgent" as never }), "bug.severity");
  assert.equal(listBugs(p).bugs.length, 0);
});

test("new: a security bug is kept local unless reports.security is repo", () => {
  const p = proj();
  const local = createBug(p, { ...NEW, security: true });
  assert.equal(local.location, "reports");
  assert.ok(local.path.includes(join(".smsai", "reports", "bugs")));
  writeFileSync(join(p.projectDir, ".smsai", "smsai.json"), JSON.stringify({ reports: { security: "repo" } }));
  const repo = createBug(p, { ...NEW, security: true });
  assert.equal(repo.location, "docs");
  assert.notEqual(repo.id, local.id);
  assert.equal(listBugs(p).bugs.length, 2);
});

test("events: the whole path new to closed, and each step is in the history", () => {
  const p = proj();
  const { id } = createBug(p, NEW);
  applyBugEvent(p, id, "triage", { by: "user" });
  for (const e of ["reproduced", "fix-started", "fixed", "verified", "closed"] as const) applyBugEvent(p, id, e, { by: "runner" });
  const b = loadBug(p, id)!;
  assert.equal(b.status, "closed");
  assert.deepEqual(historyLines(b.body).entries.map((e) => e.status), ["new", "triaged", "reproduced", "in progress", "fixed", "verified", "closed"]);
  assert.deepEqual(reconcileBugs(p).problems, []);
  // reopened bug goes through the path again
  applyBugEvent(p, id, "reopen", { by: "user" });
  applyBugEvent(p, id, "reproduced", { by: "runner" });
  assert.equal(loadBug(p, id)!.status, "reproduced");
});

test("events: only the right actor and only from the right status", () => {
  const p = proj();
  const { id } = createBug(p, NEW);
  refuses(() => applyBugEvent(p, id, "reproduced", { by: "runner" }), "bug.transition"); // not triaged
  refuses(() => applyBugEvent(p, id, "triage", { by: "runner" }), "bug.actor");
  refuses(() => applyBugEvent(p, id, "wont-fix", { by: "runner" }), "bug.actor");
  refuses(() => applyBugEvent(p, id, "fixed", { by: "user" }), "bug.actor");
  applyBugEvent(p, id, "triage", { by: "user" });
  refuses(() => applyBugEvent(p, id, "triage", { by: "user" }), "bug.transition");
  applyBugEvent(p, id, "wont-fix", { by: "user", note: "by design" });
  assert.match(loadBug(p, id)!.body, /won't fix \(user\) - by design/);
  refuses(() => applyBugEvent(p, "BUG-999999", "triage", { by: "user" }), "bug.unknown");
});

test("events: duplicate needs an existing other bug; cannot reproduce starts from triaged", () => {
  const p = proj();
  const a = createBug(p, NEW).id;
  const b = createBug(p, NEW).id;
  refuses(() => applyBugEvent(p, b, "duplicate", { by: "user" }), "bug.duplicate-of");
  refuses(() => applyBugEvent(p, b, "duplicate", { by: "user", of: b }), "bug.duplicate-of");
  refuses(() => applyBugEvent(p, b, "duplicate", { by: "user", of: "BUG-000099" }), "bug.duplicate-of");
  applyBugEvent(p, b, "duplicate", { by: "user", of: a });
  assert.match(loadBug(p, b)!.body, /duplicate \(user\) - duplicate of BUG-000001/);
  refuses(() => applyBugEvent(p, a, "cannot-reproduce", { by: "user" }), "bug.transition");
  applyBugEvent(p, a, "triage", { by: "user" });
  applyBugEvent(p, a, "cannot-reproduce", { by: "user" });
  assert.equal(loadBug(p, a)!.status, "cannot reproduce");
});

test("R36: an agent editing a status or rewriting the history is found and the next event is refused", () => {
  const p = proj();
  const { id, path } = createBug(p, NEW);
  applyBugEvent(p, id, "triage", { by: "user" });
  rewrite(path, (m, b) => [{ ...m, status: "closed" }, b]);
  const r = reconcileBugs(p);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0]!.message, /status is "closed" but the runner last set "triaged"/);
  refuses(() => applyBugEvent(p, id, "reproduced", { by: "runner" }), "bug.tampered");
  // restoring the status is not enough when the history was edited too
  rewrite(path, (m, b) => [{ ...m, status: "triaged" }, b.replace("triaged (user)", "closed (user)")]);
  assert.match(reconcileBugs(p).problems.map((x) => x.message).join("\n"), /earlier history line was changed/);
});

test("R36: a line appended to the history by hand is a problem; a deleted file is a problem", () => {
  const p = proj();
  const { id, path } = createBug(p, NEW);
  rewrite(path, (m, b) => [m, `${b}- 2026-12-17T00:00:00.000Z: triaged (user)\n`]);
  assert.match(reconcileBugs(p).problems[0]!.message, /lines the runner did not write/);
  const q = proj();
  const c = createBug(q, NEW);
  writeFileSync(c.path, "gone");
  assert.equal(reconcileBugs(q).problems[0]!.code, "bug.unreadable");
  void id;
});

test("check: an agent-filed new bug is adopted; an agent-filed closed bug is a problem until the user adopts it", () => {
  const p = proj();
  const dir = join(p.docsDir, "bugs");
  mkdirSync(dir, { recursive: true });
  const made = createBug(proj(), NEW);
  const text = readFileSync(made.path, "utf8");
  writeFileSync(join(dir, "BUG-000007.md"), text.replace("BUG-000001", "BUG-000007"));
  const r = reconcileBugs(p);
  assert.deepEqual(r.adopted, ["BUG-000007"]);
  assert.deepEqual(r.problems, []);
  applyBugEvent(p, "BUG-000007", "triage", { by: "user" });
  // a later-status file the runner never saw
  const t = readFileSync(join(dir, "BUG-000007.md"), "utf8").replace("BUG-000007", "BUG-000008");
  writeFileSync(join(dir, "BUG-000008.md"), t);
  assert.equal(reconcileBugs(p).problems[0]!.code, "bug.unregistered");
  adoptBug(p, "BUG-000008");
  assert.deepEqual(reconcileBugs(p).problems, []);
  // the next allocated id does not reuse the adopted ones
  assert.equal(createBug(p, NEW).id, "BUG-000009");
});

test("check: an interrupted write (ledger one line ahead of the file) is completed, not reported", () => {
  const p = proj();
  const { id, path } = createBug(p, NEW);
  const before = readFileSync(path, "utf8");
  applyBugEvent(p, id, "triage", { by: "user" });
  writeFileSync(path, before);
  const r = reconcileBugs(p);
  assert.deepEqual(r.repaired, [id]);
  assert.deepEqual(r.problems, []);
  assert.equal(loadBug(p, id)!.status, "triaged");
});

test("priority and ticket are set by set; links by the runner; neither touches the status or history", () => {
  const p = proj();
  const { id } = createBug(p, NEW);
  setBugFields(p, id, { priority: "P1", ticket: "PAY-9" });
  setBugLinks(p, id, { branch: "feature/T-1/x", test: "tests/login.test.ts" });
  const b = loadBug(p, id)!;
  assert.equal(b.meta["priority"], "P1");
  assert.deepEqual(b.meta["links"], { branch: "feature/T-1/x", impl: "", lld: "", qa: "", test: "tests/login.test.ts" });
  refuses(() => setBugLinks(p, id, { commit: "abc" } as never), "bug.link");
  assert.deepEqual(reconcileBugs(p).problems, []);
});

test("bugEventForTask: follows the task link, does nothing for a task with no bug, reports a refusal", () => {
  const p = proj();
  const smsai = join(p.projectDir, ".smsai");
  const { id } = createBug(p, NEW);
  assert.deepEqual(bugEventForTask(p, "T-0001", "reproduced"), { applied: false, reason: "no-bug" });
  addBugTask(smsai, { bug: id, task: "T-0001", at: "2026-12-16T00:00:00Z" });
  const refused = bugEventForTask(p, "T-0001", "reproduced");
  assert.equal(refused.applied, false);
  assert.equal((refused as { code: string }).code, "bug.transition");
  applyBugEvent(p, id, "triage", { by: "user" });
  const ok = bugEventForTask(p, "T-0001", "reproduced", { links: { branch: "feature/T-0001/x" } });
  assert.equal(ok.applied, true);
  assert.equal((loadBug(p, id)!.meta["links"] as { branch: string }).branch, "feature/T-0001/x");
  assert.ok(existsSync(join(smsai, "bug-tasks.json")));
});
