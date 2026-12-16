// Plan behaviour the end-to-end runs found missing. Each test states what the plan says and is marked `todo`, so it runs and
// reports its failure without failing the suite; when the code is fixed it passes and the `todo` is removed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootstrap, type Sample } from "./flow.ts";
import { Agents, commitAll, doc, fixture, git, must } from "./harness.ts";
import { JS_CHANGE, JS_SAMPLE } from "./samples.ts";

const sample: Sample = { label: "js", files: JS_SAMPLE, stack: "(JavaScript|TypeScript)", testCommand: ["npm", "run", "test"], securityCommand: ["npm", "run", "lint"], change: JS_CHANGE, folders: ["src/**", "test/**"] };

test("plan section 6: the code map in .smsai/map/ is ignored by git", async () => {
  const fx = fixture(JS_SAMPLE);
  must(await fx.cli("setup", "--consent-instructions"));
  commitAll(fx, "setup smsai");
  must(await fx.cli("init", "--scan"));
  assert.match(git(fx.dir, "status", "--porcelain"), /^(?!.*\.smsai\/map)/s, "git status lists .smsai/map/");
});

test("plan section 2 and 3: showing the plan moves the task to waiting for approval", async () => {
  const fx = fixture(JS_SAMPLE);
  must(await fx.cli("setup", "--consent-instructions"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cliIn("# Plan\n", "approval-view", "plan", "T-0001"));
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for approval/);
});

test("plan section 3 (R33): an LLD that cites a requirement that does not exist is refused at the LLD handoff", async () => {
  const { fx, agents } = await bootstrap(sample, "small", ["lld", "implementation", "security-review", "qa"], "# Plan\n", "add a greeting function");
  fx.write("docs/lld/LLD-000001.md", doc({ id: "LLD-000001", title: "x", task: "x" }, "# x\n\n## Scope\n\n- BR-GHOST-099: a requirement nobody wrote\n\n## Decisions\n\n- none\n\n## Risks\n\n- none\n\n## Open questions\n\n- none\n"));
  const r = (await agents.stage("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] })).handoff;
  assert.equal(r.code, 1, `accepted: ${r.out}`);
  assert.match(r.out, /traceability gate/);
  assert.match(r.out, /BR-GHOST-099/);
});

test("plan section 8 item 18: the commit is refused for a change that no handoff lists", async () => {
  const { fx, agents } = await bootstrap(sample, "small", ["lld", "implementation", "security-review", "qa"], "# Plan\n", "add a greeting function");
  fx.write("docs/lld/LLD-000001.md", doc({ id: "LLD-000001", title: "x", task: "x" }, "# x\n\n## Scope\n\n- greeting\n\n## Decisions\n\n- none\n\n## Risks\n\n- none\n\n## Open questions\n\n- none\n"));
  must((await agents.stage("lld", { changed_paths: ["docs/lld/LLD-000001.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-000001.md" }] })).handoff);
  await agents.approveDoc("LLD-000001");
  const impl = await agents.stage("implementation", { changed_paths: ["docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] }, async () => {
    fx.write("docs/impl/IMPL-000001.md", doc({ id: "IMPL-000001", title: "i", lld: "LLD-000001" }, "# i\n"));
    fx.write(JS_CHANGE.path, JS_CHANGE.after); // changed, and not listed in the handoff
    fx.write(JS_CHANGE.testPath, JS_CHANGE.test);
  });
  must(impl.handoff, "the implementation handoff lists what it lists; the commit is where the unlisted change is caught");
  git(fx.dir, "add", JS_CHANGE.path, JS_CHANGE.testPath, "docs");
  const reviews = new Agents(fx);
  must((await reviews.stage("security-review", { outcome: "pass", changed_paths: ["docs/security/SEC-000001.md"], produced: [{ kind: "security-report", path: "docs/security/SEC-000001.md" }] }, async () => {
    fx.write("docs/security/SEC-000001.md", doc({ id: "SEC-000001", title: "s", lld: ["LLD-000001"] }, "# s\n\n## Round 1\n\npass\n"));
    const c = must(await fx.cli("check", "--id", "s1", "--", "npm", "run", "lint"));
    const scan = must(await fx.cli("check", "--secret-scan", "--id", "s2"));
    return c && scan ? ["s1", "s2"] : [];
  })).handoff, "security-review");
  must((await reviews.stage("qa", { outcome: "pass", changed_paths: ["docs/qa/QA-000001.md"], produced: [{ kind: "qa-report", path: "docs/qa/QA-000001.md" }] }, async () => {
    fx.write("docs/qa/QA-000001.md", doc({ id: "QA-000001", title: "q", lld: ["LLD-000001"] }, "# q\n\n## Round 1\n\npass\n"));
    must(await fx.cli("check", "--id", "q1", "--", "npm", "run", "test"));
    return ["q1"];
  })).handoff, "qa");
  git(fx.dir, "add", "docs/security", "docs/qa");
  const commit = await fx.cli("commit", "--title", "t", "--summary", "s", "--test", "npm run test");
  assert.equal(commit.code, 1, `the unlisted change was committed: ${commit.out}`);
  assert.match(commit.out, /src\/index\.js/, "the refusal names the unlisted path");
  assert.equal(git(fx.dir, "rev-list", "--count", "main..HEAD").trim(), "0");
});
